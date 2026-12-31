import {removeMount} from './project-mount';
import { Inject, Injectable, OnModuleDestroy, Optional } from '@nestjs/common';
import { readSandboxRuntimeConfig, isSandboxConfigured, type SandboxRuntimeConfig } from './sandbox-config';
import { sandboxLimits } from './sandbox-config';
import { SandboxError, isSandboxNotFoundError, sandboxUnavailable } from './sandbox-error';
import type { SandboxCommandInput, SandboxCommandResult, SandboxProvider, SandboxSession } from './sandbox.types';
import { SANDBOX_PROVIDER } from './sandbox.types';
import { FakeSandboxProvider } from './fake-sandbox.provider';
import { SandboxInstanceRepository } from './sandbox-instance.repository';

type SessionEntry = {
  sessionId: string;
  session?: SandboxSession;
  creating?: Promise<SandboxSession>;
  queue: Promise<void>;
  activeCount: number;
  runLeases: Set<string>;
  runningJobCount: number;
  hardExpiresAtMs: number;
};

@Injectable()
export class SandboxManagerService implements OnModuleDestroy {
  private readonly sessions = new Map<string, SessionEntry>();
  private readonly runToSession = new Map<string, string>();
  private ttlTimer: ReturnType<typeof setInterval> | undefined;

  constructor(
    @Optional() @Inject(SANDBOX_PROVIDER) private readonly provider?: SandboxProvider,
    @Optional() @Inject(SandboxInstanceRepository) private readonly instances?: SandboxInstanceRepository,
  ) {
    this.ttlTimer = setInterval(() => {
      void this.scanIdleDestroy();
    }, 30_000);
    this.ttlTimer.unref?.();
  }

  isAvailable(): boolean {
    if (!this.provider) return false;
    const config = readSandboxRuntimeConfig();
    if (isSandboxConfigured(config)) return true;
    return process.env.NODE_ENV === 'test' && this.provider instanceof FakeSandboxProvider;
  }

  acquireRunLease(sessionId: string, runId: string): void {
    const entry = this.entry(sessionId);
    entry.runLeases.add(runId);
    this.runToSession.set(runId, sessionId);
  }

  async releaseRunLease(runId: string): Promise<void> {
    const sessionId = this.runToSession.get(runId);
    if (!sessionId) return;
    this.runToSession.delete(runId);
    const entry = this.sessions.get(sessionId);
    entry?.runLeases.delete(runId);
    await this.scheduleDestroyIfIdle(sessionId);
  }

  setRunningJobCount(sessionId: string, count: number): void {
    const entry = this.sessions.get(sessionId);
    if (entry) entry.runningJobCount = Math.max(0, count);
  }

  getRunningJobCount(sessionId: string): number {
    return this.sessions.get(sessionId)?.runningJobCount ?? 0;
  }

  async execute(sessionId: string, input: SandboxCommandInput): Promise<SandboxCommandResult> {
    return this.enqueue(sessionId, async () => {
      try {
        return await this.runWithAutoRecreate(sessionId, (session) => session.execute(input));
      } catch (error) {
        if (error instanceof SandboxError) throw error;
        throw sandboxUnavailable('Sandbox 执行失败。');
      }
    });
  }

  isBusy(sessionId: string): boolean {
    return (this.sessions.get(sessionId)?.activeCount ?? 0) > 0;
  }

  async withSession<T>(
    sessionId: string,
    work: (session: SandboxSession) => Promise<T>,
    options?: { signal?: AbortSignal },
  ): Promise<T> {
    return this.enqueue(
      sessionId,
      async () => this.runWithAutoRecreate(sessionId, work),
      options?.signal,
    );
  }

  async tryWithSession<T>(
    sessionId: string,
    work: (session: SandboxSession) => Promise<T>,
  ): Promise<{ skipped: true } | { skipped: false; value: T }> {
    if (this.isBusy(sessionId)) {
      return { skipped: true };
    }
    const value = await this.withSession(sessionId, work);
    return { skipped: false, value };
  }

  private async runWithAutoRecreate<T>(
    sessionId: string,
    work: (session: SandboxSession) => Promise<T>,
  ): Promise<T> {
    await this.touchActivity(sessionId);
    const session = await this.ensureSession(sessionId);
    try {
      return await work(session);
    } catch (error) {
      if (!isSandboxNotFoundError(error)) throw error;
      const entry = this.sessions.get(sessionId);
      await removeMount(session.mountId);
      if (entry) entry.session = undefined;
      await this.instances?.deleteBySessionId(sessionId,session.id);
      const fresh = await this.ensureSession(sessionId);
      return await work(fresh);
    }
  }

  async disposeWorkspace(sessionId:string,record?:{providerSandboxId:string,mountId?:string|null}){
    await this.enqueue(sessionId,async()=>{
      const entry=this.entry(sessionId);
      const id=record?.providerSandboxId??entry.session?.id;
      if(!id)return;
      if(this.provider instanceof FakeSandboxProvider && process.env.NODE_ENV!=='test')throw sandboxUnavailable('请恢复原沙箱服务配置后再清理。');
      const cached=entry.session?.id===id?entry.session:undefined;
      try{
        const session=cached??await this.provider?.connect?.({providerSandboxId:id});
        if(!session)throw sandboxUnavailable('无法确认旧沙箱已销毁。');
        await session.destroy();
      }catch(error){if(!isSandboxNotFoundError(error))throw error}
      await removeMount(record?.mountId??cached?.mountId);
      if(cached)entry.session=undefined;
      entry.runningJobCount=0;
      await this.instances?.forget?.(sessionId,id);
    });
  }

  async invalidate(sessionId: string): Promise<void> {
    const entry = this.sessions.get(sessionId);
    if (entry?.session) await this.destroySession(sessionId, entry.session);
    this.sessions.delete(sessionId);
    for (const [runId, mapped] of this.runToSession) {
      if (mapped === sessionId) this.runToSession.delete(runId);
    }
  }

  async destroySessionForSessionDelete(sessionId: string): Promise<void> {
    await this.disposeWorkspace(sessionId,await this.instances?.findBySessionId(sessionId));
  }

  async onModuleDestroy(): Promise<void> {
    if (this.ttlTimer) clearInterval(this.ttlTimer);
    const ids = [...this.sessions.keys()];
    await Promise.allSettled(ids.map((id) => this.bounded(this.invalidate(id))));
  }

  private async ensureSession(sessionId: string): Promise<SandboxSession> {
    if (!this.provider) throw sandboxUnavailable('Sandbox Provider 未配置。', false);
    const config = readSandboxRuntimeConfig();
    const allowFake = this.provider instanceof FakeSandboxProvider;
    if (!allowFake && !isSandboxConfigured(config)) {
      throw sandboxUnavailable('Sandbox 未启用或配置不完整。', false);
    }
    const entry = this.entry(sessionId);
    const record=await this.instances?.guard?.(sessionId);
    if(record!==undefined&&entry.session?.id!==record?.providerSandboxId)entry.session=undefined;
    if (entry.session) return entry.session;
    if (!entry.creating) {
      entry.creating = this.createOrReconnect(sessionId, config, entry);
    }
    try {
      entry.session = await entry.creating;
      return entry.session;
    } finally {
      entry.creating = undefined;
    }
  }

  private async createOrReconnect(
    sessionId: string,
    config: SandboxRuntimeConfig,
    entry: SessionEntry,
  ): Promise<SandboxSession> {
    const now = Date.now();
    const record = await this.instances?.findBySessionId(sessionId);
    if (record && this.provider?.connect) {
      try {
        if(record.status!=='active')throw sandboxUnavailable('等待沙箱清理。');
        const session = await this.provider.connect({ providerSandboxId: record.providerSandboxId, mountId:record.mountId });
        entry.hardExpiresAtMs = record.hardExpiresAt.getTime();
        await this.touchActivity(sessionId);
        return session;
      } catch (error) {
        if(!isSandboxNotFoundError(error))throw error;
        await removeMount(record.mountId);
        await this.instances?.deleteBySessionId(sessionId,record.providerSandboxId);
      }
    }
    if (!this.provider) throw sandboxUnavailable('Sandbox Provider 未配置。', false);
    if (this.countActiveSessions(sessionId) >= config.maxActiveSandboxes) {
      await this.scanIdleDestroy();
      if (this.countActiveSessions(sessionId) >= config.maxActiveSandboxes) {
        throw sandboxUnavailable('当前沙箱资源繁忙，请稍后重试。', true);
      }
    }
    entry.hardExpiresAtMs = now + config.maxTtlMs;
    const session = await this.provider.create({
      image: config.image!,
      ttlMs: config.ttlMs,
      metadata: { sessionId },
    });
    try{await this.persistActive(sessionId, session.id, config, entry.hardExpiresAtMs,session.mountId);}
    catch(error){await session.destroy();await removeMount(session.mountId);throw error}
    return session;
  }

  private async persistActive(
    sessionId: string,
    providerSandboxId: string,
    config: SandboxRuntimeConfig,
    hardExpiresAtMs: number, mountId?:string,
  ): Promise<void> {
    const now = new Date();
    const expiresAt = new Date(Date.now() + config.ttlMs);
    const hardExpiresAt = new Date(hardExpiresAtMs);
    await this.instances?.upsertActive({ mountId,
      sessionId,
      providerSandboxId,
      lastActiveAt: now,
      expiresAt,
      hardExpiresAt,
    });
  }

  async touchActivity(sessionId: string): Promise<void> {
    const config = readSandboxRuntimeConfig();
    const now = new Date();
    const expiresAt = new Date(Date.now() + config.ttlMs);
    await this.instances?.touchActivity({ sessionId, lastActiveAt: now, expiresAt });
  }

  async scheduleDestroyIfIdle(sessionId: string): Promise<void> {
    const entry = this.sessions.get(sessionId);
    if (!entry) return;
    if (entry.runLeases.size > 0 || entry.runningJobCount > 0) return;
    const record = await this.instances?.findBySessionId(sessionId);
    const now = Date.now();
    // 无 DB 行时不应视为 TTL=0 立即销毁（否则 Run lease 释放后会丢掉 Session workspace）。
    const expiresAtMs = record?.expiresAt.getTime() ?? Number.POSITIVE_INFINITY;
    const hardMs = entry.hardExpiresAtMs || (record?.hardExpiresAt.getTime() ?? 0);
    if (now < expiresAtMs && now < hardMs) return;
    if (entry.session) await this.destroySession(sessionId, entry.session);
    this.sessions.delete(sessionId);
  }

  private async scanIdleDestroy(): Promise<void> {
    for (const sessionId of [...this.sessions.keys()]) {
      await this.scheduleDestroyIfIdle(sessionId);
    }
    if (!this.instances?.enabled()) return;
    const rows = await this.instances.listActive();
    const now = Date.now();
    for (const row of rows) {
      if (this.sessions.has(row.sessionId)) continue;
      if (now >= row.expiresAt.getTime() || now >= row.hardExpiresAt.getTime()) {
        await this.disposeWorkspace(row.sessionId,row).catch(()=>undefined);
      }
    }
  }

  private countActiveSessions(excludeSessionId: string): number {
    let count = 0;
    for (const [id, entry] of this.sessions) {
      if (id === excludeSessionId) continue;
      if (entry.session || entry.creating) count += 1;
    }
    return count;
  }

  private createAbortError(): Error {
    const err = new Error('Operation aborted');
    err.name = 'AbortError';
    return err;
  }

  private async enqueue<T>(
    sessionId: string,
    work: () => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    if (signal?.aborted) {
      throw this.createAbortError();
    }
    const entry = this.entry(sessionId);
    const previous = entry.queue;
    let releaseQueue!: () => void;
    entry.queue = new Promise<void>((resolve) => {
      releaseQueue = resolve;
    });
    entry.activeCount += 1;
    let slotClaimed = false;
    try {
      if (signal) {
        let onAbort: (() => void) | undefined;
        try {
          await Promise.race([
            previous,
            new Promise<never>((_resolve, reject) => {
              onAbort = () => reject(this.createAbortError());
              signal.addEventListener('abort', onAbort, { once: true });
            }),
          ]);
        } finally {
          if (onAbort) signal.removeEventListener('abort', onAbort);
        }
      } else {
        await previous;
      }
      if (signal?.aborted) {
        throw this.createAbortError();
      }
      slotClaimed = true;
      return await work();
    } finally {
      entry.activeCount = Math.max(0, entry.activeCount - 1);
      if (slotClaimed) {
        releaseQueue();
      } else {
        previous.then(releaseQueue, releaseQueue);
      }
    }
  }

  private entry(sessionId: string): SessionEntry {
    const existing = this.sessions.get(sessionId);
    if (existing) return existing;
    const config = readSandboxRuntimeConfig();
    const created: SessionEntry = {
      sessionId,
      queue: Promise.resolve(),
      activeCount: 0,
      runLeases: new Set(),
      runningJobCount: 0,
      hardExpiresAtMs: Date.now() + config.maxTtlMs,
    };
    this.sessions.set(sessionId, created);
    return created;
  }

  private async destroySession(sessionId: string, session: SandboxSession): Promise<void> {
    try {
      if(!await this.bounded(session.destroy().then(()=>true)))return;
      await removeMount(session.mountId);
      await this.instances?.forget?.(sessionId,session.id);
    } catch {
      // 保留持久化记录，后续迁移或清理必须确认销毁。
    }
  }

  private async bounded<T>(work: Promise<T>): Promise<T | undefined> {
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        work,
        new Promise<undefined>((resolve) => {
          timer = setTimeout(() => resolve(undefined), sandboxLimits.cleanupTimeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }
}
