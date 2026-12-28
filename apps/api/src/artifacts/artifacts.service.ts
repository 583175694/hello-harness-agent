import {removingSource} from '../projects/source-removal';
/* eslint-disable @typescript-eslint/no-explicit-any */
import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type {
  ArtifactRef,
  ArtifactSeriesRef,
  ArtifactShareExpiryPreset,
  ArtifactShareState,
  CreateArtifactShareRequest,
  CreateFileInput,
  CreateFileResult,
  CreateReportInput,
  CreateReportResult,
  PublicArtifactShareMeta,
  ReportRef,
  RestoreArtifactResult,
} from '@harness/agent-protocol';
import { AGENT_ERROR_CODES } from '@harness/agent-protocol';
import { buildZipBuffer } from './zip-builder';
import { PrismaService } from '../database/prisma.service';
import { FileStorage } from '../file-storage/file-storage';
import { FilesService } from '../files/files.service';
import { describeLogError } from '../shared/logging.utils';
import {
  ARTIFACTS_PPT_EXPORT_OPTIONS,
  loadDefaultHtmlFileExporter,
  loadDefaultPptxExporter,
  resolveUnpackScriptPath,
  type ArtifactsPptExportOptions,
} from './html-to-pptx';

@Injectable()
export class ArtifactsService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(FilesService) private readonly files: FilesService,
    @Inject(FileStorage) private readonly storage: FileStorage,
    @Optional()
    @Inject(ARTIFACTS_PPT_EXPORT_OPTIONS)
    private readonly pptExportOptions?: ArtifactsPptExportOptions,
  ) {}

  private async userIdForSession(sessionId: string): Promise<string> {
    const session = await this.prisma.session.findUnique({
      where: { id: sessionId },
      select: { userId: true },
    });
    if (!session)
      throw new NotFoundException({ code: AGENT_ERROR_CODES.sessionNotFound, detail: '会话不存在。' });
    return session.userId;
  }

  async importFromSandbox(input: {
    sessionId: string;
    runId: string;
    toolCallId: string;
    fileName: string;
    data: Uint8Array;
  }) {
    const ownerUserId = await this.userIdForSession(input.sessionId);
    const existing = await this.prisma.artifact.findFirst({
      where: {
        runId: input.runId,
        toolCallId: input.toolCallId,
        sessionId: input.sessionId,
        userId: ownerUserId,
      },
      include: { file: true, series: true },
    });
    if (existing) {
      if (existing.status !== 'ready' || existing.file.status !== 'ready')
        throw new BadRequestException({
          code: existing.errorCode ?? AGENT_ERROR_CODES.sandboxCollectFailed,
          detail: '该生成调用未成功完成，不会重复导入文件。',
        });
      return {
        artifact: this.toRef(existing),
        file: this.files.toPublicRef(existing.file, false, { artifactId: existing.id }),
      };
    }
    const file = await this.files.importGeneratedBytes({
      sessionId: input.sessionId,
      fileName: input.fileName,
      data: input.data,
    });
    const artifactId = crypto.randomUUID();
    const seriesId = crypto.randomUUID();
    const artifact = await this.prisma.$transaction(async (tx) => {
      await tx.artifactSeries.create({
        data: {
          id: seriesId,
          userId: ownerUserId,
          sessionId: input.sessionId,
          logicalName: input.fileName,
        },
      });
      await tx.artifact.create({
        data: {
          id: artifactId,
          fileId: file.fileId,
          userId: ownerUserId,
          sessionId: input.sessionId,
          runId: input.runId,
          toolCallId: input.toolCallId,
          seriesId,
          versionNumber: 1,
          operation: 'create',
          status: 'ready',
        },
      });
      await tx.artifactSeries.update({
        where: { id: seriesId },
        data: { currentArtifactId: artifactId },
      });
      return tx.artifact.findUniqueOrThrow({
        where: { id: artifactId },
        include: { file: true, series: true },
      });
    });
    return {
      artifact: this.toRef(artifact),
      file: this.files.toPublicRef(artifact.file, false, { artifactId: artifact.id }),
    };
  }

  async create(input: CreateFileInput & {
    sessionId: string;
    runId: string;
    toolCallId: string;
    signal?: AbortSignal;
  }): Promise<CreateFileResult> {
    const ownerUserId = await this.userIdForSession(input.sessionId);
    const existingReplay = await this.prisma.artifact.findFirst({
      where: {
        runId: input.runId,
        toolCallId: input.toolCallId,
        sessionId: input.sessionId,
        userId: ownerUserId,
      },
      include: { file: true, series: true },
    });
    if (existingReplay) {
      if (existingReplay.status === 'deleted') throw this.deleted();
      if (existingReplay.status !== 'ready' || existingReplay.file.status !== 'ready')
        throw new BadRequestException({
          code: existingReplay.errorCode ?? AGENT_ERROR_CODES.artifactStorageFailed,
          detail: '该生成调用未成功完成，不会重复创建文件。',
        });
      return {
        artifact: this.toRef(existingReplay),
        file: this.files.toPublicRef(existingReplay.file, false, { artifactId: existingReplay.id }),
      };
    }
    const run = await this.prisma.agentRun.findFirst({
      where: {
        id: input.runId,
        sessionId: input.sessionId,
        session: { userId: ownerUserId },
      },
      select: { id: true, metadata: true },
    });
    if (!run)
      throw new NotFoundException({
        code: AGENT_ERROR_CODES.runNotFound,
        detail: '运行不存在或不属于当前会话。',
      });

    const versionContext = this.versionContext(run.metadata);
    const file = await this.files.createGenerated({
      sessionId: input.sessionId,
      fileName: input.fileName,
      ...(input.content !== undefined ? { content: input.content } : {}),
      ...(input.contentMode !== undefined ? { contentMode: input.contentMode } : {}),
      ...(input.sheets !== undefined ? { sheets: input.sheets } : {}),
      signal: input.signal,
    });
    try {
      if (input.signal?.aborted)
        throw new DOMException('The operation was aborted.', 'AbortError');
      const artifact = await this.prisma.$transaction(async (tx) => {
        const artifactId = crypto.randomUUID();
        const implicitTarget =
          !versionContext && typeof tx.artifact.findFirst === 'function'
            ? await this.findImplicitRevisionTarget(tx, {
                userId: ownerUserId,
                sessionId: input.sessionId,
                runId: input.runId,
                fileName: input.fileName,
                reviseFileId: input.reviseFileId,
              })
            : null;
        if (!versionContext && !implicitTarget) {
          const seriesId = crypto.randomUUID();
          await tx.artifactSeries.create({
            data: {
              id: seriesId,
              userId: ownerUserId,
              sessionId: input.sessionId,
              logicalName: input.fileName,
            },
          });
          await tx.artifact.create({
            data: {
              id: artifactId,
              fileId: file.fileId,
              userId: ownerUserId,
              sessionId: input.sessionId,
              runId: input.runId,
              toolCallId: input.toolCallId,
              seriesId,
              versionNumber: 1,
              operation: 'create',
              status: 'ready',
            },
          });
          await tx.artifactSeries.update({
            where: { id: seriesId },
            data: { currentArtifactId: artifactId },
          });
        } else if (implicitTarget) {
          const latest = await tx.artifact.findFirst({
            where: { seriesId: implicitTarget.seriesId },
            orderBy: { versionNumber: 'desc' },
            select: { versionNumber: true },
          });
          await tx.artifact.create({
            data: {
              id: artifactId,
              fileId: file.fileId,
              userId: ownerUserId,
              sessionId: input.sessionId,
              runId: input.runId,
              toolCallId: input.toolCallId,
              seriesId: implicitTarget.seriesId,
              versionNumber: (latest?.versionNumber ?? implicitTarget.versionNumber) + 1,
              parentArtifactId: implicitTarget.currentArtifactId ?? implicitTarget.artifactId,
              operation: 'revise',
              status: 'ready',
            },
          });
          await tx.artifactSeries.update({
            where: { id: implicitTarget.seriesId },
            data: { currentArtifactId: artifactId },
          });
        } else {
          const ctx = versionContext!;
          const series = await tx.artifactSeries.findFirst({
            where: {
              id: ctx.seriesId,
              sessionId: input.sessionId,
              userId: ownerUserId,
            },
          });
          const base = await tx.artifact.findFirst({
            where: {
              id: ctx.baseArtifactId,
              seriesId: ctx.seriesId,
              sessionId: input.sessionId,
              userId: ownerUserId,
              status: 'ready',
            },
          });
          if (!series || !base || series.currentArtifactId !== ctx.expectedCurrentArtifactId)
            throw this.versionConflict();
          const latest = await tx.artifact.findFirst({
            where: { seriesId: series.id },
            orderBy: { versionNumber: 'desc' },
            select: { versionNumber: true },
          });
          await tx.artifact.create({
            data: {
              id: artifactId,
              fileId: file.fileId,
              userId: ownerUserId,
              sessionId: input.sessionId,
              runId: input.runId,
              toolCallId: input.toolCallId,
              seriesId: series.id,
              versionNumber: (latest?.versionNumber ?? 0) + 1,
              parentArtifactId: series.currentArtifactId,
              operation: 'revise',
              changeSummary: ctx.changeSummary,
              status: 'ready',
            },
          });
          const advanced = await tx.artifactSeries.updateMany({
            where: {
              id: series.id,
              currentArtifactId: ctx.expectedCurrentArtifactId,
            },
            data: { currentArtifactId: artifactId },
          });
          if (advanced.count !== 1) throw this.versionConflict();
        }
        return tx.artifact.findUniqueOrThrow({
          where: { id: artifactId },
          include: { file: true, series: true },
        });
      });
      return {
        artifact: this.toRef(artifact),
        file: this.files.toPublicRef(artifact.file, false, { artifactId: artifact.id }),
      };
    } catch (error) {
      try {
        await this.files.deleteGeneratedFile(file.fileId);
      } catch {
        // The cleanup task is handled by FilesService when the object delete fails.
      }
      if (this.isUniqueConflict(error)) {
        const replay = await this.prisma.artifact.findFirst({
          where: { runId: input.runId, toolCallId: input.toolCallId, userId: ownerUserId },
          include: { file: true, series: true },
        });
        if (replay)
          return {
            artifact: this.toRef(replay),
            file: this.files.toPublicRef(replay.file, false, { artifactId: replay.id }),
          };
        if (versionContext) throw this.versionConflict();
      }
      throw error;
    }
  }

  async createReport(input: CreateReportInput & { sessionId: string; runId: string; toolCallId: string }): Promise<CreateReportResult> {
    const ownerUserId = await this.userIdForSession(input.sessionId);
    const run = await this.prisma.agentRun.findFirst({ where: { id: input.runId, sessionId: input.sessionId, session: { userId: ownerUserId } }, select: { id: true } });
    if (!run) throw new NotFoundException({ code: AGENT_ERROR_CODES.runNotFound, detail: '运行不存在或不属于当前会话。' });
    const existingReport = await this.prisma.report.findFirst({ where: { runId: input.runId, sessionId: input.sessionId, userId: ownerUserId, artifact: { toolCallId: input.toolCallId } }, include: { artifact: { include: { file: true, series: true } } } });
    if (existingReport) {
      if (existingReport.status === 'deleted') throw new BadRequestException({ code: AGENT_ERROR_CODES.reportDeleted, detail: '报告已删除。' });
      return { report: this.reportRef(existingReport), artifact: this.toRef(existingReport.artifact), file: this.files.toPublicRef(existingReport.artifact.file, false, { artifactId: existingReport.artifact.id }) };
    }
    const fileIds = [...new Set(input.fileIds ?? [])];
    if (fileIds.length) {
      const count = await this.prisma.file.count({ where: { id: { in: fileIds }, sessionId: input.sessionId, userId: ownerUserId, status: 'ready' } });
      if (count !== fileIds.length) throw new BadRequestException({ code: AGENT_ERROR_CODES.reportValidationFailed, detail: '报告引用了不存在、未就绪或越权的材料文件。' });
    }
    const sourceIds = [...new Set(input.sourceIds ?? [])];
    const created = await this.create({ sessionId: input.sessionId, runId: input.runId, toolCallId: input.toolCallId, fileName: input.fileName, content: input.content });
    try {
      const report = await this.prisma.report.create({ data: { id: crypto.randomUUID(), artifactId: created.artifact.artifactId, runId: input.runId, userId: ownerUserId, sessionId: input.sessionId, title: input.title, summary: input.summary, sourceIds, fileIds, status: 'ready' }, include: { artifact: { include: { file: true, series: true } } } });
      return { report: this.reportRef(report), artifact: created.artifact, file: created.file };
    } catch (error) {
      if (this.isUniqueConflict(error)) {
        const replay = await this.prisma.report.findUnique({ where: { artifactId: created.artifact.artifactId }, include: { artifact: { include: { file: true, series: true } } } });
        if (replay) return { report: this.reportRef(replay), artifact: this.toRef(replay.artifact), file: this.files.toPublicRef(replay.artifact.file, false, { artifactId: replay.artifact.id }) };
      }
      throw error;
    }
  }

  async getReport(userId: string, reportId: string) {
    const report = await this.prisma.report.findFirst({
      where: { id: reportId, userId },
      include: { artifact: { include: { file: true, series: true } } },
    });
    if (!report)
      throw new NotFoundException({
        code: AGENT_ERROR_CODES.reportNotFound,
        detail: '报告不存在。',
      });
    if (report.status === 'deleted')
      throw new BadRequestException({
        code: AGENT_ERROR_CODES.reportDeleted,
        detail: '报告已删除。',
      });
    return {
      report: this.reportRef(report),
      artifact: this.toRef(report.artifact),
      file: this.files.toPublicRef(report.artifact.file, false, { artifactId: report.artifact.id }),
    };
  }

  async getReportForArtifact(userId: string, artifactId: string) {
    const report = await this.prisma.report.findFirst({
      where: { artifactId, userId },
      include: { artifact: { include: { file: true, series: true } } },
    });
    if (!report) throw new NotFoundException({ code: AGENT_ERROR_CODES.reportNotFound, detail: '报告不存在。' });
    if (report.status === 'deleted') throw new BadRequestException({ code: AGENT_ERROR_CODES.reportDeleted, detail: '报告已删除。' });
    return { report: this.reportRef(report), artifact: this.toRef(report.artifact), file: this.files.toPublicRef(report.artifact.file, false, { artifactId: report.artifact.id }) };
  }

  async deleteReport(userId: string, reportId: string) {
    const report = await this.prisma.report.findFirst({ where: { id: reportId, userId } });
    if (!report) throw new NotFoundException({ code: AGENT_ERROR_CODES.reportNotFound, detail: '报告不存在。' });
    if (report.status === 'deleted') throw new BadRequestException({ code: AGENT_ERROR_CODES.reportDeleted, detail: '报告已删除。' });
    await this.delete(userId, report.artifactId);
    await this.prisma.report.update({ where: { id: report.id }, data: { status: 'deleted' } });
    return { deletedReportId: report.id, deletedArtifactId: report.artifactId };
  }

  async get(userId: string, artifactId: string) {
    const artifact = await this.findOwned(userId, artifactId);
    if (artifact.status === 'deleted') throw this.deleted();
    return this.toRef(artifact);
  }

  async getSeries(userId: string, seriesId: string): Promise<ArtifactSeriesRef> {
    const series = await this.prisma.artifactSeries.findFirst({
      where: { id: seriesId, userId },
      include: {
        artifacts: {
          where: { status: 'ready' },
          orderBy: { versionNumber: 'asc' },
          include: { file: true, series: true },
        },
      },
    });
    if (!series)
      throw new NotFoundException({ code: AGENT_ERROR_CODES.artifactNotFound, detail: '产物系列不存在。' });
    return this.seriesRef(series);
  }

  async restore(
    userId: string,
    sourceArtifactId: string,
    expectedCurrentArtifactId: string,
    idempotencyKey: string,
  ): Promise<RestoreArtifactResult> {
    const source = await this.findOwned(userId, sourceArtifactId);
    if (source.status !== 'ready') throw this.deleted();
    const restoreKey = `artifact-restore:${idempotencyKey}`;
    const replay = await this.prisma.agentRun.findFirst({
      where: { sessionId: source.sessionId, idempotencyKey: restoreKey },
      include: { artifacts: { include: { file: true, series: true } } },
    });
    if (replay) {
      const artifact = replay.artifacts[0];
      if (!artifact || artifact.sourceArtifactId !== sourceArtifactId || artifact.seriesId !== source.seriesId)
        throw new ConflictException({ code: AGENT_ERROR_CODES.idempotencyConflict, detail: '相同幂等键已用于不同的恢复请求。' });
      return {
        artifact: this.toRef(artifact),
        file: this.files.toPublicRef(artifact.file, false, { artifactId: artifact.id }),
        series: await this.getSeries(userId, artifact.seriesId),
      };
    }
    if (source.series.currentArtifactId !== expectedCurrentArtifactId)
      throw new ConflictException({ code: AGENT_ERROR_CODES.artifactRestoreConflict, detail: '当前版本已变化，请确认最新版本后重试恢复。' });
    const cloned = await this.files.cloneGeneratedFile(source.fileId);
    try {
      const artifact = await this.prisma.$transaction(async (tx) => {
        const currentSeries = await tx.artifactSeries.findFirst({
          where: { id: source.seriesId, userId },
        });
        if (!currentSeries || currentSeries.currentArtifactId !== expectedCurrentArtifactId)
          throw new ConflictException({ code: AGENT_ERROR_CODES.artifactRestoreConflict, detail: '当前版本已变化，请确认最新版本后重试恢复。' });
        const current = await tx.artifact.findUnique({ where: { id: expectedCurrentArtifactId } });
        if (!current || current.seriesId !== source.seriesId || current.status !== 'ready') throw this.versionConflict();
        const latest = await tx.artifact.findFirst({ where: { seriesId: source.seriesId }, orderBy: { versionNumber: 'desc' }, select: { versionNumber: true } });
        const sourceRun = await tx.agentRun.findUniqueOrThrow({ where: { id: source.runId } });
        const runId = crypto.randomUUID();
        const userMessageId = crypto.randomUUID();
        const assistantMessageId = crypto.randomUUID();
        const artifactId = crypto.randomUUID();
        const now = new Date();
        await tx.agentRun.create({
          data: {
            id: runId,
            sessionId: source.sessionId,
            inputMessageId: userMessageId,
            assistantMessageId,
            status: 'completed',
            idempotencyKey: restoreKey,
            payloadHash: createHash('sha256').update(`${sourceArtifactId}:${expectedCurrentArtifactId}`).digest('hex'),
            provider: sourceRun.provider,
            model: sourceRun.model,
            reasoningEffort: sourceRun.reasoningEffort,
            reasoningFormat: sourceRun.reasoningFormat,
            startedAt: now,
            endedAt: now,
            metadata: { artifactRestore: { sourceArtifactId, expectedCurrentArtifactId } },
          },
        });
        await tx.message.createMany({ data: [
          { id: userMessageId, userId, sessionId: source.sessionId, runId, role: 'user', kind: 'user_message', content: `恢复 ${source.series.logicalName} v${source.versionNumber}` },
          { id: assistantMessageId, userId, sessionId: source.sessionId, runId, role: 'assistant', kind: 'assistant_delivery', content: `已恢复为新版本 v${(latest?.versionNumber ?? 0) + 1}`, metadata: { deliveryStatus: 'completed', runId, blocks: [] } },
        ] });
        await tx.artifact.create({ data: {
          id: artifactId, fileId: cloned.fileId, userId, sessionId: source.sessionId,
          runId, toolCallId: `restore:${idempotencyKey}`, seriesId: source.seriesId,
          versionNumber: (latest?.versionNumber ?? 0) + 1, parentArtifactId: expectedCurrentArtifactId,
          sourceArtifactId, operation: 'restore', changeSummary: `恢复自 v${source.versionNumber}`, status: 'ready',
        } });
        const advanced = await tx.artifactSeries.updateMany({ where: { id: source.seriesId, currentArtifactId: expectedCurrentArtifactId }, data: { currentArtifactId: artifactId } });
        if (advanced.count !== 1) throw new ConflictException({ code: AGENT_ERROR_CODES.artifactRestoreConflict, detail: '当前版本已变化，请确认最新版本后重试恢复。' });
        const created = await tx.artifact.findUniqueOrThrow({ where: { id: artifactId }, include: { file: true, series: true } });
        await tx.message.update({ where: { id: assistantMessageId }, data: { metadata: { deliveryStatus: 'completed', runId, blocks: [{ id: `artifact-${artifactId}`, type: 'artifact', ...this.toRef(created) }] } as Prisma.InputJsonValue } });
        await tx.session.update({ where: { id: source.sessionId }, data: { updatedAt: now } });
        return created;
      });
      return {
        artifact: this.toRef(artifact),
        file: this.files.toPublicRef(artifact.file, false, { artifactId: artifact.id }),
        series: await this.getSeries(userId, artifact.seriesId),
      };
    } catch (error) {
      await this.files.deleteGeneratedFile(cloned.fileId).catch(() => undefined);
      if (this.isUniqueConflict(error)) {
        const existing = await this.prisma.agentRun.findFirst({ where: { sessionId: source.sessionId, idempotencyKey: restoreKey }, include: { artifacts: { include: { file: true, series: true } } } });
        const artifact = existing?.artifacts[0];
        if (artifact)
          return {
            artifact: this.toRef(artifact),
            file: this.files.toPublicRef(artifact.file, false, { artifactId: artifact.id }),
            series: await this.getSeries(userId, artifact.seriesId),
          };
      }
      throw error;
    }
  }

  async preview(userId: string, artifactId: string) {
    const artifact = await this.findOwned(userId, artifactId);
    if (artifact.status === 'deleted') throw this.deleted();
    if (artifact.status !== 'ready') throw new BadRequestException({ code: AGENT_ERROR_CODES.fileNotReady, detail: '产物尚未准备好。' });
    const result = await this.files.preview(userId, artifact.fileId);
    if ('htmlPreview' in result && result.htmlPreview) {
      return {
        content: result.content,
        contentType: result.contentType,
        htmlPreview: true as const,
        fileName: result.fileName ?? artifact.file.fileName,
      };
    }
    if ('binaryPreview' in result && result.binaryPreview) {
      return {
        content: result.content,
        contentType: result.contentType,
        binaryPreview: true as const,
      };
    }
    if ('content' in result) {
      return {
        content: result.content,
        contentType:
          artifact.file.fileKind === 'json'
            ? 'application/json; charset=utf-8'
            : 'text/markdown; charset=utf-8',
      };
    }
    throw new BadRequestException({
      code: AGENT_ERROR_CODES.fileNotReady,
      detail: '预览不可用。',
    });
  }

  async download(userId: string, artifactId: string) {
    const artifact = await this.findOwned(userId, artifactId);
    if (artifact.status === 'deleted') throw this.deleted();
    if (artifact.status !== 'ready' || !artifact.file.originalKey)
      throw new BadRequestException({ code: AGENT_ERROR_CODES.fileNotReady, detail: '产物尚未准备好。' });
    const object = await this.storage.readObject({ sessionId: artifact.sessionId, fileId: artifact.fileId, variant: 'original' });
    return { content: object.content, fileName: artifact.file.fileName, mediaType: artifact.file.mediaType };
  }

  async getShare(userId: string, artifactId: string): Promise<ArtifactShareState> {
    const artifact = await this.findOwned(userId, artifactId);
    if (artifact.status === 'deleted') throw this.deleted();
    if (artifact.file.fileKind !== 'html') {
      throw new BadRequestException({
        code: 'ARTIFACT_SHARE_UNSUPPORTED',
        detail: '仅支持分享 HTML 产物。',
      });
    }
    const now = new Date();
    const active = await this.prisma.artifactShare.findFirst({
      where: {
        artifactId,
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      orderBy: { createdAt: 'desc' },
    });
    return this.toShareState(artifactId, active);
  }

  async upsertShare(
    userId: string,
    artifactId: string,
    input: CreateArtifactShareRequest,
  ): Promise<ArtifactShareState> {
    const artifact = await this.findOwned(userId, artifactId);
    if (artifact.status === 'deleted') throw this.deleted();
    if (artifact.status !== 'ready' || artifact.file.status !== 'ready' || !artifact.file.originalKey) {
      throw new BadRequestException({ code: AGENT_ERROR_CODES.fileNotReady, detail: '产物尚未准备好。' });
    }
    if (artifact.file.fileKind !== 'html') {
      throw new BadRequestException({
        code: 'ARTIFACT_SHARE_UNSUPPORTED',
        detail: '仅支持分享 HTML 产物。',
      });
    }

    const now = new Date();
    const expiresAt = this.resolveShareExpiry(input.expiresIn, now);

    if (!input.rotate) {
      const existing = await this.prisma.artifactShare.findFirst({
        where: {
          artifactId,
          revokedAt: null,
          OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
        },
        orderBy: { createdAt: 'desc' },
      });
      if (existing) {
        const updated = await this.prisma.artifactShare.update({
          where: { id: existing.id },
          data: { expiresAt },
        });
        return this.toShareState(artifactId, updated);
      }
    }

    const created = await this.prisma.$transaction(async (tx) => {
      await tx.artifactShare.updateMany({
        where: { artifactId, revokedAt: null },
        data: { revokedAt: now },
      });
      return tx.artifactShare.create({
        data: {
          id: crypto.randomUUID(),
          artifactId,
          userId,
          token: randomBytes(24).toString('base64url'),
          expiresAt,
        },
      });
    });
    return this.toShareState(artifactId, created);
  }

  async revokeShare(userId: string, artifactId: string): Promise<ArtifactShareState> {
    const artifact = await this.findOwned(userId, artifactId);
    if (artifact.status === 'deleted') throw this.deleted();
    await this.prisma.artifactShare.updateMany({
      where: { artifactId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    return this.toShareState(artifactId, null);
  }

  async getPublicShareMeta(token: string): Promise<PublicArtifactShareMeta> {
    const share = await this.findActivePublicShare(token);
    return {
      token: share.token,
      fileName: share.artifact.file.fileName,
      contentUrl: `/api/public/shares/${encodeURIComponent(share.token)}/content`,
      expiresAt: share.expiresAt ? share.expiresAt.toISOString() : null,
      createdAt: share.createdAt.toISOString(),
    };
  }

  async getPublicShareHtmlContent(token: string) {
    const share = await this.findActivePublicShare(token);
    const object = await this.storage.readObject({
      sessionId: share.artifact.sessionId,
      fileId: share.artifact.fileId,
      variant: 'original',
    });
    return {
      content: object.content,
      fileName: share.artifact.file.fileName,
      contentType: 'text/html; charset=utf-8',
    };
  }

  async downloadSessionBundle(
    userId: string,
    sessionId: string,
    selection?: { runId: string; ids: string[] },
  ) {
    const session = await this.prisma.session.findFirst({
      where: { id: sessionId, userId },
      select: { id: true, title: true },
    });
    if (!session) {
      throw new BadRequestException({ code: AGENT_ERROR_CODES.sessionNotFound, detail: '会话不存在。' });
    }
    const artifacts = await this.prisma.artifact.findMany({
      where: {
        sessionId,
        userId,
        status: 'ready',
        currentFor: { isNot: null },
        ...(selection ? { runId: selection.runId, id: { in: selection.ids } } : {}),
      },
      orderBy: { createdAt: 'asc' },
      include: { file: true },
    });
    const ready = artifacts.filter((item) => item.file.originalKey);
    if (!ready.length || (selection && ready.length !== selection.ids.length)) {
      throw new BadRequestException({
        code: AGENT_ERROR_CODES.fileNotReady,
        detail: selection ? '文件列表已变化，请刷新后重试。' : '当前会话暂无可打包下载的文件。',
      });
    }
    const entries = await Promise.all(
      ready.map(async (item) => {
        const object = await this.storage.readObject({
          sessionId: item.sessionId,
          fileId: item.fileId,
          variant: 'original',
        });
        return {
          name: item.file.fileName,
          content: object.content,
        };
      }),
    );
    const safeTitle = session.title.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'deliverables';
    return {
      content: buildZipBuffer(entries),
      fileName: `${safeTitle}.zip`,
      mediaType: 'application/zip',
    };
  }

  /**
   * 把会话内已交付的演示 HTML 直接转换为 PPTX 并返回字节。
   * 不重建 deck plan，避免用户已确认的版式发生漂移。
   */
  async exportPptxFromHtml(artifactId: string, userId: string) {
    const artifact = await this.findOwned(userId, artifactId);
    if (artifact.status === 'deleted') throw this.deleted();
    if (artifact.status !== 'ready' || !artifact.file.originalKey)
      throw new BadRequestException({ code: AGENT_ERROR_CODES.fileNotReady, detail: '产物尚未准备好。' });
    if (artifact.file.fileKind !== 'html')
      throw new BadRequestException({
        code: AGENT_ERROR_CODES.generatedFileTypeUnsupported,
        detail: '只有 HTML 演示稿可以转换为 PPTX。',
      });

    const object = await this.storage.readObject({
      sessionId: artifact.sessionId,
      fileId: artifact.fileId,
      variant: 'original',
    });
    const outDir = await mkdtemp(join(tmpdir(), 'harness-artifact-pptx-'));
    const run = this.pptExportOptions?.run ?? (await loadDefaultHtmlFileExporter());
    const exportPptx =
      this.pptExportOptions?.exportPptx ?? (await loadDefaultPptxExporter());
    const built = await run({
      html: object.content,
      fileName: artifact.file.fileName,
      outDir,
      unpackScriptPath: resolveUnpackScriptPath(),
      exportPptx,
    });
    if (!built.ok || built.report.degrade !== 'none' || !built.pptxBuffer) {
      throw new BadRequestException({
        code: built.report.failureCode ?? 'PPTX_EXPORT_DEGRADED',
        detail:
          built.report.failureReason ??
          'HTML 未能通过 PPTX 导出验收，请打开 HTML 后检查字体或版式。',
      });
    }
    return {
      content: built.pptxBuffer,
      fileName: toPptxFileName(artifact.file.fileName),
      mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    };
  }

  async delete(userId: string, artifactId: string): Promise<{ deletedArtifactId: string; deletedFileId: string }> {
    const artifact = await this.findOwned(userId, artifactId);
    if (artifact.status === 'deleted') throw this.deleted();
    if (artifact.file.origin !== 'agent_generated')
      throw new ConflictException({
        code: AGENT_ERROR_CODES.artifactDeleteConflict,
        detail: '只能通过产物入口删除 Agent 生成文件。',
      });
    const versionCount = await this.prisma.artifact.count({ where: { seriesId: artifact.seriesId, status: 'ready' } });
    if (versionCount > 1)
      throw new ConflictException({ code: AGENT_ERROR_CODES.artifactDeleteConflict, detail: '版本历史中的单个版本不能删除。' });
    return removingSource(this.prisma,artifact.sessionId,artifact.fileId,async()=>{
    try {
      await this.storage.deleteFile({ sessionId: artifact.sessionId, fileId: artifact.fileId });
    } catch (error) {
      await this.prisma.fileCleanupTask.upsert({
        where: {
          scopeKind_scopeId_fileId: {
            scopeKind: 'session',
            scopeId: artifact.sessionId,
            fileId: artifact.fileId,
          },
        },
        create: {
          id: crypto.randomUUID(),
          scopeId: artifact.sessionId,
          fileId: artifact.fileId,
          status: 'failed',
          attempts: 1,
          lastError: describeLogError(error).slice(0, 500),
        },
        update: {
          status: 'failed',
          attempts: { increment: 1 },
          lastError: describeLogError(error).slice(0, 500),
        },
      });
      throw new BadRequestException({ code: AGENT_ERROR_CODES.artifactStorageFailed, detail: '产物删除失败，系统将自动重试清理。' });
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.artifactSeries.updateMany({ where: { id: artifact.seriesId, currentArtifactId: artifact.id }, data: { currentArtifactId: null } });
      await tx.artifact.update({
        where: { id: artifact.id },
        data: { status: 'deleted', errorCode: null },
      });
      // 保留最小 tombstone，使 artifactId/fileId 后续读取稳定返回 ARTIFACT_DELETED。
      await tx.file.update({
        where: { id: artifact.fileId },
        data: {
          status: 'rejected',
          errorCode: AGENT_ERROR_CODES.artifactDeleted,
          retryable: false,
          originalKey: null,
          previewKey: null,
          normalizedKey: null,
        },
      });
      const message = await tx.message.findFirst({
        where: { runId: artifact.runId, role: 'assistant', userId },
      });
      if (message) {
        const metadata = this.metadata(message.metadata);
        const blocks = Array.isArray(metadata.blocks)
          ? metadata.blocks.filter(
              (block) =>
                !(
                  typeof block === 'object' &&
                  block !== null &&
                  'type' in block &&
                  'artifactId' in block &&
                  block.type === 'artifact' &&
                  block.artifactId === artifact.id
                ),
            )
          : undefined;
        await tx.message.update({
          where: { id: message.id },
          data: {
            metadata: {
              ...metadata,
              ...(blocks ? { blocks } : {}),
            } as Prisma.InputJsonValue,
          },
        });
      }
    });
    return { deletedArtifactId: artifact.id, deletedFileId: artifact.fileId };
    });
  }

  async findReadyByFileId(
    sessionId: string,
    fileId: string,
  ): Promise<{ artifact: ArtifactRef; file: CreateFileResult['file'] } | null> {
    const ownerUserId = await this.userIdForSession(sessionId);
    const existing = await this.prisma.artifact.findFirst({
      where: {
        sessionId,
        fileId,
        userId: ownerUserId,
        status: 'ready',
        file: { status: 'ready' },
      },
      include: { file: true, series: true },
      orderBy: { createdAt: 'desc' },
    });
    if (!existing) return null;
    return {
      artifact: this.toRef(existing),
      file: this.files.toPublicRef(existing.file, false, { artifactId: existing.id }),
    };
  }

  private async findImplicitRevisionTarget(
    tx: Prisma.TransactionClient,
    input: {
      userId: string;
      sessionId: string;
      runId: string;
      fileName: string;
      reviseFileId?: string;
    },
  ): Promise<{ seriesId: string; artifactId: string; versionNumber: number; currentArtifactId: string | null } | null> {
    if (input.reviseFileId) {
      const target = await tx.artifact.findFirst({
        where: {
          sessionId: input.sessionId,
          fileId: input.reviseFileId,
          userId: input.userId,
          status: 'ready',
        },
        include: { series: true },
        orderBy: { createdAt: 'desc' },
      });
      if (target) {
        return {
          seriesId: target.seriesId,
          artifactId: target.id,
          versionNumber: target.versionNumber,
          currentArtifactId: target.series?.currentArtifactId ?? null,
        };
      }
    }
    const sameRun = await tx.artifact.findFirst({
      where: {
        sessionId: input.sessionId,
        runId: input.runId,
        userId: input.userId,
        status: 'ready',
        file: { fileName: input.fileName },
      },
      include: { series: true },
      orderBy: { versionNumber: 'desc' },
    });
    if (!sameRun) return null;
    return {
      seriesId: sameRun.seriesId,
      artifactId: sameRun.id,
      versionNumber: sameRun.versionNumber,
      currentArtifactId: sameRun.series?.currentArtifactId ?? null,
    };
  }

  private async findOwned(userId: string, id: string) {
    const artifact = await this.prisma.artifact.findFirst({
      where: { id, userId },
      include: { file: true, series: true },
    });
    if (!artifact) throw new NotFoundException({ code: AGENT_ERROR_CODES.artifactNotFound, detail: '产物不存在。' });
    return artifact;
  }

  private toRef(artifact: { id: string; fileId: string; status: string; errorCode: string | null; createdAt: Date; runId: string; seriesId: string; versionNumber: number; parentArtifactId?: string | null; sourceArtifactId?: string | null; operation: string; changeSummary?: string | null; series?: { logicalName: string; currentArtifactId: string | null }; file: { fileName: string; mediaType: string; fileKind: string; size: number; lineCount: number | null; characterCount: number | null } }): ArtifactRef {
    return {
      artifactId: artifact.id,
      fileId: artifact.fileId,
      fileName: artifact.file.fileName,
      mediaType: artifact.file.mediaType,
      fileKind: artifact.file.fileKind as ArtifactRef['fileKind'],
      size: artifact.file.size,
      status: artifact.status as ArtifactRef['status'],
      createdAt: artifact.createdAt.toISOString(),
      seriesId: artifact.seriesId,
      logicalName: artifact.series?.logicalName ?? artifact.file.fileName,
      versionNumber: artifact.versionNumber,
      runId: artifact.runId,
      operation: artifact.operation as ArtifactRef['operation'],
      isCurrent: artifact.series?.currentArtifactId === artifact.id,
      ...(artifact.parentArtifactId ? { parentArtifactId: artifact.parentArtifactId } : {}),
      ...(artifact.sourceArtifactId ? { sourceArtifactId: artifact.sourceArtifactId } : {}),
      ...(artifact.changeSummary ? { changeSummary: artifact.changeSummary } : {}),
      ...(artifact.errorCode ? { errorCode: artifact.errorCode } : {}),
      ...(artifact.file.lineCount != null ? { lineCount: artifact.file.lineCount } : {}),
      ...(artifact.file.characterCount != null ? { characterCount: artifact.file.characterCount } : {}),
    };
  }

  private reportRef(report: any): ReportRef { return { reportId: report.id, artifactId: report.artifactId, runId: report.runId, title: report.title, summary: report.summary, sourceIds: Array.isArray(report.sourceIds) ? report.sourceIds : [], fileIds: Array.isArray(report.fileIds) ? report.fileIds : [], status: report.status, createdAt: report.createdAt.toISOString(), updatedAt: report.updatedAt.toISOString() }; }

  private seriesRef(series: { id: string; sessionId: string; logicalName: string; currentArtifactId: string | null; createdAt: Date; updatedAt: Date; artifacts: Array<Parameters<ArtifactsService['toRef']>[0]> }): ArtifactSeriesRef {
    return { seriesId: series.id, sessionId: series.sessionId, logicalName: series.logicalName, currentArtifactId: series.currentArtifactId, createdAt: series.createdAt.toISOString(), updatedAt: series.updatedAt.toISOString(), versions: series.artifacts.map((artifact) => this.toRef(artifact)) };
  }

  private deleted(): BadRequestException {
    return new BadRequestException({ code: AGENT_ERROR_CODES.artifactDeleted, detail: '产物已删除。' });
  }

  private isUniqueConflict(error: unknown): boolean {
    return typeof error === 'object' && error !== null && 'code' in error && (error as { code?: unknown }).code === 'P2002';
  }

  private metadata(value: Prisma.JsonValue): Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {};
  }

  private versionContext(value: Prisma.JsonValue): { seriesId: string; baseArtifactId: string; expectedCurrentArtifactId: string; changeSummary?: string } | undefined {
    const metadata = this.metadata(value).artifactVersionContext;
    if (typeof metadata !== 'object' || metadata === null || Array.isArray(metadata)) return undefined;
    const valueRecord = metadata as Record<string, unknown>;
    if (typeof valueRecord.seriesId !== 'string' || typeof valueRecord.baseArtifactId !== 'string' || typeof valueRecord.expectedCurrentArtifactId !== 'string') return undefined;
    return {
      seriesId: valueRecord.seriesId,
      baseArtifactId: valueRecord.baseArtifactId,
      expectedCurrentArtifactId: valueRecord.expectedCurrentArtifactId,
      ...(typeof valueRecord.changeSummary === 'string' ? { changeSummary: valueRecord.changeSummary } : {}),
    };
  }

  private versionConflict(): ConflictException {
    return new ConflictException({ code: AGENT_ERROR_CODES.artifactVersionConflict, detail: '产物已产生新版本，请基于最新版本重试。' });
  }

  private resolveShareExpiry(preset: ArtifactShareExpiryPreset, now: Date): Date | null {
    if (preset === '7d') return new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    if (preset === '30d') return new Date(now.getTime() + 30 * 24 * 60 * 60 * 1000);
    return null;
  }

  private toShareState(
    artifactId: string,
    share: { token: string; expiresAt: Date | null; createdAt: Date } | null,
  ): ArtifactShareState {
    if (!share) {
      return {
        enabled: false,
        artifactId,
        token: null,
        sharePath: null,
        expiresAt: null,
        createdAt: null,
      };
    }
    return {
      enabled: true,
      artifactId,
      token: share.token,
      sharePath: `/s/${share.token}`,
      expiresAt: share.expiresAt ? share.expiresAt.toISOString() : null,
      createdAt: share.createdAt.toISOString(),
    };
  }

  private async findActivePublicShare(token: string) {
    const now = new Date();
    const share = await this.prisma.artifactShare.findFirst({
      where: {
        token,
        artifact:{session:{OR:[{projectId:null},{project:{deletingAt:null}}]}},
        revokedAt: null,
        OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
      },
      include: {
        artifact: {
          include: {
            file: true,
          },
        },
      },
    });
    if (
      !share ||
      share.artifact.status !== 'ready' ||
      share.artifact.file.status !== 'ready' ||
      share.artifact.file.fileKind !== 'html' ||
      !share.artifact.file.originalKey
    ) {
      throw new NotFoundException({
        code: 'ARTIFACT_SHARE_NOT_FOUND',
        detail: '该分享链接不存在或已失效。',
      });
    }
    return share;
  }
}

function toPptxFileName(fileName: string): string {
  return /\.html?$/iu.test(fileName)
    ? fileName.replace(/\.html?$/iu, '.pptx')
    : `${fileName}.pptx`;
}
