import type { WorkbenchState } from './types';
import { runOutputs } from './workbench-selection';

const LIGHTWEIGHT_TOOLS = new Set([
  'get_current_time',
  'memory_write',
  'tool_search',
  'deferred_search',
  'skills.list',
  'skills.read',
  'list_mcp_resources',
  'list_mcp_resource_templates',
  'approval_test',
]);

const HEAVY_TOOLS = new Set([
  'bash',
  'execute_command',
  'create_file',
  'create_report',
  'ppt_export',
]);

export function openPolicy(w: WorkbenchState) {
  if (w.activeInterrupt || w.activityStatus === 'waiting_for_user') return;
  if (runOutputs(w).length) return 'deliverables';
  if ((w.plan?.plan.length ?? 0) >= 2) return 'tool_results';
  const substantive = w.executions.filter(
    (e) =>
      e.status !== 'failed' && e.status !== 'cancelled' && !LIGHTWEIGHT_TOOLS.has(e.toolName),
  );
  if (substantive.some((e) => HEAVY_TOOLS.has(e.toolName))) return 'tool_results';
  if (new Set(substantive.map((e) => e.toolCallId)).size >= 2) return 'tool_results';
}
