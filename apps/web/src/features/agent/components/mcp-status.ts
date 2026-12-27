import type { McpServerView } from '@harness/agent-protocol';

/** degraded / disconnected 时的可操作排查建议（不含 secret）。 */
export function mcpDegradedActionHint(server: McpServerView): string | null {
  if (server.status !== 'degraded' && server.status !== 'disconnected') return null;
  const hints: string[] = [];
  hints.push('请检查 Endpoint URL 是否可从本机访问。');
  const hasBearer =
    server.secretsConfigured.headerNames.includes('Authorization') ||
    server.secretsConfigured.headerNames.some((n) => n.toLowerCase() === 'authorization');
  if (!hasBearer && server.secretsConfigured.headerNames.length === 0) {
    hints.push('若 Server 需要鉴权，请编辑并填写 Bearer Token 或 Header。');
  } else {
    hints.push('若 Token 已过期，请编辑 Server 并更新凭证（留空字段不会清除原 Token）。');
  }
  if (server.required) {
    hints.push('已勾选「启动 Run 时必须连接成功」：连接失败会导致无法创建 Run。');
  }
  hints.push('可点击探测（Wifi）查看即时错误，或暂时关闭「启用」以免阻塞其它 Server。');
  return hints.join(' ');
}

export function mcpStatusLabel(status: McpServerView['status']): string {
  switch (status) {
    case 'connected':
      return '已连接';
    case 'degraded':
      return '降级';
    case 'disconnected':
      return '未连接';
    default:
      return status;
  }
}
