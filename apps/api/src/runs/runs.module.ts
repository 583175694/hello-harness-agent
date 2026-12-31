import { ProjectsModule } from '../projects/projects.module';
import { Module } from '@nestjs/common';
import { RunStorageModule } from '../run-storage/run-storage.module';
import { SandboxModule } from '../sandbox/sandbox.module';
import { McpModule } from '../mcp/mcp.module';
import { ChatModule } from '../chat/chat.module';
import { ModelModule } from '../model/model.module';
import { FilesModule } from '../files/files.module';
import { SessionTitleService } from '../sessions/session-title.service';
import { ActiveRunRegistry } from './active-run.registry';
import { RunCommandService } from './run-command.service';
import { RunEventHub } from './run-event-hub';
import { RunExecutor } from './run.executor';
import { RunRepository } from './run.repository';
import { RunsController } from './runs.controller';
import { RuntimeLifecycleRegistry } from '../agent-runtime/runtime-lifecycle';
import { PendingUserInputService } from './pending-user-input.service';
import { RunToolOutputService } from './run-tool-output.service';
import { SkillsModule } from '../skills/skills.module';
import { ToolsModule } from '../tools/tools.module';
import { CanvasModule } from '../canvas/canvas.module';

@Module({
  imports: [
    ProjectsModule,
    RunStorageModule,
    SandboxModule,
    McpModule,
    ToolsModule,
    ChatModule,
    ModelModule,
    FilesModule,
    SkillsModule,
    CanvasModule,
  ],
  controllers: [RunsController],
  providers: [
    ActiveRunRegistry,
    RunEventHub,
    RunRepository,
    RunExecutor,
    RunCommandService,
    RunToolOutputService,
    SessionTitleService,
    RuntimeLifecycleRegistry,
    PendingUserInputService,
  ],
  exports: [RunCommandService, RunRepository, ActiveRunRegistry, PendingUserInputService],
})
export class RunsModule {}
