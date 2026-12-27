import type { ActivityStatus, ServiceState } from '../model/types';

// 集中维护影响交互行为的数值，避免组件间产生不一致的手感。
export const AGENT_UI_BEHAVIOR = {
  // 复制消息后，复制成功图标保持显示的时间。
  copyFeedbackDurationMs: 1_400,
  // 仅流式输出期间生效：用户距离滚动底部小于该值时继续吸底。
  stickToBottomThresholdPx: 32,
  // 用户距离滚动底部超过该值时显示回到底部浮窗按钮。
  scrollToBottomButtonThresholdPx: 120,
  // 超过该数量的纯文本粘贴会作为 TXT 附件上传。
  longPasteThresholdCodePoints: 4_000,
  // 用户消息气泡超过该高度时默认折叠。
  userMessageCollapsedMaxHeightPx: 280,
} as const;

/** 面向用户展示的产品品牌信息。 */
export const APP_BRAND = {
  name: 'pipishrimp',
  /** 侧栏左上角：图标 + 字标横版 Logo */
  logoLightSrc: '/brand/logo-light.png',
  logoDarkSrc: '/brand/logo-dark.png',
  /** 全站统一 App 图标（与 apple-touch-icon 同源） */
  iconAppSrc: '/brand/apple-touch-icon.png',
} as const;

// 集中维护跨页面重复使用的稳定界面文案。
export const AGENT_UI_COPY = {
  // 没有持久化会话时显示的默认标题。
  defaultSessionTitle: '新任务',
  // 新会话空状态欢迎语。
  newSessionWelcome: '欢迎回来，想从哪里开始？',
  // 搜索 Workbench 的统一任务标题。
  searchWorkbenchTitle: '网页检索',
  /** 右侧工作区 Tab：面向用户的短标签（内部 id 仍为 tool_results / deliverables） */
  workbenchTabLabels: {
    toolResults: '工作空间',
    deliverables: '文件',
  },
  openWorkbench: '打开工作台',
  openWorkbenchLabel: 'Workbench',
  openWorkbenchUnavailable: '当前会话尚无工作台内容',
  workbenchAlreadyOpen: '工作台已打开',
  /** docx / pdf / xlsx 文本预览与下载二进制版式不一致时的说明 */
  deliverableBinaryFormatPreviewNotice:
    '当前为文本结构预览，版式、字体与颜色可能与下载的 Word / Excel / PDF 不一致；正式排版请下载后查看。',
  // Composer 各运行模式下的输入提示。
  composerPlaceholders: {
    // 普通新任务的输入提示。
    newRun: '说说你想推进的任务，比如调研、整理文档，或输入 / 唤醒技能…',
    // 运行中允许 steer 时的输入提示。
    steer: '补充方向，将从下一步骤应用…',
    // 等待用户确认时的输入提示。
    clarification: '回答确认问题以继续…',
    // 运行取消期间不可提交时的输入提示。
    disabled: '正在取消当前任务…',
  },
} as const;

// 将服务状态映射为稳定的可读标签。
export const SERVICE_STATE_LABELS: Record<ServiceState, string> = {
  // 正在请求 API readiness 时的状态标签。
  checking: '检查服务',
  // API readiness 成功时的状态标签。
  ready: '服务已就绪',
  // API readiness 失败时的状态标签。
  unavailable: '服务不可用',
};

// 将 Activity 状态映射为 Workbench 标题和说明。
export const ACTIVITY_STATUS_COPY: Record<ActivityStatus, { title: string; subtitle: string }> = {
  queued: { title: '排队中', subtitle: '任务已提交，正在等待执行资源' },
  final_answer: { title: '正在撰写回答', subtitle: '证据已整理，正在生成最终交付内容' },
  // 工具循环正常执行时的标题和说明。
  running: { title: '正在执行网页检索', subtitle: '逐步寻找并验证可引用证据' },
  pause_requested: { title: '即将暂停', subtitle: '当前工具批次完成后将在安全位置暂停' },
  paused: { title: '任务已暂停', subtitle: '可恢复同一个 Runtime 继续执行' },
  resuming: { title: '正在恢复', subtitle: '正在从暂停边界继续执行' },
  waiting_for_user: { title: '等待你的操作', subtitle: '提交回答或审批后继续当前任务' },
  // Runtime 等待用户确认时的标题和说明。
  waiting: { title: '等待你的确认', subtitle: '确认后才会继续检索与筛选' },
  // 收到取消请求但尚未完全结束时的标题和说明。
  cancelling: { title: '正在安全取消', subtitle: '停止当前工具调用并保留已有快照' },
  // 运行已取消时的标题和说明。
  cancelled: { title: '任务已取消', subtitle: '取消前收集到的来源仍可查看' },
  // Runtime 或工具执行失败时的标题和说明。
  failed: { title: '执行失败', subtitle: '供应商异常，可稍后重试' },
  // 工具执行和报告交付完成时的标题和说明。
  completed: { title: '检索与复核已完成', subtitle: '报告已生成，可查看来源与文件' },
};

export type StarterPromptItem = {
  id: string;
  label: string;
  prompt: string;
  icon: 'research' | 'document' | 'slides' | 'web';
};

export const STARTER_PROMPTS: readonly StarterPromptItem[] = [
  {
    id: 'deep-research',
    label: '深度调研',
    prompt: '帮我调研 2026 年企业级 AI Agent 的主流落地场景与代表产品，对比核心架构与商业化模式，并生成一份结构化调研报告。',
    icon: 'research',
  },
  {
    id: 'doc-analysis',
    label: '文档表格',
    prompt: '请帮我梳理一份季度业务复盘文档框架：包含核心指标对比表、关键问题归因与下季度行动计划，并导出为可下载的 Word 文档。',
    icon: 'document',
  },
  {
    id: 'ppt-deck',
    label: 'PPT 演示',
    prompt: '请围绕「AI 工作台产品演进与核心能力」帮我策划并生成一份 6 页左右的高颜值汇报演示文稿。',
    icon: 'slides',
  },
  {
    id: 'interactive-web',
    label: '交互网页',
    prompt: '帮我制作一个简洁现代的「产品发布倒计时与特性介绍」单页交互网页，支持浅色/深色主题切换并可直接预览。',
    icon: 'web',
  },
];
