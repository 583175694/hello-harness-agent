import { formatBashTerminalRendered, formatBashTerminalCopyText } from './bash-terminal-text';
import type { BashTerminalView } from '@harness/agent-protocol';
import Ansi from 'ansi-to-react';
import { useMemo } from 'react';

import {
  Terminal,
  TerminalActions,
  TerminalContent,
  TerminalCopyButton,
  TerminalHeader,
  TerminalStatus,
  TerminalTitle,
} from '../../../components/ai-elements/terminal';
import type { ToolCallStatus } from '../model/types';

export function BashTerminalPanel({
  terminal,
  status,
  contextLabel,
}: {
  terminal: BashTerminalView;
  status: ToolCallStatus;
  contextLabel?: string;
}) {
  const busy = status === 'running' || status === 'cancelling';
  const copyText = useMemo(
    () => formatBashTerminalCopyText(terminal, busy),
    [terminal, busy],
  );
  const rendered = useMemo(
    () => formatBashTerminalRendered(terminal, busy),
    [terminal, busy],
  );
  const meta =
    terminal.exitCode !== undefined && terminal.exitCode !== null
      ? `exit ${terminal.exitCode}`
      : terminal.jobId
        ? `job ${terminal.jobId}`
        : null;

  return (
    <div className="bash-terminal-panel">
      <Terminal output={copyText} isStreaming={busy} autoScroll>
        <TerminalHeader>
          <TerminalTitle>{contextLabel ?? 'sandbox'}</TerminalTitle>
          <div className="ai-terminal__header-end">
            {meta ? <span className="bash-terminal-panel__meta">{meta}</span> : null}
            <TerminalStatus />
            <TerminalActions>
              <TerminalCopyButton />
            </TerminalActions>
          </div>
        </TerminalHeader>
        <div className="ai-terminal__input-pane">
          <div className="ai-terminal__pane-label">输入</div>
          <pre className="ai-terminal__input">{terminal.command}</pre>
        </div>
        <TerminalContent>
          <div className="ai-terminal__pane-label">输出</div>
          <pre className="ai-terminal__output">
            <Ansi className="ai-terminal__ansi">{rendered}</Ansi>
          </pre>
        </TerminalContent>
      </Terminal>
    </div>
  );
}
