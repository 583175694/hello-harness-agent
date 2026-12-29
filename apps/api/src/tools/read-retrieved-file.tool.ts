import { Injectable } from '@nestjs/common';
import { z } from 'zod';
import type { AgentTool, ToolExecutionContext, ToolExecutionResult } from './agent-tool.types';
const schema = z
  .object({
    ref: z.string().uuid(),
    startLine: z.number().int().positive(),
    limit: z.number().int().min(1).max(40),
  })
  .strict();
@Injectable()
export class ReadRetrievedFileTool implements AgentTool<z.infer<typeof schema>> {
  readonly name = 'read_retrieved_file';
  readonly inputSchema = schema;
  readonly executionPolicy = { timeoutMs: 10000, approval: 'auto_execute' as const };
  isAvailable() {
    return true;
  }
  definition() {
    return {
      name: this.name,
      description:
        '按本轮历史参考中的 ref 获取附件正文节选。行号从 1 开始，每次最多 40 行、800 字。',
      parameters: {
        type: 'object',
        properties: {
          ref: { type: 'string' },
          startLine: { type: 'integer', minimum: 1 },
          limit: { type: 'integer', minimum: 1, maximum: 40 },
        },
        required: ['ref', 'startLine', 'limit'],
        additionalProperties: false,
      },
    };
  }
  async execute(
    { ref, startLine, limit }: z.infer<typeof schema>,
    ctx: ToolExecutionContext,
  ): Promise<ToolExecutionResult<unknown>> {
    const turn = ctx.history;
    if (
      turn &&
      turn.policy.sessionId === ctx.sessionId &&
      turn.policy.userId === ctx.userId &&
      turn.runId === ctx.runId
    ) {
      try {
        return {
          status: 'succeeded',
          output: await turn.excerpt(ref, startLine, limit, ctx.signal),
        };
      } catch {
        /* Do not expose unavailable names. */
      }
    }
    return {
      status: 'failed',
      error: { code: 'FILE_NOT_FOUND', detail: '来源已不可用或超出行范围。', retryable: false },
    };
  }
}
