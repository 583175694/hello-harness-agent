import type { BashTerminalView } from '@harness/agent-protocol';

const ansi = {
  reset: '\x1b[0m',
  dim: '\x1b[2m',
  yellow: '\x1b[33m',
} as const;

/** 仅工具结果（stdout/stderr 等），不含 command 重复。 */
export function formatBashTerminalRendered(terminal: BashTerminalView, busy: boolean): string {
  if (terminal.renderedOutput?.trim()) {
    return terminal.renderedOutput.trimEnd();
  }
  if (busy) {
    return `${ansi.yellow}(命令执行中…)${ansi.reset}`;
  }
  return `${ansi.dim}(no output)${ansi.reset}`;
}

/** 复制到剪贴板：完整 command + 输出。 */
export function formatBashTerminalCopyText(terminal: BashTerminalView, busy: boolean): string {
  const rendered = formatBashTerminalRendered(terminal, busy);
  return `${terminal.command}\n\n${rendered}`;
}
