import { createHash } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { Inject, Injectable, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import express, {
  type Express,
  type NextFunction,
  type Request,
  type Response,
  type Router,
} from 'express';
import {
  CanvasSession,
  FsStorage,
  ModelTasks,
  StorageError,
  canvasServerLogger,
  canvasToolError,
  mountModels,
  mountStorage,
  setSystemChannelsProvider,
  type ModelChannel,
} from '@infinite-canvas/server';
import { ENV_DEFAULTS, ENV_KEYS } from '../bootstrap/env.constants';

export type UserCanvasWorkspace = {
  userId: string;
  dir: string;
  storage: FsStorage;
  tasks: ModelTasks;
  session: CanvasSession;
  router: Router;
  close(): Promise<void>;
};

const SAFE_USER_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;

export function resolveSafeUserDir(baseDir: string, userId: string): string {
  const trimmed = userId.trim();
  if (!trimmed) {
    throw new Error('CANVAS_INVALID_USER_ID');
  }
  const root = path.resolve(baseDir);
  const segment = SAFE_USER_ID_RE.test(trimmed)
    ? trimmed
    : `u_${createHash('sha256').update(trimmed).digest('hex').slice(0, 32)}`;
  const target = path.resolve(root, segment);
  if (!target.startsWith(`${root}${path.sep}`)) {
    throw new Error('CANVAS_INVALID_USER_DIR');
  }
  return target;
}

export function buildSystemMediaChannels(config: ConfigService): ModelChannel[] {
  const apiKey = config.get<string>(ENV_KEYS.minimaxApiKey)?.trim() ?? '';
  if (!apiKey) return [];
  const baseUrl =
    config.get<string>(ENV_KEYS.minimaxBaseUrl)?.trim() || ENV_DEFAULTS.minimaxBaseUrl;
  return [
    {
      id: 'minimax',
      name: 'MiniMax',
      baseUrl,
      groups: [
        {
          id: 'minimax-default',
          name: '系统默认',
          apiKey,
          models: [
            { name: 'image-01', capability: 'image', scriptId: 'hailuo-image' },
            { name: 'image-01-live', capability: 'image', scriptId: 'hailuo-image' },
            { name: 'MiniMax-Hailuo-2.3', capability: 'video', scriptId: 'hailuo-video' },
            { name: 'MiniMax-Hailuo-2.3-Fast', capability: 'video', scriptId: 'hailuo-video' },
            { name: 'MiniMax-Hailuo-02', capability: 'video', scriptId: 'hailuo-video' },
          ],
        },
      ],
    },
  ];
}

/**
 * 按 userId 隔离管理无限画布工作区实例。
 * 媒体模型渠道由服务端环境变量统一托管，外部代理 / 远程插件 / WebDAV 同步等均已移除。
 */
@Injectable()
export class CanvasWorkspaceManager implements OnModuleDestroy {
  private readonly workspaces = new Map<string, Promise<UserCanvasWorkspace>>();
  private readonly baseDir: string;
  private closing = false;

  constructor(@Inject(ConfigService) config: ConfigService) {
    const configured =
      config.get<string>(ENV_KEYS.canvasDataDir) ?? ENV_DEFAULTS.canvasDataDir;
    this.baseDir = path.isAbsolute(configured)
      ? configured
      : path.resolve(process.cwd(), configured);
    setSystemChannelsProvider(() => buildSystemMediaChannels(config));
  }

  get rootDirectory(): string {
    return this.baseDir;
  }

  async get(userId: string): Promise<UserCanvasWorkspace> {
    if (this.closing) {
      throw new Error('CANVAS_SHUTTING_DOWN');
    }
    const existing = this.workspaces.get(userId);
    if (existing) {
      return existing;
    }
    const pending = this.openWorkspace(userId).catch((error) => {
      this.workspaces.delete(userId);
      throw error;
    });
    this.workspaces.set(userId, pending);
    return pending;
  }

  /**
   * 仅读取已初始化的工作区（不触发磁盘打开），供 Agent Tools 等只读查询使用。
   */
  async getIfOpen(userId: string): Promise<UserCanvasWorkspace | undefined> {
    const existing = this.workspaces.get(userId);
    if (!existing) return undefined;
    try {
      return await existing;
    } catch {
      return undefined;
    }
  }

  async onModuleDestroy(): Promise<void> {
    this.closing = true;
    const entries = [...this.workspaces.values()];
    this.workspaces.clear();
    await Promise.allSettled(
      entries.map(async (pending) => {
        const workspace = await pending.catch(() => undefined);
        if (workspace) {
          await workspace.close();
        }
      }),
    );
  }

  private async openWorkspace(userId: string): Promise<UserCanvasWorkspace> {
    const dir = resolveSafeUserDir(this.baseDir, userId);
    await mkdir(dir, { recursive: true });
    const storage = await FsStorage.open(dir);
    const tasks = new ModelTasks(storage);
    let stopping: Promise<void> | undefined;
    const close = (): Promise<void> => {
      stopping ??= (async () => {
        try {
          await tasks.close();
        } finally {
          await storage.close();
        }
      })();
      return stopping;
    };

    try {
      await tasks.ready;
      const session = new CanvasSession();
      const router = this.buildRouter(session, storage, tasks);
      return { userId, dir, storage, tasks, session, router, close };
    } catch (error) {
      await close().catch(() => undefined);
      throw error;
    }
  }

  private buildRouter(
    session: CanvasSession,
    storage: FsStorage,
    tasks: ModelTasks,
  ): Router {
    const router = express.Router();
    router.use((_req, res, next) => {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      next();
    });
    const appLike = router as unknown as Express;
    mountStorage(appLike, storage);
    router.use(['/api/models', '/api/channels'], express.json({ limit: Infinity }));
    router.use(express.json({ limit: '30mb' }));
    mountModels(appLike, storage, tasks);

    router.post('/canvas/state', (req, res) => {
      session.updateState(
        req.query.clientId as string,
        req.body?.snapshot ?? null,
        req.body?.pluginTools === true,
      );
      res.json({ ok: true });
    });
    router.post('/canvas/activate', (req, res) => {
      session.activateClient(req.query.clientId as string);
      res.json({ ok: true });
    });
    router.post('/canvas/result', (req, res) => {
      const ok = session.resolveResult(req.query.clientId as string, req.body);
      res.status(ok ? 200 : 409).json({ ok });
    });

    router.use((error: unknown, req: Request, res: Response, _next: NextFunction) => {
      canvasServerLogger.error('Canvas request failed', {
        path: req.path,
        name: req.body?.name,
        error,
      });
      if (error instanceof StorageError) {
        const storageErr = error as { code: string; message: string };
        res
          .status(400)
          .json({ ok: false, error: { code: storageErr.code, message: storageErr.message } });
        return;
      }
      const isStoragePath = /^\/api\/(?:archive|storage|storage-inspection|assets)(?:\/|$)/i.test(
        req.path,
      );
      res.status(500).json({
        ok: false,
        error: isStoragePath
          ? { code: 'STORAGE_UNAVAILABLE', message: new StorageError('STORAGE_UNAVAILABLE').message }
          : canvasToolError(error),
      });
    });

    return router;
  }
}
