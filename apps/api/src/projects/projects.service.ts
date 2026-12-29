import { projectIcons, projectColors } from '@harness/agent-protocol';
import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { CreateProject, UpdateProject } from '@harness/agent-protocol';
import type { Project, Session } from '@prisma/client';
import { HistoryRetrieval } from './history-retrieval';
import { ProjectsRepository } from './projects.repository';

function checkAppearance(data: UpdateProject) {
  if (
    (data.icon != null && !projectIcons.some((value) => value === data.icon)) ||
    (data.color != null && !projectColors.some((value) => value === data.color))
  )
    throw new BadRequestException('请从预设图标和颜色中选择。');
}
const include = { _count: { select: { files: true, sessions: true } } };
function view(p: Project & { _count: { files: number; sessions: number } }) {
  const {
    id,
    memoryMode,
    policyVersion,
    name,
    description,
    instructions,
    icon,
    color,
    useUserMemory,
    isArchived,
    contextVersion,
    lastActivityAt,
  } = p;
  return {
    id,
    memoryMode,
    policyVersion,
    name,
    description,
    instructions,
    icon,
    color,
    useUserMemory,
    isArchived,
    contextVersion,
    lastActivityAt: lastActivityAt.toISOString(),
    fileCount: p._count.files,
    sessionCount: p._count.sessions,
  };
}
function summary(s: Session) {
  return {
    id: s.id,
    title: s.title,
    projectId: s.projectId,
    status: 'active' as const,
    isPinned: s.isPinned,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
  };
}
export function page(before?: string, limit = 30) {
  return { take: limit + 1, ...(before ? { cursor: { id: before }, skip: 1 } : {}) };
}
export function next(rows: { id: string }[], limit = 30) {
  return rows.length > limit ? rows[limit - 1]!.id : null;
}
@Injectable()
export class ProjectsService {
  constructor(
    @Inject(ProjectsRepository) private readonly repo: ProjectsRepository,
    @Inject(HistoryRetrieval) private history: HistoryRetrieval,
  ) {}
  async list(userId: string, isArchived: boolean, before?: string) {
    const where = { userId, isArchived, deletingAt: null };
    if (before && !(await this.repo.db.project.count({ where: { ...where, id: before } })))
      throw new NotFoundException();
    const rows = await this.repo.db.project.findMany({
      where,
      include,
      orderBy: [{ lastActivityAt: 'desc' }, { id: 'desc' }],
      ...page(before),
    });
    return { projects: rows.slice(0, 30).map(view), nextBefore: next(rows) };
  }
  async get(userId: string, id: string) {
    const p = await this.repo.db.project.findFirst({
      where: { id, userId, deletingAt: null },
      include,
    });
    if (!p) throw new NotFoundException();
    return view(p);
  }
  async create(userId: string, data: CreateProject) {
    checkAppearance(data);
    if (data.memoryMode) {
      const allowed = data.memoryMode === 'default';
      if (data.useUserMemory !== undefined && data.useUserMemory !== allowed)
        throw new BadRequestException('记忆范围与旧版设置冲突。');
      data = { ...data, useUserMemory: allowed };
    }
    return view(
      await this.repo.db.project.create({
        data: { ...data, id: crypto.randomUUID(), userId },
        include,
      }),
    );
  }
  async update(userId: string, id: string, data: UpdateProject) {
    checkAppearance(data);
    return this.repo.db.$transaction(async (tx) => {
      await this.repo.lock(tx, userId, id);
      const old = await tx.project.findUniqueOrThrow({ where: { id } });
      const { expectedPolicyVersion, ...patch } = data;
      if (data.memoryMode !== undefined && expectedPolicyVersion !== old.policyVersion)
        throw new ConflictException('记忆范围已变化，请刷新后再试。');
      const mode = data.memoryMode ?? old.memoryMode;
      if (mode) {
        if (data.useUserMemory !== undefined && data.useUserMemory !== (mode === 'default'))
          throw new ConflictException('请使用新版项目记忆设置。');
        patch.useUserMemory = mode === 'default';
      }
      const policyChanged =
        mode !== old.memoryMode ||
        (patch.useUserMemory !== undefined && patch.useUserMemory !== old.useUserMemory);
      const changed =
        policyChanged ||
        (['name', 'instructions', 'useUserMemory'] as const).some(
          (k) => data[k] !== undefined && data[k] !== old[k],
        );
      return view(
        await tx.project.update({
          where: { id },
          data: {
            ...patch,
            ...(policyChanged ? { policyVersion: { increment: 1 } } : {}),
            lastActivityAt: new Date(),
            ...(changed ? { contextVersion: { increment: 1 } } : {}),
          },
          include,
        }),
      );
    });
  }
  async sessions(userId: string, projectId: string, before?: string) {
    await this.get(userId, projectId);
    const where = { userId, projectId };
    if (before && !(await this.repo.db.session.count({ where: { ...where, id: before } })))
      throw new NotFoundException();
    const rows = await this.repo.db.session.findMany({
      where,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      ...page(before),
    });
    return { sessions: rows.slice(0, 30).map(summary), nextBefore: next(rows) };
  }
  async context(userId: string, projectId: string, sessionId: string) {
    const session = await this.repo.db.session.findFirst({
      where: { id: sessionId, userId, projectId, project: { userId, deletingAt: null } },
      select: {
        runs: {
          take: 1,
          orderBy: { createdAt: 'desc' },
          select: {
            historySnapshot: true,
            snapshotProjectId: true,
            projectContextVersion: true,
            projectFileIds: true,
            readProjectFileIds: true,
            stagedProjectFileIds: true,
          },
        },
      },
    });
    if (!session) throw new NotFoundException();
    const run = session.runs[0];
    if (!run || run.snapshotProjectId !== projectId) return { latest: null };
    const { historySnapshot, ...latest } = run;
    return {
      latest: { ...latest, ...(await this.history.describe(userId, sessionId, historySnapshot)) },
    };
  }
  async createSession(userId: string, projectId: string, title: string) {
    return this.repo.db.$transaction(async (tx) => {
      await this.repo.lock(tx, userId, projectId);
      await tx.project.update({ where: { id: projectId }, data: { lastActivityAt: new Date() } });
      return {
        session: summary(
          await tx.session.create({ data: { id: crypto.randomUUID(), userId, projectId, title } }),
        ),
      };
    });
  }
}
