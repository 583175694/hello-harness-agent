import { mcpStatusLabel } from './mcp-status';
import { useEffect, useState } from 'react';
import { ChevronDown, Puzzle } from 'lucide-react';
import type { McpServerView } from '@harness/agent-protocol';

import { mcpIconDisplayUrl } from '../model/mcp-icon-display';

export function McpStatusBadge({ status }: { status: McpServerView['status'] }) {
  return (
    <span className={`settings-dialog__status settings-dialog__status--${status}`}>
      <span className="settings-dialog__status-dot" aria-hidden="true" />
      {mcpStatusLabel(status)}
    </span>
  );
}

export function SettingsSwitch({
  checked,
  disabled,
  label,
  onCheckedChange,
}: {
  checked: boolean;
  disabled?: boolean;
  label: string;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <label className="settings-dialog__switch">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        aria-label={label}
        onChange={(event) => onCheckedChange(event.target.checked)}
      />
      <span className="settings-dialog__switch-track" aria-hidden="true" />
    </label>
  );
}

export function McpServerToggleRow({
  title,
  checked,
  disabled,
  onCheckedChange,
}: {
  title: string;
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  return (
    <div className="settings-dialog__mcp-toggle">
      <div className="settings-dialog__mcp-toggle-title">{title}</div>
      <SettingsSwitch
        checked={checked}
        disabled={disabled}
        label={title}
        onCheckedChange={onCheckedChange}
      />
    </div>
  );
}

export function McpToolCountPill({ server }: { server: McpServerView }) {
  const exposed = server.toolCountExposed ?? server.toolCount;
  const total = server.toolCountTotal ?? exposed;
  return (
    <span className="settings-dialog__pill">
      可用 {exposed} / 共 {total}
    </span>
  );
}

export function McpServerAvatar({ server }: { server: McpServerView }) {
  const imageSrc = mcpIconDisplayUrl(server.iconSrc);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [imageSrc]);
  if (imageSrc && !failed) {
    return (
      <img
        className="settings-dialog__mcp-avatar"
        src={imageSrc}
        alt=""
        width={20}
        height={20}
        decoding="async"
        onError={() => setFailed(true)}
      />
    );
  }
  return (
    <span className="settings-dialog__mcp-avatar settings-dialog__mcp-avatar--fallback" aria-hidden="true">
      <Puzzle size={14} />
    </span>
  );
}

export function McpCardChevron({ expanded }: { expanded: boolean }) {
  return (
    <ChevronDown
      size={16}
      className={`settings-dialog__mcp-chevron${expanded ? ' is-expanded' : ''}`}
      aria-hidden="true"
    />
  );
}
