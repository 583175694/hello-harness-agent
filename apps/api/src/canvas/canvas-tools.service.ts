import { Inject, Injectable, Optional } from '@nestjs/common';
import { Logger } from 'nestjs-pino';
import {
  AGENT_PROMPT,
  agentToolCallSchema,
  agentToolNameSchema,
  canvasToolError,
  isToolName,
  parseToolInput,
  toJsonSchemaCompat,
  toolDescriptions,
  toolInputSchemas,
  toolNames,
  type AgentToolDescriptor,
  type ToolName,
} from '@infinite-canvas/server';
import { AGENT_ERROR_CODES } from '@harness/agent-protocol';
import { FilesService } from '../files/files.service';
import type {
  AgentToolDefinition,
  ToolExecutionContext,
  ToolExecutionResult,
} from '../tools/agent-tool.types';
import { CanvasWorkspaceManager } from './canvas-workspace.manager';

export type RunCanvasContext = {
  clientId: string;
  projectId: string;
  pluginTools?: ReadonlyArray<AgentToolDescriptor>;
};

export type CanvasViewImageOutput = {
  viewImageFileId?: string;
  [key: string]: unknown;
};

const CANVAS_TOOL_TIMEOUT_MS = 35_000;

const IMAGE_EXT_BY_MIME: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
};

const BUILTIN_CANVAS_DEFINITIONS: AgentToolDefinition[] = toolNames.map((name: ToolName) => ({
  name,
  description: toolDescriptions[name],
  parameters: toJsonSchemaCompat(toolInputSchemas[name]) as Record<string, unknown>,
}));

export const CANVAS_AGENT_INSTRUCTIONS = AGENT_PROMPT;

export class CanvasToolValidationError extends Error {
  constructor(
    readonly code: string,
    readonly detail: string,
  ) {
    super(code);
  }
}

/**
 * 将无限画布的 13 个内置工具与动态插件工具接入 Harness Agent 工具体系。
 * 所有工具仅在携带 canvasContext 的画布 Run 中暴露，执行时经 WS /events 转发到浏览器实时画布。
 */
@Injectable()
export class CanvasToolsService {
  constructor(
    @Inject(CanvasWorkspaceManager) private readonly workspaceManager: CanvasWorkspaceManager,
    @Inject(Logger) private readonly logger: Logger,
    @Optional() @Inject(FilesService) private readonly files?: FilesService,
  ) {}

  isCanvasTool(name: string, canvasContext?: RunCanvasContext): boolean {
    if (!canvasContext) return false;
    if (isToolName(name)) return true;
    return Boolean(canvasContext.pluginTools?.some((tool) => tool.name === name));
  }

  definitions(canvasContext?: RunCanvasContext): AgentToolDefinition[] {
    if (!canvasContext) return [];
    const pluginDefs: AgentToolDefinition[] = (canvasContext.pluginTools ?? []).map((tool) => ({
      name: tool.name,
      description: tool.description,
      parameters: {
        type: 'object',
        properties: {
          binding: { type: 'string', enum: [tool.binding] },
          input: tool.inputSchema,
        },
        required: ['binding', 'input'],
        additionalProperties: false,
      },
    }));
    return [...BUILTIN_CANVAS_DEFINITIONS, ...pluginDefs];
  }

  executionPolicy(): { timeoutMs: number; approval: 'auto_execute' } {
    return { timeoutMs: CANVAS_TOOL_TIMEOUT_MS, approval: 'auto_execute' };
  }

  parseInput(
    name: string,
    rawArguments: string,
    canvasContext?: RunCanvasContext,
  ): unknown {
    if (!canvasContext) {
      throw new CanvasToolValidationError(AGENT_ERROR_CODES.unknownTool, '当前会话未绑定画布。');
    }
    let raw: unknown;
    try {
      raw = JSON.parse(rawArguments || '{}');
    } catch {
      throw new CanvasToolValidationError(
        AGENT_ERROR_CODES.invalidToolArguments,
        '工具参数不是有效的 JSON。',
      );
    }
    if (isToolName(name)) {
      try {
        return parseToolInput(name, raw);
      } catch (error) {
        const mapped = canvasToolError(error);
        throw new CanvasToolValidationError(mapped.code, mapped.message);
      }
    }
    if (
      agentToolNameSchema.safeParse(name).success &&
      canvasContext.pluginTools?.some((tool) => tool.name === name)
    ) {
      const parsed = agentToolCallSchema.safeParse(raw);
      if (!parsed.success) {
        throw new CanvasToolValidationError(
          AGENT_ERROR_CODES.invalidToolArguments,
          '画布插件工具参数校验失败。',
        );
      }
      return parsed.data;
    }
    throw new CanvasToolValidationError(AGENT_ERROR_CODES.unknownTool, '未知的画布工具。');
  }

  /**
   * Run 启动时向对应用户的 CanvasSession 拉取当前画布已激活的插件自定义工具快照。
   * 桥接未就绪时平滑降级为空数组，不阻塞内置 13 个画布工具。
   */
  async latchPluginTools(
    userId: string,
    clientId: string,
    projectId: string,
    signal?: AbortSignal,
  ): Promise<AgentToolDescriptor[]> {
    const workspace = await this.workspaceManager.getIfOpen(userId);
    if (!workspace) return [];
    try {
      return await workspace.session.listPluginTools(clientId, projectId, signal);
    } catch (error) {
      this.logger.warn(
        { err: error, userId, clientId, projectId },
        '拉取画布插件工具快照失败，将仅暴露内置画布工具',
        CanvasToolsService.name,
      );
      return [];
    }
  }

  async execute(
    name: string,
    input: unknown,
    context: ToolExecutionContext,
    canvasContext?: RunCanvasContext,
  ): Promise<ToolExecutionResult<unknown>> {
    if (!canvasContext) {
      return {
        status: 'failed',
        error: {
          code: 'CANVAS_NOT_OPEN',
          detail: '当前会话未绑定无限画布。',
          retryable: false,
        },
      };
    }
    try {
      const workspace = await this.workspaceManager.get(context.userId);
      const rawResult = await workspace.session.callTool(
        name,
        input,
        canvasContext.clientId,
        canvasContext.projectId,
        context.signal,
      );
      if (name === 'canvas_view_image' && rawResult && typeof rawResult === 'object') {
        const { image, ...rest } = rawResult as {
          image?: { data?: string; mimeType?: string };
          [key: string]: unknown;
        };
        if (image?.data && typeof image.data === 'string' && this.files) {
          try {
            const mime = image.mimeType ?? 'image/png';
            const ext = IMAGE_EXT_BY_MIME[mime] ?? 'png';
            const bytes = Buffer.from(image.data, 'base64');
            const saved = await this.files.importGeneratedBytes({
              sessionId: context.sessionId,
              fileName: `canvas-view-${context.toolCallId.slice(0, 8)}.${ext}`,
              data: bytes,
            });
            return {
              status: 'succeeded',
              output: { ...rest, viewImageFileId: saved.fileId } satisfies CanvasViewImageOutput,
            };
          } catch (error) {
            this.logger.warn(
              { err: error, toolCallId: context.toolCallId },
              '保存 canvas_view_image 图片缓存失败，仅返回元数据',
              CanvasToolsService.name,
            );
            return { status: 'succeeded', output: rest };
          }
        }
        return { status: 'succeeded', output: rest };
      }
      return { status: 'succeeded', output: rawResult };
    } catch (error) {
      if (context.signal?.aborted) {
        return {
          status: 'cancelled',
          error: {
            code: 'TOOL_CANCELLED',
            detail: '本次画布工具调用已停止。',
            retryable: false,
          },
        };
      }
      const mapped = canvasToolError(error);
      return {
        status: mapped.code === 'CANVAS_TIMEOUT' ? 'timeout' : 'failed',
        error: {
          code: mapped.code,
          detail: mapped.message,
          retryable: mapped.code !== 'UNKNOWN_TOOL' && mapped.code !== 'CANVAS_CHANGED',
          cause: error,
        },
      };
    }
  }
}
