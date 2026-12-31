import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  Param,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import {
  createArtifactShareRequestSchema,
  restoreArtifactRequestSchema,
} from '@harness/agent-protocol';
import { CurrentUser } from '../auth/current-user.decorator';
import type { RequestUser } from '../auth/auth.types';
import { applyArtifactHtmlPreviewHeaders } from '../files/artifact-html-preview.constants';
import { ArtifactsService } from './artifacts.service';

@Controller('api/agent/artifacts')
export class ArtifactsController {
  constructor(@Inject(ArtifactsService) private readonly artifacts: ArtifactsService) {}

  @Get('reports/:reportId')
  getReport(@CurrentUser() user: RequestUser, @Param('reportId') reportId: string) {
    return this.artifacts.getReport(user.id, reportId);
  }

  @Delete('reports/:reportId')
  deleteReport(@CurrentUser() user: RequestUser, @Param('reportId') reportId: string) {
    return this.artifacts.deleteReport(user.id, reportId);
  }

  @Get('series/:seriesId')
  getSeries(@CurrentUser() user: RequestUser, @Param('seriesId') seriesId: string) {
    return this.artifacts.getSeries(user.id, seriesId);
  }

  @Post(':artifactId/restore')
  restore(
    @CurrentUser() user: RequestUser,
    @Param('artifactId') artifactId: string,
    @Body() body: unknown,
  ) {
    const parsed = restoreArtifactRequestSchema.safeParse(body);
    if (!parsed.success)
      throw new BadRequestException({
        code: 'INVALID_ARTIFACT_RESTORE_REQUEST',
        detail: '恢复请求不合法。',
      });
    return this.artifacts.restore(
      user.id,
      artifactId,
      parsed.data.expectedCurrentArtifactId,
      parsed.data.idempotencyKey,
    );
  }

  @Get('sessions/:sessionId/bundle')
  async downloadSessionBundle(
    @CurrentUser() user: RequestUser,
    @Param('sessionId') sessionId: string,
    @Res() response: Response,
    @Query('runId') runId?: string,
    @Query('artifactId') artifactId?: string | string[],
  ) {
    const ids = Array.isArray(artifactId) ? artifactId : [artifactId];
    let selection: { runId: string; ids: string[] } | undefined;
    if (runId !== undefined || artifactId !== undefined) {
      if (
        typeof runId !== 'string' ||
        !runId.trim() ||
        !ids.length ||
        !ids.every((id): id is string => typeof id === 'string' && !!id.trim())
      ) {
        throw new BadRequestException('请指定本轮要下载的文件。');
      }
      selection = { runId, ids: [...new Set(ids)] };
    }
    const result = await this.artifacts.downloadSessionBundle(user.id, sessionId, selection);
    response.type(result.mediaType);
    response.attachment(result.fileName);
    return response.send(result.content);
  }

  @Get(':artifactId/report')
  getReportForArtifact(@CurrentUser() user: RequestUser, @Param('artifactId') artifactId: string) {
    return this.artifacts.getReportForArtifact(user.id, artifactId);
  }

  @Get(':artifactId')
  get(@CurrentUser() user: RequestUser, @Param('artifactId') artifactId: string) {
    return this.artifacts.get(user.id, artifactId);
  }

  @Get(':artifactId/preview')
  async preview(
    @CurrentUser() user: RequestUser,
    @Param('artifactId') artifactId: string,
    @Res() response: Response,
  ) {
    const result = await this.artifacts.preview(user.id, artifactId);
    if ('binaryPreview' in result && result.binaryPreview) {
      response.type(result.contentType ?? 'application/octet-stream');
      response.set('Cache-Control', 'private, no-store');
      return response.send(result.content);
    }
    if ('htmlPreview' in result && result.htmlPreview) {
      applyArtifactHtmlPreviewHeaders(response, result.fileName);
    }
    response.type(result.contentType);
    return response.send(result.content);
  }

  @Get(':artifactId/download')
  async download(
    @CurrentUser() user: RequestUser,
    @Param('artifactId') artifactId: string,
    @Res() response: Response,
  ) {
    const result = await this.artifacts.download(user.id, artifactId);
    response.type(result.mediaType);
    response.attachment(result.fileName);
    return response.send(result.content);
  }

  @Post(':artifactId/export-pptx')
  async exportPptx(
    @CurrentUser() user: RequestUser,
    @Param('artifactId') artifactId: string,
    @Res() response: Response,
  ) {
    const result = await this.artifacts.exportPptxFromHtml(artifactId, user.id);
    response.type(result.mediaType);
    response.attachment(result.fileName);
    return response.send(result.content);
  }

  @Delete(':artifactId')
  delete(@CurrentUser() user: RequestUser, @Param('artifactId') artifactId: string) {
    return this.artifacts.delete(user.id, artifactId);
  }

  @Get(':artifactId/share')
  getShare(@CurrentUser() user: RequestUser, @Param('artifactId') artifactId: string) {
    return this.artifacts.getShare(user.id, artifactId);
  }

  @Post(':artifactId/share')
  createShare(
    @CurrentUser() user: RequestUser,
    @Param('artifactId') artifactId: string,
    @Body() body: unknown,
  ) {
    const parsed = createArtifactShareRequestSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new BadRequestException({
        code: 'INVALID_ARTIFACT_SHARE_REQUEST',
        detail: '分享设置不合法。',
      });
    }
    return this.artifacts.upsertShare(user.id, artifactId, parsed.data);
  }

  @Delete(':artifactId/share')
  revokeShare(@CurrentUser() user: RequestUser, @Param('artifactId') artifactId: string) {
    return this.artifacts.revokeShare(user.id, artifactId);
  }
}
