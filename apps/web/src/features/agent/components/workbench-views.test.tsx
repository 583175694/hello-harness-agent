import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { ArtifactRef } from '@harness/agent-protocol';

import type * as ClientModule from '../../../api/client';

import { ConfirmProvider } from '../../../components/ui/confirm-provider';
import { AGENT_UI_COPY } from '../config/ui.constants';
import { DeliverableMarkdownPanel } from './deliverable-document-preview';
import { extractMarkdownHeadings } from './document-preview-utils';
import { WorkbenchShell } from './workbench-views';
import { workbenchAsideAriaLabel } from './workbench-labels';

vi.mock('../../../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof ClientModule>();
  return {
    ...actual,
    getArtifactPreview: vi.fn(async () => ({
      artifactId: 'artifact-1',
      content: '# Preview\n\nHello',
      contentType: 'text/markdown',
    })),
    loadArtifactPreviewImageObjectUrl: vi.fn(async () => 'blob:mock-image-preview'),
  };
});

function renderWorkbench(ui: ReactElement) {
  return render(<ConfirmProvider>{ui}</ConfirmProvider>);
}

describe('Workbench views', () => {
  it.each([
    ['failed', '运行失败'], ['cancelled', '已取消'], ['paused', '已暂停'],
    ['waiting_for_user', '等待你确认'], ['completed', '未完成'],
  ] as const)('distinguishes unfinished plan steps when the run is %s', (activityStatus, label) => {
    renderWorkbench(
      <WorkbenchShell
        state={{
          runId: 'run', title: '', subtitle: '', open: true, executions: [], sources: [],
          activeView: 'tool_results', followMode: 'auto', activityStatus,
          plan: { plan: [{ step: '继续核对', status: 'pending' }] },
        }}
        onClose={vi.fn()} onViewChange={vi.fn()} onExecutionSelect={vi.fn()}
      />,
    );
    const plan = within(screen.getByRole('region', { name: '任务计划' }));
    expect(plan.getByText(label)).toBeVisible();
    expect(plan.queryByText('全部计划步骤已完成')).toBeNull();
  });

  it('derives aside aria-label from the active tab', () => {
    expect(workbenchAsideAriaLabel({ activeView: 'deliverables', title: '网页检索' })).toBe(
      '文件 · 网页检索',
    );
    expect(workbenchAsideAriaLabel({ activeView: 'tool_results', title: '' })).toBe('工作空间');
  });

  it('shows follow pin and resume when the user pinned an older step', () => {
    const onResumeAutoFollow = vi.fn();
    const onScope = vi.fn();
    renderWorkbench(
      <WorkbenchShell
        state={{
          runId: 'run-1',
          title: '网页检索',
          subtitle: '2 次调用',
          activeView: 'tool_results',
          activityStatus: 'running',
          followMode: 'pinned',
          executions: [
            {
              toolCallId: 'call-1',
              runId: 'run-1',
              stepId: 'call-1',
              toolName: 'web_search',
              title: '搜索 A',
              detail: '',
              status: 'completed',
              elapsed: '1 秒',
              inputSummary: 'A',
            },
            {
              toolCallId: 'call-2',
              runId: 'run-1',
              stepId: 'call-2',
              toolName: 'web_search',
              title: '搜索 B',
              detail: '',
              status: 'running',
              elapsed: '进行中',
              inputSummary: 'B',
            },
          ],
          focusTarget: {
            kind: 'tool_call',
            runId: 'run-1',
            stepId: 'call-1',
            toolCallId: 'call-1',
          },
          sources: [],
          open: true,
        }}
        onClose={() => undefined}
        onViewChange={() => undefined}
        onExecutionSelect={() => undefined}
        onScope={onScope}
        onResumeAutoFollow={onResumeAutoFollow}
      />,
    );

    const resident = screen.getByRole('button', { name: '关注小麦' });
    expect(resident).toHaveAttribute('aria-pressed', 'true');
    // Clicking the highlighted resident while in tool detail exits detail and selects the resident desk.
    fireEvent.click(resident);
    expect(onScope).toHaveBeenCalledTimes(1);
    expect(onScope).toHaveBeenLastCalledWith({ kind: 'resident', id: 0 });
    expect(screen.queryByRole('button', { name: /^图书馆 ·/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^小麦 ·/ }));
    expect(onScope).toHaveBeenCalledTimes(2);
    expect(onScope).toHaveBeenLastCalledWith({ kind: 'resident', id: 0 });
    expect(onResumeAutoFollow).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /^小悠 ·/ }));
    expect(onScope).toHaveBeenCalledTimes(3);
    expect(onScope).toHaveBeenLastCalledWith({ kind: 'resident', id: 1 });
    fireEvent.click(screen.getByRole('button', { name: '回到最新' }));
    expect(onResumeAutoFollow).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('complementary', { name: '工作空间 · 网页检索' })).toBeInTheDocument();
  });

  it('renders resident desk in-place and drills into execution log and step detail', () => {
    const onScope = vi.fn();
    const onExecutionSelect = vi.fn();
    const resume = vi.fn();
    const scope = { kind: 'resident', id: 0 } as const;
    const executions = ['web_search', 'web_fetch', 'web_search'].map((toolName, i) => ({
      toolName,
      runId: 'run',
      toolCallId: String(i),
      stepId: String(i),
      title: 'step ' + i,
      detail: '',
      status: 'completed' as const,
      elapsed: '1s',
      inputSummary: 'query ' + i,
    }));
    renderWorkbench(
      <WorkbenchShell
        state={{
          runId: 'run',
          title: '',
          subtitle: '',
          open: true,
          scope,
          executions,
          sources: [],
          activeView: 'tool_results',
          followMode: 'pinned',
          focusTarget: { kind: 'tool_call', runId: 'run', toolCallId: '2', stepId: '2' },
        }}
        onScope={onScope}
        onResumeAutoFollow={resume}
        onClose={vi.fn()}
        onViewChange={vi.fn()}
        onExecutionSelect={onExecutionSelect}
      />,
    );
    expect(screen.getByText('检索关键词')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /小麦的执行记录/ }));
    expect(screen.getByRole('button', { name: '返回工作桌' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /step 0/ }));
    expect(onExecutionSelect).toHaveBeenCalledWith(executions[0]);
    expect(screen.getByRole('button', { name: '返回执行记录' })).toBeVisible();
    // Clicking the highlighted resident while in detail exits detail back to that resident desk.
    fireEvent.click(screen.getByRole('button', { name: '关注小麦' }));
    expect(onScope).toHaveBeenCalledTimes(1);
    expect(onScope).toHaveBeenLastCalledWith({ kind: 'resident', id: 0 });
    expect(screen.queryByRole('button', { name: '返回执行记录' })).not.toBeInTheDocument();
    expect(screen.getByText('检索关键词')).toBeVisible();
    // Once already on 小麦's desk (subview === null), clicking 小麦 again is a no-op.
    fireEvent.click(screen.getByRole('button', { name: /^小麦 ·/ }));
    expect(onScope).toHaveBeenCalledTimes(1);
    expect(resume).not.toHaveBeenCalled();
  });

  it('restores resident scope on back from detail and calls onReturnToDesk without jumping runs', () => {
    const onScope = vi.fn();
    const onExecutionSelect = vi.fn();
    const onReturnToDesk = vi.fn();
    const onResumeAutoFollow = vi.fn();
    const executions = [
      {
        toolName: 'web_search',
        runId: 'run-past',
        toolCallId: 'call-0',
        stepId: 'call-0',
        title: '搜索历史',
        detail: '',
        status: 'completed' as const,
        elapsed: '1s',
        inputSummary: 'query 0',
      },
    ];
    const baseState = {
      runId: 'run-past',
      title: '网页检索',
      subtitle: '',
      open: true,
      executions,
      sources: [],
      activeView: 'tool_results' as const,
      followMode: 'pinned' as const,
      focusTarget: { kind: 'tool_call' as const, runId: 'run-past', toolCallId: 'call-0', stepId: 'call-0' },
    };

    const { rerender } = renderWorkbench(
      <WorkbenchShell
        state={{ ...baseState, scope: { kind: 'resident', id: 0 } }}
        onScope={onScope}
        onExecutionSelect={onExecutionSelect}
        onReturnToDesk={onReturnToDesk}
        onResumeAutoFollow={onResumeAutoFollow}
        onClose={vi.fn()}
        onViewChange={vi.fn()}
      />,
    );

    // Drill from 小麦's desk into execution log -> step detail, mimicking app.tsx clearing scope.
    fireEvent.click(screen.getByRole('button', { name: /小麦的执行记录/ }));
    fireEvent.click(screen.getByRole('button', { name: /搜索历史/ }));
    expect(onExecutionSelect).toHaveBeenCalledWith(executions[0]);
    rerender(
      <ConfirmProvider>
        <WorkbenchShell
          state={{ ...baseState, scope: undefined }}
          onScope={onScope}
          onExecutionSelect={onExecutionSelect}
          onReturnToDesk={onReturnToDesk}
          onResumeAutoFollow={onResumeAutoFollow}
          onClose={vi.fn()}
          onViewChange={vi.fn()}
        />
      </ConfirmProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '返回执行记录' }));
    fireEvent.click(screen.getByRole('button', { name: '返回工作桌' }));
    expect(onScope).toHaveBeenCalledWith({ kind: 'resident', id: 0 });
    expect(onResumeAutoFollow).not.toHaveBeenCalled();

    // Direct detail without a resident scope returns via onReturnToDesk, not onResumeAutoFollow.
    rerender(
      <ConfirmProvider>
        <WorkbenchShell
          key="direct"
          state={{ ...baseState, scope: undefined }}
          onScope={onScope}
          onExecutionSelect={onExecutionSelect}
          onReturnToDesk={onReturnToDesk}
          onResumeAutoFollow={onResumeAutoFollow}
          onClose={vi.fn()}
          onViewChange={vi.fn()}
        />
      </ConfirmProvider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '返回工作桌' }));
    expect(onReturnToDesk).toHaveBeenCalledTimes(1);
    expect(onResumeAutoFollow).not.toHaveBeenCalled();
  });

  it('lists deliverables and opens in-workbench preview from the card', async () => {
    renderWorkbench(
      <WorkbenchShell
        state={{
          runId: 'run-1',
          title: '执行详情',
          subtitle: '当前运行',
          activeView: 'deliverables',
          activityStatus: 'completed',
          executions: [],
          followMode: 'auto',
          sources: [],
          artifacts: [
            {
              artifactId: 'artifact-1',
              fileId: 'file-1',
              fileName: 'result.md',
              mediaType: 'text/markdown',
              fileKind: 'markdown',
              size: 1024,
              status: 'ready',
              createdAt: '2026-09-10T00:00:00.000Z',
            },
          ],
          open: true,
        }}
        onClose={() => undefined}
        onViewChange={() => undefined}
        onExecutionSelect={() => undefined}
      />,
    );

    expect(screen.queryByRole('button', { name: '验证预览' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '更多操作 result.md' })).toBeVisible();

    fireEvent.click(screen.getByText('result.md'));
    await waitFor(() => expect(screen.getByText('Hello')).toBeVisible());
    expect(screen.getByRole('button', { name: '返回' })).toBeVisible();
  });

  it('renders immutable version history and confirms revise and restore actions', async () => {
    const onReviseArtifact = vi.fn();
    const onRestoreArtifact = vi.fn();
    const versions = [
      {
        artifactId: 'artifact-1',
        fileId: 'file-1',
        fileName: 'result.md',
        mediaType: 'text/markdown',
        fileKind: 'markdown' as const,
        size: 12,
        status: 'ready' as const,
        createdAt: '2026-09-10T00:00:00.000Z',
        seriesId: 'series-1',
        logicalName: 'result.md',
        versionNumber: 1,
        runId: 'run-version-1',
        operation: 'create' as const,
        isCurrent: false,
      },
      {
        artifactId: 'artifact-2',
        fileId: 'file-2',
        fileName: 'result.md',
        mediaType: 'text/markdown',
        fileKind: 'markdown' as const,
        size: 24,
        status: 'ready' as const,
        createdAt: '2026-09-10T01:00:00.000Z',
        seriesId: 'series-1',
        logicalName: 'result.md',
        versionNumber: 2,
        runId: 'run-version-2',
        operation: 'revise' as const,
        isCurrent: true,
        parentArtifactId: 'artifact-1',
        changeSummary: '补充第二节',
      },
    ];

    renderWorkbench(
      <WorkbenchShell
        state={{
          runId: 'run-version-2',
          title: '执行详情',
          subtitle: '当前运行',
          activeView: 'deliverables',
          activityStatus: 'completed',
          executions: [],
          followMode: 'auto',
          sources: [],
          artifactSeries: [
            {
              seriesId: 'series-1',
              sessionId: 'session-1',
              logicalName: 'result.md',
              currentArtifactId: 'artifact-2',
              createdAt: '2026-09-10T00:00:00.000Z',
              updatedAt: '2026-09-10T01:00:00.000Z',
              versions,
            },
          ],
          open: true,
        }}
        onClose={() => undefined}
        onViewChange={() => undefined}
        onExecutionSelect={() => undefined}
        onReviseArtifact={onReviseArtifact}
        onRestoreArtifact={onRestoreArtifact}
      />,
    );

    fireEvent.click(screen.getByText('result.md'));
    await waitFor(() => expect(screen.getByRole('button', { name: 'v1' })).toBeVisible());

    fireEvent.click(screen.getByRole('button', { name: 'v1' }));
    const menuTrigger = screen.getByRole('button', { name: '更多操作 result.md' });
    fireEvent.pointerDown(menuTrigger);
    fireEvent.click(menuTrigger);
    fireEvent.click(await screen.findByRole('menuitem', { name: '基于此版本修改' }));
    expect(onReviseArtifact).toHaveBeenCalledWith(versions[0]);

    fireEvent.pointerDown(menuTrigger);
    fireEvent.click(menuTrigger);
    fireEvent.click(await screen.findByRole('menuitem', { name: '恢复此版本' }));
    const dialog = await screen.findByRole('alertdialog');
    fireEvent.click(within(dialog).getByRole('button', { name: '恢复' }));
    await waitFor(() => expect(onRestoreArtifact).toHaveBeenCalledWith(versions[0]));
  });

  it('does not render a Context tab in the workbench', () => {
    renderWorkbench(
      <WorkbenchShell
        state={{
          runId: 'run-1',
          title: '执行详情',
          subtitle: '当前运行',
          activeView: 'tool_results',
          activityStatus: 'completed',
          executions: [],
          followMode: 'auto',
          sources: [],
          open: true,
        }}
        onClose={() => undefined}
        onViewChange={() => undefined}
        onExecutionSelect={() => undefined}
      />,
    );

    expect(screen.getByRole('tab', { name: '工作空间' })).toBeVisible();
    expect(screen.queryByRole('tab', { name: 'Context' })).not.toBeInTheDocument();
  });

  it('shows deliverable cards in 工作空间 and opens file preview from 查看', async () => {
    const onSelectArtifact = vi.fn();
    renderWorkbench(
      <WorkbenchShell
        state={{
          runId: 'run-1',
          title: '生成报告',
          subtitle: '1 次调用',
          activeView: 'tool_results',
          activityStatus: 'completed',
          executions: [
            {
              toolCallId: 'call-report',
              runId: 'run-1',
              stepId: 'call-report',
              toolName: 'create_report',
              title: '生成报告：走势复盘',
              detail: '生成报告已完成',
              status: 'completed',
              elapsed: '0.1 秒',
              inputSummary: '走势复盘',
              outputSummary: '生成报告：走势复盘',
              artifactId: 'artifact-report',
            },
          ],
          followMode: 'auto',
          sources: [],
          artifacts: [
            {
              artifactId: 'artifact-report',
              fileId: 'file-report',
              fileName: 'report.md',
              mediaType: 'text/markdown',
              fileKind: 'markdown',
              size: 12,
              status: 'ready',
              createdAt: '2026-09-21T09:00:01.000Z',
            },
          ],
          open: true,
        }}
        onClose={() => undefined}
        onViewChange={() => undefined}
        onExecutionSelect={() => undefined}
        onSelectArtifact={onSelectArtifact}
      />,
    );

    expect(screen.getByText('交付文件')).toBeVisible();
    expect(screen.getByText('report.md')).toBeVisible();
    expect(screen.queryByRole('region', { name: 'report.md 预览' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '查看' }));
    expect(onSelectArtifact).toHaveBeenCalledWith('artifact-report');
  });

  it('opens artifact detail when focus target points at a deliverable', async () => {
    renderWorkbench(
      <WorkbenchShell
        state={{
          runId: 'run-1',
          title: '交付文件',
          subtitle: '1 个文件',
          activeView: 'deliverables',
          activityStatus: 'completed',
          executions: [],
          followMode: 'pinned',
          sources: [],
          focusTarget: { kind: 'artifact', runId: 'run-1', artifactId: 'artifact-md' },
          artifacts: [
            {
              artifactId: 'artifact-md',
              fileId: 'file-md',
              fileName: '手册.md',
              mediaType: 'text/markdown',
              fileKind: 'markdown',
              size: 120,
              status: 'ready',
              createdAt: '2026-09-21T09:00:01.000Z',
            },
          ],
          open: true,
        }}
        onClose={() => undefined}
        onViewChange={() => undefined}
        onExecutionSelect={() => undefined}
      />,
    );

    expect(screen.getByRole('tab', { name: '文件' })).toHaveAttribute('aria-selected', 'true');
    await waitFor(() => expect(screen.getByText('Hello')).toBeVisible());
    expect(screen.getByRole('region', { name: '手册.md 预览' })).toBeInTheDocument();
  });

  it.each([
    {
      fileName: '审阅意见.docx',
      fileKind: 'docx' as const,
      mediaType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    },
    {
      fileName: '摘要.pdf',
      fileKind: 'pdf' as const,
      mediaType: 'application/pdf',
    },
    {
      fileName: '数据.xlsx',
      fileKind: 'xlsx' as const,
      mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    },
  ])(
    'previews normalized $fileKind deliverables via preview API',
    async ({ fileName, fileKind, mediaType }) => {
      renderWorkbench(
        <WorkbenchShell
          state={{
            runId: 'run-office',
            title: '交付文件',
            subtitle: '1 个文件',
            activeView: 'deliverables',
            activityStatus: 'completed',
            executions: [],
            followMode: 'auto',
            sources: [],
            artifacts: [
              {
                artifactId: 'artifact-office',
                fileId: 'file-office',
                fileName,
                mediaType,
                fileKind,
                size: 4096,
                status: 'ready',
                createdAt: '2026-09-21T09:00:01.000Z',
              },
            ],
            open: true,
          }}
          onClose={() => undefined}
          onViewChange={() => undefined}
          onExecutionSelect={() => undefined}
        />,
      );

      fireEvent.click(screen.getByText(fileName));
      await waitFor(() => expect(screen.getByText('Hello')).toBeVisible());
      expect(screen.getByRole('note')).toHaveTextContent(
        AGENT_UI_COPY.deliverableBinaryFormatPreviewNotice,
      );
      expect(screen.queryByText(/暂不支持内联预览/u)).not.toBeInTheDocument();
      expect(screen.getByRole('region', { name: `${fileName} 预览` })).toBeInTheDocument();
    },
  );

  it('previews image artifacts inline via preview URL', async () => {
    renderWorkbench(
      <WorkbenchShell
        state={{
          runId: 'run-image',
          title: '截图',
          subtitle: '1 个文件',
          activeView: 'deliverables',
          activityStatus: 'completed',
          executions: [],
          followMode: 'auto',
          sources: [],
          artifacts: [
            {
              artifactId: 'artifact-image',
              fileId: 'file-image',
              fileName: 'preview.png',
              mediaType: 'image/png',
              fileKind: 'image',
              size: 872_000,
              status: 'ready',
              createdAt: '2026-09-21T09:00:01.000Z',
            },
          ],
          open: true,
        }}
        onClose={() => undefined}
        onViewChange={() => undefined}
        onExecutionSelect={() => undefined}
      />,
    );

    fireEvent.click(screen.getByText('preview.png'));
    const region = screen.getByRole('region', { name: 'preview.png 预览' });
    await waitFor(() =>
      expect(within(region).getByRole('img', { name: 'preview.png' })).toHaveAttribute(
        'src',
        'blob:mock-image-preview',
      ),
    );
    expect(screen.queryByText(/暂不支持内联预览/u)).not.toBeInTheDocument();
  });

  it('previews pptx deliverables via normalized preview API', async () => {
    renderWorkbench(
      <WorkbenchShell
        state={{
          runId: 'run-pptx',
          title: '演示文稿',
          subtitle: '1 个文件',
          activeView: 'deliverables',
          activityStatus: 'completed',
          executions: [],
          followMode: 'auto',
          sources: [],
          artifacts: [
            {
              artifactId: 'artifact-pptx',
              fileId: 'file-pptx',
              fileName: 'slides.pptx',
              mediaType:
                'application/vnd.openxmlformats-officedocument.presentationml.presentation',
              fileKind: 'pptx' satisfies ArtifactRef['fileKind'],
              size: 4096,
              status: 'ready',
              createdAt: '2026-09-21T09:00:01.000Z',
            },
          ],
          open: true,
        }}
        onClose={() => undefined}
        onViewChange={() => undefined}
        onExecutionSelect={() => undefined}
      />,
    );

    fireEvent.click(screen.getByText('slides.pptx'));
    await waitFor(() => expect(screen.getByText('Hello')).toBeVisible());
    expect(screen.queryByText(/暂不支持内联预览/u)).not.toBeInTheDocument();
  });

  it('does not render a full output download button for truncated MCP tool results', () => {
    renderWorkbench(
      <WorkbenchShell
        state={{
          runId: 'run-mcp',
          title: '工具执行',
          subtitle: '1 次调用',
          activeView: 'tool_results',
          activityStatus: 'completed',
          executions: [
            {
              toolCallId: 'call-mcp-1',
              runId: 'run-mcp',
              stepId: 'call-mcp-1',
              toolName: 'mcp__demo__query',
              title: '查询数据',
              detail: '已完成',
              status: 'completed',
              elapsed: '0.5 秒',
              inputSummary: 'query',
              outputRef: 'tool-outputs/call-mcp-1.json',
              outputPreview: '{"ok":true}',
              outputPreviewTruncated: true,
            },
          ],
          followMode: 'pinned',
          focusTarget: {
            kind: 'tool_call',
            runId: 'run-mcp',
            stepId: 'call-mcp-1',
            toolCallId: 'call-mcp-1',
          },
          sources: [],
          open: true,
        }}
        onClose={() => undefined}
        onViewChange={() => undefined}
        onExecutionSelect={() => undefined}
      />,
    );

    expect(screen.queryByRole('button', { name: '查看完整输出' })).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: '工具返回 JSON' })).toBeInTheDocument();
    expect(screen.getByText('查看调用参数')).toBeInTheDocument();
  });

  it('renders JSON outputPreview and does not show in-flight placeholder for completed builtin tools', () => {
    renderWorkbench(
      <WorkbenchShell
        state={{
          runId: 'run-builtin-preview',
          title: '工具执行',
          subtitle: '1 次调用',
          activeView: 'tool_results',
          activityStatus: 'completed',
          executions: [
            {
              toolCallId: 'call-read-1',
              runId: 'run-builtin-preview',
              stepId: 'call-read-1',
              toolName: 'read_file',
              title: '读取文件',
              detail: '文件读取已完成',
              status: 'completed',
              elapsed: '0.2 秒',
              inputSummary: 'file-1 · 1-20 行',
              outputSummary: '读取 1 行文件内容',
              outputPreview: '{"lines":[{"lineNumber":1,"text":"hello"}]}',
            },
          ],
          followMode: 'pinned',
          focusTarget: {
            kind: 'tool_call',
            runId: 'run-builtin-preview',
            stepId: 'call-read-1',
            toolCallId: 'call-read-1',
          },
          sources: [],
          open: true,
        }}
        onClose={() => undefined}
        onViewChange={() => undefined}
        onExecutionSelect={() => undefined}
      />,
    );

    expect(screen.queryByText('执行中，结果尚未生成')).not.toBeInTheDocument();
    expect(screen.getByText('读取 1 行文件内容')).toBeVisible();
    expect(screen.getByRole('region', { name: '工具返回 JSON' })).toBeInTheDocument();
    expect(screen.getByText('"hello"')).toBeInTheDocument();
  });

  it('renders web_fetch JSON responses with JsonViewer and summary banner', () => {
    renderWorkbench(
      <WorkbenchShell
        state={{
          runId: 'run-fetch-json',
          title: '网页检索',
          subtitle: '1 次调用 · 1 个来源',
          activeView: 'tool_results',
          activityStatus: 'completed',
          executions: [
            {
              toolCallId: 'call-fetch-1',
              runId: 'run-fetch-json',
              stepId: 'call-fetch-1',
              toolName: 'web_fetch',
              title: '读取 2 个网页',
              detail: '网页原文读取已完成',
              status: 'completed',
              elapsed: '755 毫秒',
              inputSummary: '2 个网页 · 上证指数',
              outputSummary: '成功 1 个，失败 1 个，跳过 0 个，网络请求 2 次，提取 1 段原文',
            },
          ],
          followMode: 'pinned',
          focusTarget: {
            kind: 'tool_call',
            runId: 'run-fetch-json',
            stepId: 'call-fetch-1',
            toolCallId: 'call-fetch-1',
          },
          sources: [
            {
              id: 'F1',
              kind: 'fetched',
              title: 'push2.eastmoney.com',
              domain: 'push2.eastmoney.com',
              url: 'https://push2.eastmoney.com/api/qt/clist/get',
              excerpt: '{"rc":0,"data":{"total":7}}',
              time: '2026-11-27 12:00:00',
              contentType: 'application/json',
              cacheStatus: 'miss',
              used: true,
              toolCallIds: ['call-fetch-1'],
              passages: [
                {
                  passageId: 'p1',
                  text: '{"rc":0,"data":{"total":7}}',
                  locator: {
                    kind: 'web_text',
                    quote: { exact: '{"rc":0,"data":{"total":7}}' },
                    position: { start: 0, end: 27 },
                  },
                },
              ],
            },
          ],
          open: true,
        }}
        onClose={() => undefined}
        onViewChange={() => undefined}
        onExecutionSelect={() => undefined}
      />,
    );

    expect(
      screen.getByText('成功 1 个，失败 1 个，跳过 0 个，网络请求 2 次，提取 1 段原文'),
    ).toBeInTheDocument();
    expect(screen.getByText('push2.eastmoney.com')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: '网页返回 JSON' })).toBeInTheDocument();
    expect(screen.getByText('"total"')).toBeInTheDocument();
  });

  it('renders web_fetch article passages with section path and metadata', () => {
    renderWorkbench(
      <WorkbenchShell
        state={{
          runId: 'run-fetch-article',
          title: '网页检索',
          subtitle: '1 次调用 · 1 个来源',
          activeView: 'tool_results',
          activityStatus: 'completed',
          executions: [
            {
              toolCallId: 'call-fetch-2',
              runId: 'run-fetch-article',
              stepId: 'call-fetch-2',
              toolName: 'web_fetch',
              title: '读取 1 个网页',
              detail: '网页原文读取已完成',
              status: 'completed',
              elapsed: '0.4 秒',
              inputSummary: '1 个网页',
              outputSummary: '成功 1 个，失败 0 个，跳过 0 个，网络请求 1 次，提取 1 段原文',
            },
          ],
          followMode: 'pinned',
          focusTarget: {
            kind: 'tool_call',
            runId: 'run-fetch-article',
            stepId: 'call-fetch-2',
            toolCallId: 'call-fetch-2',
          },
          sources: [
            {
              id: 'F1',
              kind: 'fetched',
              title: 'A股复盘文章',
              domain: 'news.example.com',
              url: 'https://news.example.com/a-share',
              excerpt: '摘要文本',
              time: '2026-11-27 12:00:00',
              contentType: 'text/html',
              cacheStatus: 'hit',
              toolCallIds: ['call-fetch-2'],
              passages: [
                {
                  passageId: 'p1',
                  text: '今日沪指缩量微涨，成交额维持高位。',
                  locator: {
                    kind: 'web_text',
                    sectionPath: ['市场综述'],
                    quote: { exact: '今日沪指缩量微涨，成交额维持高位。' },
                    position: { start: 0, end: 18 },
                  },
                },
              ],
            },
          ],
          open: true,
        }}
        onClose={() => undefined}
        onViewChange={() => undefined}
        onExecutionSelect={() => undefined}
      />,
    );

    expect(screen.getByText('A股复盘文章')).toBeInTheDocument();
    expect(screen.getByText('news.example.com')).toBeInTheDocument();
    expect(screen.getByText('市场综述')).toBeInTheDocument();
    expect(screen.getByText('今日沪指缩量微涨，成交额维持高位。')).toBeInTheDocument();
  });

  it('does not leak unrelated sources into a failed web_fetch step and renders per-URL failure details', () => {
    renderWorkbench(
      <WorkbenchShell
        state={{
          runId: 'run-fetch-failed',
          title: '网页检索',
          subtitle: '2 次调用 · 1 个来源',
          activeView: 'tool_results',
          activityStatus: 'completed',
          executions: [
            {
              toolCallId: 'call-fetch-fail',
              runId: 'run-fetch-failed',
              stepId: 'call-fetch-fail',
              toolName: 'web_fetch',
              title: '读取 2 个网页',
              detail: '网页原文读取已完成',
              status: 'completed',
              elapsed: '117 毫秒',
              inputSummary: '2 个网页 · 行业板块 涨幅',
              outputSummary: '成功 0 个，失败 2 个，跳过 0 个，网络请求 2 次，提取 0 段原文',
              outputPreview: JSON.stringify({
                items: [
                  {
                    requestedUrl: 'https://quote.eastmoney.com/center/boardlist.html',
                    status: 'failed',
                    code: 'FETCH_JS_RENDER_REQUIRED',
                    detail: '网页需要执行 JavaScript 后才能读取正文。',
                  },
                  {
                    requestedUrl: 'https://vip.stock.example.com/blocked',
                    status: 'failed',
                    code: 'FETCH_UPSTREAM_FAILED',
                    detail: '网页来源返回不可用响应。',
                  },
                ],
              }),
            },
          ],
          followMode: 'pinned',
          focusTarget: {
            kind: 'tool_call',
            runId: 'run-fetch-failed',
            stepId: 'call-fetch-fail',
            toolCallId: 'call-fetch-fail',
          },
          sources: [
            {
              id: 'F1',
              kind: 'fetched',
              title: 'push2.eastmoney.com',
              domain: 'push2.eastmoney.com',
              url: 'https://push2.eastmoney.com/api/qt/clist/get',
              excerpt: '{"rc":0}',
              time: '2026-11-27 12:00:00',
              contentType: 'application/json',
              toolCallIds: ['other-call-id'],
            },
          ],
          open: true,
        }}
        onClose={() => undefined}
        onViewChange={() => undefined}
        onExecutionSelect={() => undefined}
      />,
    );

    expect(screen.queryByText('push2.eastmoney.com')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: '未读取成功的网页' })).toBeInTheDocument();
    expect(
      screen.getByText('https://quote.eastmoney.com/center/boardlist.html'),
    ).toBeInTheDocument();
    expect(screen.getByText('FETCH_JS_RENDER_REQUIRED')).toBeInTheDocument();
    expect(screen.getByText('网页需要执行 JavaScript 后才能读取正文。')).toBeInTheDocument();
  });

  it('supports ArrowLeft, ArrowRight, Home, and End keyboard navigation across workbench tabs', () => {
    const onViewChange = vi.fn();
    renderWorkbench(
      <WorkbenchShell
        state={{
          runId: 'run-1',
          title: '工作台',
          subtitle: '',
          activeView: 'tool_results',
          activityStatus: 'completed',
          followMode: 'auto',
          executions: [],
          sources: [],
          artifacts: [
            {
              artifactId: 'art-1',
              fileId: 'file-1',
              fileName: '报告.md',
              mediaType: 'text/markdown',
              fileKind: 'markdown',
              size: 120,
              status: 'ready',
              createdAt: '2026-09-10T00:00:00.000Z',
            },
          ],
          open: true,
        }}
        onClose={() => undefined}
        onViewChange={onViewChange}
        onExecutionSelect={() => undefined}
      />,
    );

    const liveTab = screen.getByRole('tab', {
      name: AGENT_UI_COPY.workbenchTabLabels.toolResults,
    });
    const deliverablesTab = screen.getByRole('tab', {
      name: AGENT_UI_COPY.workbenchTabLabels.deliverables,
    });

    expect(screen.queryByRole('tab', { name: '小镇' })).toBeNull();
    liveTab.focus();
    fireEvent.keyDown(liveTab, { key: 'ArrowRight' });
    expect(onViewChange).toHaveBeenCalledWith('deliverables');
    expect(deliverablesTab).toHaveFocus();

    fireEvent.keyDown(deliverablesTab, { key: 'ArrowRight' });
    expect(onViewChange).toHaveBeenCalledWith('tool_results');
    expect(liveTab).toHaveFocus();

    fireEvent.keyDown(liveTab, { key: 'ArrowLeft' });
    expect(onViewChange).toHaveBeenCalledWith('deliverables');
    expect(deliverablesTab).toHaveFocus();

    fireEvent.keyDown(deliverablesTab, { key: 'Home' });
    expect(onViewChange).toHaveBeenCalledWith('tool_results');
    expect(liveTab).toHaveFocus();

    fireEvent.keyDown(liveTab, { key: 'End' });
    expect(onViewChange).toHaveBeenCalledWith('deliverables');
    expect(deliverablesTab).toHaveFocus();
  });

  it('extracts markdown headings (ignoring code fences) and renders floating TOC when >= 3 headings', async () => {
    const markdown = [
      '# 概览',
      '```markdown',
      '# 代码块里的标题应忽略',
      '```',
      '## 市场规模',
      '### 细分赛道',
    ].join('\n');

    expect(extractMarkdownHeadings(markdown)).toEqual([
      { index: 0, level: 1, text: '概览' },
      { index: 1, level: 2, text: '市场规模' },
      { index: 2, level: 3, text: '细分赛道' },
    ]);

    render(<DeliverableMarkdownPanel content={markdown} showFormatNotice={false} />);
    await act(() => vi.dynamicImportSettled());
    const tocTrigger = screen.getByRole('button', { name: '文档目录，共 3 节' });
    expect(tocTrigger).toBeInTheDocument();
    fireEvent.click(tocTrigger);
    expect(screen.getByRole('navigation', { name: '文档目录' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '市场规模' })).toBeInTheDocument();
  });

  it('renders bundle download button when multiple artifacts are present and invokes onDownloadAll', () => {
    const onDownloadAll = vi.fn();
    renderWorkbench(
      <WorkbenchShell
        state={{
          runId: 'run-bundle',
          title: '交付文件',
          subtitle: '',
          activeView: 'deliverables',
          activityStatus: 'completed',
          executions: [],
          followMode: 'auto',
          sources: [],
          artifacts: [
            {
              artifactId: 'art-1',
              fileId: 'file-1',
              fileName: '报告.pdf',
              mediaType: 'application/pdf',
              fileKind: 'pdf',
              size: 1200,
              status: 'ready',
              createdAt: '2026-12-03T00:00:00.000Z',
            },
            {
              artifactId: 'art-2',
              fileId: 'file-2',
              fileName: '数据.xlsx',
              mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
              fileKind: 'xlsx',
              size: 800,
              status: 'ready',
              createdAt: '2026-12-03T00:00:01.000Z',
            },
          ],
          open: true,
        }}
        onClose={() => undefined}
        onViewChange={() => undefined}
        onExecutionSelect={() => undefined}
        onDownloadAll={onDownloadAll}
      />,
    );

    expect(screen.getByText('共 2 个文件')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '打包下载' }));
    expect(onDownloadAll).toHaveBeenCalledTimes(1);
  });

  it('deduplicates raw JSON outputSummary above JsonViewer for persisted get_current_time', () => {
    const rawJson =
      '{"iso":"2026-12-25T12:04:08.809Z","date":"2026-12-25","time":"20:04:08","weekday":"星期五","timezone":"Asia/Shanghai"}';
    renderWorkbench(
      <WorkbenchShell
        state={{
          runId: 'run-time',
          title: '工具执行',
          subtitle: '1 次调用',
          activeView: 'tool_results',
          activityStatus: 'completed',
          executions: [
            {
              toolCallId: 'call-time-1',
              runId: 'run-time',
              stepId: 'call-time-1',
              toolName: 'get_current_time',
              title: '获取当前日期和时间',
              detail: '工具调用已完成',
              status: 'completed',
              elapsed: '7 毫秒',
              inputSummary: '获取当前日期和时间',
              outputSummary: rawJson,
              outputPreview: rawJson,
            },
          ],
          followMode: 'pinned',
          focusTarget: {
            kind: 'tool_call',
            runId: 'run-time',
            stepId: 'call-time-1',
            toolCallId: 'call-time-1',
          },
          sources: [],
          open: true,
        }}
        onClose={() => undefined}
        onViewChange={() => undefined}
        onExecutionSelect={() => undefined}
      />,
    );

    expect(screen.queryByText(rawJson)).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: '工具返回 JSON' })).toBeInTheDocument();
    expect(screen.getByText('小满 · 7 毫秒')).toBeVisible();
  });

  it('renders tool_search output only once when outputSummary and outputPreview differ only by punctuation', () => {
    renderWorkbench(
      <WorkbenchShell
        state={{
          runId: 'run-tool-search',
          title: '工具执行',
          subtitle: '1 次调用',
          activeView: 'tool_results',
          activityStatus: 'completed',
          executions: [
            {
              toolCallId: 'call-search-1',
              runId: 'run-tool-search',
              stepId: 'call-search-1',
              toolName: 'tool_search',
              title: '检索工具：trade_cal',
              detail: '工具检索已完成',
              status: 'completed',
              elapsed: '3 毫秒',
              inputSummary: 'trade_cal',
              outputSummary: '找到 1 个工具：tushareMcp · trade_cal',
              outputPreview: '找到 1 个工具: tushareMcp · trade_cal',
            },
          ],
          followMode: 'pinned',
          focusTarget: {
            kind: 'tool_call',
            runId: 'run-tool-search',
            stepId: 'call-search-1',
            toolCallId: 'call-search-1',
          },
          sources: [],
          open: true,
        }}
        onClose={() => undefined}
        onViewChange={() => undefined}
        onExecutionSelect={() => undefined}
      />,
    );

    expect(screen.getAllByText(/找到 1 个工具[:：]?\s*tushareMcp · trade_cal/)).toHaveLength(1);
    expect(screen.getByText('找到 1 个工具：tushareMcp · trade_cal')).toBeVisible();
  });

  it('does not duplicate MCP inputSummary as summary above JsonViewer', () => {
    const { container } = renderWorkbench(
      <WorkbenchShell
        state={{
          runId: 'run-mcp-dedupe',
          title: '工具执行',
          subtitle: '1 次调用',
          activeView: 'tool_results',
          activityStatus: 'completed',
          executions: [
            {
              toolCallId: 'call-mcp-dedupe',
              runId: 'run-mcp-dedupe',
              stepId: 'call-mcp-dedupe',
              toolName: 'mcp__tushareMcp__index_daily',
              title: 'tushareMcp · index_daily',
              detail: '工具调用已完成',
              status: 'completed',
              elapsed: '120 毫秒',
              inputSummary: 'ts_code=000001.SH',
              outputSummary: 'ts_code=000001.SH',
              outputPreview: '{"items":[["000001.SH",3300]]}',
            },
          ],
          followMode: 'pinned',
          focusTarget: {
            kind: 'tool_call',
            runId: 'run-mcp-dedupe',
            stepId: 'call-mcp-dedupe',
            toolCallId: 'call-mcp-dedupe',
          },
          sources: [],
          open: true,
        }}
        onClose={() => undefined}
        onViewChange={() => undefined}
        onExecutionSelect={() => undefined}
      />,
    );

    expect(container.querySelector('.tool-detail-summary')).not.toBeInTheDocument();
    expect(screen.getByRole('region', { name: '工具返回 JSON' })).toBeInTheDocument();
    expect(screen.getByText('查看调用参数')).toBeInTheDocument();
    expect(screen.getAllByText('ts_code=000001.SH')).toHaveLength(1);
  });

  it('renders search queries as surface list rows and filters discovered sources by query', () => {
    renderWorkbench(
      <WorkbenchShell
        state={{
          runId: 'run-search-desk',
          title: '网页检索',
          subtitle: '2 次调用 · 3 个来源',
          activeView: 'tool_results',
          activityStatus: 'completed',
          scope: { kind: 'resident', id: 0 },
          executions: [
            {
              toolCallId: 'search-1',
              runId: 'run-search-desk',
              stepId: 'search-1',
              toolName: 'web_search',
              title: '搜索：A股 本周 复盘',
              detail: '',
              status: 'completed',
              elapsed: '0.4 秒',
              inputSummary: 'A股 本周 复盘',
            },
            {
              toolCallId: 'search-2',
              runId: 'run-search-desk',
              stepId: 'search-2',
              toolName: 'web_search',
              title: '搜索：创业板指 周线',
              detail: '',
              status: 'completed',
              elapsed: '0.5 秒',
              inputSummary: '创业板指 周线',
            },
          ],
          sources: [
            {
              id: 'R1',
              kind: 'clue',
              title: '来源一',
              domain: 'a.example.com',
              url: 'https://a.example.com/1',
              excerpt: '摘要一',
              time: '2026-12-25 12:00:00',
              toolCallIds: ['search-1'],
            },
            {
              id: 'R2',
              kind: 'clue',
              title: '来源二',
              domain: 'b.example.com',
              url: 'https://b.example.com/2',
              excerpt: '摘要二',
              time: '2026-12-25 12:00:00',
              toolCallIds: ['search-1'],
            },
            {
              id: 'R3',
              kind: 'clue',
              title: '来源三',
              domain: 'c.example.com',
              url: 'https://c.example.com/3',
              excerpt: '摘要三',
              time: '2026-12-25 12:00:00',
              toolCallIds: ['search-2'],
            },
          ],
          followMode: 'auto',
          open: true,
        }}
        onClose={() => undefined}
        onViewChange={() => undefined}
        onExecutionSelect={() => undefined}
      />,
    );

    const querySection = screen.getByRole('region', { name: '检索关键词' });
    const firstQueryBtn = within(querySection).getByRole('button', { name: /A股 本周 复盘/ });
    const secondQueryBtn = within(querySection).getByRole('button', { name: /创业板指 周线/ });

    expect(firstQueryBtn).toHaveTextContent('2 条');
    expect(secondQueryBtn).toHaveTextContent('1 条');
    expect(firstQueryBtn).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('3 条')).toBeVisible();

    fireEvent.click(firstQueryBtn);
    expect(firstQueryBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('2 / 3 条')).toBeVisible();
    expect(screen.getByText('来源一')).toBeVisible();
    expect(screen.getByText('来源二')).toBeVisible();
    expect(screen.queryByText('来源三')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '显示全部' }));
    expect(firstQueryBtn).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('3 条')).toBeVisible();
    expect(screen.getByText('来源三')).toBeVisible();

    fireEvent.click(secondQueryBtn);
    expect(secondQueryBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('1 / 3 条')).toBeVisible();
    expect(screen.queryByText('来源一')).not.toBeInTheDocument();
    expect(screen.getByText('来源三')).toBeVisible();

    fireEvent.click(secondQueryBtn);
    expect(secondQueryBtn).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByText('3 条')).toBeVisible();
  });

  it('shows image searches on the desk and scopes conversation details to one call', () => {
    const executions = ['上海', '深圳', '旧记录'].map((query, id) => ({
      toolCallId: String(id),
      stepId: String(id),
      toolName: 'image_search',
      runId: 'run',
      inputSummary: query,
      title: '搜索图片：' + query,
      detail: '',
      elapsed: '1 秒',
      status: 'completed' as const,
      resultCount: 1,
      imageResults:
        id === 2
          ? undefined
          : [
              {
                id: String(id),
                provider: 'pexels',
                url: '/api/media/images/pexels-' + id + '.jpg',
                alt: query,
                width: 800,
                height: 600,
              },
            ],
    }));
    const state = {
      runId: 'run',
      title: '检索',
      subtitle: '',
      activeView: 'tool_results',
      open: true,
      followMode: 'pinned',
      executions,
      sources: [],
    } as const;
    const handlers = { onClose: vi.fn(), onViewChange: vi.fn(), onExecutionSelect: vi.fn() };
    const desk = renderWorkbench(
      <WorkbenchShell
        {...handlers}
        state={{ ...state, sources: [], scope: { kind: 'resident', id: 0 } }}
      />,
    );
    expect(screen.queryByText('暂无检索记录')).not.toBeInTheDocument();
    expect(screen.getByAltText('上海')).toBeVisible();
    expect(screen.getByAltText('深圳')).toBeVisible();
    expect(screen.getByText(/历史记录未保存图片预览/)).toBeVisible();
    const web = {
      ...executions[0]!,
      toolCallId: 'web',
      stepId: 'web',
      toolName: 'web_search',
      title: '搜索网页',
      inputSummary: '市场新闻',
      imageResults: undefined,
    };
    desk.rerender(
      <ConfirmProvider>
        <WorkbenchShell
          {...handlers}
          state={{
            ...state,
            sources: [],
            executions: [...executions, web],
            scope: { kind: 'resident', id: 0 },
          }}
        />
      </ConfirmProvider>,
    );
    expect(screen.getByText('市场新闻')).toBeVisible();
    expect(screen.getByAltText('上海')).toBeVisible();
    desk.unmount();
    renderWorkbench(
      <WorkbenchShell
        {...handlers}
        state={{
          ...state,
          sources: [],
          focusTarget: { kind: 'tool_call', runId: 'run', toolCallId: '1', stepId: '1' },
        }}
      />,
    );
    expect(screen.queryByAltText('上海')).not.toBeInTheDocument();
    const image = screen.getByAltText('深圳');
    expect(image).toHaveAttribute('src', '/api/media/images/pexels-1.jpg');
    fireEvent.error(image);
    expect(screen.getByText('图片已失效')).toBeVisible();
  });

  it('highlights 查看总览 in global view and keeps resident bar synced with scope and log filters', () => {
    const onResumeAutoFollow = vi.fn();
    const baseExecutions = [
      {
        toolCallId: 'exec-search',
        runId: 'run-scope-sync',
        stepId: 'exec-search',
        toolName: 'web_search',
        title: '搜索 A股',
        detail: '',
        status: 'completed' as const,
        elapsed: '0.4 秒',
        inputSummary: 'A股',
      },
      {
        toolCallId: 'exec-mcp',
        runId: 'run-scope-sync',
        stepId: 'exec-mcp',
        toolName: 'mcp__tushareMcp__daily',
        title: 'tushareMcp · daily',
        detail: '',
        status: 'completed' as const,
        elapsed: '0.2 秒',
        inputSummary: 'ts_code=000001.SH',
      },
    ];

    const { rerender } = renderWorkbench(
      <WorkbenchShell
        state={{
          runId: 'run-scope-sync',
          title: '工具执行',
          subtitle: '2 次调用',
          activeView: 'tool_results',
          activityStatus: 'completed',
          followMode: 'auto',
          executions: baseExecutions,
          focusTarget: {
            kind: 'tool_call',
            runId: 'run-scope-sync',
            stepId: 'exec-search',
            toolCallId: 'exec-search',
          },
          sources: [],
          open: true,
        }}
        onClose={() => undefined}
        onViewChange={() => undefined}
        onExecutionSelect={() => undefined}
        onResumeAutoFollow={onResumeAutoFollow}
      />,
    );

    expect(screen.getByRole('button', { name: '查看总览' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: '关注小麦' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(screen.getByRole('button', { name: '关注阿启' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    // Opening execution log from global view keeps 查看总览 highlighted; switching filter syncs highlight.
    fireEvent.click(screen.getByRole('button', { name: /执行记录 · 2 次/ }));
    expect(screen.getByRole('button', { name: '查看总览' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    const logTabs = screen.getByRole('tablist', { name: '筛选执行记录' });
    fireEvent.click(within(logTabs).getByRole('tab', { name: /阿启/ }));
    expect(screen.getByRole('button', { name: '关注阿启' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: '查看总览' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    fireEvent.click(within(logTabs).getByRole('tab', { name: /全部/ }));
    expect(screen.getByRole('button', { name: '查看总览' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: '关注阿启' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    fireEvent.click(screen.getByRole('button', { name: '返回工作桌' }));

    // When scoped to a resident, that resident is highlighted and clicking 查看总览 resumes auto-follow.
    rerender(
      <ConfirmProvider>
        <WorkbenchShell
          state={{
            runId: 'run-scope-sync',
            title: '工具执行',
            subtitle: '2 次调用',
            activeView: 'tool_results',
            activityStatus: 'completed',
            followMode: 'pinned',
            scope: { kind: 'resident', id: 0 },
            executions: baseExecutions,
            focusTarget: {
              kind: 'tool_call',
              runId: 'run-scope-sync',
              stepId: 'exec-search',
              toolCallId: 'exec-search',
            },
            sources: [],
            open: true,
          }}
          onClose={() => undefined}
          onViewChange={() => undefined}
          onExecutionSelect={() => undefined}
          onResumeAutoFollow={onResumeAutoFollow}
        />
      </ConfirmProvider>,
    );

    expect(screen.getByRole('button', { name: '关注小麦' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: '查看总览' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    fireEvent.click(screen.getByRole('button', { name: '关注小麦' }));
    fireEvent.click(screen.getByRole('button', { name: /^小麦 ·/ }));
    expect(onResumeAutoFollow).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '查看总览' }));
    expect(onResumeAutoFollow).toHaveBeenCalledTimes(1);
  });

  it('can switch to text categories and remember them across workspace mounts', () => {
    const onScope = vi.fn();
    const shell = (
      <WorkbenchShell
        state={{
          runId: 'plain', title: '', subtitle: '', open: true, executions: [], sources: [],
          activeView: 'tool_results', followMode: 'auto', activityStatus: 'running',
          plan: { plan: [{ step: '核查资料', status: 'in_progress' }] },
        }}
        onClose={vi.fn()} onViewChange={vi.fn()} onExecutionSelect={vi.fn()} onScope={onScope}
      />
    );
    const first = renderWorkbench(shell);
    fireEvent.click(screen.getByRole('button', { name: '隐藏像素小镇' }));
    expect(first.container.querySelector('.town-map,.town-face')).toBeNull();
    expect(screen.getByText('核查资料')).toBeVisible();
    first.unmount();
    const next = renderWorkbench(shell);
    expect(next.container.querySelector('.town-map,.town-face')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '检索' }));
    expect(onScope).toHaveBeenCalledWith({ kind: 'resident', id: 0 });
    fireEvent.click(screen.getByRole('button', { name: '显示像素小镇' }));
    expect(screen.getByAltText('像素小镇全景')).toBeVisible();
  });

  it('keeps the town view intact across tab switches between 工作空间 and 文件', () => {
    const baseState = {
      runId: 'run-tab-motion',
      title: '工具执行',
      subtitle: '1 次调用',
      activityStatus: 'running' as const,
      followMode: 'auto' as const,
      executions: [
        {
          toolCallId: 'exec-1',
          runId: 'run-tab-motion',
          stepId: 'exec-1',
          toolName: 'web_search',
          title: '搜索动态',
          detail: '',
          status: 'running' as const,
          elapsed: '进行中',
          inputSummary: '测试',
        },
      ],
      sources: [],
      open: true,
    };
    const { rerender } = renderWorkbench(
      <WorkbenchShell
        state={{ ...baseState, activeView: 'tool_results' }}
        onClose={vi.fn()}
        onViewChange={vi.fn()}
        onExecutionSelect={vi.fn()}
      />,
    );
    expect(screen.getByAltText('像素小镇全景')).toBeVisible();
    rerender(
      <ConfirmProvider>
        <WorkbenchShell
          state={{ ...baseState, activeView: 'deliverables' }}
          onClose={vi.fn()}
          onViewChange={vi.fn()}
          onExecutionSelect={vi.fn()}
        />
      </ConfirmProvider>,
    );
    expect(screen.queryByAltText('像素小镇全景')).not.toBeInTheDocument();
    rerender(
      <ConfirmProvider>
        <WorkbenchShell
          state={{ ...baseState, activeView: 'tool_results' }}
          onClose={vi.fn()}
          onViewChange={vi.fn()}
          onExecutionSelect={vi.fn()}
        />
      </ConfirmProvider>,
    );
    expect(screen.getByAltText('像素小镇全景')).toBeVisible();
  });

  it('expands the 参考来源 section on the overview desk when focused on a source', () => {
    renderWorkbench(
      <WorkbenchShell
        state={{
          runId: 'run-sources-focus',
          title: '网页检索',
          subtitle: '4 个来源',
          activeView: 'tool_results',
          activityStatus: 'completed',
          followMode: 'pinned',
          focusTarget: {
            kind: 'source',
            runId: 'run-sources-focus',
            sourceId: 'R1',
          },
          executions: [],
          sources: [
            {
              id: 'R1',
              title: '来源一',
              domain: 'one.example.com',
              url: 'https://one.example.com/1',
              excerpt: '',
              time: '',
              kind: 'clue',
            },
            {
              id: 'R2',
              title: '来源二',
              domain: 'two.example.com',
              url: 'https://two.example.com/2',
              excerpt: '',
              time: '',
              kind: 'clue',
            },
            {
              id: 'R3',
              title: '来源三',
              domain: 'three.example.com',
              url: 'https://three.example.com/3',
              excerpt: '',
              time: '',
              kind: 'clue',
            },
            {
              id: 'R4',
              title: '来源四',
              domain: 'four.example.com',
              url: 'https://four.example.com/4',
              excerpt: '',
              time: '',
              kind: 'clue',
            },
          ],
          open: true,
        }}
        onClose={vi.fn()}
        onViewChange={vi.fn()}
        onExecutionSelect={vi.fn()}
      />,
    );

    const section = screen.getByRole('region', { name: '参考来源' });
    expect(within(section).getByText('来源一')).toBeInTheDocument();
    expect(within(section).getByText('来源四')).toBeInTheDocument();
    expect(within(section).queryByRole('button', { name: /查看全部/ })).not.toBeInTheDocument();
  });
});
