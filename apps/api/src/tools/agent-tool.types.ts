import type { ZodType, ZodTypeDef } from 'zod';

// 工具执行上下文，负责把会话关联信息和取消信号传给具体工具。
export type ToolExecutionContext = {
  userId: string;
  sessionId: string;
  runId?: string;
  messageId: string;
  toolCallId: string;
  signal?: AbortSignal;
  /** network 自动或 install 批准后，当次命令临时放宽 Sandbox egress。 */
  bashEgressBoost?: boolean;
  /** 当前 Run 最近一条用户消息，供 memory_write 等工具判断 explicit 记住意图。 */
  latestUserMessage?: string;
};

export type ToolExecutionLogFields = Readonly<Record<string, string | number | boolean>>;

// 模型可见的通用工具声明，不依赖任何供应商 SDK。
export type AgentToolDefinition = {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
};

// 工具的通用成功或失败结果，不把搜索等具体业务结构泄露给 Registry。
export type ToolExecutionResult<TOutput> =
  | {
      status: 'succeeded';
      output: TOutput;
      logFields?: ToolExecutionLogFields;
    }
  | {
      status: 'failed' | 'timeout' | 'cancelled';
      error: {
        code: string;
        detail: string;
        retryable: boolean;
        // 仅供服务端诊断日志使用，不写入模型上下文或客户端事件。
        cause?: unknown;
      };
      logFields?: ToolExecutionLogFields;
    };

// 具体工具实现的最小契约；Registry 只依赖这组能力。
export interface AgentTool<TInput = unknown, TOutput = unknown> {
  readonly name: string;
  // Raw model arguments are untrusted. execute receives the parsed output.
  readonly inputSchema: ZodType<TInput, ZodTypeDef, unknown>;
  readonly inputErrorCode?: string;
  readonly executionPolicy: {
    timeoutMs: number;
    approval?: 'auto_execute' | 'require_approval' | 'direct_reject';
  };
  // 返回当前工具对模型公开的 Function Calling 声明。
  definition(): AgentToolDefinition;
  isAvailable(): boolean;
  execute(input: TInput, context: ToolExecutionContext): Promise<ToolExecutionResult<TOutput>>;
}
