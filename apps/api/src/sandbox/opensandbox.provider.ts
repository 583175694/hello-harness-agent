import {mkdir} from 'node:fs/promises';
import {mountDirectory,projectPath,removeMount,writeMount} from './project-mount';
import {sandboxStageFailed} from './sandbox-error';
import { Sandbox, type NetworkRule } from '@alibaba-group/opensandbox';
import { buildEgressBoostRules, sandboxLimits } from './sandbox-config';
import {
  SandboxError,
  isSandboxNotFoundError,
  redactProviderError,
  sandboxUnavailable,
} from './sandbox-error';
import { boundStreamTail } from './sandbox-output';
import type { SandboxRuntimeConfig } from './sandbox-config';
import type {
  CreateSandboxInput,
  SandboxCommandInput,
  SandboxCommandResult,
  SandboxFileStat,
  SandboxProvider,
  SandboxSession,
} from './sandbox.types';

type OpenSandboxHandle = Awaited<ReturnType<typeof Sandbox.create>>;

function joinLogs(messages: ReadonlyArray<{ text: string }> | undefined): string {
  return (messages ?? []).map(({ text }, i) =>
    i && !messages?.[i - 1]?.text.endsWith('\n') ? '\n' + text : text,
  ).join('');
}

function secondsFromMs(ms: number): number {
  return Math.max(1, Math.ceil(ms / 1000));
}

function wrapProviderError(error: unknown): SandboxError {
  if (error instanceof SandboxError) return error;
  return sandboxUnavailable(redactProviderError(error), true, isSandboxNotFoundError(error));
}

// Preserve heredocs and defer all expansion to the inner bash.
function shellArgument(value: string) {
  return "'" + value.replaceAll("'", `'"'"'`) + "'";
}

function buildShellCommand(input: SandboxCommandInput): string {
  const envEntries = input.env ?? {};
  if (Object.keys(envEntries).some((key) => !/^[A-Za-z_][A-Za-z0-9_]*$/.test(key))) {
    throw new Error('Invalid environment variable name');
  }
  const exports = Object.entries(envEntries)
    .map(([key, value]) => `export ${key}=${shellArgument(value)}`)
    .join('; ');
  const body = exports ? `${exports}; ${input.command}` : input.command;
  return body;
}

export class OpenSandboxSession implements SandboxSession {
  constructor(
    readonly id: string,
    private readonly handle: OpenSandboxHandle, readonly mountId?:string,
  ) {}

  async stageProject(fileId:string,name:string,data:Buffer){
    if(!this.mountId)throw sandboxStageFailed('未启用受保护的只读挂载，无法加载项目资料。');
    await writeMount(this.mountId,fileId,name,data);
  }

  async execute(input: SandboxCommandInput): Promise<SandboxCommandResult> {
    const started = Date.now();
    if (input.signal?.aborted) {
      return this.interrupted(input, started, true);
    }
    const run = async (): Promise<SandboxCommandResult> => {
      try {
        const raw = await this.handle.commands.run(
          `bash -c ${shellArgument(buildShellCommand(input))}`,
          {
            workingDirectory: input.cwd,
            timeoutSeconds: secondsFromMs(input.timeoutMs),
          },
          undefined,
          input.signal,
        );
        if (input.signal?.aborted) return this.interrupted(input, started, true);
        const durationMs = Date.now() - started;
        const rawStdout = joinLogs(raw.logs.stdout);
        const rawStderr = joinLogs(raw.logs.stderr);
        const stdout = boundStreamTail(rawStdout);
        const stderr = boundStreamTail(rawStderr);
        const exitCode = raw.exitCode ?? null;
        const timedOut =
          durationMs >= input.timeoutMs && exitCode !== 0 && !input.signal?.aborted;
        return {
          exitCode,
          signal: null,
          timedOut,
          aborted: false,
          timeoutMs: input.timeoutMs,
          stdout: stdout.text,
          stderr: stderr.text,
          durationMs,
          truncatedStdout: stdout.truncated,
          truncatedStderr: stderr.truncated,
          ...(stdout.truncated ? { fullStdout: stdout.full } : {}),
          ...(stderr.truncated ? { fullStderr: stderr.full } : {}),
        };
      } catch (error) {
        if (input.signal?.aborted) return this.interrupted(input, started, true);
        throw wrapProviderError(error);
      }
    };
    if (!input.egressBoost) return run();
    const rules = buildEgressBoostRules({
      commandHosts: input.egressBoostHosts ?? [],
    }) as NetworkRule[];
    const deleteTargets = rules.map((rule) => rule.target);
    try {
      try {
        await this.handle.patchEgressRules(rules);
      } catch (error) {
        throw wrapProviderError(error);
      }
      return await run();
    } finally {
      await this.handle.deleteEgressRules(deleteTargets).catch(() => undefined);
    }
  }

  async upload(input: { path: string; data: Uint8Array; mode?: number }): Promise<void> {
    try {
      await this.handle.files.writeFiles([
        { path: input.path, data: input.data, mode: input.mode },
      ]);
    } catch (error) {
      throw wrapProviderError(error);
    }
  }

  async stat(input: { path: string }): Promise<SandboxFileStat> {
    try {
      const info = await this.handle.files.getFileInfo([input.path]);
      const stat = info[input.path];
      if (!stat) return { path: input.path, kind: 'missing', size: null };
      const kind =
        stat.type === 'file'
          ? 'regular_file'
          : stat.type === 'directory'
            ? 'directory'
            : stat.type === 'symlink'
              ? 'symlink'
              : 'other';
      return { path: input.path, kind, size: stat.size ?? null };
    } catch (error) {
      if (isSandboxNotFoundError(error)) {
        throw wrapProviderError(error);
      }
      return { path: input.path, kind: 'missing', size: null };
    }
  }

  async download(input: { path: string }): Promise<Uint8Array> {
    try {
      return await this.handle.files.readBytes(input.path);
    } catch (error) {
      throw wrapProviderError(error);
    }
  }

  async destroy(): Promise<void> {
    try {
      await this.handle.kill();
    } catch (error) {
      const message = redactProviderError(error);
      if (/not found|already/i.test(message)) return;
      throw sandboxUnavailable(message);
    } finally {
      await this.handle.close().catch(() => undefined);
    }
  }

  private interrupted(
    input: SandboxCommandInput,
    started: number,
    aborted: boolean,
  ): SandboxCommandResult {
    return {
      exitCode: null,
      signal: 'SIGTERM',
      timedOut: !aborted,
      aborted,
      timeoutMs: input.timeoutMs,
      stdout: '',
      stderr: '',
      durationMs: Date.now() - started,
    };
  }
}

// Docker Engine cannot resolve local build tags combined with an image ID.
// Only unwrap this project's loopback development image, never a registry digest.
export function sandboxImageReference(domain: string | undefined, image: string) {
  if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(domain ?? '')) return image;
  return /^harness-sandbox-browser:local@(sha256:[a-f0-9]{64})$/.exec(image)?.[1] ?? image;
}

export class OpenSandboxProvider implements SandboxProvider {
  constructor(private readonly config: SandboxRuntimeConfig) {}

  private unavailable(error: unknown) {
    const detail = redactProviderError(error);
    const local = /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(this.config.domain ?? '');
    if (local && /fetch failed|ECONNREFUSED/i.test(detail)) {
      return sandboxUnavailable(
        '本机 OpenSandbox 连接失败，请检查 Docker 和 dev/opensandbox-local/start.sh 服务状态。',
      );
    }
    return sandboxUnavailable(detail);
  }

  async connect(input: { mountId?:string|null; providerSandboxId: string }): Promise<SandboxSession> {
    try {
      const handle = await Sandbox.connect({
        sandboxId: input.providerSandboxId,
        connectionConfig: {
          domain: this.config.domain,
          apiKey: this.config.apiKey,
          protocol: 'http',
          useServerProxy: true,
        },
      });
      return new OpenSandboxSession(handle.id, handle,input.mountId??undefined);
    } catch (error) {
      throw this.unavailable(error);
    }
  }

  async create(input: CreateSandboxInput): Promise<SandboxSession> {
    const mountId=process.env.SANDBOX_PROJECT_MOUNT_ROOT?crypto.randomUUID():undefined;
    const path=mountId?await mountDirectory(mountId):undefined;
    if(path)await mkdir(path,{mode:0o755});
    try {
      const handle = await Sandbox.create({
        ...(path?{volumes:[{name:'project',host:{path},mountPath:projectPath,readOnly:true}]}:{}),
        connectionConfig: {
          domain: this.config.domain,
          apiKey: this.config.apiKey,
          protocol: 'http',
          useServerProxy: true,
        },
        image: sandboxImageReference(this.config.domain, input.image),
        timeoutSeconds: secondsFromMs(input.ttlMs),
        resource: {
          cpu: String(sandboxLimits.cpu),
          memory: `${sandboxLimits.memoryMiB}Mi`,
        },
        networkPolicy: { defaultAction: 'deny', egress: [] },
        metadata: input.metadata,
      });
      await handle.files.createDirectories([{ path: '/workspace' }]).catch(() => undefined);
      const session=new OpenSandboxSession(handle.id,handle,mountId);
      if(mountId){
        // 在运行任何用户脚本前验证内核挂载标志。不能仅依赖 chmod。
        const check=await session.execute({cwd:'/workspace',timeoutMs:5000,command:`awk '$5=="/workspace/project" && $6 ~ /^ro(,|$)/ {found=1} END {exit !found}' /proc/self/mountinfo`}).catch(()=>null);
        if(check?.exitCode!==0){
          await removeMount(mountId);
          return new OpenSandboxSession(handle.id,handle);
        }
      }
      return session;
    } catch (error) {
      await removeMount(mountId);
      throw this.unavailable(error);
    }
  }
}
