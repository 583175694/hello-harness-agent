import type { IncomingMessage, Server } from 'node:http';
import type { Duplex } from 'node:stream';
import {
  Inject,
  MiddlewareConsumer,
  Module,
  NestModule,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import type { NextFunction, Request, Response } from 'express';
import { Logger } from 'nestjs-pino';
import { WebSocketServer } from 'ws';
import { watchStorage } from '@infinite-canvas/server';
import { AuthModule } from '../auth/auth.module';
import { isCanvasRequestPath } from '../bootstrap/http-body';
import { FilesModule } from '../files/files.module';
import { CanvasAuthHelper } from './canvas-auth.helper';
import { CanvasToolsService } from './canvas-tools.service';
import { CanvasWorkspaceManager } from './canvas-workspace.manager';

const CANVAS_WS_PATHS = new Set(['/events', '/api/storage/events']);

@Module({
  imports: [AuthModule, FilesModule],
  providers: [CanvasAuthHelper, CanvasWorkspaceManager, CanvasToolsService],
  exports: [CanvasWorkspaceManager, CanvasToolsService],
})
export class CanvasModule implements NestModule, OnApplicationBootstrap, OnModuleDestroy {
  private wss?: WebSocketServer;
  private httpServer?: Server;
  private upgradeHandler?: (req: IncomingMessage, socket: Duplex, head: Buffer) => void;

  constructor(
    @Inject(HttpAdapterHost) private readonly httpAdapterHost: HttpAdapterHost,
    @Inject(CanvasAuthHelper) private readonly canvasAuth: CanvasAuthHelper,
    @Inject(CanvasWorkspaceManager) private readonly workspaceManager: CanvasWorkspaceManager,
    @Inject(Logger) private readonly logger: Logger,
  ) {}

  configure(consumer: MiddlewareConsumer): void {
    // 必须在 NestModule.configure 中挂载，才能在 NestJS 控制器与全局 404 处理器之前拦截画布路由。
    consumer
      .apply((req: Request, res: Response, next: NextFunction) => {
        const pathname = (req.originalUrl ?? req.url ?? req.path).split('?')[0] ?? req.path;
        if (!isCanvasRequestPath(pathname)) {
          next();
          return;
        }
        void (async () => {
          const authResult = await this.canvasAuth.resolveFromRequest(req);
          if (!authResult.ok) {
            res.status(authResult.status).json({
              code: authResult.code,
              detail: authResult.detail,
            });
            return;
          }
          const workspace = await this.workspaceManager.get(authResult.user.id);
          const originalReqUrl = req.url;
          const originalBaseUrl = req.baseUrl;
          // Express 5/NestJS forRoutes('{*path}') 会修改 req.url，恢复完整路径以匹配画布子路由。
          req.url = req.originalUrl ?? req.url;
          req.baseUrl = '';
          workspace.router(req, res, (err?: unknown) => {
            req.url = originalReqUrl;
            req.baseUrl = originalBaseUrl;
            next(err);
          });
        })().catch((error) => {
          this.logger.error(
            { err: error, path: pathname },
            '处理无限画布请求失败',
            CanvasModule.name,
          );
          if (!res.headersSent) {
            res.status(500).json({ ok: false, error: { code: 'CANVAS_INTERNAL_ERROR' } });
          }
        });
      })
      .forRoutes('{*path}');
  }

  onApplicationBootstrap(): void {
    const adapter = this.httpAdapterHost.httpAdapter;
    if (!adapter) return;
    const server = adapter.getHttpServer() as Server;

    // 挂载 /events 与 /api/storage/events WebSocket，握手时使用同一份 Cookie 登录态鉴权。
    this.wss = new WebSocketServer({ noServer: true });
    this.httpServer = server;
    this.upgradeHandler = (req: IncomingMessage, socket: Duplex, head: Buffer) => {
      if (!req.url) return;
      let parsed: URL;
      try {
        parsed = new URL(req.url, 'http://127.0.0.1');
      } catch {
        return;
      }
      if (!CANVAS_WS_PATHS.has(parsed.pathname)) return;
      void (async () => {
        const authResult = await this.canvasAuth.resolveFromCookieHeader(req.headers.cookie);
        if (!authResult.ok) {
          socket.write(
            `HTTP/1.1 ${authResult.status} Unauthorized\r\nConnection: close\r\n\r\n`,
          );
          socket.destroy();
          return;
        }
        const workspace = await this.workspaceManager.get(authResult.user.id);
        if (!this.wss) {
          socket.destroy();
          return;
        }
        this.wss.handleUpgrade(req, socket, head, (client) => {
          if (parsed.pathname === '/api/storage/events') {
            watchStorage(client, workspace.storage);
            return;
          }
          const clientId = parsed.searchParams.get('clientId');
          if (!clientId) {
            client.close(1008, 'MISSING_CLIENT_ID');
            return;
          }
          workspace.session.openEvents(clientId, client);
        });
      })().catch((error) => {
        this.logger.error({ err: error, url: req.url }, '画布 WebSocket 鉴权失败', CanvasModule.name);
        socket.destroy();
      });
    };
    server.on('upgrade', this.upgradeHandler);
    this.logger.log(
      `无限画布模块已挂载 | 工作区根目录=${this.workspaceManager.rootDirectory}`,
      CanvasModule.name,
    );
  }

  onModuleDestroy(): void {
    if (this.httpServer && this.upgradeHandler) {
      this.httpServer.off('upgrade', this.upgradeHandler);
    }
    if (this.wss) {
      for (const client of this.wss.clients) {
        client.terminate();
      }
      this.wss.close();
    }
  }
}
