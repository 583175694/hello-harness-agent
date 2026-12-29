import { projectIcons, projectColors } from '@harness/agent-protocol';
import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import type { CreateProject, UpdateProject } from '@harness/agent-protocol';
import type { Project, Session } from '@prisma/client';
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
  constructor(@Inject(ProjectsRepository) private readonly repo: ProjectsRepository) {}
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
      const changed = (['name', 'instructions', 'useUserMemory'] as const).some(
        (k) => data[k] !== undefined && data[k] !== old[k],
      );
      return view(
        await tx.project.update({
          where: { id },
          data: {
            ...data,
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
    return { latest: session.runs[0]?.snapshotProjectId === projectId ? session.runs[0] : null };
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
