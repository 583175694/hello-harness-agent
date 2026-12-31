import { projectNameKey } from '@harness/agent-protocol';
import {
  markdownUpload,
  readReply,
  requestDigest,
  snapshot,
  sourceKind,
  type MarkdownInput,
} from './markdown-source';
import { SandboxManagerService } from '../sandbox/sandbox-manager.service';
import { SandboxJobService } from '../sandbox/sandbox-job.service';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleInit,
  type OnModuleDestroy,
} from '@nestjs/common';
import type { File, Prisma } from '@prisma/client';
import { FileStorage } from '../file-storage/file-storage';
import { FileProcessingService } from '../files/file-processing.service';
import { metadata, ProjectsRepository } from './projects.repository';
import { ProjectsService } from './projects.service';

type Upload = { buffer: Buffer; mimetype: string; originalname: string };
export function view(f: File) {
  const { id, projectId, status, retryable, errorCode } = f;
  return { id, projectId, status, retryable, errorCode, sourceKind: sourceKind(f), ...metadata(f) };
}
@Injectable()
export class ProjectFilesService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private readonly logger = new Logger(ProjectFilesService.name);
  constructor(
    @Inject(SandboxManagerService) private sandbox: SandboxManagerService,
    @Inject(SandboxJobService) private jobs: SandboxJobService,
    @Inject(ProjectsRepository) private readonly repo: ProjectsRepository,
    @Inject(ProjectsService) private readonly projects: ProjectsService,
    @Inject(FileStorage) private readonly storage: FileStorage,
    @Inject(FileProcessingService) private readonly processor: FileProcessingService,
  ) {}
  private get db() {
    return this.repo.db;
  }
  async onModuleInit() {
    await this.recover();
    this.timer = setInterval(() => void this.recover().catch((e) => this.logger.error(e)), 60000);
    this.timer.unref();
  }
  onModuleDestroy() {
    clearInterval(this.timer);
  }
  private async recover() {
    // 新实例启动时不抢占仍在其他实例执行的上传。
    const stale = new Date(Date.now() - 15 * 60000);
    const rows = await this.db.file.findMany({
      where: {
        projectId: { not: null },
        project: { deletingAt: null },
        OR: [
          { status: 'processing', updatedAt: { lt: stale } },
          {
            status: 'ready',
            fileKind: { not: 'image' },
            normalizedKey: null,
            originalKey: { not: null },
          },
        ],
      },
      take: 100,
    });
    for (const f of rows) {
      if (f.copyKey && f.status === 'processing') {
        await this.abortCopy(f);
        continue;
      }
      const projectId = f.projectId!;
      await this.db.$transaction(async (tx) => {
        const live = await tx.$queryRaw<
          { id: string }[]
        >`SELECT id FROM projects WHERE id=${projectId} AND deleting_at IS NULL FOR UPDATE`;
        if (!live.length) return;
        const result = await tx.file.updateMany({
          where: { id: f.id, updatedAt: f.updatedAt, status: f.status },
          data: { status: 'failed', retryable: !!f.originalKey, errorCode: 'FILE_PARSE_TIMEOUT' },
        });
        if (result.count && f.status === 'ready') await this.bump(tx, projectId);
      });
      if (f.status === 'ready')
        await this.retry(f.userId, projectId, f.id).catch((e) => this.logger.warn(e));
    }
    const tasks = await this.db.fileCleanupTask.findMany({
      where: { scopeKind: 'project', status: { not: 'completed' } },
      take: 100,
      orderBy: { updatedAt: 'asc' },
    });
    for (const t of tasks) await this.clean(t.scopeId, t.fileId);
  }
  private async bump(tx: Prisma.TransactionClient, id: string) {
    await tx.project.update({
      where: { id },
      data: { contextVersion: { increment: 1 }, lastActivityAt: new Date() },
    });
  }
  async list(userId: string, projectId: string) {
    await this.projects.get(userId, projectId);
    const files = await this.db.file.findMany({
      where: { userId, projectId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return { files: await this.describe(userId, projectId, files), nextBefore: null };
  }
  private async owned(userId: string, projectId: string, id: string) {
    const file = await this.db.file.findFirst({
      where: { id, userId, projectId, project: { userId, deletingAt: null } },
    });
    if (!file) throw new NotFoundException();
    return file;
  }
  async get(userId: string, projectId: string, id: string) {
    return (await this.describe(userId, projectId, [await this.owned(userId, projectId, id)]))[0]!;
  }
  async content(userId: string, projectId: string, fileId: string, variant: string) {
    const f = await this.owned(userId, projectId, fileId);
    if (f.status !== 'ready' || !['preview', 'original'].includes(variant))
      throw new NotFoundException();
    const preview = variant === 'preview';
    if (preview && !f.previewKey && !f.normalizedKey) throw new NotFoundException();
    const obj = await this.storage.readObject({
      projectId,
      fileId,
      variant: preview ? (f.previewKey ? 'preview' : 'normalized') : 'original',
    });
    return {
      name: f.fileName,
      content: obj.content,
      type: preview
        ? f.previewKey
          ? 'image/webp'
          : 'text/plain; charset=utf-8'
        : 'application/octet-stream',
    };
  }
  private async describe(userId: string, projectId: string, files: File[]) {
    const ids = files.flatMap((f) => (f.sourceSessionId ? [f.sourceSessionId] : []));
    if (!ids.length) return files.map(view);
    const session = {
      userId,
      projectId,
      id: { in: ids },
      moveId: null,
      removingAt: null,
      project: { deletingAt: null },
    };
    const [messages, originals] = await Promise.all([
      this.db.message.findMany({
        where: {
          userId,
          session,
          id: {
            in: files.flatMap((f) => {
              const id = snapshot(f)?.messageId;
              return typeof id === 'string' ? [id] : [];
            }),
          },
        },
        select: { id: true, sessionId: true },
      }),
      this.db.file.findMany({
        where: {
          userId,
          session,
          id: { in: files.flatMap((f) => (f.sourceFileId ? [f.sourceFileId] : [])) },
          status: 'ready',
          removingAt: null,
          OR: [
            { artifact: null },
            {
              artifact: {
                status: 'ready',
                OR: [{ report: null }, { report: { status: 'ready' } }],
              },
            },
          ],
        },
        select: { id: true, sessionId: true },
      }),
    ]);
    return files.map((f) => {
      const sid = f.sourceSessionId;
      if (!sid) return view(f);
      const available =
        sourceKind(f) === 'message'
          ? messages.some((m) => m.sessionId === sid && m.id === snapshot(f)?.messageId)
          : originals.some((o) => o.sessionId === sid && o.id === f.sourceFileId);
      return {
        ...view(f),
        sourceAvailable: available,
        ...(available ? { sourceSessionId: sid } : {}),
      };
    });
  }

  async saveMarkdown(userId: string, projectId: string, input: MarkdownInput) {
    const copyKey = input.idempotencyKey;
    const digest = requestDigest(input);
    const { row, file } = await this.db.$transaction(async (tx) => {
      await this.repo.lock(tx, userId, projectId);
      const old = await tx.file.findUnique({
        where: { projectId_copyKey: { projectId, copyKey } },
      });
      if (old) {
        if (snapshot(old)?.requestDigest !== digest)
          throw new ConflictException('幂等键已用于其他内容。');
        return { row: old };
      }
      const reply = 'messageId' in input;
      const text = reply
        ? await readReply(tx, userId, projectId, input.sessionId, input.messageId)
        : input.text;
      const file = markdownUpload(input.title, text);
      const { size, mediaType, fileKind, sha256 } = await this.processor.validateAndPrepare(file);
      if ((await tx.file.count({ where: { projectId } })) >= 50)
        throw new ConflictException('每个项目最多 50 份资料。');
      const row = await tx.file.create({
        data: {
          id: crypto.randomUUID(),
          userId,
          projectId,
          copyKey,
          fileName: file.originalname,
          size,
          mediaType,
          fileKind,
          sha256,
          processingStartedAt: new Date(),
          sourceSessionId: reply ? input.sessionId : null,
          sourceSnapshot: {
            version: 1,
            requestDigest: digest,
            contentDigest: sha256,
            ...(reply ? { kind: 'message', messageId: input.messageId } : { kind: 'text' }),
          },
        },
      });
      return { row, file };
    });
    if (!file) return this.get(userId, projectId, row.id);
    try {
      const original = await this.storage.putOriginal({
        projectId,
        fileId: row.id,
        content: file.buffer,
        contentType: file.mimetype,
      });
      await this.process(row, file, original.objectKey);
    } catch (error) {
      await this.abortCopy(row);
      if (error instanceof NotFoundException || error instanceof ConflictException) throw error;
      throw new BadRequestException('来源已失效或保存失败，请重试。');
    }
    return this.get(userId, projectId, row.id);
  }
  async upload(userId: string, projectId: string, file: Upload, rejectDuplicate = false) {
    await this.projects.get(userId, projectId);
    const { fileName, mediaType, fileKind, size, sha256, width, height, preview, previewType } =
      await this.processor.validateAndPrepare(file);
    const fileId = crypto.randomUUID();
    const row = await this.db.$transaction(async (tx) => {
      await this.repo.lock(tx, userId, projectId);
      if (rejectDuplicate) {
        const names = await tx.file.findMany({ where: { projectId }, select: { fileName: true } });
        if (names.some((f) => projectNameKey(f.fileName) === projectNameKey(fileName)))
          throw new ConflictException({ code: 'DUPLICATE_NAME', detail: '项目中已有同名资料。' });
      }
      if ((await tx.file.count({ where: { projectId } })) >= 50)
        throw new ConflictException({
          code: 'PROJECT_FILE_LIMIT',
          detail: '每个项目最多 50 份资料，请先删除不需要的文件。',
        });
      await tx.project.update({ where: { id: projectId }, data: { lastActivityAt: new Date() } });
      return tx.file.create({
        data: {
          id: fileId,
          userId,
          projectId,
          fileName,
          mediaType,
          fileKind,
          size,
          sha256,
          width,
          height,
          processingStartedAt: new Date(),
        },
      });
    });
    let persisted = row;
    try {
      const original = await this.storage.putOriginal({
        projectId,
        fileId,
        content: file.buffer,
        contentType: mediaType,
      });
      persisted = await this.db.file.update({
        where: {
          id: fileId,
          userId,
          projectId,
          project: { userId, deletingAt: null },
          status: 'processing',
          processingStartedAt: row.processingStartedAt,
        },
        data: { originalKey: original.objectKey },
      });
      if (preview && previewType) {
        const key = await this.storage.putPreview({
          projectId,
          fileId,
          content: preview,
          contentType: previewType,
        });
        return view(await this.publish(persisted, { previewKey: key.objectKey }));
      }
      this.start(persisted, file);
      return view(persisted);
    } catch (error) {
      await this.fail(persisted, error);
      throw new BadRequestException({
        code: 'FILE_STORAGE_FAILED',
        detail: '文件保存失败，请重新上传。',
      });
    }
  }
  async retry(userId: string, projectId: string, fileId: string) {
    const f = await this.owned(userId, projectId, fileId);
    if (!f.originalKey || !f.retryable || f.status !== 'failed') throw new ConflictException();
    const obj = await this.storage
      .readObject({ projectId, fileId, variant: 'original' })
      .catch(() => {
        throw new BadRequestException({
          code: 'FILE_STORAGE_FAILED',
          detail: '无法读取原件，请重新上传。',
        });
      });
    const startedAt = new Date();
    const claim = await this.db.file.updateMany({
      where: {
        id: fileId,
        userId,
        projectId,
        project: { userId, deletingAt: null },
        status: 'failed',
        retryable: true,
      },
      data: {
        status: 'processing',
        retryable: false,
        errorCode: null,
        processingStartedAt: startedAt,
        processingCompletedAt: null,
      },
    });
    if (!claim.count) throw new ConflictException();
    this.start(
      { ...f, processingStartedAt: startedAt },
      { buffer: obj.content, mimetype: f.mediaType, originalname: f.fileName },
    );
    return this.get(userId, projectId, fileId);
  }
  private start(row: File, file: Upload) {
    void this.process(row, file)
      .catch((e) => this.fail(row, e))
      .catch((e) => this.logger.error(e));
  }
  private async process(row: File, file: Upload, originalKey?: string) {
    const parsed = await this.processor.parse(file);
    const target = { projectId: row.projectId!, fileId: row.id };
    if (parsed.preview && parsed.previewType) {
      const preview = await this.storage.putPreview({
        ...target,
        content: parsed.preview,
        contentType: parsed.previewType,
      });
      return this.publish(row, { previewKey: preview.objectKey });
    }
    const normalized = await this.storage.putNormalized({
      ...target,
      content: Buffer.from(parsed.normalizedContent ?? ''),
      contentType: 'text/plain; charset=utf-8',
    });
    const { contentHash, parserVersion, pageCount, lineCount, characterCount, overview } = parsed;
    return this.publish(row, {
      ...(originalKey ? { originalKey } : {}),
      normalizedKey: normalized.objectKey,
      contentHash,
      parserVersion,
      pageCount,
      lineCount,
      characterCount,
      overview: overview as Prisma.InputJsonValue,
    });
  }
  publish(row: File, data: Prisma.FileUpdateInput) {
    return this.db.$transaction(async (tx) => {
      await this.repo.lock(tx, row.userId, row.projectId!);
      if (sourceKind(row) === 'message') {
        const text = await readReply(
          tx,
          row.userId,
          row.projectId!,
          row.sourceSessionId!,
          String(snapshot(row)?.messageId),
        );
        const prepared = await this.processor.validateAndPrepare(markdownUpload('reply', text));
        if (prepared.sha256 !== row.sha256) throw new ConflictException();
      }
      const saved = await tx.file.update({
        where: {
          id: row.id,
          userId: row.userId,
          projectId: row.projectId,
          status: 'processing',
          processingStartedAt: row.processingStartedAt,
        },
        data: { ...data, status: 'ready', retryable: false, processingCompletedAt: new Date() },
      });
      await this.bump(tx, row.projectId!);
      return saved;
    });
  }
  private async fail(row: File, error: unknown) {
    const reason = error instanceof BadRequestException ? error.getResponse() : null;
    const errorCode =
      reason && typeof reason === 'object' && 'code' in reason
        ? String(reason.code)
        : 'FILE_STORAGE_FAILED';
    const result = await this.db.file.updateMany({
      where: {
        id: row.id,
        userId: row.userId,
        projectId: row.projectId,

        status: 'processing',
        processingStartedAt: row.processingStartedAt,
      },
      data: {
        status: 'failed',
        errorCode,
        retryable: !!row.originalKey && !reason,
        processingCompletedAt: new Date(),
      },
    });
    // 删除提交后仍可能有在途写入。重新登记清理，不能只依赖第一次删除。
    if (!result.count && !(await this.db.file.count({ where: { id: row.id } }))) {
      await this.enqueue(this.db, row.projectId!, row.id);
      await this.clean(row.projectId!, row.id);
    }
  }
  async abortCopy(row: File) {
    const removed = await this.db.$transaction(async (tx) => {
      await tx.file.deleteMany({
        where: { id: row.id, status: 'processing', copyKey: row.copyKey },
      });
      if (await tx.file.count({ where: { id: row.id } })) return false;
      await this.enqueue(tx, row.projectId!, row.id);
      return true;
    });
    if (removed) await this.clean(row.projectId!, row.id);
  }
  private enqueue(tx: Prisma.TransactionClient, scopeId: string, fileId: string) {
    const key = { scopeKind: 'project', scopeId, fileId };
    return tx.fileCleanupTask.upsert({
      where: { scopeKind_scopeId_fileId: key },
      create: { id: crypto.randomUUID(), ...key },
      update: { status: 'pending' },
    });
  }
  async remove(userId: string, projectId: string, fileId: string) {
    await this.db.$transaction(async (tx) => {
      await this.repo.lock(tx, userId, projectId);
      const f = await tx.file.findFirst({ where: { id: fileId, projectId, userId } });
      if (!f) throw new NotFoundException();
      if (f.copyKey && f.status === 'processing')
        throw new ConflictException('复制中，请稍后再试。');
      await tx.sandboxInstance.updateMany({
        where: { stagedProjectFileIds: { has: fileId } },
        data: { status: 'destroying' },
      });
      await tx.file.delete({ where: { id: fileId } });
      if (f.status === 'ready') await this.bump(tx, projectId);
      await this.enqueue(tx, projectId, fileId);
    });
    const revoked = await this.db.sandboxInstance.findMany({
      where: { status: 'destroying', stagedProjectFileIds: { has: fileId } },
    });
    for (const r of revoked)
      void this.sandbox
        .disposeWorkspace(r.sessionId, r)
        .then(() => this.jobs.forgetWorkspace(r.sessionId))
        .catch((e) => this.logger.warn(e));
    await this.clean(projectId, fileId);
    return { deletedFileId: fileId };
  }
  private async clean(scopeId: string, fileId: string) {
    const where = { scopeKind: 'project', scopeId, fileId };
    try {
      await this.storage.deleteFile({ projectId: scopeId, fileId });
      await this.db.fileCleanupTask.updateMany({
        where,
        data: { status: 'completed', lastError: null },
      });
    } catch {
      await this.db.fileCleanupTask.updateMany({
        where,
        data: { status: 'failed', attempts: { increment: 1 }, lastError: 'FILE_STORAGE_FAILED' },
      });
    }
  }
}
