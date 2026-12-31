import {FileStorageModule} from '../file-storage/file-storage.module';
import { Module } from '@nestjs/common';

import { SearchModule } from '../search/search.module';
import { ImageSearchModule } from '../image-search/image-search.module';
import { WebFetchModule } from '../web-fetch/web-fetch.module';
import { FilesModule } from '../files/files.module';
import { ArtifactsModule } from '../artifacts/artifacts.module';
import { SandboxModule } from '../sandbox/sandbox.module';
import { McpModule } from '../mcp/mcp.module';
import { AGENT_TOOL_CLASSES, AGENT_TOOLS_PROVIDER } from './tool-catalog';
import { ToolRegistryService } from './tool-registry.service';
import { SkillsModule } from '../skills/skills.module';
import { MemoryModule } from '../memory/memory.module';
import { CanvasModule } from '../canvas/canvas.module';
import { ToolExposureModule } from './tool-exposure/tool-exposure.module';

@Module({
  imports: [ FileStorageModule,
    ToolExposureModule,
    SearchModule,
    ImageSearchModule,
    WebFetchModule,
    FilesModule,
    ArtifactsModule,
    SandboxModule,
    McpModule,
    SkillsModule,
    MemoryModule,
    CanvasModule,
  ],
  providers: [...AGENT_TOOL_CLASSES, AGENT_TOOLS_PROVIDER, ToolRegistryService],
  exports: [ToolRegistryService, ToolExposureModule],
})
export class ToolsModule {}
