import { AGENT_TOOL_NAMES } from '@harness/agent-protocol';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ToolCallView, WorkbenchState } from '../model/types';
import { projectWorkspaceDesk } from '../model/workspace-projection';
import { assignment } from './town/projection';
import { GlobalDeskView, ResidentDeskView } from './workspace-desk';
import { WorkbenchShell } from './workbench-views';

function tool(toolName: string, patch: Partial<ToolCallView> = {}): ToolCallView {
  return {
    runId: 'run',
    stepId: toolName,
    toolCallId: toolName,
    toolName,
    title: toolName,
    status: 'completed',
    elapsed: '1s',
    inputSummary: '市场',
    detail: '',
    ...patch,
  };
}

function state(executions: ToolCallView[]): WorkbenchState {
  return {
    runId: 'run',
    title: '工作空间',
    subtitle: '',
    activeView: 'tool_results',
    followMode: 'auto',
    open: true,
    sources: [],
    executions,
  };
}

function desk(input: WorkbenchState, residentId: number) {
  const projection = projectWorkspaceDesk(input);
  return render(
    <ResidentDeskView
      residentId={residentId}
      projection={projection}
      sources={input.sources}
      onSelectTool={vi.fn()}
      onOpenLog={vi.fn()}
    />,
  );
}

describe('resident tool coverage', () => {
  it('keeps external calls with 阿启 and background tasks with 阿森', () => {
    expect(assignment(tool('custom_query', { isExternal: true }))[0]).toBe(6);
    expect(assignment(tool('mcp_add_server'))[0]).toBe(6);
    for (const name of ['job_list', 'job_kill', 'job_output']) {
      expect(assignment(tool(name))[0]).toBe(2);
    }
  });

  it.each(Object.values(AGENT_TOOL_NAMES))('routes %s to a non-empty desk', (name) => {
    const call = tool(name);
    const [id, action] = assignment(call);
    expect(action).not.toBe('处理任务');
    const view = desk(state([call]), id);
    expect(view.container.querySelector('.desk-resident-empty')).toBeNull();
    expect(view.container.querySelector('.desk-section')).not.toBeNull();
  });

  it.each(['search_file', 'read_file', 'read_file_lines'])(
    'shows %s text in both the desk and focused detail',
    (name) => {
      const data = {
        fileId: 'id',
        fileName: '市场.txt',
        mediaType: 'text/plain',
        incomplete: false,
      };
      const text = '成交额同比增长';
      const result =
        name === 'search_file'
          ? { ...data, query: '市场', matches: [{ lineStart: 1, lineEnd: 1, text }] }
          : { ...data, scope: 'lines', startLine: 1, endLine: 1, lines: [{ line: 1, text }] };
      const input = state([tool(name, { outputPreview: JSON.stringify(result) })]);
      const view = desk(input, name === 'search_file' ? 0 : 1);
      fireEvent.click(screen.getByRole('button', { name: new RegExp(name) }));
      expect(screen.getByText(text)).toBeInTheDocument();
      view.unmount();
      render(
        <WorkbenchShell
          state={{
            ...input,
            followMode: 'pinned',
            focusTarget: { kind: 'tool_call', runId: 'run', stepId: name, toolCallId: name },
          }}
          onClose={vi.fn()}
          onViewChange={vi.fn()}
          onExecutionSelect={vi.fn()}
        />,
      );
      expect(screen.getByText(text)).toBeVisible();
    },
  );

  it('keeps unsuccessful fetches beside file reads', () => {
    const items = [
      { status: 'skipped', requestedUrl: 'https://example.org', detail: '网页已跳过' },
    ];
    desk(
      state([tool('web_fetch', { outputPreview: JSON.stringify({ items }) }), tool('read_file')]),
      1,
    );
    expect(screen.getByText('网页已跳过')).toBeVisible();
    expect(screen.getByRole('button', { name: /read_file/ })).toBeVisible();
  });

  it('only suppresses the execution represented by a delivered file', () => {
    const input = state([
      tool('create_report', { artifactId: 'report' }),
      tool('ppt_export', { status: 'failed' }),
      tool('create_file', { artifactId: 'missing' }),
    ]);
    input.artifacts = [
      {
        artifactId: 'report',
        fileId: 'file',
        fileKind: 'markdown',
        fileName: 'report.md',
        mediaType: 'text/markdown',
        size: 12,
        status: 'ready',
        createdAt: '2026-09-21T09:00:01.000Z',
      },
    ];
    expect(projectWorkspaceDesk(input).deskTools.map((t) => t.toolName)).toEqual([
      'ppt_export',
      'create_file',
    ]);
    desk(input, 3);
    expect(screen.getByText('report.md')).toBeVisible();
    expect(screen.getByRole('button', { name: /ppt_export/ })).toBeVisible();
    expect(screen.getByRole('button', { name: /create_file/ })).toBeVisible();
  });

  it('shows 排查详情 in the drawer footer for failed image_search tools', () => {
    const failed = tool('image_search', {
      status: 'failed',
      title: '搜索配图',
      inputSummary: '上海外滩',
      outputSummary: '图片搜索服务超时',
    });
    const onSelectTool = vi.fn();
    render(
      <GlobalDeskView
        projection={projectWorkspaceDesk(state([failed]))}
        sources={[]}
        onSelectTool={onSelectTool}
        onOpenLog={vi.fn()}
        renderFallbackTool={() => null}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /搜索配图/ }));
    const inspectBtn = screen.getByRole('button', { name: '排查详情' });
    expect(inspectBtn).toBeVisible();
    fireEvent.click(inspectBtn);
    expect(onSelectTool).toHaveBeenCalledWith(failed);
  });

  it('decouples 小葵 and 阿枫 desks and attributes bash artifacts to 阿森', () => {
    const input = state([tool('bash', { artifactId: 'chart-1' })]);
    input.artifacts = [
      {
        artifactId: 'chart-1',
        fileId: 'file-1',
        fileKind: 'xlsx',
        fileName: 'analysis.xlsx',
        mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        size: 2048,
        status: 'ready',
        createdAt: '2026-09-21T09:00:01.000Z',
      },
    ];
    const deliveryView = desk(input, 4);
    expect(screen.getByText('analysis.xlsx')).toBeVisible();
    expect(screen.getByText(/由 阿森 交付/)).toBeVisible();
    expect(screen.getByRole('button', { name: '下载' })).toBeVisible();
    deliveryView.unmount();

    desk(input, 3);
    expect(screen.queryByText('analysis.xlsx')).not.toBeInTheDocument();
    expect(screen.getByText('暂无创作成果')).toBeVisible();
  });
});
