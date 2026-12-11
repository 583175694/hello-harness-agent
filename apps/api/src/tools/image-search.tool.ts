import { Injectable } from '@nestjs/common';
import { z } from 'zod';

import { AGENT_ERROR_CODES, AGENT_TOOL_NAMES } from '@harness/agent-protocol';
import type { ImageSearchOrientation, ImageSearchToolResult } from '@harness/agent-protocol';
import { IMAGE_SEARCH_LIMITS } from '../image-search/image-search.constants';
import { ImageSearchService } from '../image-search/image-search.service';
import type { AgentTool, ToolExecutionContext, ToolExecutionResult } from './agent-tool.types';

const imageSearchInputSchema = z
  .object({
    query: z.string().trim().min(1).max(IMAGE_SEARCH_LIMITS.queryMaxLength),
    orientation: z.enum(['landscape', 'portrait', 'square']).optional(),
    color: z.string().trim().min(1).max(IMAGE_SEARCH_LIMITS.colorMaxLength).optional(),
    count: z.number().int().min(1).max(IMAGE_SEARCH_LIMITS.maxCount).optional(),
  })
  .strict();

export type ImageSearchToolInput = {
  query: string;
  orientation?: ImageSearchOrientation;
  color?: string;
  count?: number;
};

@Injectable()
export class ImageSearchTool implements AgentTool<ImageSearchToolInput, ImageSearchToolResult> {
  readonly name = AGENT_TOOL_NAMES.imageSearch;
  readonly inputSchema = imageSearchInputSchema;
  readonly executionPolicy = {
    timeoutMs: IMAGE_SEARCH_LIMITS.toolTimeoutMs,
    approval: 'auto_execute',
  } as const;

  constructor(private readonly imageSearch: ImageSearchService) {}

  definition() {
    return {
      name: AGENT_TOOL_NAMES.imageSearch,
      description:
        '搜索高清配图并缓存为同源地址（/api/media/images/...），可用于 Markdown 回复、正式报告、HTML 页面或 PPT 封面与配图。' +
        '仅在配图能明显提升阅读或视觉体验时调用（纯写代码、排错或纯数据分析不要调用）。' +
        '国内景点、城市地标、美食或特定中文实体可用简洁中文关键词（优先匹配国内实拍图源）；通用氛围、商务或 PPT 封面摄影建议用英文视觉描述词（如 "minimalist modern office architecture"）。按版式选择 orientation（横幅/PPT 封面用 landscape，竖版分栏用 portrait，卡片用 square）。' +
        '严禁自行编造图片 URL，必须使用本工具返回的 url。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          query: {
            type: 'string',
            maxLength: IMAGE_SEARCH_LIMITS.queryMaxLength,
            description: '简洁具体的视觉搜索词；通用摄影用英文，国内地标/美食/中文实体可用中文。',
          },
          orientation: {
            type: 'string',
            enum: ['landscape', 'portrait', 'square'],
            description: '图片方向：横图 landscape、竖图 portrait、方图 square。',
          },
          color: {
            type: 'string',
            maxLength: IMAGE_SEARCH_LIMITS.colorMaxLength,
            description: '可选主色调过滤，如 blue、orange、dark 或十六进制色值。',
          },
          count: {
            type: 'integer',
            minimum: 1,
            maximum: IMAGE_SEARCH_LIMITS.maxCount,
            description: `返回图片数量（1~${IMAGE_SEARCH_LIMITS.maxCount}，默认 ${IMAGE_SEARCH_LIMITS.defaultCount}）。`,
          },
        },
        required: ['query'],
      },
    };
  }

  isAvailable(): boolean {
    return this.imageSearch.isEnabled();
  }

  async execute(
    input: ImageSearchToolInput,
    context: ToolExecutionContext,
  ): Promise<ToolExecutionResult<ImageSearchToolResult>> {
    try {
      const output = await this.imageSearch.search(
        {
          query: input.query,
          orientation: input.orientation,
          color: input.color,
          count: input.count,
        },
        context.signal,
      );
      return {
        status: 'succeeded',
        output,
        logFields: {
          结果: output.results.length,
          源: output.providers.join(',') || 'none',
        },
      };
    } catch (error) {
      const timeout = error instanceof Error && error.name === 'TimeoutError';
      const cancelled = context.signal?.aborted === true;
      return {
        status: this.failureStatus(cancelled, timeout),
        error: {
          code: this.failureCode(cancelled, timeout),
          detail: cancelled ? '图片搜索已取消。' : '图片搜索暂时不可用。',
          retryable: !cancelled,
          cause: error,
        },
      };
    }
  }

  private failureCode(cancelled: boolean, timeout: boolean) {
    if (cancelled) return AGENT_ERROR_CODES.imageSearchCancelled;
    if (timeout) return AGENT_ERROR_CODES.imageSearchTimeout;
    return AGENT_ERROR_CODES.imageSearchProviderFailed;
  }

  private failureStatus(cancelled: boolean, timeout: boolean) {
    if (cancelled) return 'cancelled' as const;
    if (timeout) return 'timeout' as const;
    return 'failed' as const;
  }
}
