import type { INestApplication } from '@nestjs/common';
import cookieParser from 'cookie-parser';
import { json, urlencoded, type NextFunction, type Request, type Response } from 'express';

// 128K token 上下文的 UTF-8 JSON 请求可能明显超过 Express 默认的 100KB。
export const API_REQUEST_BODY_LIMIT = '1mb';

// 这些路径由无限画布模块按自身规则（30mb JSON / 大payload / 二进制流）解析。
const CANVAS_BODY_PATH_PREFIXES = [
  '/api/storage',
  '/api/storage-inspection',
  '/api/archive',
  '/api/assets',
  '/api/models',
  '/api/channels',
  '/canvas/state',
  '/canvas/activate',
  '/canvas/result',
] as const;

export function isCanvasRequestPath(path: string): boolean {
  return CANVAS_BODY_PATH_PREFIXES.some(
    (prefix) => path === prefix || path.startsWith(`${prefix}/`),
  );
}

export function configureHttpBodyParsing(app: INestApplication): void {
  const jsonParser = json({ limit: API_REQUEST_BODY_LIMIT });
  const urlencodedParser = urlencoded({ extended: true, limit: API_REQUEST_BODY_LIMIT });
  app.use(cookieParser());
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (isCanvasRequestPath(req.path)) {
      next();
      return;
    }
    jsonParser(req, res, (err) => {
      if (err) {
        next(err);
        return;
      }
      urlencodedParser(req, res, next);
    });
  });
}
