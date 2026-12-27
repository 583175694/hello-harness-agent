import type { ToolCallView } from '../model/types';

export const TOOL_STATUS_COPY: Record<ToolCallView['status'], string> = {
  pending: '等待中',
  running: '执行中',
  waiting: '等待确认',
  cancelling: '取消中',
  completed: '已完成',
  failed: '失败',
  cancelled: '已取消',
};
