import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  App,
  AppShell,
  PreviewSwitcher,
  applyToolEvent,
  workbenchFromPersistedMessage,
} from './app';
import {
  mergeWorkbenchDeliverables,
  resolveWorkbenchOpenOnToolEvent,
  optimisticRevisionAttachments,
} from './workbench-updates';
import { workbenchViewFromTarget, groupSessionSummaries } from '@harness/agent-run-state';
import type {
  FileRef,
  PersistedMessage,
  SessionSummary,
  WebFetchResult,
} from '@harness/agent-protocol';
import type { ToolStreamEvent } from './api/client';
import { ConfirmProvider } from './components/ui/confirm-provider';
import { AGENT_UI_COPY } from './features/agent/config/ui.constants';
import { fillComposerAndWait, fillComposerInput } from './test/composer-input';
import { Composer } from './features/agent/components/conversation';
import { PREVIEW_STATES, makeFixture } from './features/agent/fixtures/preview';
import type { WorkbenchState } from './features/agent/model/types';

function runFrame(
  type: string,
  payload: unknown,
  seq: number,
  runId = 'run-test',
  sessionId = 'session-test',
): string {
  const eventPayload =
    payload &&
    typeof payload === 'object' &&
    ['message.delta', 'tool.started', 'tool.completed', 'tool.failed', 'tool.cancelled'].includes(
      type,
    )
      ? {
          ...(payload as Record<string, unknown>),
          roundId: (payload as Record<string, unknown>).roundId ?? 'round-1',
          roundSequence: (payload as Record<string, unknown>).roundSequence ?? 1,
          blockSequence: (payload as Record<string, unknown>).blockSequence ?? 0,
        }
      : payload;
  return `id: ${seq}\nevent: ${type}\ndata: ${JSON.stringify({
    version: '0.13.0',
    eventId: `event-${seq}`,
    seq,
    sessionId,
    runId,
    type,
    occurredAt: '2026-08-05T04:00:01.000Z',
    payload: eventPayload,
  })}\n\n`;
}

const publicModelConfig = {
  defaultModel: 'deepseek-v4-flash',
  models: [
    {
      id: 'deepseek-v4-flash',
      label: 'DeepSeek V4 Flash',
      reasoning: { supported: true, levels: ['off', 'low', 'high', 'max'], default: 'high' },
    },
    {
      id: 'deepseek-v4-pro',
      label: 'DeepSeek V4 Pro',
      reasoning: { supported: true, levels: ['off', 'low', 'high', 'max'], default: 'high' },
    },
  ],
};

const mockAuthUser = {
  id: 'local-user',
  displayName: 'Local',
  email: null,
  phone: null,
  role: 'user' as const,
  status: 'active' as const,
};

function authMeResponse(): Response {
  return new Response(JSON.stringify({ user: mockAuthUser }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}

function authMeFetch(url: string): Response | undefined {
  return url.includes('/api/auth/me') ? authMeResponse() : undefined;
}

function sessionIdFromFetchUrl(url: string): string | null {
  const match = String(url).match(/\/api\/agent\/sessions\/([^/?]+)/);
  return match?.[1] ?? null;
}

function renderWithProviders(ui: ReactElement) {
  return render(<ConfirmProvider>{ui}</ConfirmProvider>);
}

async function mountProductionApp() {
  window.history.replaceState({}, '', '/agent');
  renderWithProviders(<App />);
  await waitForProductionShell();
}

async function waitForProductionShell() {
  await waitFor(() => {
    expect(screen.getByRole('textbox', { name: '任务输入' })).toBeInTheDocument();
  });
}

function sessionCollection(url: string) {
  return (
    url.endsWith('/api/agent/sessions?scope=unassigned') || url.endsWith('/api/agent/sessions')
  );
}

function mockReady() {
  // 为组件测试提供稳定的 API 就绪响应。
  vi.stubGlobal(
    'fetch',
    vi.fn().mockImplementation((input: RequestInfo | URL) => {
      const url = String(input);
      const auth = authMeFetch(url);
      if (auth) return Promise.resolve(auth);
      let body: unknown;
      if (url.includes('/api/auth/me')) {
        body = { user: mockAuthUser };
      } else if (url.includes('/api/agent/config/public')) {
        body = publicModelConfig;
      } else if (sessionCollection(url)) {
        body = { sessions: [] };
      } else {
        body = {
          status: 'ok',
          service: 'hello-harness-api',
          version: '0.1.0',
          checks: { database: 'ok', artifactStore: 'ok' },
        };
      }
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
    }),
  );
}

describe('R1 workbench shell', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
    window.history.replaceState({}, '', '/agent');
    mockReady();
  });

  afterEach(() => {
    window.sessionStorage.clear();
  });

  it('opens a project deep link and keeps its composer draft separate from ordinary sessions', async () => {
    const fallback = fetch;
    const project = {
      id: 'p1',
      name: '行业研究',
      description: '',
      instructions: '简洁',
      icon: null,
      color: null,
      contextVersion: 1,
      isArchived: false,
      useUserMemory: false,
      lastActivityAt: new Date().toISOString(),
      sessionCount: 0,
      fileCount: 0,
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (!url.includes('/api/agent/projects')) return fallback(input, init);
        const body = url.includes('/p1/sessions')
          ? { sessions: [], nextBefore: null }
          : url.endsWith('/files')
            ? { files: [], nextBefore: null }
            : url.endsWith('/p1')
              ? project
              : { projects: [project], nextBefore: null };
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        });
      }),
    );
    window.history.replaceState({}, '', '/agent?project=p1');
    renderWithProviders(<App />);
    await screen.findByRole('heading', { name: '行业研究' });
    expect(screen.queryByRole('button', { name: '项目设置' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '项目操作' })).toBeInTheDocument();
    expect(screen.getAllByRole('textbox', { name: '任务输入' })).toHaveLength(1);
    await fillComposerAndWait('项目内的草稿');
    const sidebar = screen.getByRole('complementary');
    const newChat = within(sidebar).getByRole('button', { name: '新聊天' });
    expect(newChat).not.toHaveAttribute('aria-current');
    fireEvent.click(within(sidebar).getByRole('button', { name: '收起会话列表' }));
    fireEvent.click(newChat);
    expect(newChat).toHaveAttribute('aria-current', 'page');
    expect(window.location.search).not.toContain('project=');
    expect(screen.getByRole('textbox', { name: '任务输入' })).not.toHaveTextContent('项目内的草稿');
    fireEvent.click(within(sidebar).getByRole('button', { name: '展开会话列表' }));
    // Clicking + on a project opens the normal new-session page scoped to that project.
    fireEvent.click(screen.getByRole('button', { name: '在 行业研究 下新建会话' }));
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: '任务输入' })).toHaveTextContent('项目内的草稿'),
    );
    expect(screen.queryByRole('heading', { name: '行业研究' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '添加资料' })).not.toBeInTheDocument();
    // Opening Project Home only happens via ... -> 项目主页.
    fireEvent.pointerDown(screen.getByRole('button', { name: '更多操作 行业研究' }));
    const menu = await screen.findByRole('menu');
    fireEvent.click(within(menu).getByRole('menuitem', { name: '项目主页' }));
    await screen.findByRole('heading', { name: '行业研究' });
    expect(screen.getByRole('button', { name: '添加资料' })).toBeInTheDocument();
    expect(screen.getByLabelText('上传项目资料')).toBeInTheDocument();
  });

  it('groups unassigned sidebar sessions under 最近 without time-range headings', async () => {
    const fallback = fetch;
    const now = new Date();
    const daysAgoIso = (days: number) =>
      new Date(now.getTime() - days * 24 * 60 * 60 * 1000).toISOString();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (sessionCollection(url)) {
          return new Response(
            JSON.stringify({
              sessions: [
                {
                  id: 's-today',
                  title: '今天对话',
                  status: 'active',
                  isPinned: false,
                  createdAt: daysAgoIso(0),
                  updatedAt: daysAgoIso(0),
                },
                {
                  id: 's-yesterday',
                  title: '昨天对话',
                  status: 'active',
                  isPinned: false,
                  createdAt: daysAgoIso(1),
                  updatedAt: daysAgoIso(1),
                },
                {
                  id: 's-old',
                  title: '十天前对话',
                  status: 'active',
                  isPinned: false,
                  createdAt: daysAgoIso(10),
                  updatedAt: daysAgoIso(10),
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/json' } },
          );
        }
        return fallback(input, init);
      }),
    );
    await mountProductionApp();
    await screen.findByRole('button', { name: '今天对话' });
    expect(screen.getByRole('region', { name: '最近' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '今天' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '昨天' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '过去 7 天' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: '过去 30 天' })).not.toBeInTheDocument();
  });

  it('groups sessions into exclusive local-time ranges and keeps pinned sessions first', () => {
    const now = new Date(2026, 8, 16, 12);
    const session = (id: string, daysAgo: number, isPinned = false, hour = 10): SessionSummary => {
      const updatedAt = new Date(2026, 8, 16 - daysAgo, hour).toISOString();
      return {
        id,
        title: id,
        status: 'active',
        isPinned,
        createdAt: updatedAt,
        updatedAt,
      };
    };
    const groups = groupSessionSummaries(
      [
        session('older', 45),
        session('this-month', 14),
        session('this-week-older', 5),
        session('today-older', 0, false, 8),
        session('yesterday', 1),
        session('today-latest', 0, false, 11),
        session('pinned-old', 120, true),
      ],
      now,
    );

    expect(groups.map((group) => group.label)).toEqual([
      '置顶',
      '今天',
      '昨天',
      '过去 7 天',
      '过去 30 天',
      '更早',
    ]);
    expect(groups[1]?.sessions.map((item) => item.id)).toEqual(['today-latest', 'today-older']);
    expect(groups.flatMap((group) => group.sessions)).toHaveLength(7);
  });

  it('adds the base artifact to an optimistic revision message without duplicating files', () => {
    const explicit: FileRef[] = [
      {
        fileId: 'file-upload',
        fileName: 'notes.txt',
        mediaType: 'text/plain',
        size: 12,
        status: 'ready',
        fileKind: 'text',
        origin: 'user_uploaded',
      },
    ];
    const workbench: WorkbenchState = {
      runId: 'run-2',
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
          versions: [
            {
              artifactId: 'artifact-1',
              fileId: 'file-base',
              fileName: 'result.md',
              mediaType: 'text/markdown',
              fileKind: 'markdown',
              size: 1024,
              status: 'ready',
              createdAt: '2026-09-10T00:00:00.000Z',
              seriesId: 'series-1',
              versionNumber: 1,
            },
          ],
        },
      ],
      open: true,
    };
    const revisionContext = {
      seriesId: 'series-1',
      baseArtifactId: 'artifact-1',
      expectedCurrentArtifactId: 'artifact-2',
    };

    const result = optimisticRevisionAttachments(explicit, revisionContext, workbench);

    expect(result).toHaveLength(2);
    expect(result[1]).toMatchObject({
      fileId: 'file-base',
      fileName: 'result.md',
      status: 'ready',
      fileKind: 'markdown',
      origin: 'agent_generated',
      artifactId: 'artifact-1',
    });
    expect(optimisticRevisionAttachments(result, revisionContext, workbench)).toBe(result);
    expect(optimisticRevisionAttachments(explicit, undefined, workbench)).toBe(explicit);
  });

  it('renders the production empty state without an empty workbench', async () => {
    await mountProductionApp();
    expect(screen.getByRole('img', { name: 'pipishrimp' })).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: '任务输入' })).toBeInTheDocument();
    expect(screen.queryByRole('complementary', { name: /工作空间/ })).not.toBeInTheDocument();
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.length).toBeGreaterThanOrEqual(4));
  });

  it('does not submit Enter while an input method is composing text', () => {
    const onSubmit = vi.fn((event: React.FormEvent<HTMLFormElement>) => event.preventDefault());
    render(
      <Composer
        prompt="候选内容"
        submitting={false}
        serviceState="ready"
        mode="new-run"
        onPromptChange={vi.fn()}
        onSubmit={onSubmit}
      />,
    );
    const input = screen.getByRole('textbox', { name: '任务输入' });

    fireEvent.compositionStart(input);
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter', isComposing: true });
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.compositionEnd(input);
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('submits Enter while a runtime follow-up is being queued', () => {
    const onSubmit = vi.fn((event: React.FormEvent<HTMLFormElement>) => event.preventDefault());
    render(
      <Composer
        prompt="重点关注科技板块"
        submitting
        serviceState="ready"
        mode="steer"
        onPromptChange={vi.fn()}
        onSubmit={onSubmit}
      />,
    );
    fireEvent.keyDown(screen.getByRole('textbox', { name: '任务输入' }), {
      key: 'Enter',
      code: 'Enter',
    });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('uses the stop button only while runtime input is empty', async () => {
    const onSubmit = vi.fn((event: React.FormEvent<HTMLFormElement>) => event.preventDefault());
    const onCancel = vi.fn();
    const { rerender } = render(
      <Composer
        prompt=""
        submitting
        serviceState="ready"
        mode="steer"
        onPromptChange={vi.fn()}
        onSubmit={onSubmit}
        onCancel={onCancel}
      />,
    );
    const input = screen.getByRole('textbox', { name: '任务输入' });
    const stop = screen.getByRole('button', { name: '停止任务' });
    expect(stop).toHaveClass('is-stop');
    fireEvent.keyDown(input, { key: 'Enter', code: 'Enter' });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    fireEvent.click(stop);
    expect(onCancel).toHaveBeenCalledTimes(1);

    await act(async () => {
      rerender(
        <Composer
          prompt="补充科技板块"
          submitting
          serviceState="ready"
          mode="steer"
          onPromptChange={vi.fn()}
          onSubmit={onSubmit}
          onCancel={onCancel}
        />,
      );
    });
    await fillComposerInput(screen.getByRole('textbox', { name: '任务输入' }), '补充科技板块');
    const followUp = await waitFor(() => screen.getByRole('button', { name: '提交后续消息' }));
    expect(followUp).toHaveClass('is-ready');
    await act(async () => {
      fireEvent.click(followUp);
    });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('renders sources and report in the development fixture preview', () => {
    renderWithProviders(
      <AppShell
        previewState={{
          label: '市场调研',
          subtitle: '网页检索',
          conversation: [{ id: 'u', kind: 'user', content: '调研 AI 市场' }],
          workbench: {
            runId: 'run-1',
            title: 'AI 市场',
            subtitle: '4 个来源',
            activeView: 'tool_results',
            activityStatus: 'running',
            executions: [],
            followMode: 'auto',
            sources: [
              {
                id: 'S1',
                title: '来源标题',
                domain: 'example.com',
                url: 'https://example.com',
                excerpt: '原文片段',
                time: '刚刚',
              },
            ],
            open: true,
          },
        }}
      />,
    );
    expect(screen.getByRole('complementary', { name: /工作空间/ })).toBeInTheDocument();
    expect(screen.getByText('来源标题')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: '工作空间' })).toHaveAttribute('aria-selected', 'true');
  });

  it('produces the same canonical sources during streaming and persisted recovery', () => {
    const completedAt = '2026-08-11T10:00:01.000Z';
    const sourceUrl = 'https://example.com/article';
    const mirrorUrl = 'https://mirror.example/article';
    const exact = 'Canonical source passage.';
    const stats = {
      requestedCount: 1,
      networkAttemptCount: 1,
      succeededCount: 1,
      failedCount: 0,
      skippedCount: 0,
      passageCount: 1,
      passageCharacterCount: exact.length,
      cacheHitCount: 0,
    };
    const fetchedItem = (url: string) => ({
      status: 'succeeded' as const,
      requestedUrl: url,
      finalUrl: url,
      normalizedUrl: url,
      title: 'Canonical article',
      contentType: 'text/html',
      retrievedAt: completedAt,
      contentHash: 'shared-hash',
      cacheStatus: 'miss' as const,
      truncated: false,
      passages: [
        {
          passageId: `passage-${new URL(url).hostname}`,
          text: exact,
          locator: {
            kind: 'web_text' as const,
            quote: { exact },
            position: { start: 0, end: exact.length },
          },
        },
      ],
    });
    const searchEvent: ToolStreamEvent = {
      type: 'tool.completed',
      messageId: 'assistant-1',
      blockId: 'search-block',
      toolCallId: 'search-1',
      toolName: 'web_search',
      roundId: 'round-1',
      roundSequence: 1,
      blockSequence: 0,
      completedAt,
      durationMs: 10,
      result: {
        query: 'canonical source',
        provider: 'serp',
        results: [
          {
            id: 'search-source',
            title: 'Search clue',
            url: sourceUrl,
            domain: 'example.com',
            snippet: 'Search clue snippet.',
          },
        ],
      },
    };
    const fetchEvent = (toolCallId: string, url: string): ToolStreamEvent => ({
      type: 'tool.completed',
      messageId: 'assistant-1',
      blockId: `${toolCallId}-block`,
      toolCallId,
      toolName: 'web_fetch',
      roundId: 'round-1',
      roundSequence: 1,
      blockSequence: 0,
      completedAt,
      durationMs: 20,
      result: { results: [fetchedItem(url)], stats } satisfies WebFetchResult,
    });
    let streamed = applyToolEvent(undefined, searchEvent, true);
    streamed = applyToolEvent(streamed, fetchEvent('fetch-1', sourceUrl), true);
    streamed = applyToolEvent(streamed, fetchEvent('fetch-2', mirrorUrl), true);

    const persisted: PersistedMessage = {
      id: 'assistant-1',
      sessionId: 'session-1',
      role: 'assistant',
      kind: 'assistant_delivery',
      content: 'Answer.',
      createdAt: completedAt,
      metadata: {
        model: 'test-model',
        agent: {
          toolCallCount: 3,
          executions: [
            {
              toolCallId: 'search-1',
              toolName: 'web_search',
              input: { query: 'canonical source' },
              status: 'completed',
              startedAt: completedAt,
              completedAt,
              durationMs: 10,
              resultCount: 1,
            },
            ...['fetch-1', 'fetch-2'].map((toolCallId, index) => ({
              toolCallId,
              toolName: 'web_fetch' as const,
              input: { urls: [index === 0 ? sourceUrl : mirrorUrl] },
              status: 'completed' as const,
              startedAt: completedAt,
              completedAt,
              durationMs: 20,
              resultCount: 1,
              stats,
            })),
          ],
          sources: [
            {
              ...fetchedItem(sourceUrl),
              kind: 'fetched',
              status: undefined,
              id: 'search-source',
              used: false,
              provenance: 'search_clue',
              toolCallIds: ['search-1', 'fetch-1', 'fetch-2'],
            },
          ],
        },
      },
    };
    for (const deliveryStatus of ['failed', 'cancelled'] as const) {
      expect(workbenchFromPersistedMessage({ ...persisted, deliveryStatus })?.activityStatus)
        .toBe(deliveryStatus);
    }
    const restored = workbenchFromPersistedMessage(persisted);

    expect(streamed.sources).toHaveLength(1);
    expect(restored?.sources).toHaveLength(1);
    expect(streamed.sources[0]).toEqual(restored?.sources[0]);
    expect(streamed.sources[0]).toMatchObject({
      id: 'F1',
      provenance: 'search_clue',
      requestedUrl: sourceUrl,
      contentHash: 'shared-hash',
      toolCallIds: ['search-1', 'fetch-1', 'fetch-2'],
    });
  });

  it('does not restore a workbench when the final assistant message only has context', () => {
    const message: PersistedMessage = {
      id: 'assistant-context',
      sessionId: 'session-context',
      role: 'assistant',
      kind: 'assistant_delivery',
      content: '你好',
      runId: 'run-context',
      createdAt: '2026-08-18T01:00:00.000Z',
      metadata: {
        model: 'deepseek-v4-flash',
        deliveryStatus: 'completed',
        runId: 'run-context',
        context: {
          version: 1,
          roundSequence: 1,
          attempt: 1,
          estimatedInputTokens: 64,
          promptBudget: 1_000,
          compactionTriggered: false,
          finalResponseOnly: true,
          messages: [{ role: 'user', content: '你好' }],
          tools: [],
        },
      },
    };

    expect(workbenchFromPersistedMessage(message)).toBeUndefined();
  });

  it('keeps a legacy link on its own run without a detail projection', () => {
    const restored = workbenchFromPersistedMessage({
      id: 'answer', sessionId: 's', runId: 'old', role: 'assistant', kind: 'assistant_delivery',
      createdAt: '2026-12-20T00:00:00Z', deliveryStatus: 'completed', metadata: {},
      content: '回答。\n\n### 搜索来源\n\n- [历史资料](https://example.org/old)',
    });
    expect(restored).toMatchObject({
      runId: 'old', activityStatus: 'completed',
      sources: [{ id: 'E1', url: 'https://example.org/old' }],
    });
  });

  it('restores a detailRef stub workbench when session metadata omits model', () => {
    const message: PersistedMessage = {
      id: 'assistant-light',
      sessionId: 'session-light',
      role: 'assistant',
      kind: 'assistant_delivery',
      content: '结论',
      runId: 'run-light',
      createdAt: '2026-10-12T05:00:00.000Z',
      metadata: {
        deliveryStatus: 'completed',
        runId: 'run-light',
        blocks: [
          {
            id: 'tool-1',
            type: 'tool_activity',
            toolCallId: 'call-fetch',
            toolName: 'web_fetch',
            title: 'fetch_content',
            status: 'completed',
            startedAt: '2026-10-12T05:00:01.000Z',
            completedAt: '2026-10-12T05:00:02.000Z',
          },
        ],
        agent: {
          toolCallCount: 1,
          executions: [],
          sources: [],
          detailRef: 'run-light',
        },
      },
    };

    expect(workbenchFromPersistedMessage(message)).toMatchObject({
      runId: 'run-light',
      activeView: 'tool_results',
      executions: [{ toolCallId: 'call-fetch', title: 'fetch_content' }],
      open: false,
    });
  });

  it('restores lightweight sourceSummaries into workbench.sources when agent.sources is empty', () => {
    const message: PersistedMessage = {
      id: 'assistant-summaries',
      sessionId: 'session-summaries',
      role: 'assistant',
      kind: 'assistant_delivery',
      content: '结论',
      runId: 'run-summaries',
      createdAt: '2026-10-12T05:00:00.000Z',
      metadata: {
        deliveryStatus: 'completed',
        runId: 'run-summaries',
        agent: {
          toolCallCount: 1,
          executions: [],
          sources: [],
          sourceSummaries: [
            {
              id: 'R1',
              title: '报告大厅',
              url: 'https://www.chinabgao.com/report/1.html',
              domain: 'chinabgao.com',
              kind: 'clue',
              used: false,
            },
            {
              id: 'F1',
              title: '中研网',
              url: 'https://www.askci.com/news/2.html',
              domain: 'askci.com',
              kind: 'fetched',
              used: true,
            },
          ],
          detailRef: 'run-summaries',
        },
      },
    };

    expect(workbenchFromPersistedMessage(message)).toMatchObject({
      runId: 'run-summaries',
      open: false,
      sources: [
        {
          id: 'R1',
          title: '报告大厅',
          url: 'https://www.chinabgao.com/report/1.html',
          domain: 'chinabgao.com',
          kind: 'clue',
          used: false,
          excerpt: '',
        },
        {
          id: 'F1',
          title: '中研网',
          url: 'https://www.askci.com/news/2.html',
          domain: 'askci.com',
          kind: 'fetched',
          used: true,
          excerpt: '',
        },
      ],
    });
  });

  it('auto-opens workbench on tool.started unless the user suppressed this run', () => {
    const started: ToolStreamEvent = {
      type: 'tool.started',
      messageId: 'assistant-run-2',
      blockId: 'tool-block',
      toolCallId: 'call-1',
      toolName: 'bash',
      title: 'bash',
      input: { command: 'echo hi', description: 'echo hi' },
      startedAt: '2026-09-08T04:00:00.000Z',
      roundId: 'round-1',
      roundSequence: 1,
      blockSequence: 0,
    };
    expect(
      resolveWorkbenchOpenOnToolEvent(undefined, started, {
        suppressed: false,
        hasNewResource: false,
      }),
    ).toBe(true);
    expect(
      resolveWorkbenchOpenOnToolEvent(false, started, {
        suppressed: true,
        hasNewResource: false,
      }),
    ).toBe(false);
  });

  it('restores the exact artifact for each call even with duplicate filenames', () => {
    const createdAt = '2026-09-08T04:00:01.000Z';
    const fileName = 'report.md';
    const ids = ['first', 'second'];
    const restored = workbenchFromPersistedMessage({
      id: 'assistant', sessionId: 'session', role: 'assistant', kind: 'assistant_delivery',
      content: '报告', runId: 'run', createdAt,
      metadata: {
        model: 'deepseek-v4-flash',
        blocks: ids.map((id) => ({
          type: 'artifact', id, artifactId: id, fileId: id, fileName, createdAt,
          mediaType: 'text/markdown', fileKind: 'markdown', size: 12, status: 'ready',
        })),
        agent: {
          toolCallCount: 2, sources: [],
          executions: ids.map((id) => ({
            toolCallId: id, toolName: 'create_file', status: 'completed', artifactId: id,
            input: { fileName, contentCharacterCount: 12, contentByteCount: 12 },
            startedAt: createdAt, completedAt: createdAt, durationMs: 0,
          })),
        },
      },
    });
    expect(restored?.executions.map((tool) => tool.artifactId)).toEqual(ids);
  });

  it('keeps image search previews and counts through streaming and history restore', () => {
    const call = { toolCallId: 'images', toolName: 'image_search' as const };
    const event = {
      ...call,
      messageId: 'assistant',
      blockId: 'block',
      roundId: 'round',
      roundSequence: 1,
      blockSequence: 0,
    };
    const input = { query: '上海夜景' };
    const startedAt = '2026-09-08T04:00:00.000Z';
    const completedAt = '2026-09-08T04:00:01.000Z';
    const results = [
      {
        id: '1',
        provider: 'pexels',
        url: '/api/media/images/pexels-1.jpg',
        width: 800,
        height: 600,
      },
    ];
    const started = applyToolEvent(
      undefined,
      { ...event, type: 'tool.started', title: '搜索配图', input, startedAt },
      true,
    );
    const live = applyToolEvent(
      started,
      {
        ...event,
        type: 'tool.completed',
        completedAt,
        durationMs: 1000,
        result: { ...input, providers: ['pexels'], results },
      },
      true,
    );
    const history = workbenchFromPersistedMessage({
      id: 'assistant',
      sessionId: 'session',
      role: 'assistant',
      kind: 'assistant_delivery',
      content: '图片',
      runId: 'run',
      createdAt: completedAt,
      metadata: {
        model: 'deepseek-v4-flash',
        agent: {
          toolCallCount: 1,
          sources: [],
          executions: [
            {
              ...call,
              input,
              startedAt,
              completedAt,
              durationMs: 1000,
              status: 'completed',
              resultCount: 1,
              imageResults: results,
            },
          ],
        },
      },
    });
    for (const state of [live, history]) {
      expect(state?.executions[0]).toMatchObject({
        imageResults: results,
        resultCount: 1,
        outputSummary: '返回 1 张配图',
      });
    }
  });

  it('labels file-only tool activity as file reading in streaming and recovery', () => {
    const started: ToolStreamEvent = {
      type: 'tool.started',
      messageId: 'assistant-file',
      blockId: 'file-tool-block',
      toolCallId: 'file-call',
      toolName: 'search_file',
      title: '搜索文件',
      input: { fileId: 'file-1', query: '错误' },
      startedAt: '2026-09-08T04:00:00.000Z',
      roundId: 'round-file',
      roundSequence: 1,
      blockSequence: 0,
    };
    const streamed = applyToolEvent(undefined, started, true);
    expect(streamed).toMatchObject({
      title: '文件读取',
      subtitle: '正在读取 · 1 次文件调用',
    });

    const restored = workbenchFromPersistedMessage({
      id: 'assistant-file',
      sessionId: 'session-file',
      role: 'assistant',
      kind: 'assistant_delivery',
      content: '文件结论',
      runId: 'run-file',
      createdAt: '2026-09-08T04:00:01.000Z',
      metadata: {
        model: 'deepseek-v4-flash',
        agent: {
          toolCallCount: 2,
          sources: [],
          executions: [
            {
              toolCallId: 'file-search',
              toolName: 'search_file',
              input: { fileId: 'file-1', query: '错误' },
              status: 'completed',
              startedAt: '2026-09-08T04:00:00.000Z',
              completedAt: '2026-09-08T04:00:00.100Z',
              durationMs: 100,
              resultCount: 2,
            },
            {
              toolCallId: 'file-read',
              toolName: 'read_file_lines',
              input: { fileId: 'file-1', startLine: 1, endLine: 10 },
              status: 'completed',
              startedAt: '2026-09-08T04:00:00.200Z',
              completedAt: '2026-09-08T04:00:00.300Z',
              durationMs: 100,
              resultCount: 10,
            },
          ],
        },
      },
    });
    expect(restored).toMatchObject({
      title: '文件读取',
      subtitle: '读取完成 · 2 次文件调用',
    });
  });

  it('routes artifact focus to the deliverables tab', () => {
    expect(workbenchViewFromTarget('artifact')).toBe('deliverables');
    expect(workbenchViewFromTarget('tool_call')).toBe('tool_results');
  });

  it('keeps session deliverables when a new run snapshot replaces the workbench', () => {
    const previous: WorkbenchState = {
      runId: 'run-old',
      title: '工具执行',
      subtitle: '1 个文件',
      activeView: 'tool_results',
      activityStatus: 'completed',
      executions: [],
      followMode: 'auto',
      sources: [],
      open: true,
      artifactSeries: [
        {
          seriesId: 'series-1',
          sessionId: 'session-1',
          logicalName: '分时图操作精髓.html',
          currentArtifactId: 'artifact-html',
          createdAt: '2026-09-21T09:00:00.000Z',
          updatedAt: '2026-09-21T09:00:00.000Z',
          versions: [
            {
              artifactId: 'artifact-html',
              fileId: 'file-html',
              fileName: '分时图操作精髓.html',
              mediaType: 'text/html',
              fileKind: 'html',
              size: 11_000,
              status: 'ready',
              createdAt: '2026-09-21T09:00:00.000Z',
              seriesId: 'series-1',
              versionNumber: 1,
              isCurrent: true,
            },
          ],
        },
      ],
      artifacts: [
        {
          artifactId: 'artifact-html',
          fileId: 'file-html',
          fileName: '分时图操作精髓.html',
          mediaType: 'text/html',
          fileKind: 'html',
          size: 11_000,
          status: 'ready',
          createdAt: '2026-09-21T09:00:00.000Z',
          seriesId: 'series-1',
          versionNumber: 1,
          isCurrent: true,
        },
      ],
    };
    const next: WorkbenchState = {
      runId: 'run-new',
      title: '工具执行',
      subtitle: '正在执行 · 1 次调用',
      activeView: 'tool_results',
      activityStatus: 'running',
      executions: [
        {
          toolCallId: 'call-create',
          runId: 'run-new',
          stepId: 'call-create',
          toolName: 'create_file',
          title: '生成文件',
          detail: '正在生成文件',
          status: 'running',
          elapsed: '进行中',
          inputSummary: '255 脚本',
        },
      ],
      followMode: 'auto',
      sources: [],
      open: true,
    };
    const revision = {
      ...previous.artifacts![0]!, artifactId: 'v2', versionNumber: 2, runId: next.runId,
    };
    const advanced = mergeWorkbenchDeliverables({ ...next, artifacts: [revision] }, previous);
    expect(advanced.artifactSeries?.[0]?.currentArtifactId).toBe('v2');
    expect(advanced.artifacts?.filter((a) => a.isCurrent)).toEqual([revision]);
    const delayed = mergeWorkbenchDeliverables(next, advanced, { artifactSeries: previous.artifactSeries });
    expect(delayed.artifactSeries?.[0]?.currentArtifactId).toBe('v2');
    expect(mergeWorkbenchDeliverables(next, previous).artifacts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ artifactId: 'artifact-html', fileName: '分时图操作精髓.html' }),
      ]),
    );
  });

  it('opens the artifact workbench as soon as create_report completes', () => {
    const started: ToolStreamEvent = {
      type: 'tool.started',
      messageId: 'assistant-report',
      blockId: 'tool-report',
      toolCallId: 'call-report',
      toolName: 'create_report',
      title: '生成报告：走势复盘',
      input: {
        title: '走势复盘',
        summary: '摘要',
        fileName: 'report.md',
        contentCharacterCount: 12,
        contentByteCount: 12,
      },
      startedAt: '2026-09-21T09:00:00.000Z',
      roundId: 'round-10',
      roundSequence: 10,
      blockSequence: 1,
    };
    const completed: ToolStreamEvent = {
      type: 'tool.completed',
      messageId: 'assistant-report',
      blockId: 'tool-report',
      toolCallId: 'call-report',
      toolName: 'create_report',
      completedAt: '2026-09-21T09:00:01.000Z',
      durationMs: 80,
      result: {
        report: {
          reportId: 'report-1',
          artifactId: 'artifact-report',
          runId: 'run-1',
          title: '走势复盘',
          summary: '摘要',
          sourceIds: [],
          fileIds: [],
          status: 'ready',
          createdAt: '2026-09-21T09:00:01.000Z',
          updatedAt: '2026-09-21T09:00:01.000Z',
        },
        artifact: {
          artifactId: 'artifact-report',
          fileId: 'file-report',
          fileName: 'report.md',
          mediaType: 'text/markdown',
          fileKind: 'markdown',
          size: 12,
          status: 'ready',
          createdAt: '2026-09-21T09:00:01.000Z',
        },
        file: {
          fileId: 'file-report',
          fileName: 'report.md',
          mediaType: 'text/markdown',
          size: 12,
          status: 'ready',
          fileKind: 'markdown',
        },
      },
      roundId: 'round-10',
      roundSequence: 10,
      blockSequence: 1,
    };
    const streamed = applyToolEvent(applyToolEvent(undefined, started, false), completed, true);
    expect(streamed).toMatchObject({
      open: true,
      activeView: 'tool_results',
      artifacts: [expect.objectContaining({ artifactId: 'artifact-report', fileName: 'report.md' })],
      focusTarget: {
        kind: 'tool_call',
        toolCallId: 'call-report',
      },
      executions: [
        expect.objectContaining({
          toolCallId: 'call-report',
          artifactId: 'artifact-report',
        }),
      ],
    });
  });

  it('projects PPTX and its HTML preview as separate deliverables', () => {
    const started: ToolStreamEvent = {
      type: 'tool.started',
      messageId: 'assistant-ppt',
      blockId: 'tool-ppt',
      toolCallId: 'call-ppt',
      toolName: 'ppt_export',
      title: '生成 PPT：季度复盘',
      input: { fileName: 'review.pptx', title: '季度复盘', slideCount: 8 },
      startedAt: '2026-11-12T09:00:00.000Z',
      roundId: 'round-1',
      roundSequence: 1,
      blockSequence: 1,
    };
    const completed: ToolStreamEvent = {
      type: 'tool.completed',
      messageId: 'assistant-ppt',
      blockId: 'tool-ppt',
      toolCallId: 'call-ppt',
      toolName: 'ppt_export',
      completedAt: '2026-11-12T09:00:05.000Z',
      durationMs: 5000,
      result: {
        status: 'ok',
        artifact: {
          artifactId: 'artifact-ppt',
          fileId: 'file-ppt',
          fileName: 'review.pptx',
          mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          fileKind: 'pptx',
          size: 512,
          status: 'ready',
          createdAt: '2026-11-12T09:00:05.000Z',
        },
        file: {
          fileId: 'file-ppt',
          fileName: 'review.pptx',
          mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          fileKind: 'pptx',
          size: 512,
          status: 'ready',
          origin: 'agent_generated',
        },
        preview: {
          artifact: {
            artifactId: 'artifact-html',
            fileId: 'file-html',
            fileName: 'review.html',
            mediaType: 'text/html',
            fileKind: 'html',
            size: 512,
            status: 'ready',
            createdAt: '2026-11-12T09:00:05.000Z',
          },
          file: {
            fileId: 'file-html',
            fileName: 'review.html',
            mediaType: 'text/html',
            fileKind: 'html',
            size: 512,
            status: 'ready',
            origin: 'agent_generated',
          },
        },
        report: {
          planVersion: 1,
          env: { fonts: [] },
          checks: [],
          degrade: 'none',
        },
      },
      roundId: 'round-1',
      roundSequence: 1,
      blockSequence: 1,
    };

    const streamed = applyToolEvent(applyToolEvent(undefined, started, false), completed, true);

    expect(streamed.artifacts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ artifactId: 'artifact-ppt', fileKind: 'pptx' }),
        expect.objectContaining({ artifactId: 'artifact-html', fileKind: 'html' }),
      ]),
    );
    expect(streamed.artifacts).toHaveLength(2);
    expect(streamed.executions[0]).toMatchObject({ artifactId: 'artifact-ppt' });
  });

  it('exposes a mock state switcher on the preview route', () => {
    renderWithProviders(
      <>
        <AppShell previewState={makeFixture('waiting')} />
        <PreviewSwitcher active="waiting" />
      </>,
    );
    expect(screen.getByRole('navigation', { name: '预览状态' })).toBeInTheDocument();
    expect(screen.getAllByText('确认检索时间范围').length).toBeGreaterThan(0);
    expect(screen.getByRole('link', { name: '最终报告' })).toHaveAttribute(
      'href',
      '/agent/preview?state=final-report',
    );
  });

  it('keeps the preview matrix aligned with runtime controls and queued input states', () => {
    expect(PREVIEW_STATES.map((item) => item.id)).toEqual(
      expect.arrayContaining([
        'queued',
        'pause-requested',
        'paused',
        'resuming',
        'clarification',
        'tool-approval',
        'final-answer',
        'follow-up-pending',
        'steer-pending',
        'steer-accepted',
        'reasoning',
        'artifacts',
        'attachments',
        'context-compacted',
      ]),
    );
    expect(makeFixture('follow-up-pending').pendingInputs).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: 'follow_up', status: 'pending' })]),
    );
    expect(makeFixture('steer-pending').pendingInputs).toEqual([
      expect.objectContaining({ kind: 'steer', status: 'pending' }),
    ]);
    expect(makeFixture('clarification').activeInterrupt).toMatchObject({
      kind: 'clarification',
      status: 'pending',
    });
    expect(makeFixture('tool-approval').activeInterrupt).toMatchObject({
      kind: 'tool_approval',
      status: 'pending',
    });
    expect(
      makeFixture('steer-accepted').conversation.some(
        (item) =>
          item.kind === 'assistant' &&
          item.blocks.some((block) => block.type === 'user_intervention'),
      ),
    ).toBe(true);
  });

  it('covers reasoning, artifacts, attachments, and compacted context in preview fixtures', () => {
    expect(makeFixture('reasoning').conversation).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: 'assistant',
          blocks: expect.arrayContaining([expect.objectContaining({ type: 'reasoning' })]),
        }),
      ]),
    );
    expect(makeFixture('artifacts').workbench?.artifacts).toHaveLength(3);
    expect(makeFixture('attachments').conversation[0]).toMatchObject({
      kind: 'user',
      attachments: expect.arrayContaining([
        expect.objectContaining({ fileKind: 'image' }),
        expect.objectContaining({ fileKind: 'pdf' }),
      ]),
    });
    expect(makeFixture('context-compacted').context).toMatchObject({
      compactionTriggered: true,
    });
    expect(PREVIEW_STATES.map((item) => item.id)).not.toContain('plan-cleared');
  });

  it.each([
    ['reasoning', 'Thought for 8 seconds'],
    ['artifacts', '市场调研报告.pdf'],
    ['context-compacted', '已压缩较早的对话内容，正在继续处理当前任务。'],
  ] as const)('renders the %s feature preview', (state, expectedText) => {
    window.history.replaceState({}, '', `/agent/preview?state=${state}`);
    renderWithProviders(<App />);
    expect(screen.getAllByText(expectedText).length).toBeGreaterThan(0);
  });

  it('renders the attachments feature preview', () => {
    window.history.replaceState({}, '', '/agent/preview?state=attachments');
    renderWithProviders(<App />);
    expect(screen.getByRole('button', { name: '预览需求说明.pdf' })).toBeInTheDocument();
  });

  it('renders fetched passages as unnumbered read sources', async () => {
    window.history.replaceState({}, '', '/agent/preview?state=fetch-candidate');
    renderWithProviders(<App />);
    await waitFor(() =>
      expect(screen.getByText('生成式 AI 产业应用观察')).toBeInTheDocument(),
    );
    expect(screen.queryByText('[F1]')).not.toBeInTheDocument();
    expect(screen.queryByText('[S1]')).not.toBeInTheDocument();
    expect(screen.queryByText('F1')).not.toBeInTheDocument();
    expect(screen.getByText(/企业正在把生成式 AI/)).toBeInTheDocument();
  });

  it('opens the workbench from an inline tool activity and focuses the selected call', async () => {
    window.history.replaceState({}, '', '/agent/preview?state=tool-running');
    renderWithProviders(<App />);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '交叉验证关键结论，执行中' })).toBeInTheDocument(),
    );
    expect(screen.queryByRole('complementary', { name: /工作空间/ })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '交叉验证关键结论，执行中' }));
    expect(screen.getByRole('complementary', { name: /工作空间/ })).toHaveClass('is-open');
    expect(screen.getByRole('tab', { name: '工作空间' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByText('调用时间线')).not.toBeInTheDocument();
    const workspace = screen.getByRole('complementary', { name: /工作空间/ });
    expect(within(workspace).getByText(/交叉验证关键结论/)).toBeInTheDocument();
  });

  it('keeps preview input lightweight without creating a run card', async () => {
    window.history.replaceState({}, '', '/agent/preview?state=tool-running-open');
    renderWithProviders(<App />);
    await fillComposerAndWait('优先补充制造业案例');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '发送任务' }));
    });
    expect(screen.getByText('这是开发预览中的本地回复。')).toBeInTheDocument();
    expect(document.querySelector('.run-card')).not.toBeInTheDocument();
  });

  it('exposes starter prompts, retryable failed state, and floating report TOC on /agent/preview', () => {
    window.history.replaceState({}, '', '/agent/preview?state=empty');
    const { unmount } = renderWithProviders(<App />);
    expect(screen.getByRole('button', { name: '深度调研' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: '季度财务数据核对（待确认），等待你的操作' }),
    ).toBeInTheDocument();
    unmount();

    window.history.replaceState({}, '', '/agent/preview?state=failed');
    const failedRender = renderWithProviders(<App />);
    expect(screen.getByText('查看技术详情')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument();
    failedRender.unmount();

    window.history.replaceState({}, '', '/agent/preview?state=final-report');
    renderWithProviders(<App />);
    expect(screen.getByRole('button', { name: /文档目录/ })).toBeInTheDocument();
  });

  it('sends a production task and renders the model response', async () => {
    const session = {
      id: 'session-test',
      title: 'Compare two markets.',
      status: 'active',
      isPinned: false,
      createdAt: '2026-08-05T04:00:00.000Z',
      updatedAt: '2026-08-05T04:00:00.000Z',
    };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const auth = authMeFetch(url);
        if (auth) return Promise.resolve(auth);
        if (url.endsWith('/api/agent/config/public'))
          return Promise.resolve(
            new Response(
              JSON.stringify({
                defaultModel: 'deepseek-v4-pro',
                models: [
                  {
                    id: 'deepseek-v4-pro',
                    label: 'DeepSeek V4 Pro',
                    reasoning: {
                      supported: true,
                      levels: ['off', 'low', 'high', 'max'],
                      default: 'high',
                    },
                  },
                  {
                    id: 'deepseek-v4-flash',
                    label: 'DeepSeek V4 Flash',
                    reasoning: {
                      supported: true,
                      levels: ['off', 'low', 'high', 'max'],
                      default: 'high',
                    },
                  },
                ],
              }),
            ),
          );
        if (url.endsWith('/readyz')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({ status: 'ok', service: 'hello-harness-api', version: '0.1.0' }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            ),
          );
        }
        if (sessionCollection(url) && !init?.method) {
          return Promise.resolve(new Response(JSON.stringify({ sessions: [] }), { status: 200 }));
        }
        if (sessionCollection(url) && init?.method === 'POST') {
          return Promise.resolve(new Response(JSON.stringify({ session }), { status: 201 }));
        }
        if (url.endsWith('/session-test/runs') && init?.method === 'POST') {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                sessionId: 'session-test',
                runId: 'run-test',
                userMessageId: 'user-test',
                assistantMessageId: 'msg-test',
                status: 'queued',
                eventsUrl: '/api/agent/runs/run-test/events',
              }),
              { status: 201 },
            ),
          );
        }
        if (url.endsWith('/runs/run-test/events')) {
          return Promise.resolve(
            new Response(
              runFrame(
                'message.delta',
                {
                  type: 'message.delta',
                  messageId: 'msg-test',
                  blockId: 'text-1',
                  delta: '我先查询。',
                },
                1,
              ) +
                runFrame(
                  'tool.started',
                  {
                    type: 'tool.started',
                    messageId: 'msg-test',
                    blockId: 'tool-1',
                    toolCallId: 'call-1',
                    toolName: 'web_search',
                    title: '搜索网页',
                    input: { query: '两个市场最新数据' },
                    startedAt: '2026-08-05T04:00:01.000Z',
                  },
                  2,
                ) +
                runFrame(
                  'tool.completed',
                  {
                    type: 'tool.completed',
                    messageId: 'msg-test',
                    blockId: 'tool-1',
                    toolCallId: 'call-1',
                    toolName: 'web_search',
                    completedAt: '2026-08-05T04:00:02.000Z',
                    durationMs: 1000,
                    result: {
                      query: '两个市场最新数据',
                      provider: 'serp',
                      results: [
                        {
                          id: 'result-1',
                          title: '市场数据来源',
                          url: 'https://example.com/market',
                          domain: 'example.com',
                          snippet: '最新公开市场数据。',
                        },
                      ],
                    },
                  },
                  3,
                ) +
                runFrame(
                  'message.delta',
                  {
                    type: 'message.delta',
                    messageId: 'msg-test',
                    blockId: 'text-2',
                    delta: '你好，我已经',
                  },
                  4,
                ) +
                runFrame(
                  'message.delta',
                  {
                    type: 'message.delta',
                    messageId: 'msg-test',
                    blockId: 'text-2',
                    delta: '接入模型了。',
                  },
                  5,
                ) +
                runFrame('run.completed', { status: 'completed' }, 6),
              { status: 200, headers: { 'content-type': 'text/event-stream' } },
            ),
          );
        }
        if (url.endsWith('/title/generate')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({ session: { ...session, title: '市场对比' }, generated: true }),
              { status: 200 },
            ),
          );
        }
        if (url.endsWith('/api/agent/sessions/session-test')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                session: {
                  ...session,
                  messages: [
                    {
                      id: 'user-test',
                      sessionId: session.id,
                      role: 'user',
                      kind: 'user_message',
                      content: 'Compare two markets.',
                      createdAt: session.createdAt,
                      metadata: {},
                    },
                    {
                      id: 'msg-test',
                      sessionId: session.id,
                      role: 'assistant',
                      kind: 'assistant_delivery',
                      content: '我先查询。你好，我已经接入模型了。',
                      createdAt: session.updatedAt,
                      metadata: {
                        model: 'test-model',
                        blocks: [
                          { id: 'text-1', type: 'text', content: '我先查询。' },
                          {
                            id: 'tool-1',
                            type: 'tool_activity',
                            toolCallId: 'call-1',
                            toolName: 'web_search',
                            status: 'completed',
                            title: '搜索网页',
                            summary: '找到 1 个结果',
                            startedAt: '2026-08-05T04:00:01.000Z',
                            completedAt: '2026-08-05T04:00:02.000Z',
                            durationMs: 1000,
                          },
                          { id: 'text-2', type: 'text', content: '你好，我已经接入模型了。' },
                        ],
                        agent: {
                          toolCallCount: 1,
                          executions: [
                            {
                              toolCallId: 'call-1',
                              toolName: 'web_search',
                              input: { query: '两个市场最新数据' },
                              status: 'completed',
                              startedAt: '2026-08-05T04:00:01.000Z',
                              completedAt: '2026-08-05T04:00:02.000Z',
                              durationMs: 1000,
                              resultCount: 1,
                            },
                          ],
                          sources: [
                            {
                              id: 'result-1',
                              kind: 'clue',
                              used: false,
                              title: '市场数据来源',
                              url: 'https://example.com/market',
                              domain: 'example.com',
                              snippet: '最新公开市场数据。',
                              provider: 'serp',
                              retrievedAt: '2026-08-05T04:00:02.000Z',
                              toolCallIds: ['call-1'],
                            },
                          ],
                        },
                      },
                    },
                  ],
                },
              }),
              { status: 200 },
            ),
          );
        }
        return Promise.resolve(
          new Response(JSON.stringify({ sessions: [session] }), { status: 200 }),
        );
      }),
    );
    renderWithProviders(<App />);
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.length).toBeGreaterThanOrEqual(4));
    await waitForProductionShell();
    await fillComposerAndWait('Compare two markets.');
    fireEvent.click(screen.getByRole('button', { name: '发送任务' }));
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: '任务输入' })).toHaveTextContent(''),
    );
    await waitFor(() => expect(screen.getByText('你好，我已经接入模型了。')).toBeInTheDocument());
    expect(screen.queryByRole('complementary', {name:/工作空间/})).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'打开工作台'}));
    expect(screen.getByRole('complementary', { name: /工作空间/ })).toHaveClass('is-open');
    expect(screen.getByText('市场数据来源')).toBeInTheDocument();
    expect(screen.queryByText('思考过程')).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(
      '/api/agent/sessions/session-test/runs',
      expect.objectContaining({
        method: 'POST',
      }),
    );
  });

  it('creates a new session after entering draft mode instead of reusing the previous selection', async () => {
    const oldSession = {
      id: 'old-session',
      title: '旧会话',
      status: 'active',
      isPinned: false,
      createdAt: '2026-08-05T04:00:00.000Z',
      updatedAt: '2026-08-05T04:00:00.000Z',
    };
    const newSession = {
      ...oldSession,
      id: 'new-session',
      title: '新问题',
      updatedAt: '2026-08-05T04:10:00.000Z',
    };
    let created = false;
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const auth = authMeFetch(url);
      if (auth) return Promise.resolve(auth);
      if (url.endsWith('/api/agent/config/public'))
        return Promise.resolve(new Response(JSON.stringify(publicModelConfig)));
      if (url.endsWith('/readyz')) {
        return Promise.resolve(
          new Response(JSON.stringify({ status: 'ok', service: 'api', version: '0.1.0' })),
        );
      }
      if (sessionCollection(url) && init?.method === 'POST') {
        created = true;
        return Promise.resolve(
          new Response(JSON.stringify({ session: newSession }), { status: 201 }),
        );
      }
      if (sessionCollection(url) && !init?.method) {
        return Promise.resolve(
          new Response(
            JSON.stringify({ sessions: created ? [newSession, oldSession] : [oldSession] }),
          ),
        );
      }
      if (url.endsWith('/old-session')) {
        return Promise.resolve(
          new Response(JSON.stringify({ session: { ...oldSession, messages: [] } })),
        );
      }
      if (url.endsWith('/new-session/runs') && init?.method === 'POST') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              sessionId: 'new-session',
              runId: 'new-run',
              userMessageId: 'new-user',
              assistantMessageId: 'new-message',
              status: 'queued',
              eventsUrl: '/api/agent/runs/new-run/events',
            }),
            { status: 201 },
          ),
        );
      }
      if (url.endsWith('/runs/new-run/events')) {
        return Promise.resolve(
          new Response(
            runFrame(
              'message.delta',
              {
                type: 'message.delta',
                messageId: 'new-message',
                blockId: 'text-1',
                delta: '新回答',
              },
              1,
              'new-run',
              'new-session',
            ) + runFrame('run.completed', { status: 'completed' }, 2, 'new-run', 'new-session'),
            { headers: { 'content-type': 'text/event-stream' } },
          ),
        );
      }
      if (url.endsWith('/new-session/title/generate')) {
        return Promise.resolve(
          new Response(JSON.stringify({ session: newSession, generated: true })),
        );
      }
      if (url.endsWith('/new-session')) {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              session: {
                ...newSession,
                messages: [
                  {
                    id: 'new-user',
                    sessionId: newSession.id,
                    role: 'user',
                    kind: 'user_message',
                    content: '新问题',
                    createdAt: newSession.createdAt,
                    metadata: {},
                  },
                  {
                    id: 'new-message',
                    sessionId: newSession.id,
                    role: 'assistant',
                    kind: 'assistant_delivery',
                    content: '新回答',
                    createdAt: newSession.updatedAt,
                    metadata: { model: 'test-model' },
                  },
                ],
              },
            }),
          ),
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });
    vi.stubGlobal('fetch', fetchMock);
    renderWithProviders(<App />);
    await waitForProductionShell();
    await waitFor(() => expect(screen.getByRole('button', { name: '旧会话' })).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: '新聊天' }));
    await fillComposerAndWait('新问题');
    fireEvent.click(screen.getByRole('button', { name: '发送任务' }));
    await waitFor(() => expect(screen.getByText('新回答')).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/agent/sessions',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/agent/sessions/new-session/runs',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(
      fetchMock.mock.calls.some(([input]) => String(input).endsWith('/old-session/runs')),
    ).toBe(false);
    expect(window.location.search).toBe('?session=new-session');
  });

  it('keeps draft selection when submit follows the new-session click immediately', async () => {
    const oldSession = {
      id: 'old-session',
      title: '旧会话',
      status: 'active',
      isPinned: false,
      createdAt: '2026-08-05T04:00:00.000Z',
      updatedAt: '2026-08-05T04:00:00.000Z',
    };
    const newSession = {
      ...oldSession,
      id: 'new-session',
      title: '立即提交',
      updatedAt: '2026-08-05T04:10:00.000Z',
    };
    const fetchMock = vi.fn().mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const auth = authMeFetch(url);
      if (auth) return Promise.resolve(auth);
      if (url.endsWith('/api/agent/config/public'))
        return Promise.resolve(new Response(JSON.stringify(publicModelConfig)));
      if (url.endsWith('/readyz')) {
        return Promise.resolve(
          new Response(JSON.stringify({ status: 'ok', service: 'api', version: '0.1.0' })),
        );
      }
      if (sessionCollection(url) && init?.method === 'POST') {
        return Promise.resolve(
          new Response(JSON.stringify({ session: newSession }), { status: 201 }),
        );
      }
      if (sessionCollection(url) && !init?.method) {
        return Promise.resolve(
          new Response(JSON.stringify({ sessions: [oldSession] }), { status: 200 }),
        );
      }
      if (url.endsWith('/old-session')) {
        return Promise.resolve(
          new Response(JSON.stringify({ session: { ...oldSession, messages: [] } })),
        );
      }
      if (url.endsWith('/new-session/runs') && init?.method === 'POST') {
        return Promise.resolve(
          new Response(
            JSON.stringify({
              sessionId: 'new-session',
              runId: 'new-run',
              userMessageId: 'new-user',
              assistantMessageId: 'new-message',
              status: 'queued',
              eventsUrl: '/api/agent/runs/new-run/events',
            }),
            { status: 201 },
          ),
        );
      }
      if (url.endsWith('/runs/new-run/events')) {
        return Promise.resolve(
          new Response(
            runFrame('run.completed', { status: 'completed' }, 1, 'new-run', 'new-session'),
            { headers: { 'content-type': 'text/event-stream' } },
          ),
        );
      }
      if (url.endsWith('/new-session')) {
        return Promise.resolve(
          new Response(JSON.stringify({ session: { ...newSession, messages: [] } })),
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });
    vi.stubGlobal('fetch', fetchMock);
    renderWithProviders(<App />);
    await waitForProductionShell();
    await waitFor(() => expect(screen.getByRole('button', { name: '旧会话' })).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: '新聊天' }));
    await fillComposerAndWait('立即提交');
    fireEvent.submit(screen.getByRole('textbox', { name: '任务输入' }).closest('form')!);

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/agent/sessions/new-session/runs',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
    expect(
      fetchMock.mock.calls.some(([input]) => String(input).endsWith('/old-session/runs')),
    ).toBe(false);
  });

  it('restores the URL-selected session and its persisted Markdown messages', async () => {
    const restored = {
      id: 'restored-session',
      title: '已恢复会话',
      status: 'active',
      isPinned: false,
      createdAt: '2026-08-05T04:00:00.000Z',
      updatedAt: '2026-08-05T04:10:00.000Z',
    };
    window.history.replaceState({}, '', '/agent?session=restored-session');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL) => {
        const url = String(input);
        const auth = authMeFetch(url);
        if (auth) return Promise.resolve(auth);
        if (url.endsWith('/api/agent/config/public'))
          return Promise.resolve(
            new Response(
              JSON.stringify({
                defaultModel: 'deepseek-v4-pro',
                models: [
                  {
                    id: 'deepseek-v4-pro',
                    label: 'DeepSeek V4 Pro',
                    reasoning: {
                      supported: true,
                      levels: ['off', 'low', 'high', 'max'],
                      default: 'high',
                    },
                  },
                ],
              }),
            ),
          );
        if (url.endsWith('/readyz')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                status: 'ok',
                service: 'hello-harness-api',
                version: '0.1.0',
              }),
              { status: 200 },
            ),
          );
        }
        if (sessionIdFromFetchUrl(url) === 'restored-session') {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                session: {
                  ...restored,
                  messages: [
                    {
                      id: 'restored-user',
                      sessionId: restored.id,
                      role: 'user',
                      kind: 'user_message',
                      content: '**持久化问题**',
                      createdAt: restored.createdAt,
                      metadata: {},
                    },
                    {
                      id: 'restored-assistant',
                      runId: 'restored-run',
                      sessionId: restored.id,
                      role: 'assistant',
                      kind: 'assistant_delivery',
                      content: '这是刷新后恢复的回答。',
                      createdAt: restored.updatedAt,
                      metadata: {
                        model: 'test-model',
                        blocks: [
                          { id: 'restored-text-1', type: 'text', content: '我先检索。' },
                          {
                            id: 'restored-tool-1',
                            type: 'tool_activity',
                            toolCallId: 'restored-call',
                            toolName: 'web_search',
                            status: 'completed',
                            title: '搜索网页',
                            summary: '找到 1 个结果',
                            startedAt: '2026-08-05T04:09:58.000Z',
                            completedAt: '2026-08-05T04:09:59.000Z',
                            durationMs: 1000,
                          },
                          { id: 'restored-text-2', type: 'text', content: '这是刷新后恢复的回答。' },
                        ],
                        agent: {
                          toolCallCount: 1,
                          executions: [
                            {
                              toolCallId: 'restored-call',
                              toolName: 'web_search',
                              input: { query: '持久化检索' },
                              status: 'completed',
                              startedAt: '2026-08-05T04:09:58.000Z',
                              completedAt: '2026-08-05T04:09:59.000Z',
                              durationMs: 1000,
                              resultCount: 1,
                            },
                          ],
                          sources: [
                            {
                              id: 'restored-result',
                              kind: 'clue',
                              used: false,
                              title: '恢复后的来源',
                              url: 'https://example.com/restored',
                              domain: 'example.com',
                              snippet: '刷新后仍能查看。',
                              provider: 'bocha',
                              retrievedAt: '2026-08-05T04:09:59.000Z',
                              toolCallIds: ['restored-call'],
                            },
                          ],
                        },
                      },
                    },
                  ],
                },
              }),
              { status: 200 },
            ),
          );
        }
        if (sessionCollection(url)) {
          return Promise.resolve(
            new Response(JSON.stringify({ sessions: [restored] }), { status: 200 }),
          );
        }
        return Promise.resolve(new Response('{}', { status: 404 }));
      }),
    );

    renderWithProviders(<App />);
    await waitForProductionShell();
    await waitFor(() => expect(screen.getByText('这是刷新后恢复的回答。')).toBeInTheDocument());
    expect(window.location.search).toBe('?session=restored-session');
    expect(screen.queryByText('思考过程')).not.toBeInTheDocument();
    expect(screen.getByText('我先检索。')).toBeInTheDocument();
  });

  it('opens a shared session from URL when it is not in the sidebar list', async () => {
    const shared = {
      id: 'shared-session',
      title: '他人分享的会话',
      status: 'active',
      isPinned: false,
      createdAt: '2026-08-05T04:00:00.000Z',
      updatedAt: '2026-08-05T04:10:00.000Z',
    };
    const own = {
      id: 'own-session',
      title: '我的会话',
      status: 'active',
      isPinned: false,
      createdAt: '2026-08-05T03:00:00.000Z',
      updatedAt: '2026-08-05T03:30:00.000Z',
    };
    window.history.replaceState({}, '', '/agent?session=shared-session');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL) => {
        const url = String(input);
        const auth = authMeFetch(url);
        if (auth) return Promise.resolve(auth);
        if (url.endsWith('/api/agent/config/public'))
          return Promise.resolve(new Response(JSON.stringify(publicModelConfig)));
        if (url.endsWith('/readyz'))
          return Promise.resolve(
            new Response(JSON.stringify({ status: 'ok', service: 'api', version: '0.1.0' })),
          );
        if (sessionIdFromFetchUrl(url) === 'shared-session') {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                session: {
                  ...shared,
                  messages: [
                    {
                      id: 'shared-user',
                      sessionId: shared.id,
                      role: 'user',
                      kind: 'user_message',
                      content: '分享的问题',
                      createdAt: shared.createdAt,
                      metadata: {},
                    },
                    {
                      id: 'shared-assistant',
                      sessionId: shared.id,
                      role: 'assistant',
                      kind: 'assistant_delivery',
                      content: '分享可见的回答。',
                      createdAt: shared.updatedAt,
                      metadata: { deliveryStatus: 'completed', blocks: [] },
                    },
                  ],
                  pendingUserInputs: [],
                  artifactSeries: [],
                  activeRun: null,
                },
              }),
            ),
          );
        }
        if (sessionCollection(url)) {
          return Promise.resolve(new Response(JSON.stringify({ sessions: [own] })));
        }
        return Promise.resolve(new Response('{}', { status: 404 }));
      }),
    );

    renderWithProviders(<App />);
    await waitForProductionShell();
    await waitFor(() => expect(screen.getByText('分享可见的回答。')).toBeInTheDocument());
    expect(window.location.search).toBe('?session=shared-session');
    expect(screen.queryByRole('button', { name: '他人分享的会话' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '我的会话' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: '任务输入' })).not.toBeInTheDocument();
  });

  it('recovers tools and legacy Steer blocks independently after refresh', async () => {
    const restored = {
      id: 'legacy-steer-session',
      title: '兼容旧 Steer 数据',
      status: 'active',
      isPinned: false,
      createdAt: '2026-08-05T04:00:00.000Z',
      updatedAt: '2026-08-05T04:10:00.000Z',
    };
    window.history.replaceState({}, '', '/agent?session=legacy-steer-session');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL) => {
        const url = String(input);
        const auth = authMeFetch(url);
        if (auth) return Promise.resolve(auth);
        if (url.endsWith('/api/agent/config/public'))
          return Promise.resolve(new Response(JSON.stringify(publicModelConfig)));
        if (url.endsWith('/readyz'))
          return Promise.resolve(
            new Response(JSON.stringify({ status: 'ok', service: 'api', version: '0.1.0' })),
          );
        if (sessionCollection(url))
          return Promise.resolve(new Response(JSON.stringify({ sessions: [restored] })));
        return Promise.resolve(
          new Response(
            JSON.stringify({
              session: {
                ...restored,
                messages: [
                  {
                    id: 'legacy-assistant',
                    sessionId: restored.id,
                    role: 'assistant',
                    kind: 'assistant_delivery',
                    content: '完整回答仍然存在。',
                    createdAt: restored.updatedAt,
                    metadata: {
                      model: 'test-model',
                      blocks: [
                        {
                          id: 'legacy-tool',
                          type: 'tool_activity',
                          toolCallId: 'call-1',
                          toolName: 'web_search',
                          status: 'completed',
                          title: '搜索网页',
                          startedAt: '2026-08-05T04:09:58.000Z',
                          completedAt: '2026-08-05T04:09:59.000Z',
                          durationMs: 1000,
                        },
                        {
                          id: 'legacy-intervention',
                          type: 'user.intervention',
                          inputId: 'input-1',
                          content: '重点关注科技板块',
                          roundId: 'round-2',
                          roundSequence: 2,
                          blockSequence: 0,
                        },
                        { id: 'legacy-text', type: 'text', content: '完整回答仍然存在。' },
                      ],
                    },
                  },
                ],
              },
            }),
          ),
        );
      }),
    );

    renderWithProviders(<App />);
    await waitForProductionShell();
    await waitFor(() => expect(screen.getByText('完整回答仍然存在。')).toBeInTheDocument());
    expect(screen.getByText('重点关注科技板块')).toBeInTheDocument();
  });

  it('renames and pins a session through the compact overflow menu', async () => {
    const session = {
      id: 'editable-session',
      title: '原会话名称',
      status: 'active',
      isPinned: false,
      createdAt: '2026-08-05T04:00:00.000Z',
      updatedAt: '2026-08-05T04:10:00.000Z',
    };
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const auth = authMeFetch(url);
        if (auth) return Promise.resolve(auth);
        if (url.endsWith('/readyz')) {
          return Promise.resolve(
            new Response(JSON.stringify({ status: 'ok', service: 'api', version: '0.1.0' }), {
              status: 200,
            }),
          );
        }
        if (sessionCollection(url) && !init?.method) {
          return Promise.resolve(
            new Response(JSON.stringify({ sessions: [session] }), { status: 200 }),
          );
        }
        if (init?.method === 'PATCH') {
          const update = JSON.parse(String(init.body)) as { title?: string; isPinned?: boolean };
          Object.assign(session, update, { updatedAt: '2026-08-05T04:20:00.000Z' });
          return Promise.resolve(new Response(JSON.stringify({ session }), { status: 200 }));
        }
        return Promise.resolve(
          new Response(JSON.stringify({ session: { ...session, messages: [] } }), { status: 200 }),
        );
      }),
    );

    renderWithProviders(<App />);
    await waitForProductionShell();
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '原会话名称' })).toBeInTheDocument(),
    );
    expect(screen.queryByRole('menuitem', { name: '删除' })).not.toBeInTheDocument();
    const recent = screen.getByRole('button', { name: '最近' });
    fireEvent.click(recent);
    expect(recent).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: '原会话名称' })).not.toBeInTheDocument();
    fireEvent.click(recent);
    expect(recent).toHaveAttribute('aria-expanded', 'true');
    fireEvent.pointerDown(screen.getByRole('button', { name: '更多操作 原会话名称' }));
    const renameMenu = await screen.findByRole('menu');
    fireEvent.click(within(renameMenu).getByRole('menuitem', { name: '重命名' }));
    fireEvent.change(screen.getByRole('textbox', { name: '会话名称' }), {
      target: { value: '新的会话名称' },
    });
    fireEvent.click(screen.getByRole('button', { name: '确认' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: '新的会话名称' })).toBeInTheDocument(),
    );

    fireEvent.pointerDown(screen.getByRole('button', { name: '更多操作 新的会话名称' }));
    const pinMenu = await screen.findByRole('menu');
    fireEvent.click(within(pinMenu).getByRole('menuitem', { name: '置顶' }));
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        '/api/agent/sessions/editable-session',
        expect.objectContaining({ method: 'PATCH', body: JSON.stringify({ isPinned: true }) }),
      ),
    );
  });

  it('does not overwrite a background stream when switching away and back', async () => {
    window.history.replaceState({}, '', '/agent?session=session-a');
    const baseTime = '2026-08-05T04:00:00.000Z';
    const sessionA = {
      id: 'session-a',
      title: '会话 A',
      status: 'active',
      isPinned: false,
      createdAt: baseTime,
      updatedAt: baseTime,
    };
    const sessionB = {
      id: 'session-b',
      title: '会话 B',
      status: 'active',
      isPinned: false,
      createdAt: baseTime,
      updatedAt: baseTime,
    };
    // 手动控制后台 SSE 完成时机，复现流式生成期间切换会话的竞态。
    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
    let streamCompleted = false;
    // 记录会话 A 的详情请求次数，验证切回时先复用缓存、完成后再校准持久化结果。
    let sessionADetailCalls = 0;
    const encoder = new TextEncoder();
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL) => {
        const url = String(input);
        const auth = authMeFetch(url);
        if (auth) return Promise.resolve(auth);
        if (url.endsWith('/api/agent/config/public'))
          return Promise.resolve(
            new Response(
              JSON.stringify({
                defaultModel: 'deepseek-v4-pro',
                models: [
                  {
                    id: 'deepseek-v4-pro',
                    label: 'DeepSeek V4 Pro',
                    reasoning: {
                      supported: true,
                      levels: ['off', 'low', 'high', 'max'],
                      default: 'high',
                    },
                  },
                ],
              }),
            ),
          );
        if (url.endsWith('/readyz')) {
          return Promise.resolve(
            new Response(JSON.stringify({ status: 'ok', service: 'api', version: '0.1.0' }), {
              status: 200,
            }),
          );
        }
        if (sessionCollection(url)) {
          return Promise.resolve(
            new Response(JSON.stringify({ sessions: [sessionA, sessionB] }), { status: 200 }),
          );
        }
        if (url.endsWith('/session-a/runs')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                sessionId: 'session-a',
                runId: 'run-a',
                userMessageId: 'user-a',
                assistantMessageId: 'assistant-a',
                status: 'queued',
                eventsUrl: '/api/agent/runs/run-a/events',
              }),
              { status: 201 },
            ),
          );
        }
        if (url.endsWith('/runs/run-a/events')) {
          return Promise.resolve(
            new Response(
              new ReadableStream<Uint8Array>({
                start(controller) {
                  streamController = controller;
                },
              }),
              { status: 200, headers: { 'content-type': 'text/event-stream' } },
            ),
          );
        }
        if (url.endsWith('/title/generate')) {
          return Promise.resolve(
            new Response(JSON.stringify({ session: sessionA, generated: false }), { status: 200 }),
          );
        }
        const requestedSessionId = sessionIdFromFetchUrl(url);
        const session =
          requestedSessionId === 'session-b'
            ? sessionB
            : requestedSessionId === 'session-a'
              ? sessionA
              : null;
        if (session?.id === 'session-a') sessionADetailCalls += 1;
        if (!session) {
          return Promise.resolve(new Response('{}', { status: 404 }));
        }
        const messages =
          streamCompleted && session.id === 'session-a'
            ? [
                {
                  id: 'user-a',
                  sessionId: session.id,
                  role: 'user',
                  kind: 'user_message',
                  content: '后台问题',
                  createdAt: baseTime,
                  metadata: {},
                },
                {
                  id: 'assistant-a',
                  sessionId: session.id,
                  role: 'assistant',
                  kind: 'assistant_delivery',
                  content: '后台完整回答',
                  createdAt: baseTime,
                  metadata: {},
                },
              ]
            : [];
        return Promise.resolve(
          new Response(JSON.stringify({ session: { ...session, messages } }), { status: 200 }),
        );
      }),
    );

    renderWithProviders(<App />);
    await waitForProductionShell();
    await waitFor(() => expect(sessionADetailCalls).toBe(1));
    await fillComposerAndWait('后台问题');
    fireEvent.click(screen.getByRole('button', { name: '发送任务' }));
    await waitFor(() => expect(streamController).toBeDefined());
    streamController?.enqueue(
      encoder.encode(
        runFrame(
          'message.delta',
          {
            type: 'message.delta',
            messageId: 'assistant-a',
            blockId: 'assistant-a-text-1',
            delta: '后台',
          },
          1,
          'run-a',
          'session-a',
        ),
      ),
    );
    await waitFor(() => expect(screen.getByText('后台')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /^会话 B/ }));
    fireEvent.click(screen.getByRole('button', { name: /^会话 A/ }));
    await waitFor(() => expect(screen.getByText('后台')).toBeInTheDocument());
    expect(sessionADetailCalls).toBe(1);

    streamCompleted = true;
    streamController?.enqueue(
      encoder.encode(
        runFrame(
          'message.delta',
          {
            type: 'message.delta',
            messageId: 'assistant-a',
            blockId: 'assistant-a-text-1',
            delta: '完整回答',
          },
          2,
          'run-a',
          'session-a',
        ) + runFrame('run.completed', { status: 'completed' }, 3, 'run-a', 'session-a'),
      ),
    );
    streamController?.close();
    await waitFor(() => expect(screen.getByText('后台完整回答')).toBeInTheDocument());
    expect(sessionADetailCalls).toBe(2);
  });

  it('persists unsent prompt drafts across session switches and clears on submit', async () => {
    window.history.replaceState({}, '', '/agent?session=session-a');
    const baseTime = '2026-08-05T04:00:00.000Z';
    const sessionList = [
      {
        id: 'session-a',
        title: '会话 A',
        status: 'active',
        isPinned: false,
        createdAt: baseTime,
        updatedAt: baseTime,
      },
      {
        id: 'session-b',
        title: '会话 B',
        status: 'active',
        isPinned: false,
        createdAt: baseTime,
        updatedAt: baseTime,
      },
    ];

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const auth = authMeFetch(url);
        if (auth) return Promise.resolve(auth);
        if (url.endsWith('/api/agent/config/public')) {
          return Promise.resolve(new Response(JSON.stringify(publicModelConfig)));
        }
        if (url.endsWith('/readyz')) {
          return Promise.resolve(
            new Response(JSON.stringify({ status: 'ok', service: 'api', version: '0.1.0' })),
          );
        }
        if (sessionCollection(url) && !init?.method) {
          return Promise.resolve(new Response(JSON.stringify({ sessions: sessionList })));
        }
        if (url.endsWith('/session-a/runs') && init?.method === 'POST') {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                sessionId: 'session-a',
                runId: 'run-draft-a',
                userMessageId: 'user-draft-a',
                assistantMessageId: 'assistant-draft-a',
                status: 'queued',
                eventsUrl: '/api/agent/runs/run-draft-a/events',
              }),
              { status: 201 },
            ),
          );
        }
        if (url.endsWith('/runs/run-draft-a/events')) {
          return Promise.resolve(
            new Response(
              runFrame('run.completed', { status: 'completed' }, 1, 'run-draft-a', 'session-a'),
              { headers: { 'content-type': 'text/event-stream' } },
            ),
          );
        }
        const sessionId = sessionIdFromFetchUrl(url);
        const session = sessionList.find((item) => item.id === sessionId);
        if (session) {
          return Promise.resolve(
            new Response(JSON.stringify({ session: { ...session, messages: [] } }), { status: 200 }),
          );
        }
        return Promise.resolve(new Response('{}', { status: 404 }));
      }),
    );

    renderWithProviders(<App />);
    await waitForProductionShell();
    await waitFor(() => expect(screen.getByRole('button', { name: '会话 B' })).toBeInTheDocument());

    await fillComposerAndWait('尚未发送的草稿 A');
    fireEvent.click(screen.getByRole('button', { name: '会话 B' }));
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: '任务输入' }).textContent?.trim()).toBe(''),
    );

    fireEvent.click(screen.getByRole('button', { name: '会话 A' }));
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: '任务输入' })).toHaveTextContent(
        '尚未发送的草稿 A',
      ),
    );

    fireEvent.click(screen.getByRole('button', { name: '发送任务' }));
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: '任务输入' }).textContent?.trim()).toBe(''),
    );
    expect(window.sessionStorage.getItem('harness-session-drafts')).toBeNull();
  });

  it('opens global search dialog from sidebar, jumps to matched message in another session, and toggles find bar with Ctrl+F', async () => {
    window.history.replaceState({}, '', '/agent?session=session-a');
    const baseTime = '2026-08-05T04:00:00.000Z';
    const sessionList = [
      {
        id: 'session-a',
        title: '当前会话 A',
        status: 'active',
        isPinned: false,
        createdAt: baseTime,
        updatedAt: baseTime,
      },
      {
        id: 'session-b',
        title: '历史排查 B',
        status: 'active',
        isPinned: false,
        createdAt: baseTime,
        updatedAt: baseTime,
      },
    ];

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL) => {
        const url = String(input);
        const auth = authMeFetch(url);
        if (auth) return Promise.resolve(auth);
        if (url.endsWith('/api/agent/config/public')) {
          return Promise.resolve(new Response(JSON.stringify(publicModelConfig)));
        }
        if (url.endsWith('/readyz')) {
          return Promise.resolve(
            new Response(JSON.stringify({ status: 'ok', service: 'api', version: '0.1.0' })),
          );
        }
        if (sessionCollection(url)) {
          return Promise.resolve(new Response(JSON.stringify({ sessions: sessionList })));
        }
        if (url.includes('/api/agent/sessions/search')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                query: 'timeout',
                scope: 'all',
                sessions: [],
                messages: [
                  {
                    messageId: 'msg-b-1',
                    sessionId: 'session-b',
                    sessionTitle: '历史排查 B',
                    role: 'assistant',
                    snippet: '排查发现是上游 timeout 参数过短',
                    matchStart: 8,
                    matchLength: 7,
                    createdAt: baseTime,
                  },
                ],
              }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            ),
          );
        }
        const sessionId = sessionIdFromFetchUrl(url);
        const session = sessionList.find((item) => item.id === sessionId);
        if (session) {
          const messages =
            session.id === 'session-b'
              ? [
                  {
                    id: 'msg-b-1',
                    sessionId: 'session-b',
                    role: 'assistant',
                    kind: 'assistant_delivery',
                    content: '排查发现是上游 timeout 参数过短',
                    createdAt: baseTime,
                    metadata: {},
                  },
                ]
              : [
                  {
                    id: 'msg-a-1',
                    sessionId: 'session-a',
                    role: 'user',
                    kind: 'user_message',
                    content: '普通消息内容',
                    createdAt: baseTime,
                    metadata: {},
                  },
                ];
          return Promise.resolve(
            new Response(JSON.stringify({ session: { ...session, messages } }), { status: 200 }),
          );
        }
        return Promise.resolve(new Response('{}', { status: 404 }));
      }),
    );

    renderWithProviders(<App />);
    await waitForProductionShell();
    await waitFor(() => expect(screen.getByText('普通消息内容')).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: '搜索会话与消息' }));
    const dialogInput = await screen.findByRole('textbox', { name: '搜索会话与消息' });
    fireEvent.change(dialogInput, { target: { value: 'timeout' } });

    const hitRow = await screen.findByRole('button', { name: /参数过短/ });
    fireEvent.click(hitRow);

    await waitFor(() =>
      expect(screen.getByText('排查发现是上游 timeout 参数过短')).toBeInTheDocument(),
    );
    expect(screen.getByRole('textbox', { name: '在当前对话中查找' })).toHaveValue('timeout');
    expect(screen.getByText('1 / 1')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '关闭查找' }));
    expect(screen.queryByRole('textbox', { name: '在当前对话中查找' })).not.toBeInTheDocument();

    fireEvent.keyDown(document, { key: 'f', ctrlKey: true });
    expect(await screen.findByRole('textbox', { name: '在当前对话中查找' })).toBeInTheDocument();
  });

  it('hydrates lightweight assistant metadata without agent block and preserves tool results', async () => {
    window.history.replaceState(null, '', '/agent?session=session-hydrate');
    const session = {
      id: 'session-hydrate',
      title: '历史工具恢复',
      status: 'active',
      isPinned: false,
      createdAt: '2026-08-05T04:00:00.000Z',
      updatedAt: '2026-08-05T04:00:05.000Z',
    };
    vi.stubGlobal(
      'fetch',
      vi.fn((input: RequestInfo | URL) => {
        const url = String(input);
        const auth = authMeFetch(url);
        if (auth) return Promise.resolve(auth);
        if (url.endsWith('/api/agent/config/public')) {
          return Promise.resolve(new Response(JSON.stringify(publicModelConfig), { status: 200 }));
        }
        if (url.endsWith('/readyz')) {
          return Promise.resolve(
            new Response(JSON.stringify({ status: 'ok', service: 'api', version: '0.1.0' }), {
              status: 200,
            }),
          );
        }
        if (sessionCollection(url)) {
          return Promise.resolve(
            new Response(JSON.stringify({ sessions: [session] }), { status: 200 }),
          );
        }
        if (url.includes('/api/agent/sessions/session-hydrate')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                session: {
                  ...session,
                  messages: [
                    {
                      id: 'user-h1',
                      sessionId: session.id,
                      role: 'user',
                      kind: 'user_message',
                      content: '搜索市场消息',
                      createdAt: session.createdAt,
                      metadata: {},
                    },
                    {
                      id: 'msg-h1',
                      sessionId: session.id,
                      role: 'assistant',
                      kind: 'assistant_delivery',
                      content: '已完成搜索。',
                      runId: 'run-hydrate-1',
                      createdAt: session.updatedAt,
                      metadata: {
                        blocks: [
                          {
                            id: 'tool-h1',
                            type: 'tool_activity',
                            toolCallId: 'call-h1',
                            toolName: 'web_search',
                            status: 'completed',
                            title: '搜索网页',
                            summary: '找到 1 个结果',
                            startedAt: '2026-08-05T04:00:01.000Z',
                            completedAt: '2026-08-05T04:00:02.000Z',
                            durationMs: 1000,
                          },
                          {
                            id: 'text-h1',
                            type: 'text',
                            content: '已完成搜索。',
                          },
                        ],
                      },
                    },
                  ],
                },
              }),
              { status: 200 },
            ),
          );
        }
        if (url.endsWith('/api/agent/runs/run-hydrate-1/detail')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                runId: 'run-hydrate-1',
                messageId: 'msg-h1',
                schemaVersion: 1,
                executions: [
                  {
                    toolCallId: 'call-h1',
                    toolName: 'web_search',
                    input: { query: 'A股今日复盘' },
                    status: 'completed',
                    startedAt: '2026-08-05T04:00:01.000Z',
                    completedAt: '2026-08-05T04:00:02.000Z',
                    durationMs: 1000,
                    resultCount: 1,
                  },
                ],
                sources: [
                  {
                    id: 'src-h1',
                    kind: 'clue',
                    used: false,
                    title: 'A股复盘来源',
                    url: 'https://example.com/a-share',
                    domain: 'example.com',
                    snippet: '市场复盘摘要',
                    provider: 'serp',
                    retrievedAt: '2026-08-05T04:00:02.000Z',
                    toolCallIds: ['call-h1'],
                  },
                ],
                blocks: [
                  {
                    id: 'tool-h1',
                    type: 'tool_activity',
                    toolCallId: 'call-h1',
                    toolName: 'web_search',
                    status: 'completed',
                    title: '搜索网页',
                    summary: '找到 1 个结果',
                    startedAt: '2026-08-05T04:00:01.000Z',
                    completedAt: '2026-08-05T04:00:02.000Z',
                    durationMs: 1000,
                  },
                  {
                    id: 'text-h1',
                    type: 'text',
                    content: '已完成搜索。',
                  },
                ],
              }),
              { status: 200 },
            ),
          );
        }
        return Promise.resolve(new Response('{}', { status: 404 }));
      }),
    );

    renderWithProviders(<App />);
    await waitForProductionShell();
    await waitFor(() => expect(screen.getByText('已完成搜索。')).toBeInTheDocument());

    fireEvent.click(await screen.findByRole('button', { name: /已用时/ }));
    fireEvent.click(await screen.findByRole('button', { name: /搜索：A股今日复盘/ }));
    await waitFor(() => expect(screen.getByText('A股复盘来源')).toBeInTheDocument());
    expect(screen.queryByText('执行中，结果尚未生成')).not.toBeInTheDocument();
  });

  it('keeps follow-up queued when SSE deltas arrive in the same chunk or before re-render', async () => {
    window.history.replaceState({}, '', '/agent?session=session-a');
    const encoder = new TextEncoder();
    const baseTime = '2026-08-05T04:00:00.000Z';
    const sessionA = {
      id: 'session-a',
      title: '会话 A',
      status: 'active',
      isPinned: false,
      createdAt: baseTime,
      updatedAt: baseTime,
    };
    const pendingItem = {
      id: 'pending-1',
      kind: 'follow_up' as const,
      status: 'pending' as const,
      content: '顺便补充一下单元测试',
      sequence: 1,
    };
    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const auth = authMeFetch(url);
        if (auth) return Promise.resolve(auth);
        if (url.endsWith('/api/agent/config/public')) {
          return Promise.resolve(new Response(JSON.stringify(publicModelConfig)));
        }
        if (url.endsWith('/readyz')) {
          return Promise.resolve(
            new Response(JSON.stringify({ status: 'ok', service: 'api', version: '0.1.0' })),
          );
        }
        if (sessionCollection(url)) {
          return Promise.resolve(new Response(JSON.stringify({ sessions: [sessionA] })));
        }
        if (url.endsWith('/session-a/runs') && init?.method === 'POST') {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                sessionId: 'session-a',
                runId: 'run-a',
                userMessageId: 'user-a',
                assistantMessageId: 'assistant-a',
                status: 'queued',
                eventsUrl: '/api/agent/runs/run-a/events',
              }),
              { status: 201 },
            ),
          );
        }
        if (url.endsWith('/session-a/pending-inputs') && init?.method === 'POST') {
          return Promise.resolve(
            new Response(JSON.stringify({ kind: 'pending', input: pendingItem }), { status: 201 }),
          );
        }
        if (url.endsWith('/runs/run-a/events')) {
          return Promise.resolve(
            new Response(
              new ReadableStream<Uint8Array>({
                start(controller) {
                  streamController = controller;
                },
              }),
              { status: 200, headers: { 'content-type': 'text/event-stream' } },
            ),
          );
        }
        if (sessionIdFromFetchUrl(url) === 'session-a') {
          return Promise.resolve(
            new Response(JSON.stringify({ session: { ...sessionA, messages: [] } }), { status: 200 }),
          );
        }
        return Promise.resolve(new Response('{}', { status: 404 }));
      }),
    );

    renderWithProviders(<App />);
    await waitForProductionShell();
    await fillComposerAndWait('第一轮任务');
    fireEvent.click(screen.getByRole('button', { name: '发送任务' }));
    await waitFor(() => expect(streamController).toBeDefined());

    streamController?.enqueue(
      encoder.encode(
        runFrame(
          'message.delta',
          {
            type: 'message.delta',
            messageId: 'assistant-a',
            blockId: 'assistant-a-text-1',
            delta: '正在处理',
          },
          1,
          'run-a',
          'session-a',
        ),
      ),
    );
    await waitFor(() => expect(screen.getByText('正在处理')).toBeInTheDocument());

    await fillComposerInput(
      screen.getByRole('textbox', { name: '任务输入' }),
      '顺便补充一下单元测试',
    );
    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: '提交后续消息' })));
    await waitFor(() => expect(screen.getByText('顺便补充一下单元测试')).toBeInTheDocument());

    // Emit user_input.updated and message.delta in the same chunk, followed by another delta.
    streamController?.enqueue(
      encoder.encode(
        runFrame(
          'user_input.updated',
          { type: 'user_input.updated', pendingUserInputs: [pendingItem] },
          2,
          'run-a',
          'session-a',
        ) +
          runFrame(
            'message.delta',
            {
              type: 'message.delta',
              messageId: 'assistant-a',
              blockId: 'assistant-a-text-1',
              delta: '中',
            },
            3,
            'run-a',
            'session-a',
          ),
      ),
    );
    streamController?.enqueue(
      encoder.encode(
        runFrame(
          'message.delta',
          {
            type: 'message.delta',
            messageId: 'assistant-a',
            blockId: 'assistant-a-text-1',
            delta: '…',
          },
          4,
          'run-a',
          'session-a',
        ),
      ),
    );

    await waitFor(() => expect(screen.getByText('正在处理中…')).toBeInTheDocument());
    expect(screen.getByLabelText('待发消息')).toBeInTheDocument();
    expect(screen.getByText('顺便补充一下单元测试')).toBeInTheDocument();
  });

  it('falls back to createRun when submitPendingInput returns kind=run', async () => {
    window.history.replaceState({}, '', '/agent?session=session-a');
    const encoder = new TextEncoder();
    const baseTime = '2026-08-05T04:00:00.000Z';
    const sessionA = {
      id: 'session-a',
      title: '会话 A',
      status: 'active',
      isPinned: false,
      createdAt: baseTime,
      updatedAt: baseTime,
    };
    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
    const createdRuns: Array<{ content: string }> = [];

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const auth = authMeFetch(url);
        if (auth) return Promise.resolve(auth);
        if (url.endsWith('/api/agent/config/public')) {
          return Promise.resolve(new Response(JSON.stringify(publicModelConfig)));
        }
        if (url.endsWith('/readyz')) {
          return Promise.resolve(
            new Response(JSON.stringify({ status: 'ok', service: 'api', version: '0.1.0' })),
          );
        }
        if (sessionCollection(url)) {
          return Promise.resolve(new Response(JSON.stringify({ sessions: [sessionA] })));
        }
        if (url.endsWith('/session-a/runs') && init?.method === 'POST') {
          const parsed = JSON.parse(String(init.body ?? '{}')) as { content: string };
          createdRuns.push(parsed);
          const idx = createdRuns.length;
          return Promise.resolve(
            new Response(
              JSON.stringify({
                sessionId: 'session-a',
                runId: `run-${idx}`,
                userMessageId: `user-${idx}`,
                assistantMessageId: `assistant-${idx}`,
                status: 'queued',
                eventsUrl: `/api/agent/runs/run-${idx}/events`,
              }),
              { status: 201 },
            ),
          );
        }
        if (url.endsWith('/session-a/pending-inputs') && init?.method === 'POST') {
          return Promise.resolve(new Response(JSON.stringify({ kind: 'run' }), { status: 201 }));
        }
        if (url.endsWith('/runs/run-1/events')) {
          return Promise.resolve(
            new Response(
              new ReadableStream<Uint8Array>({
                start(controller) {
                  streamController = controller;
                },
              }),
              { status: 200, headers: { 'content-type': 'text/event-stream' } },
            ),
          );
        }
        if (url.endsWith('/runs/run-2')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                runId: 'run-2',
                sessionId: 'session-a',
                status: 'running',
                profile: {
                  provider: 'deepseek',
                  model: 'deepseek-chat',
                  reasoningEffort: 'high',
                },
                assistantMessageId: 'assistant-2',
                assistantContent: '',
                blocks: [],
                executions: [],
                sources: [],
                toolCallCount: 0,
                lastEventSequence: 0,
                createdAt: baseTime,
              }),
              { status: 200 },
            ),
          );
        }
        if (url.endsWith('/runs/run-2/events')) {
          return Promise.resolve(
            new Response(
              runFrame('run.completed', { status: 'completed' }, 1, 'run-2', 'session-a'),
              { status: 200, headers: { 'content-type': 'text/event-stream' } },
            ),
          );
        }
        if (sessionIdFromFetchUrl(url) === 'session-a') {
          return Promise.resolve(
            new Response(JSON.stringify({ session: { ...sessionA, messages: [] } }), { status: 200 }),
          );
        }
        return Promise.resolve(new Response('{}', { status: 404 }));
      }),
    );

    renderWithProviders(<App />);
    await waitForProductionShell();
    await fillComposerAndWait('第一轮');
    fireEvent.click(screen.getByRole('button', { name: '发送任务' }));
    await waitFor(() => expect(streamController).toBeDefined());

    streamController?.enqueue(
      encoder.encode(
        runFrame(
          'message.delta',
          {
            type: 'message.delta',
            messageId: 'assistant-1',
            blockId: 'assistant-1-text-1',
            delta: '快结束了',
          },
          1,
          'run-1',
          'session-a',
        ),
      ),
    );
    await waitFor(() => expect(screen.getByText('快结束了')).toBeInTheDocument());

    await fillComposerInput(screen.getByRole('textbox', { name: '任务输入' }), '紧接着下一轮');
    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: '提交后续消息' })));

    await waitFor(() => expect(createdRuns).toHaveLength(2));
    expect(createdRuns[1]?.content).toBe('紧接着下一轮');
  });

  it('isolates pendingInputs per session and retains queue across session switches', async () => {
    window.history.replaceState({}, '', '/agent?session=session-a');
    const encoder = new TextEncoder();
    const baseTime = '2026-08-05T04:00:00.000Z';
    const sessionA = {
      id: 'session-a',
      title: '会话 A',
      status: 'active',
      isPinned: false,
      createdAt: baseTime,
      updatedAt: baseTime,
    };
    const sessionB = {
      id: 'session-b',
      title: '会话 B',
      status: 'active',
      isPinned: false,
      createdAt: baseTime,
      updatedAt: baseTime,
    };
    const pendingA = {
      id: 'pending-a1',
      kind: 'follow_up' as const,
      status: 'pending' as const,
      content: '会话 A 的待发消息',
      sequence: 1,
    };
    let streamController: ReadableStreamDefaultController<Uint8Array> | undefined;
    let sessionADetailCalls = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const auth = authMeFetch(url);
        if (auth) return Promise.resolve(auth);
        if (url.endsWith('/api/agent/config/public')) {
          return Promise.resolve(new Response(JSON.stringify(publicModelConfig)));
        }
        if (url.endsWith('/readyz')) {
          return Promise.resolve(
            new Response(JSON.stringify({ status: 'ok', service: 'api', version: '0.1.0' })),
          );
        }
        if (sessionCollection(url)) {
          return Promise.resolve(new Response(JSON.stringify({ sessions: [sessionA, sessionB] })));
        }
        if (url.endsWith('/session-a/runs') && init?.method === 'POST') {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                sessionId: 'session-a',
                runId: 'run-a',
                userMessageId: 'user-a',
                assistantMessageId: 'assistant-a',
                status: 'queued',
                eventsUrl: '/api/agent/runs/run-a/events',
              }),
              { status: 201 },
            ),
          );
        }
        if (url.endsWith('/session-a/pending-inputs') && init?.method === 'POST') {
          return Promise.resolve(
            new Response(JSON.stringify({ kind: 'pending', input: pendingA }), { status: 201 }),
          );
        }
        if (url.endsWith('/runs/run-a/events')) {
          return Promise.resolve(
            new Response(
              new ReadableStream<Uint8Array>({
                start(controller) {
                  streamController = controller;
                },
              }),
              { status: 200, headers: { 'content-type': 'text/event-stream' } },
            ),
          );
        }
        const sid = sessionIdFromFetchUrl(url);
        if (sid === 'session-a') {
          sessionADetailCalls += 1;
          return Promise.resolve(
            new Response(JSON.stringify({ session: { ...sessionA, messages: [] } }), { status: 200 }),
          );
        }
        if (sid === 'session-b') {
          return Promise.resolve(
            new Response(JSON.stringify({ session: { ...sessionB, messages: [] } }), { status: 200 }),
          );
        }
        return Promise.resolve(new Response('{}', { status: 404 }));
      }),
    );

    renderWithProviders(<App />);
    await waitForProductionShell();
    await waitFor(() => expect(sessionADetailCalls).toBe(1));

    await fillComposerAndWait('任务 A');
    fireEvent.click(screen.getByRole('button', { name: '发送任务' }));
    await waitFor(() => expect(streamController).toBeDefined());

    await fillComposerInput(screen.getByRole('textbox', { name: '任务输入' }), '会话 A 的待发消息');
    fireEvent.click(await waitFor(() => screen.getByRole('button', { name: '提交后续消息' })));
    await waitFor(() => expect(screen.getByText('会话 A 的待发消息')).toBeInTheDocument());

    // Switch to session B: session A's queue must not appear on session B.
    fireEvent.click(screen.getByRole('button', { name: /^会话 B/ }));
    await waitFor(() => expect(screen.queryByText('会话 A 的待发消息')).not.toBeInTheDocument());

    // Background SSE event on session A must not leak into session B.
    await act(async () => {
      streamController?.enqueue(
        encoder.encode(
          runFrame(
            'user_input.updated',
            { type: 'user_input.updated', pendingUserInputs: [pendingA] },
            1,
            'run-a',
            'session-a',
          ),
        ),
      );
    });
    expect(screen.queryByText('会话 A 的待发消息')).not.toBeInTheDocument();

    // Switch back to session A: queue is still preserved without re-fetching detail.
    fireEvent.click(screen.getByRole('button', { name: /^会话 A/ }));
    await waitFor(() => expect(screen.getByText('会话 A 的待发消息')).toBeInTheDocument());
    expect(sessionADetailCalls).toBe(1);
  });

  it('keeps submitting active when Run 1 completes and syncFollowUpAfterTerminal attaches to Run 2', async () => {
    window.history.replaceState({}, '', '/agent?session=session-a');
    const encoder = new TextEncoder();
    const baseTime = '2026-08-05T04:00:00.000Z';
    const sessionA = {
      id: 'session-a',
      title: '会话 A',
      status: 'active',
      isPinned: false,
      createdAt: baseTime,
      updatedAt: baseTime,
    };
    let run1Controller: ReadableStreamDefaultController<Uint8Array> | undefined;
    let run2Controller: ReadableStreamDefaultController<Uint8Array> | undefined;
    let run1Completed = false;
    let pendingSubmitCount = 0;

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const auth = authMeFetch(url);
        if (auth) return Promise.resolve(auth);
        if (url.endsWith('/api/agent/config/public')) {
          return Promise.resolve(new Response(JSON.stringify(publicModelConfig)));
        }
        if (url.endsWith('/readyz')) {
          return Promise.resolve(
            new Response(JSON.stringify({ status: 'ok', service: 'api', version: '0.1.0' })),
          );
        }
        if (sessionCollection(url)) {
          return Promise.resolve(new Response(JSON.stringify({ sessions: [sessionA] })));
        }
        if (url.endsWith('/session-a/runs') && init?.method === 'POST') {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                sessionId: 'session-a',
                runId: 'run-1',
                userMessageId: 'user-1',
                assistantMessageId: 'assistant-1',
                status: 'queued',
                eventsUrl: '/api/agent/runs/run-1/events',
              }),
              { status: 201 },
            ),
          );
        }
        if (url.endsWith('/session-a/pending-inputs') && init?.method === 'POST') {
          pendingSubmitCount += 1;
          return Promise.resolve(
            new Response(
              JSON.stringify({
                kind: 'pending',
                input: {
                  id: `pending-${pendingSubmitCount}`,
                  kind: 'follow_up',
                  status: 'pending',
                  content: 'Run 2 运行中的补充',
                  sequence: pendingSubmitCount,
                },
              }),
              { status: 201 },
            ),
          );
        }
        if (url.endsWith('/runs/run-1/events')) {
          return Promise.resolve(
            new Response(
              new ReadableStream<Uint8Array>({
                start(controller) {
                  run1Controller = controller;
                },
              }),
              { status: 200, headers: { 'content-type': 'text/event-stream' } },
            ),
          );
        }
        if (url.endsWith('/runs/run-2')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                runId: 'run-2',
                sessionId: 'session-a',
                status: 'running',
                profile: {
                  provider: 'deepseek',
                  model: 'deepseek-chat',
                  reasoningEffort: 'high',
                },
                assistantMessageId: 'assistant-2',
                assistantContent: '',
                blocks: [],
                executions: [],
                sources: [],
                toolCallCount: 0,
                lastEventSequence: 0,
                createdAt: baseTime,
              }),
              { status: 200 },
            ),
          );
        }
        if (url.endsWith('/runs/run-2/events')) {
          return Promise.resolve(
            new Response(
              new ReadableStream<Uint8Array>({
                start(controller) {
                  run2Controller = controller;
                },
              }),
              { status: 200, headers: { 'content-type': 'text/event-stream' } },
            ),
          );
        }
        if (url.endsWith('/title/generate')) {
          return Promise.resolve(
            new Response(JSON.stringify({ session: sessionA, generated: false }), { status: 200 }),
          );
        }
        if (sessionIdFromFetchUrl(url) === 'session-a') {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                session: {
                  ...sessionA,
                  activeRun: run1Completed
                    ? {
                        runId: 'run-2',
                        status: 'running',
                        assistantMessageId: 'assistant-2',
                        lastEventSequence: 0,
                      }
                    : undefined,
                  messages: run1Completed
                    ? [
                        {
                          id: 'user-1',
                          sessionId: 'session-a',
                          role: 'user',
                          kind: 'user_message',
                          content: '第一轮',
                          createdAt: baseTime,
                          metadata: {},
                        },
                        {
                          id: 'assistant-1',
                          sessionId: 'session-a',
                          role: 'assistant',
                          kind: 'assistant_delivery',
                          content: '第一轮完成',
                          createdAt: baseTime,
                          metadata: {},
                        },
                        {
                          id: 'user-2',
                          sessionId: 'session-a',
                          role: 'user',
                          kind: 'user_message',
                          content: '自动接力的第二轮',
                          createdAt: baseTime,
                          metadata: {},
                        },
                        {
                          id: 'assistant-2',
                          sessionId: 'session-a',
                          role: 'assistant',
                          kind: 'assistant_delivery',
                          content: '',
                          createdAt: baseTime,
                          metadata: {},
                        },
                      ]
                    : [],
                },
              }),
              { status: 200 },
            ),
          );
        }
        return Promise.resolve(new Response('{}', { status: 404 }));
      }),
    );

    renderWithProviders(<App />);
    await waitForProductionShell();
    await fillComposerAndWait('第一轮');
    fireEvent.click(screen.getByRole('button', { name: '发送任务' }));
    await waitFor(() => expect(run1Controller).toBeDefined());

    run1Completed = true;
    run1Controller?.enqueue(
      encoder.encode(runFrame('run.completed', { status: 'completed' }, 1, 'run-1', 'session-a')),
    );
    run1Controller?.close();

    await waitFor(() => expect(run2Controller).toBeDefined());
    await waitFor(() => expect(screen.getByText('自动接力的第二轮')).toBeInTheDocument());

    // Even after handleSubmit's finally finishes, Run 2 must still be active (submitting = true).
    await fillComposerInput(
      screen.getByRole('textbox', { name: '任务输入' }),
      'Run 2 运行中的补充',
    );
    const submitFollowUpBtn = await waitFor(() =>
      screen.getByRole('button', { name: '提交后续消息' }),
    );
    fireEvent.click(submitFollowUpBtn);
    await waitFor(() => expect(pendingSubmitCount).toBe(1));
  });

  it('defaults /agent route to the landing home page instead of auto-opening the first session', async () => {
    window.history.replaceState({}, '', '/agent');
    const baseTime = '2026-08-05T04:00:00.000Z';
    const sessionList = [
      {
        id: 'session-first',
        title: '历史会话 1',
        status: 'active',
        isPinned: false,
        createdAt: baseTime,
        updatedAt: baseTime,
      },
    ];
    let detailRequested = false;

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL) => {
        const url = String(input);
        const auth = authMeFetch(url);
        if (auth) return Promise.resolve(auth);
        if (url.endsWith('/api/agent/config/public')) {
          return Promise.resolve(new Response(JSON.stringify(publicModelConfig)));
        }
        if (url.endsWith('/readyz')) {
          return Promise.resolve(
            new Response(JSON.stringify({ status: 'ok', service: 'api', version: '0.1.0' })),
          );
        }
        if (sessionCollection(url)) {
          return Promise.resolve(new Response(JSON.stringify({ sessions: sessionList })));
        }
        if (url.includes('/api/agent/sessions/session-first')) {
          detailRequested = true;
          return Promise.resolve(
            new Response(JSON.stringify({ session: { ...sessionList[0], messages: [] } })),
          );
        }
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      }),
    );

    renderWithProviders(<App />);
    await waitForProductionShell();
    await waitFor(() => {
      expect(screen.getByText('历史会话 1')).toBeInTheDocument();
    });
    expect(
      screen.getByRole('heading', { level: 1, name: AGENT_UI_COPY.newSessionWelcome }),
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe('/agent');
    expect(window.location.search).toBe('');
    expect(detailRequested).toBe(false);
    expect(document.activeElement).not.toBe(screen.getByRole('textbox', { name: '任务输入' }));
  });

  it('resets PPT mode when switching to another session', async () => {
    window.history.replaceState({}, '', '/agent');
    const baseTime = '2026-08-05T04:00:00.000Z';
    const sessionList = [
      {
        id: 'session-other',
        title: '普通调研会话',
        status: 'active',
        isPinned: false,
        createdAt: baseTime,
        updatedAt: baseTime,
      },
    ];

    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL) => {
        const url = String(input);
        const auth = authMeFetch(url);
        if (auth) return Promise.resolve(auth);
        if (url.endsWith('/api/agent/config/public')) {
          return Promise.resolve(new Response(JSON.stringify(publicModelConfig)));
        }
        if (url.endsWith('/readyz')) {
          return Promise.resolve(
            new Response(JSON.stringify({ status: 'ok', service: 'api', version: '0.1.0' })),
          );
        }
        if (sessionCollection(url)) {
          return Promise.resolve(new Response(JSON.stringify({ sessions: sessionList })));
        }
        if (url.includes('/api/agent/sessions/session-other')) {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                session: {
                  ...sessionList[0],
                  messages: [
                    {
                      id: 'm1',
                      sessionId: 'session-other',
                      role: 'user',
                      kind: 'user_message',
                      content: '历史提问',
                      createdAt: baseTime,
                      metadata: {},
                    },
                  ],
                },
              }),
            ),
          );
        }
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      }),
    );

    renderWithProviders(<App />);
    await waitForProductionShell();
    const pptStarter = await screen.findByRole('button', { name: 'PPT 演示' });
    fireEvent.click(pptStarter);
    expect(screen.getByTitle('点击退出 PPT 模式')).toBeInTheDocument();

    await waitFor(() =>
      expect(screen.getByRole('button', { name: '普通调研会话' })).toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole('button', { name: '普通调研会话' }));
    await waitFor(() => {
      expect(screen.getByText('历史提问')).toBeInTheDocument();
    });
    expect(screen.queryByTitle('点击退出 PPT 模式')).not.toBeInTheDocument();
  });

  it('clears starter prompt from composer after submitting and creating a new session', async () => {
    window.history.replaceState({}, '', '/agent');
    const encoder = new TextEncoder();
    const baseTime = '2026-08-05T04:00:00.000Z';
    const createdSession = {
      id: 'session-starter-run',
      title: '深度调研',
      status: 'active',
      isPinned: false,
      createdAt: baseTime,
      updatedAt: baseTime,
    };

    let sessionCreated = false;
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const auth = authMeFetch(url);
        if (auth) return Promise.resolve(auth);
        if (url.endsWith('/api/agent/config/public')) {
          return Promise.resolve(new Response(JSON.stringify(publicModelConfig)));
        }
        if (url.endsWith('/readyz')) {
          return Promise.resolve(
            new Response(JSON.stringify({ status: 'ok', service: 'api', version: '0.1.0' })),
          );
        }
        const method = (init?.method ?? 'GET').toUpperCase();
        if (sessionCollection(url) && method === 'GET') {
          return Promise.resolve(
            new Response(JSON.stringify({ sessions: sessionCreated ? [createdSession] : [] })),
          );
        }
        if (sessionCollection(url) && method === 'POST') {
          sessionCreated = true;
          return Promise.resolve(new Response(JSON.stringify({ session: createdSession })));
        }
        if (url.endsWith('/api/agent/sessions/session-starter-run/runs') && method === 'POST') {
          return Promise.resolve(
            new Response(
              JSON.stringify({
                run: { id: 'run-starter-1', sessionId: 'session-starter-run', status: 'running' },
                session: createdSession,
                userMessage: {
                  id: 'u1',
                  sessionId: 'session-starter-run',
                  role: 'user',
                  kind: 'user_message',
                  content: 'starter',
                  createdAt: baseTime,
                  metadata: {},
                },
                assistantMessage: {
                  id: 'a1',
                  sessionId: 'session-starter-run',
                  role: 'assistant',
                  kind: 'assistant_delivery',
                  content: '',
                  createdAt: baseTime,
                  metadata: { runId: 'run-starter-1' },
                },
              }),
              { status: 201 },
            ),
          );
        }
        if (url.includes('/api/agent/runs/run-starter-1/events')) {
          return Promise.resolve(
            new Response(
              new ReadableStream({
                start(controller) {
                  controller.enqueue(
                    encoder.encode(
                      runFrame(
                        'run.completed',
                        { status: 'completed' },
                        1,
                        'run-starter-1',
                        'session-starter-run',
                      ),
                    ),
                  );
                  controller.close();
                },
              }),
              { status: 200, headers: { 'Content-Type': 'text/event-stream' } },
            ),
          );
        }
        if (url.includes('/api/agent/sessions/session-starter-run')) {
          return Promise.resolve(
            new Response(JSON.stringify({ session: { ...createdSession, messages: [] } })),
          );
        }
        return Promise.reject(new Error(`Unexpected fetch: ${url}`));
      }),
    );

    renderWithProviders(<App />);
    await waitForProductionShell();
    const researchStarter = await screen.findByRole('button', { name: '深度调研' });
    fireEvent.click(researchStarter);
    const textbox = screen.getByRole('textbox', { name: '任务输入' });
    expect(textbox.textContent).toContain('调研');

    fireEvent.click(screen.getByRole('button', { name: '发送任务' }));
    await waitFor(() => expect(window.location.search).toBe('?session=session-starter-run'));
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: '任务输入' })).toHaveTextContent(''),
    );
  });
});
