import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { AUTH_ERROR_CODES } from '@harness/agent-protocol';
import { ENV_KEYS } from '../bootstrap/env.constants';
import { LOCAL_USER_ID } from '../database/local-user.bootstrap';
import { AuthService } from '../auth/auth.service';
import type { RequestUser } from '../auth/auth.types';

export type CanvasAuthResult =
  | { ok: true; user: RequestUser }
  | { ok: false; status: 401 | 403; code: string; detail: string };

function parseCookieHeader(cookieHeader: string | undefined, name: string): string | undefined {
  if (!cookieHeader) return undefined;
  for (const segment of cookieHeader.split(';')) {
    const eqIndex = segment.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = segment.slice(0, eqIndex).trim();
    if (key !== name) continue;
    const rawValue = segment.slice(eqIndex + 1).trim();
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return rawValue;
    }
  }
  return undefined;
}

/**
 * 复用 AuthGuard 同等规则校验无限画布 HTTP 请求与 WebSocket 握手，确保每名用户只能访问自己的工作区。
 */
@Injectable()
export class CanvasAuthHelper {
  constructor(
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(AuthService) private readonly auth: AuthService,
  ) {}

  async resolveFromRequest(req: Request): Promise<CanvasAuthResult> {
    const cookies = (req as Request & { cookies?: Record<string, string | undefined> }).cookies;
    const cookieName = this.auth.getCookieName();
    const token = cookies?.[cookieName] ?? parseCookieHeader(req.headers.cookie, cookieName);
    return this.resolveFromToken(token);
  }

  async resolveFromCookieHeader(cookieHeader: string | undefined): Promise<CanvasAuthResult> {
    const token = parseCookieHeader(cookieHeader, this.auth.getCookieName());
    return this.resolveFromToken(token);
  }

  private async resolveFromToken(token: string | undefined): Promise<CanvasAuthResult> {
    const authMode = this.config.get<string>(ENV_KEYS.authMode) ?? 'local';
    if (authMode === 'local') {
      return { ok: true, user: { id: LOCAL_USER_ID, role: 'user', status: 'active' } };
    }
    if (!token) {
      return { ok: false, status: 401, code: AUTH_ERROR_CODES.authRequired, detail: '请先登录。' };
    }
    const resolved = await this.auth.resolveSessionToken(token);
    if (!resolved) {
      return {
        ok: false,
        status: 401,
        code: AUTH_ERROR_CODES.authRequired,
        detail: '登录已失效，请重新登录。',
      };
    }
    if (resolved.user.status === 'suspended') {
      return {
        ok: false,
        status: 403,
        code: AUTH_ERROR_CODES.authSuspended,
        detail: '账号已被停用。',
      };
    }
    return {
      ok: true,
      user: {
        id: resolved.user.id,
        role: resolved.user.role,
        status: resolved.user.status,
        loginSessionId: resolved.loginSessionId,
      },
    };
  }
}
