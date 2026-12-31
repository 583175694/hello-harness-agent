import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Inject,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import {
  createProjectSchema,
  projectMessageSchema,
  projectTextSchema,
  updateProjectSchema,
  createSessionRequestSchema,
} from '@harness/agent-protocol';
import type { ZodType } from 'zod';
import { CurrentUser } from '../auth/current-user.decorator';
import type { RequestUser } from '../auth/auth.types';
import { MAX_FILE_BYTES } from '../files/file-processing.service';
import { ProjectsService } from './projects.service';
import { ProjectFilesService } from './project-files.service';
function parse<T>(schema: ZodType<T>, body: unknown) {
  const r = schema.safeParse(body);
  if (!r.success)
    throw new BadRequestException({
      code: 'INVALID_REQUEST',
      detail: '请检查项目名称、指令长度或请求参数。',
    });
  return r.data;
}
@Controller('api/agent/projects')
export class ProjectsController {
  constructor(
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(ProjectFilesService) private readonly files: ProjectFilesService,
  ) {}
  @Get() list(
    @CurrentUser() u: RequestUser,
    @Query('archived') archived?: string,
    @Query('before') before?: string,
  ) {
    return this.projects.list(u.id, archived === 'true', before);
  }
  @Post() create(@CurrentUser() u: RequestUser, @Body() body: unknown) {
    return this.projects.create(u.id, parse(createProjectSchema, body));
  }
  @Get(':id') get(@CurrentUser() u: RequestUser, @Param('id') id: string) {
    return this.projects.get(u.id, id);
  }
  @Patch(':id') update(
    @CurrentUser() u: RequestUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.projects.update(u.id, id, parse(updateProjectSchema, body));
  }
  @Get(':id/sessions') sessions(
    @CurrentUser() u: RequestUser,
    @Param('id') id: string,
    @Query('before') before?: string,
  ) {
    return this.projects.sessions(u.id, id, before);
  }
  @Get(':id/sessions/:sid/context') context(
    @CurrentUser() u: RequestUser,
    @Param('id') id: string,
    @Param('sid') sid: string,
  ) {
    return this.projects.context(u.id, id, sid);
  }
  @Post(':id/sessions') createSession(
    @CurrentUser() u: RequestUser,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.projects.createSession(u.id, id, parse(createSessionRequestSchema, body).title);
  }
  @Get(':id/files') listFiles(@CurrentUser() u: RequestUser, @Param('id') id: string) {
    return this.files.list(u.id, id);
  }
  @Post(':id/files/from-text')
  fromText(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() body: unknown) {
    return this.files.saveMarkdown(u.id, id, parse(projectTextSchema, body));
  }
  @Post(':id/files/from-message')
  fromMessage(@CurrentUser() u: RequestUser, @Param('id') id: string, @Body() body: unknown) {
    return this.files.saveMarkdown(u.id, id, parse(projectMessageSchema, body));
  }
  @Post(':id/files')
  @UseInterceptors(FileInterceptor('file', { limits: { files: 1, fileSize: MAX_FILE_BYTES } }))
  upload(
    @CurrentUser() u: RequestUser,
    @Param('id') id: string,
    @Body('onDuplicate') mode?: string,
    @UploadedFile() file?: { buffer: Buffer; mimetype: string; originalname: string },
  ) {
    if (!file || (mode !== undefined && mode !== 'reject' && mode !== 'allow'))
      throw new BadRequestException();
    return this.files.upload(u.id, id, file, mode === 'reject');
  }
  @Get(':id/files/:fid') file(
    @CurrentUser() u: RequestUser,
    @Param('id') id: string,
    @Param('fid') fid: string,
  ) {
    return this.files.get(u.id, id, fid);
  }
  @Post(':id/files/:fid/retry') retry(
    @CurrentUser() u: RequestUser,
    @Param('id') id: string,
    @Param('fid') fid: string,
  ) {
    return this.files.retry(u.id, id, fid);
  }
  @Delete(':id/files/:fid') @HttpCode(202) remove(
    @CurrentUser() u: RequestUser,
    @Param('id') id: string,
    @Param('fid') fid: string,
  ) {
    return this.files.remove(u.id, id, fid);
  }
  @Get(':id/files/:fid/content/:variant') async content(
    @CurrentUser() u: RequestUser,
    @Param('id') id: string,
    @Param('fid') fid: string,
    @Param('variant') variant: string,
    @Res() res: Response,
  ) {
    const result = await this.files.content(u.id, id, fid, variant);
    res.set({
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Type': result.type,
    });
    if (variant === 'original') res.attachment(result.name).type('application/octet-stream');
    return res.send(result.content);
  }
}
