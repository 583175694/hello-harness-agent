import type { WorkbenchState, ToolCallView } from '../../model/types';
import { runOutputs } from '../../model/workbench-selection';

// The order matches the seven rows of people.png.
export const residents = [
  ['小麦', '检索'],
  ['小悠', '阅读'],
  ['阿森', '计算'],
  ['小葵', '创作'],
  ['阿枫', '交付'],
  ['小满', '统筹'],
  ['阿启', '外联'],
] as const;

const jobs = new Map<string, [number, string]>(
  Object.entries<[number, string]>({
    tool_search: [6, '检索工具'],
    deferred_search: [6, '检索工具'],
    external_tool: [6, '外部调用'],
    image_search: [0, '搜索图片'],
    list_mcp_resources: [6, '查找资源'],
    list_mcp_resource_templates: [6, '查找资源'],
    read_mcp_resource: [6, '读取资源'],
    get_current_time: [5, '核对时间'],
    web_search: [0, '搜索网页'],
    list_project_files: [0, '查看项目资料'],
    stage_project_files: [0, "加载项目资料"],
    search_file: [0, '搜索文件'],
    web_fetch: [1, '阅读网页'],
    read_file: [1, '阅读文件'],
    read_file_lines: [1, '阅读文件'],
    bash: [2, '执行命令'],
    execute_command: [2, '执行命令'],
    job_output: [2, '读取后台任务输出'],
    job_list: [2, '查看后台任务'],
    job_kill: [2, '终止后台任务'],
    mcp_add_server: [6, '配置外部服务'],
    'skills.list': [5, '查找技能'],
    'skills.read': [5, '读取技能'],
    memory_write: [5, '写入记忆'],
    approval_test: [5, '确认审批'],
    create_file: [3, '生成文件'],
    create_report: [3, '撰写报告'],
    ppt_export: [3, '导出演示文稿'],
    update_plan: [5, '制定计划'],
  }),
);
export const statusText = {
  queued: '排队中',
  running: '运行中',
  waiting: '等待中',
  final_answer: '正在回答',
  completed: '已完成',
  failed: '运行失败',
  cancelling: '取消中',
  cancelled: '已取消',
  paused: '已暂停',
  waiting_for_user: '等待你确认',
  pause_requested: '暂停中',
  resuming: '恢复中',
};
// Workbench stores MCP public names in both live events and restored history.
// Match the operation separately so a server's name cannot override a specific action.
type Job = [number, string];
const rules: [RegExp, Job][] = [
  [/(?:upload|export|send|publish|deliver|share)/, [4, '交付文件']],
  [/(?:search|lookup|find|discover|list)/, [0, '检索信息']],
  [
    /(?:daily|quotes?|stock|moneyflow|trade_cal|stk|kline|market|realtime|price|index|fina)/,
    [2, '查询行情'],
  ],
  [/(?:sql|query|calculate|compute|aggregate|analyze|analyse|execute|run|stats)/, [2, '分析数据']],
  [/(?:read|fetch|download|extract|scrape|crawl|open|get)/, [1, '读取资料']],
  [/(?:create|generate|render|draw|write|compose|design|build)/, [3, '创作内容']],
];
const capabilities: [RegExp, Job][] = rules.map(([pattern, job]) => [
  new RegExp('(?:^|_)' + pattern.source + '(?:_|$)'),
  job,
]);
export function assignment(tool: ToolCallView): Job {
  const name = tool.toolName
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replaceAll('-', '_')
    .toLowerCase();
  if (name === 'external_tool') return [6, '外部调用'];
  const mcp = /^mcp__(.+?)__(.+)$/.exec(name);
  if (mcp) {
    const server = mcp[1]!,
      operation = mcp[2]!;
    const known = jobs.get(operation);
    if (known) return [6, known[1]];
    const match = capabilities.find(([pattern]) => pattern.test(operation));
    if (match) return [6, match[1][1]];
    if (tool.market || /tushare|quotes|eastmoney|akshare|ifind/.test(server)) {
      return [6, '查询行情'];
    }
    if (/postgres|mysql|sqlite|clickhouse|database/.test(server)) return [6, '分析数据'];
    return [6, '外部调用'];
  }
  if (tool.isExternal) return [6, tool.market ? '查询行情' : '外部调用'];
  if (tool.market || name.startsWith('tushare_')) return [2, '查询行情'];
  return jobs.get(name) ?? [5, '处理任务'];
}
export const active = (t: ToolCallView) =>
  ['pending', 'running', 'waiting', 'cancelling'].includes(t.status);
// Events can be flushed in declaration order. Use the actual execution intervals,
// ending a call before starting another at the same timestamp.
function peakConcurrency(calls: ToolCallView[]) {
  const edges: [number, number][] = [];
  for (const t of calls) {
    if (!t.startedAt || !t.durationMs) continue;
    const start = Date.parse(t.startedAt);
    if (Number.isFinite(start)) edges.push([start, 1], [start + t.durationMs, -1]);
  }
  edges.sort(([a, x], [b, y]) => a - b || x - y);
  let count = 0,
    peak = 0;
  for (const [, delta] of edges) peak = Math.max(peak, (count += delta));
  return peak;
}
export function projectTown(w: WorkbenchState) {
  const status = w.activeInterrupt ? 'waiting_for_user' : w.activityStatus;
  const live = status === 'running' || status === 'final_answer' || status === 'resuming';
  // A live revision may arrive before the series snapshot marks its predecessor obsolete.
  const producerByArtifact = new Map<string, number>();
  for (const tool of w.executions) {
    if (tool.runId === w.runId && tool.artifactId) {
      producerByArtifact.set(tool.artifactId, assignment(tool)[0]);
    }
  }
  const deliveryMap = new Map<string, { id: string; from: number }>();
  for (const a of runOutputs(w)) {
    const id = a.seriesId ? 'series:' + a.seriesId : 'file:' + a.artifactId;
    if (deliveryMap.has(id)) continue;
    const producer = producerByArtifact.get(a.artifactId);
    deliveryMap.set(id, { id, from: producer !== undefined && producer !== 4 ? producer : 3 });
  }
  const deliveries = [...deliveryMap.values()];
  const fileCount = deliveries.length;
  const current = w.plan?.plan.find((s) => s.status === 'in_progress');
  const groups: ToolCallView[][] = residents.map(() => []);
  for (const tool of w.executions) {
    if (tool.runId !== w.runId) continue;
    groups[assignment(tool)[0]]!.push(tool);
  }
  const people = residents.map(([name, role], id) => {
    const history = groups[id]!;
    const running = history.filter(active);
    const tool = running.at(-1) ?? history.at(-1);
    const busy = live && running.length > 0;
    const action = tool ? assignment(tool)[1] : '处理任务';
    const job = busy ? action + (running.length > 1 ? ' ×' + running.length : '') : undefined;
    const output = id === 4 && fileCount > 0;
    const lead = id === 5;
    let message = job;
    if (output && !job) message = fileCount + ' 个文件就绪';
    else if (lead && !job) {
      if (!live) message = status ? statusText[status] : undefined;
      else if (w.controlPhase === 'final_answer' || status === 'final_answer') message = '整理回答';
      else message = current ? '推进计划' : '处理任务';
    }
    const working = busy || (live && lead);
    let detail = message ?? '待命';
    if (!message && tool) {
      let outcome = '已完成';
      if (tool.status === 'failed') outcome = '调用失败';
      else if (tool.status === 'cancelled') outcome = '已取消';
      else if (active(tool)) outcome = status ? statusText[status] : '已停止';
      detail = outcome + ' · ' + action;
    }
    const results = history
      .filter((t) => t.status === 'completed' || t.status === 'failed')
      .map((t) => ({
        id: t.toolCallId,
        success: t.status === 'completed',
        action: assignment(t)[1],
      }));
    const completed = results.filter((r) => r.success).length;
    if (completed > 1) detail += ' · 累计 ' + completed + ' 次';
    return {
      name,
      role,
      id,
      results,
      completed,
      message,
      history,
      activeCount: live ? running.length : 0,
      working,
      detail,
      tool,
      output,
      action,
    };
  });
  return {
    people,
    deliveries,
    peak: peakConcurrency(groups.flat()),
    finished: status === 'completed',
    fileCount,
    status: status ? statusText[status] : '任务记录',
    live,
    current,
  };
}
