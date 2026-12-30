import type { ProjectView } from '@harness/agent-protocol';
export const modeName = (mode: ProjectView['memoryMode']) =>
  mode === 'project_only' ? '仅限项目' : mode === 'default' ? '默认记忆' : '旧版项目';
export function rangeText(mode: ProjectView['memoryMode']) {
  if (mode === 'project_only')
    return '仅参考本项目的聊天和附件。不会读取个人记忆，也不会向其他项目或普通聊天提供历史。';
  if (mode === 'default')
    return '开启历史引用时，优先参考本项目。普通聊天和其他默认项目可与本项目双向引用聊天及已发送的附件。';
  return '聊天之间不自动引用历史。选择新的记忆范围后无法恢复旧版。';
}
