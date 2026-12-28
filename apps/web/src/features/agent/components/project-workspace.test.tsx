import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectView, SessionSummary } from '@harness/agent-protocol';
import { ProjectAssets, ProjectNav } from './project-workspace';
import { SettingsDialog } from './settings-dialog';
import { Composer } from './conversation';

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

    // Opening Project Home only happens via ... -> 项目主页.
    fireEvent.pointerDown(screen.getByRole('button', { name: '更多操作 印尼旅游' }));
    const menu = await screen.findByRole('menu');
    fireEvent.click(within(menu).getByRole('menuitem', { name: '项目主页' }));
    expect(open).toHaveBeenCalledWith(nonEmptyProject);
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
    fireEvent.pointerDown(screen.getByRole('button', { name: '更多操作 进行中项目' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getByRole('menuitem', { name: '项目主页' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: '项目设置' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: '重命名' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: '归档项目' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: '删除项目' })).toBeInTheDocument();
    expect(within(menu).queryByText(/分享/)).not.toBeInTheDocument();

    fireEvent.click(within(menu).getByRole('menuitem', { name: '归档项目' }));
    await waitFor(() => expect(onProjectArchived).toHaveBeenCalledTimes(1));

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

    fireEvent.click(screen.getByRole('button', { name: '归档项目' }));
    expect(await screen.findByText('旧项目')).toBeInTheDocument();
    expect(screen.getByText('2 个会话 · 3 份资料')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '恢复' }));
    await waitFor(() => expect(onProjectsChanged).toHaveBeenCalledTimes(1));
  });

  it('defaults ProjectAssets to files tab without history sessions tab', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => jsonResponse({ files: [], nextBefore: null })),
    );
    render(<ProjectAssets id="p1" />);
    expect(await screen.findByRole('button', { name: '项目资料 · 0' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(screen.getByRole('button', { name: '项目产物' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '历史会话' })).not.toBeInTheDocument();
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
