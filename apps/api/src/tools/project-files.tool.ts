import { Inject, Injectable } from '@nestjs/common';
import { AGENT_TOOL_NAMES, projectFilePageSchema } from '@harness/agent-protocol';
import { PrismaService } from '../database/prisma.service';
import { metadata } from '../projects/projects.repository';
import type { AgentTool, ToolExecutionContext, ToolExecutionResult } from './agent-tool.types';

@Injectable()
export class ProjectFilesTool implements AgentTool<{ offset?: number }> {
  readonly name = AGENT_TOOL_NAMES.listProjectFiles;
  readonly inputSchema = projectFilePageSchema;
  readonly executionPolicy = { timeoutMs: 10000, approval: 'auto_execute' as const };
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}
  isAvailable() {
    return true;
  }
  definition() {
    return {
      name: this.name,
      description: '分页查看本次任务可用的项目资料目录，每页最多 10 份。用 nextOffset 获取下一页。',
      parameters: {
        type: 'object',
        properties: { offset: { type: 'integer', minimum: 0, maximum: 50 } },
        additionalProperties: false,
      },
    };
  }
  async execute(
    { offset = 0 }: { offset?: number },
    { userId, sessionId, runId }: ToolExecutionContext,
  ): Promise<ToolExecutionResult<unknown>> {
    const run =
      runId &&
      (await this.db.agentRun.findFirst({
        where: { id: runId, sessionId, session: { userId, project: { userId, deletingAt: null } } },
        select: { projectFileIds: true, session: { select: { projectId: true } } },
      }));
    if (!run || !run.session.projectId)
      return {
        status: 'failed',
        error: { code: 'FILE_NOT_FOUND', detail: '没有可用的项目资料目录。', retryable: false },
      };
    const ids = run.projectFileIds;
    const files = await this.db.file.findMany({
      where: {
        userId,
        projectId: run.session.projectId,
        status: 'ready',
        id: { in: ids.slice(offset, offset + 10) },
      },
      orderBy: { id: 'asc' },
    });
    return {
      status: 'succeeded',
      output: {
        files: files.map(metadata),
        nextOffset: ids.length > offset + 10 ? offset + 10 : null,
      },
    };
  }
}
