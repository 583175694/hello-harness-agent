import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { Logger } from 'nestjs-pino';

import { AppModule } from './app.module';
import { ENV_KEYS } from './bootstrap/env.constants';
import { configureHttpBodyParsing } from './bootstrap/http-body';
import { HttpExceptionFilter } from './shared/http-exception.filter';

// 创建 API 应用，配置全局中间件并启动服务。
async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule, {
    bufferLogs: true,
    autoFlushLogs: false,
    bodyParser: false,
  });
  const config = app.get(ConfigService);
  const logger = app.get(Logger);

  app.useLogger(logger);
  process.on('unhandledRejection', (reason) => {
    logger.error(
      { err: reason instanceof Error ? reason : String(reason) },
      '捕获未处理 Promise 异常（unhandledRejection）',
      'Bootstrap',
    );
  });
  process.on('uncaughtExceptionMonitor', (error, origin) => {
    logger.error({ err: error, origin }, '捕获未处理异常（uncaughtException）', 'Bootstrap');
  });
  configureHttpBodyParsing(app);
  app.useGlobalFilters(new HttpExceptionFilter());
  app.enableCors({
    origin: config.getOrThrow<string>(ENV_KEYS.webOrigin),
    credentials: true,
  });
  app.enableShutdownHooks();

  const host = config.getOrThrow<string>(ENV_KEYS.apiHost);
  const port = config.getOrThrow<number>(ENV_KEYS.apiPort);
  await app.listen(port, host);
  logger.log(`API 服务已启动 | 地址=http://${host}:${port}`, 'Bootstrap');
}

void bootstrap();
