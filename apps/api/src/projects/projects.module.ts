import {ProjectLifecycleController} from './project-lifecycle.controller';
import {ProjectLifecycleService} from './project-lifecycle.service';
import {ProjectAssetsService} from './project-assets.service';
import {SandboxModule} from '../sandbox/sandbox.module';
import {RunStorageModule} from '../run-storage/run-storage.module';
import { Module } from '@nestjs/common';
import { FilesModule } from '../files/files.module';
import { FileStorageModule } from '../file-storage/file-storage.module';
import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';
import { ProjectsRepository } from './projects.repository';
import { ProjectFilesService } from './project-files.service';
@Module({
  imports: [SandboxModule,RunStorageModule,FilesModule, FileStorageModule],
  providers: [ProjectLifecycleService,ProjectAssetsService,ProjectsService, ProjectsRepository, ProjectFilesService],
  controllers: [ProjectLifecycleController,ProjectsController],
  exports: [ProjectsRepository],
})
export class ProjectsModule {}
