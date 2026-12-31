import { Module } from '@nestjs/common';

import { BootstrapConfigModule } from './bootstrap/config.module';
import { LoggingModule } from './bootstrap/logging.module';
import { TracingModule } from './tracing/tracing.module';
import { ChatModule } from './chat/chat.module';
import { DatabaseModule } from './database/database.module';
import { HealthController } from './health/health.controller';
import { HealthService } from './health/health.service';
import { SessionsModule } from './sessions/sessions.module';
import { ToolsModule } from './tools/tools.module';
import { RunsModule } from './runs/runs.module';
import { ModelModule } from './model/model.module';
import { FilesModule } from './files/files.module';
import { ArtifactsModule } from './artifacts/artifacts.module';
import { McpModule } from './mcp/mcp.module';
import { ExtensionsModule } from './extensions/extensions.module';
import { AuthModule } from './auth/auth.module';
import { SkillsModule } from './skills/skills.module';
import { MemoryModule } from './memory/memory.module';
import { UsageModule } from './usage/usage.module';
import { ImageSearchModule } from './image-search/image-search.module';
import { CanvasModule } from './canvas/canvas.module';

@Module({
  imports: [
    BootstrapConfigModule,
    LoggingModule,
    TracingModule,
    DatabaseModule,
    UsageModule,
    AuthModule,
    SkillsModule,
    MemoryModule,
    ImageSearchModule,
    ToolsModule,
    ChatModule,
    RunsModule,
    ModelModule,
    SessionsModule,
    FilesModule,
    ArtifactsModule,
    McpModule,
    ExtensionsModule,
    CanvasModule,
  ],
  controllers: [HealthController],
  providers: [HealthService],
})
export class AppModule {}
