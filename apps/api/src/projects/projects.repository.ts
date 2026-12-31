import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma, File } from '@prisma/client';
import { PrismaService } from '../database/prisma.service';

export function metadata(f: File) {
  return {
    fileId: f.id,
    fileName: f.fileName,
    fileKind: f.fileKind,
    size: f.size,
    lineCount: f.lineCount,
    pageCount: f.pageCount,
    hasReadableText: f.fileKind !== 'image' && !!f.normalizedKey,
  };
}
export type ProjectSnapshot = {
  projectId: string;
  name: string;
  instructions: string;
  memoryMode?: string | null;
  useUserMemory: boolean;
  contextVersion: number;
  files: ReturnType<typeof metadata>[];
};

@Injectable()
export class ProjectsRepository {
  constructor(@Inject(PrismaService) readonly db: PrismaService) {}
  async lock(tx: Prisma.TransactionClient, userId: string, id: string) {
    const rows = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM projects WHERE id=${id} AND user_id=${userId} AND deleting_at IS NULL FOR UPDATE`;
    if (!rows.length) throw new NotFoundException();
  }
  async snapshot(
    userId: string,
    sessionId: string,
    runId?: string,
  ): Promise<ProjectSnapshot | undefined> {
    const session = await this.db.session.findFirst({
      where: { id: sessionId, userId },
      select: { projectId: true },
    });
    if (!session) throw new NotFoundException();
    if (!session.projectId) return;
    const projectId = session.projectId;
    return this.db.$transaction(async (tx) => {
      await this.lock(tx, userId, projectId);
      const p = await tx.project.findUniqueOrThrow({
        where: { id: projectId },
        include: { files: { where: { userId, status: 'ready' }, orderBy: { id: 'asc' } } },
      });
      const files = p.files.map(metadata);
      if (runId)
        await tx.agentRun.update({
          where: { id: runId, sessionId, projectContextVersion: null },
          data: {
            snapshotProjectId: projectId,
            projectContextVersion: p.contextVersion,
            projectFileIds: files.map((f) => f.fileId),
          },
        });
      return {
        projectId,
        name: p.name,
        instructions: p.instructions,
        memoryMode: p.memoryMode,
        useUserMemory: p.useUserMemory,
        contextVersion: p.contextVersion,
        files,
      };
    });
  }
  async memoryAllowed(userId: string, id: string) {
    return !!(await this.db.project.findFirst({
      where: { id, userId, deletingAt: null, useUserMemory: true },
      select: { id: true },
    }));
  }
}
