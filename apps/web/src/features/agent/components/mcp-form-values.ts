import type { McpCreateServerRequest, McpServerView } from '@harness/agent-protocol';

export function serverViewToForm(server: McpServerView): McpCreateServerRequest {
  return {
    serverName: server.serverName,
    enabled: server.enabled,
    url: server.url,
    headersPlain: server.headersPlain ?? {},
    startupTimeoutMs: server.startupTimeoutMs,
    toolCallTimeoutMs: server.toolCallTimeoutMs,
    required: server.required,
    failOnStartupError: server.failOnStartupError,
    defaultApproval: server.defaultApproval,
    maxInstructionBytes: server.maxInstructionBytes,
    reconnectEnabled: server.reconnectEnabled,
    reconnectMaxAttempts: server.reconnectMaxAttempts,
  };
}
