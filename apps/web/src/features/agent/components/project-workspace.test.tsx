import { ProjectReplyTarget } from '../model/project-interactions';
import { SaveProjectReply } from './project-markdown';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectView, SessionSummary } from '@harness/agent-protocol';
import { ProjectAssets, ProjectNav, ProjectEditorDialog } from './project-workspace';
import { SettingsDialog } from './settings-dialog';
import { Composer } from './conversation';

async function selectOption(label: string, optionName: string) {
  fireEvent.pointerDown(screen.getByRole('combobox', { name: label }));
  const menu = await screen.findByRole('menu');
  fireEvent.click(within(menu).getByRole('menuitemradio', { name: optionName }));
}

function makeProject(overrides: Partial<ProjectView> = {}): ProjectView {
  return {
    id: 'p1',
    name: '印尼旅游',
    description: '',
    instructions: '',
    icon: null,
    color: null,
    useUserMemory: false,
    contextVersion: 1,
    isArchived: false,
    lastActivityAt: '2026-12-28T10:00:00.000Z',
    sessionCount: 0,
    fileCount: 0,
    ...overrides,
  };
}

function makeSession(overrides: Partial<SessionSummary> = {}): SessionSummary {
  return {
    id: 's1',
    title: '行程攻略审阅',
    projectId: 'p1',
    status: 'active',
    isPinned: false,
    createdAt: '2026-12-28T10:00:00.000Z',
    updatedAt: '2026-12-28T10:00:00.000Z',
    ...overrides,
  };
}

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('Project workspace sidebar and settings', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it.each(['sidebar', 'project home'])(
    'stops refreshing expanded sessions after deletion from %s',
    async (entry) => {
      const project = makeProject();
      let deleted = false;
      const loadSessions = vi.fn();
      vi.stubGlobal(
        'fetch',
        vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
          const url = String(input);
          if (url.includes('/p1/sessions')) {
            loadSessions();
            return jsonResponse({ sessions: [], nextBefore: null });
          }
          if (init?.method === 'DELETE') {
            deleted = true;
            return jsonResponse(
              {
                deletionId: 'test-delete',
                projectId: project.id,
                status: 'deleting',
                deletedAt: null,
                completedAt: null,
                attempts: 0,
                lastError: null,
              },
              202,
            );
          }
          if (url.endsWith('/p1')) return jsonResponse(project);
          return jsonResponse({ projects: deleted ? [] : [project], nextBefore: null });
        }),
      );
      const nav = (revision: number) => (
        <ProjectNav
          userId="u1"
          revision={revision}
          open={vi.fn()}
          onNewSession={vi.fn()}
          onSelectSession={vi.fn()}
          onRenameSession={vi.fn(async () => undefined)}
          onDeleteSession={vi.fn()}
          onProjectUpdated={vi.fn()}
          onProjectArchived={vi.fn()}
        />
      );
      const { rerender } = render(nav(0));
      fireEvent.click(await screen.findByRole('button', { name: project.name }));
      await screen.findByText('暂无会话');
      if (entry === 'sidebar') {
        fireEvent.pointerDown(screen.getByRole('button', { name: '更多操作 印尼旅游' }));
        fireEvent.click(await screen.findByRole('menuitem', { name: '删除项目' }));
        fireEvent.click(await screen.findByRole('button', { name: '永久删除' }));
        await screen.findByText('没有项目');
        localStorage.removeItem('project-deletion:u1:test-delete');
      } else {
        deleted = true;
      }
      rerender(nav(1));
      await screen.findByText('没有项目');
      expect(loadSessions).toHaveBeenCalledTimes(1);
    },
  );

  it('hides archived projects entry from sidebar and expands sessions when clicking any project', async () => {
    const nonEmptyProject = makeProject({ id: 'p-with-chats', name: '印尼旅游', sessionCount: 1 });
    const emptyProject = makeProject({ id: 'p-empty', name: '空白项目', sessionCount: 0 });
    const session = makeSession({ id: 's1', title: '行程攻略审阅', projectId: 'p-with-chats' });
    const open = vi.fn();
    const onNewSession = vi.fn();
    const onSelectSession = vi.fn();

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/p-with-chats')) return jsonResponse(nonEmptyProject);
        if (url.includes('/p-with-chats/sessions')) {
          return jsonResponse({ sessions: [session], nextBefore: null });
        }
        if (url.includes('/p-empty/sessions')) {
          return jsonResponse({ sessions: [], nextBefore: null });
        }
        if (url.includes('archived=false')) {
          return jsonResponse({ projects: [nonEmptyProject, emptyProject], nextBefore: null });
        }
        return jsonResponse({});
      }),
    );

    render(
      <ProjectNav
        userId="u1"
        revision={0}
        open={open}
        onNewSession={onNewSession}
        onSelectSession={onSelectSession}
        onRenameSession={vi.fn(async () => undefined)}
        onDeleteSession={vi.fn()}
        onProjectUpdated={vi.fn()}
        onProjectArchived={vi.fn()}
      />,
    );

    const projectBtn = await screen.findByRole('button', { name: '印尼旅游' });
    expect(screen.queryByRole('button', { name: '已归档项目' })).not.toBeInTheDocument();

    // Clicking non-empty project toggles expand instead of opening Project Home.
    fireEvent.click(projectBtn);
    const sessionBtn = await screen.findByRole('button', { name: '行程攻略审阅' });
    expect(open).not.toHaveBeenCalled();
    expect(projectBtn).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(sessionBtn);
    expect(onSelectSession).toHaveBeenCalledWith(session);

    // Clicking again collapses sessions.
    fireEvent.click(projectBtn);
    expect(screen.queryByRole('button', { name: '行程攻略审阅' })).not.toBeInTheDocument();
    expect(projectBtn).toHaveAttribute('aria-expanded', 'false');

    // Clicking empty project toggles expand and shows 暂无会话 instead of opening Project Home.
    fireEvent.click(screen.getByRole('button', { name: '空白项目' }));
    expect(await screen.findByText('暂无会话')).toBeInTheDocument();
    expect(open).not.toHaveBeenCalled();

    // Clicking + on project opens normal new-session page scoped to that project.
    fireEvent.click(screen.getByRole('button', { name: '在 印尼旅游 下新建会话' }));
    expect(onNewSession).toHaveBeenCalledWith(nonEmptyProject);
    expect(open).not.toHaveBeenCalled();

    const transfer = new Map<string, string>();
    const dataTransfer = {
      setDragImage: vi.fn(),
      setData: (type: string, value: string) => transfer.set(type, value),
      getData: (type: string) => transfer.get(type),
      get types() {
        return [...transfer.keys()];
      },
    };
    fireEvent.click(projectBtn);
    fireEvent.dragStart(await screen.findByRole('button', { name: '行程攻略审阅' }), {
      dataTransfer,
    });
    const preview = dataTransfer.setDragImage.mock.calls[0]?.[0];
    expect(preview).toHaveTextContent('行程攻略审阅');
    const target = screen.getByRole('button', { name: '空白项目' });
    const row = target.closest('.pw-project-row');
    fireEvent.dragOver(target, { dataTransfer });
    expect(row).toHaveAttribute('data-drop', 'true');
    fireEvent.dragLeave(target, { dataTransfer });
    expect(row).toHaveAttribute('data-drop', 'false');
    fireEvent.dragOver(target, { dataTransfer });
    fireEvent.drop(target, { dataTransfer });
    expect(row).toHaveAttribute('data-drop', 'false');
    await waitFor(() => expect(preview).not.toBeInTheDocument());
    await waitFor(() =>
      expect(vi.mocked(fetch)).toHaveBeenCalledWith(
        expect.stringContaining('/sessions/s1/project'),
        expect.objectContaining({ method: 'POST' }),
      ),
    );

    // Opening Project Home only happens via ... -> 项目主页.
    fireEvent.pointerDown(screen.getByRole('button', { name: '更多操作 印尼旅游' }));
    const menu = await screen.findByRole('menu');
    fireEvent.click(within(menu).getByRole('menuitem', { name: '项目主页' }));
    expect(open).toHaveBeenCalledWith(nonEmptyProject);
  });

  it('asks for confirmation when dragging a session out of a project_only project', async () => {
    const isolatedProject = makeProject({
      id: 'p-isolated',
      name: '隔离项目',
      memoryMode: 'project_only',
      sessionCount: 1,
    });
    const targetProject = makeProject({
      id: 'p-target',
      name: '目标项目',
      memoryMode: 'default',
      sessionCount: 0,
    });
    const session = makeSession({ id: 's1', title: '内部会话', projectId: 'p-isolated' });
    const onSessionMoved = vi.fn();

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/p-isolated/sessions')) {
          return jsonResponse({ sessions: [session], nextBefore: null });
        }
        if (url.includes('/sessions/s1/project')) {
          return jsonResponse({ sessionId: 's1', projectId: 'p-target', status: 'completed' });
        }
        if (url.includes('archived=false')) {
          return jsonResponse({ projects: [isolatedProject, targetProject], nextBefore: null });
        }
        return jsonResponse({});
      }),
    );

    render(
      <ProjectNav
        userId="u1"
        revision={0}
        open={vi.fn()}
        onNewSession={vi.fn()}
        onSelectSession={vi.fn()}
        onRenameSession={vi.fn(async () => undefined)}
        onDeleteSession={vi.fn()}
        onSessionMoved={onSessionMoved}
        onProjectUpdated={vi.fn()}
        onProjectArchived={vi.fn()}
      />,
    );

    fireEvent.click(await screen.findByRole('button', { name: '隔离项目' }));
    const transfer = new Map<string, string>();
    const dataTransfer = {
      setData: (type: string, value: string) => transfer.set(type, value),
      getData: (type: string) => transfer.get(type),
      get types() {
        return [...transfer.keys()];
      },
    };
    fireEvent.dragStart(await screen.findByRole('button', { name: '内部会话' }), { dataTransfer });
    fireEvent.drop(screen.getByRole('button', { name: '目标项目' }), { dataTransfer });

    expect(await screen.findByRole('alertdialog')).toHaveTextContent('移出仅限项目？');
    fireEvent.click(screen.getByRole('button', { name: '确认移动' }));
    await waitFor(() => expect(onSessionMoved).toHaveBeenCalledWith('s1', 'p-target'));

    // Also works when triggered from session overflow menu -> 从项目中移除.
    fireEvent.pointerDown(screen.getByRole('button', { name: '更多操作 内部会话' }));
    const sessionMenu = await screen.findByRole('menu');
    fireEvent.click(within(sessionMenu).getByRole('menuitem', { name: '从项目中移除' }));
    expect(await screen.findByRole('alertdialog')).toHaveTextContent('移出仅限项目？');
    fireEvent.click(screen.getByRole('button', { name: '确认移动' }));
    await waitFor(() => expect(onSessionMoved).toHaveBeenCalledWith('s1', null));
  });

  it('shows archived project menu actions (no share) and restores archived projects from SettingsDialog', async () => {
    const activeProject = makeProject({ id: 'p1', name: '进行中项目', sessionCount: 1 });
    const archivedProject = makeProject({
      id: 'p-arch',
      name: '旧项目',
      isArchived: true,
      sessionCount: 2,
      fileCount: 3,
    });
    const onProjectArchived = vi.fn();
    const onProjectsChanged = vi.fn();

    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        if (url.includes('/api/agent/mcp')) {
          return jsonResponse({ servers: [], catalogGeneration: 0 });
        }
        if (url.includes('/api/agent/projects/p1') && method === 'PATCH') {
          return jsonResponse({ ...activeProject, isArchived: true });
        }
        if (url.includes('/api/agent/projects/p-arch') && method === 'PATCH') {
          return jsonResponse({ ...archivedProject, isArchived: false });
        }
        if (url.includes('archived=true')) {
          return jsonResponse({ projects: [archivedProject], nextBefore: null });
        }
        if (url.includes('archived=false')) {
          return jsonResponse({ projects: [activeProject], nextBefore: null });
        }
        return jsonResponse({});
      }),
    );

    render(
      <ProjectNav
        userId="u1"
        revision={0}
        open={vi.fn()}
        onNewSession={vi.fn()}
        onSelectSession={vi.fn()}
        onRenameSession={vi.fn(async () => undefined)}
        onDeleteSession={vi.fn()}
        onProjectUpdated={vi.fn()}
        onProjectArchived={onProjectArchived}
      />,
    );

    await screen.findByRole('button', { name: '进行中项目' });
    expect(screen.queryByText('没有项目')).not.toBeInTheDocument();
    fireEvent.pointerDown(screen.getByRole('button', { name: '更多操作 进行中项目' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: '项目主页' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: '项目设置' })).toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: '重命名' })).not.toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: '归档项目' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: '删除项目' })).toBeInTheDocument();
    expect(within(menu).queryByText(/分享/)).not.toBeInTheDocument();

    fireEvent.click(within(menu).getByRole('menuitem', { name: '归档项目' }));
    await waitFor(() => expect(onProjectArchived).toHaveBeenCalledTimes(1));
    expect(screen.getByText('没有项目')).toBeInTheDocument();

    render(
      <SettingsDialog
        open
        onOpenChange={vi.fn()}
        authUser={{
          id: 'u1',
          displayName: 'Test',
          email: null,
          phone: null,
          role: 'user',
          status: 'active',
        }}
        onProjectsChanged={onProjectsChanged}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '管理' }));
    expect(screen.getByText(/仍可按记忆范围引用归档项目/)).toBeInTheDocument();
    expect(await screen.findByText('旧项目')).toBeInTheDocument();
    expect(screen.getByText('2 个会话 · 3 份资料')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '恢复' }));
    await waitFor(() => expect(onProjectsChanged).toHaveBeenCalledTimes(1));
  });

  it('hides asset tabs when empty and reveals outputs when chosen from add menu', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ files: [], artifacts: [], nextBefore: null })),
    );
    render(<ProjectAssets id="p1" />);
    expect(screen.queryByRole('button', { name: '项目资料 · 0' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '项目产物' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: '添加资料' })).toBeEnabled();
    fireEvent.pointerDown(screen.getByRole('button', { name: '添加资料' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: '从项目产物中选择' }));
    expect(screen.getByRole('button', { name: '项目产物' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: '项目资料 · 0' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('button', { name: '添加资料' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '项目资料 · 0' }));
    expect(screen.getByRole('button', { name: '添加资料' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: '项目资料 · 0' })).not.toBeInTheDocument();
  });

  it('flips composer plus panel downward when there is insufficient space above', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ skills: [] })),
    );

    const { container } = render(
      <div style={{ overflowY: 'auto' }}>
        <Composer
          prompt=""
          submitting={false}
          serviceState="ready"
          mode="new-run"
          onPromptChange={vi.fn()}
          onSubmit={vi.fn((e) => e.preventDefault())}
        />
      </div>,
    );

    const form = container.querySelector('form.composer') as HTMLFormElement;
    const clip = container.firstElementChild as HTMLDivElement;
    vi.spyOn(clip, 'getBoundingClientRect').mockReturnValue({
      top: 0,
      bottom: 800,
      left: 0,
      right: 1000,
      width: 1000,
      height: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    vi.spyOn(form, 'getBoundingClientRect').mockReturnValue({
      top: 120,
      bottom: 220,
      left: 100,
      right: 700,
      width: 600,
      height: 100,
      x: 100,
      y: 120,
      toJSON: () => ({}),
    });

    fireEvent.click(screen.getByRole('button', { name: '添加附件与 Skill' }));
    const panel = await screen.findByRole('dialog', { name: '添加' });
    expect(panel).toHaveAttribute('data-placement', 'bottom');
  });
});

describe('Project source actions', () => {
  const source = {
    id: 'f1',
    projectId: 'p1',
    fileName: '计划.md',
    fileKind: 'markdown',
    size: 10,
    status: 'ready',
    retryable: false,
    errorCode: null,
    hasReadableText: true,
    sourceKind: 'text',
    lineCount: 1,
    pageCount: null,
  };
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('explains both directions before creation and shows effective settings', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        jsonResponse({
          historyEnabled: false,
          attachmentEnabled: true,
          settingsVersion: 1,
          historyAvailable: true,
          attachmentAvailable: true,
          memoryAvailable: false,
        }),
      ),
    );
    render(<ProjectEditorDialog save={vi.fn()} close={vi.fn()} />);
    expect(screen.getByLabelText('记忆范围')).toHaveAccessibleDescription(/双向引用/);
    await selectOption('记忆范围', '仅限项目');
    expect(screen.getByLabelText('记忆范围')).toHaveAccessibleDescription(/不读取个人记忆/);
  });

  it('requires explicit confirmation before widening an isolated project', async () => {
    const save = vi.fn();
    const project = makeProject({ memoryMode: 'project_only', policyVersion: 6 });
    const patch = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, opts: RequestInit) => {
        if (opts.method === 'PATCH') {
          patch(JSON.parse(String(opts.body)));
          return jsonResponse({
            ...project,
            memoryMode: 'default',
            policyVersion: 7,
            useUserMemory: true,
          });
        }
        return jsonResponse({
          historyEnabled: false,
          attachmentEnabled: false,
          settingsVersion: 1,
          historyAvailable: true,
          attachmentAvailable: true,
          memoryAvailable: true,
        });
      }),
    );
    render(<ProjectEditorDialog project={project} save={save} close={vi.fn()} />);
    expect(screen.getByRole('combobox', { name: '记忆范围' })).toHaveTextContent('仅限项目');
    await selectOption('记忆范围', '默认记忆');
    const submit = screen.getByRole('button', { name: '保存' });
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: /我确认允许/ }));
    fireEvent.click(submit);
    await waitFor(() =>
      expect(patch).toHaveBeenCalledWith(
        expect.objectContaining({ memoryMode: 'default', expectedPolicyVersion: 6 }),
      ),
    );
    expect(patch.mock.calls[0]?.[0]).not.toHaveProperty('useUserMemory');
  });

  it('retains the draft and refreshes the policy on a concurrent change', async () => {
    const project = makeProject({ memoryMode: 'default', policyVersion: 6 });
    const latest = { ...project, memoryMode: 'project_only', policyVersion: 7 };
    const close = vi.fn();
    const save = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, opts: RequestInit) =>
        opts.method === 'PATCH'
          ? jsonResponse({ detail: '设置已变化' }, 409)
          : jsonResponse(latest),
      ),
    );
    render(<ProjectEditorDialog project={project} save={save} close={close} />);
    fireEvent.click(screen.getByRole('button', { name: /指令/ }));
    expect(screen.getByLabelText('项目指令')).toHaveAttribute(
      'placeholder',
      expect.stringContaining('自定义 pipishrimp 在此项目中的回复方式'),
    );
    fireEvent.change(screen.getByLabelText('项目指令'), { target: { value: '草稿' } });
    await selectOption('记忆范围', '仅限项目');
    expect(screen.getByText(/单独保存的副本会保留/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith(latest));
    expect(close).not.toHaveBeenCalled();
    expect(screen.getByLabelText('项目指令')).toHaveValue('草稿');
    await selectOption('记忆范围', '默认记忆');
    expect(screen.getByRole('button', { name: '保存' })).toBeDisabled();
  });

  it('keeps settings compact and preserves the instruction draft when collapsed', async () => {
    const save = vi.fn(),
      onDelete = vi.fn();
    const project = makeProject({
      memoryMode: 'default',
      instructions: '原指令',
      icon: 'code',
      color: 'purple',
      description: '原简介',
    });
    const update = vi.fn(async (_url: string, opts: RequestInit) =>
      opts.method === 'PATCH'
        ? jsonResponse({ ...project, ...JSON.parse(String(opts.body)) })
        : jsonResponse({}),
    );
    vi.stubGlobal('fetch', update);
    render(
      <ProjectEditorDialog project={project} save={save} close={vi.fn()} onDelete={onDelete} />,
    );
    expect(screen.queryByText(/^(图标|颜色|简介|资料空间访问权限)$/)).toBeNull();
    expect(screen.queryByRole('button', { name: '添加来源' })).toBeNull();
    expect(screen.queryByLabelText('项目指令')).toBeNull();
    const toggle = screen.getByRole('button', { name: /指令/ });
    fireEvent.click(toggle);
    expect(screen.getByLabelText('项目指令')).toHaveValue('原指令');
    fireEvent.change(screen.getByLabelText('项目指令'), { target: { value: '新指令' } });
    fireEvent.click(toggle);
    fireEvent.click(screen.getByRole('button', { name: '保存' }));
    await waitFor(() => expect(save).toHaveBeenCalledWith({ ...project, instructions: '新指令' }));
    const body = JSON.parse(
      String(update.mock.calls.find(([, opts]) => opts.method === 'PATCH')?.[1].body),
    );
    for (const key of ['icon', 'color', 'description', 'memoryMode', 'expectedPolicyVersion'])
      expect(body).not.toHaveProperty(key);
  });

  it('pastes text directly and keeps the same key on retry', async () => {
    const requests: Record<string, string>[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, opts: RequestInit) => {
        if (opts.method === 'POST') {
          requests.push(JSON.parse(String(opts.body)));
          if (requests.length === 1) return jsonResponse({ detail: '请重试' }, 400);
          return jsonResponse(source);
        }
        return jsonResponse({ files: requests.length > 1 ? [source] : [], nextBefore: null });
      }),
    );
    render(<ProjectAssets id="p1" />);
    fireEvent.pointerDown(screen.getByRole('button', { name: '添加资料' }));
    fireEvent.click(await screen.findByRole('menuitem', { name: '粘贴文本' }));
    fireEvent.change(await screen.findByLabelText('资料标题'), { target: { value: '计划' } });
    fireEvent.change(screen.getByLabelText('正文'), {
      target: { value: '<img src="https://example.org">' },
    });
    expect(screen.getByRole('dialog').querySelector('img')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '保存资料' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('请重试');
    fireEvent.click(screen.getByRole('button', { name: '保存资料' }));
    expect(await screen.findByText('计划.md')).toBeInTheDocument();
    expect(requests[0]?.idempotencyKey).toBeTruthy();
    expect(requests[0]).toEqual(requests[1]);
  });
  it('skips only the duplicate in a batch and still uploads subsequent files', async () => {
    const sent: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, opts: RequestInit) => {
        if (opts.body instanceof FormData) {
          sent.push((opts.body.get('file') as File).name);
          return jsonResponse(source);
        }
        return jsonResponse({ files: [], nextBefore: null });
      }),
    );
    render(<ProjectAssets id="p1" />);
    fireEvent.change(screen.getByLabelText('上传项目资料'), {
      target: { files: ['A.txt', 'a.txt', 'B.txt'].map((name) => new File(['abc'], name)) },
    });
    fireEvent.click(await screen.findByRole('button', { name: '跳过' }));
    await waitFor(() => expect(sent).toEqual(['A.txt', 'B.txt']));
  });
  it('saves a reply by server ID without sending the preview text', async () => {
    const fetch = vi.fn(async () => jsonResponse(source));
    vi.stubGlobal('fetch', fetch);
    render(
      <ProjectReplyTarget.Provider value={{ id: 'p1', name: '目标', sessionId: 's1' }}>
        <SaveProjectReply messageId="m1" text="已确认的计划" />
      </ProjectReplyTarget.Provider>,
    );
    fireEvent.click(screen.getByRole('button', { name: '保存到项目资料' }));
    fireEvent.click(await screen.findByRole('button', { name: '保存资料' }));
    await waitFor(() =>
      expect(fetch).toHaveBeenCalledWith(
        expect.stringContaining('/p1/files/from-message'),
        expect.objectContaining({ body: expect.stringContaining('"messageId":"m1"') }),
      ),
    );
    expect(fetch).not.toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ body: expect.stringContaining('"text":') }),
    );
  });
});
