import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

import type { ArtifactRef } from '@harness/agent-protocol';

import type * as ClientModule from '../../../api/client';

import { ConfirmProvider } from '../../../components/ui/confirm-provider';
import { toast } from '../../../components/ui/toast';
import { AGENT_UI_COPY } from '../config/ui.constants';
import { DeliverableMarkdownPanel, extractMarkdownHeadings } from './deliverable-document-preview';
import { WorkbenchShell, workbenchAsideAriaLabel } from './workbench-views';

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
    fireEvent.click(resident);
    expect(onScope).toHaveBeenCalledWith({ kind: 'resident', id: 0 });
    expect(screen.queryByRole('button', { name: /^图书馆 ·/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /^小麦 ·/ }));
    expect(onScope).toHaveBeenCalledTimes(2);
    expect(onScope).toHaveBeenLastCalledWith({ kind: 'resident', id: 0 });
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
    fireEvent.click(screen.getByRole('button', { name: '关注小麦' }));
    expect(resume).toHaveBeenCalledOnce();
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

  it('shows toast.error instead of window.alert when fetching full MCP output fails', async () => {
    const alertSpy = vi.spyOn(window, 'alert').mockImplementation(() => undefined);
    const toastErrorSpy = vi.spyOn(toast, 'error').mockImplementation(() => '');
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('network down')));

    try {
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

      fireEvent.click(screen.getByRole('button', { name: '查看完整输出' }));
      await waitFor(() =>
        expect(toastErrorSpy).toHaveBeenCalledWith('无法获取完整工具输出，请稍后重试。'),
      );
      expect(alertSpy).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      alertSpy.mockRestore();
      toastErrorSpy.mockRestore();
    }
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

  it('extracts markdown headings (ignoring code fences) and renders floating TOC when >= 3 headings', () => {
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
});
