export interface McpToolDescriptor {
  readonly publicName: string;
  readonly serverName: string;
  readonly serverHost?: string;
  readonly adapter?: string;
  readonly rawName: string;
  readonly parameters: Record<string, unknown>;
}

export interface McpToolRawResult {
  readonly structuredContent?: unknown;
}

export type McpToolExecutionResult =
  | {
      readonly status: 'succeeded';
      readonly output: unknown;
    }
  | {
      readonly status: 'failed' | 'timeout' | 'cancelled';
      readonly error: {
        readonly code: string;
        readonly detail: string;
        readonly retryable: boolean;
      };
    };

export interface McpToolMiddleware {
  readonly id: string;
  match(tool: McpToolDescriptor): boolean;
  beforeCall?(
    tool: McpToolDescriptor,
    args: Record<string, unknown>,
  ): Record<string, unknown>;
  afterCall?(
    tool: McpToolDescriptor,
    rawResult: McpToolRawResult,
    mapped: McpToolExecutionResult,
  ): McpToolExecutionResult;
}
