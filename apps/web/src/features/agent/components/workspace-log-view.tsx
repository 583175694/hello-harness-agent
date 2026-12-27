import { useLandingLandscapePreference } from '../model/landing-landscape-preference';
import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, Wrench } from 'lucide-react';
import type { ToolCallView } from '../model/types';
import type { WorkspaceDeskProjection } from '../model/workspace-projection';
import { assignment, residents } from './town/projection';
import { ResidentFace } from './workspace-desk';
import { TOOL_STATUS_COPY } from './tool-status-copy';

export type LogFilter = 'all' | number;

function formatStepTime(startedAt?: string): string {
  if (!startedAt) return '';
  const date = new Date(startedAt);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
}

export function WorkspaceLogView({
  projection,
  initialFilter = 'all',
  onBack,
  onSelectTool,
  onFilterChange,
}: {
  projection: WorkspaceDeskProjection;
  initialFilter?: LogFilter;
  onBack: () => void;
  onSelectTool: (tool: ToolCallView, activeFilter: LogFilter) => void;
  onFilterChange?: (filter: LogFilter) => void;
}) {
  const { preference: { showTown } } = useLandingLandscapePreference();
  const [filter, setFilter] = useState<LogFilter>(initialFilter);

  const handleFilterChange = (next: LogFilter) => {
    setFilter(next);
    onFilterChange?.(next);
  };

  const filteredTools = useMemo(() => {
    if (filter === 'all') return projection.runExecutions;
    return projection.byResident[filter] ?? [];
  }, [filter, projection]);

  return (
    <div className="desk-view desk-log-view">
      <div className="desk-subview-header">
        <button type="button" className="desk-back-btn" onClick={onBack}>
          <ChevronLeft size={16} aria-hidden="true" />
          <span>返回工作桌</span>
        </button>
        <span className="desk-subview-header__title">
          执行记录 · {projection.runExecutions.length} 次
        </span>
      </div>

      <div className="desk-log-filters" role="tablist" aria-label="筛选执行记录">
        <button
          type="button"
          role="tab"
          aria-selected={filter === 'all'}
          className={`desk-log-chip ${filter === 'all' ? 'is-active' : ''}`}
          onClick={() => handleFilterChange('all')}
        >
          全部 {projection.runExecutions.length}
        </button>
        {residents.map(([name, role], id) => {
          const count = projection.byResident[id]?.length ?? 0;
          if (count === 0) return null;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={filter === id}
              className={`desk-log-chip ${filter === id ? 'is-active' : ''}`}
              onClick={() => handleFilterChange(id)}
            >
              {showTown ? name : role} {count}
            </button>
          );
        })}
      </div>

      {filteredTools.length === 0 ? (
        <div className="desk-empty">当前筛选下暂无执行记录</div>
      ) : (
        <div className="desk-log-list">
          {filteredTools.map((tool, index) => {
            const [residentId] = assignment(tool);
            const timeLabel = formatStepTime(tool.startedAt);
            return (
              <button
                type="button"
                key={tool.toolCallId}
                className="desk-log-row"
                onClick={() => onSelectTool(tool, filter)}
              >
                {showTown ? <ResidentFace id={residentId} /> : <Wrench size={15} aria-hidden />}
                <span className="desk-log-row__index">{timeLabel || `#${index + 1}`}</span>
                <span className="desk-log-row__title" title={tool.title}>
                  {tool.title}
                </span>
                <span className={`execution-status execution-status--${tool.status}`}>
                  {TOOL_STATUS_COPY[tool.status] ?? tool.status}
                </span>
                <span className="desk-log-row__elapsed">
                  {tool.status === 'running' ? '' : tool.elapsed}
                </span>
                <ChevronRight size={14} aria-hidden="true" />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
