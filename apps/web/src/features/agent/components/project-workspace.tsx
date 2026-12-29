import { canDropSession, sessionDrag, droppedSession } from '../model/project-interactions';
import { AppearancePicker, ProjectIcon } from './project-appearance';
import { MarkdownDialog } from './project-markdown';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Archive,
  ChevronDown,
  ChevronRight,
  Download,
  Ellipsis,
  FileText,
  Folder,
  FolderInput,
  MessagesSquare,
  Layers,
  FolderPlus,
  Info,
  Pencil,
  Plus,
  Settings2,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  AGENT_PROTOCOL_LIMITS,
  projectIcons,
  projectColors,
  projectNameKey,
  type ProjectFileView,
  type ProjectView,
  type SessionSummary,
} from '@harness/agent-protocol';
import { projects, DuplicateNameError } from '../../../api/projects';
import {
  Dialog,
  DialogAction,
  DialogCancel,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '../../../components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../../components/ui/dropdown-menu';
import { toast } from '../../../components/ui/toast';
import './project-workspace.css';

function failed(e: unknown) {
  toast.error(e instanceof Error ? e.message : '项目加载失败');
}

type Open = (p: ProjectView) => void;
type SessionStatus = 'running' | 'waiting_for_user' | 'paused' | 'failed';
type ProjectSessionCache = {
  sessions: SessionSummary[];
  nextBefore: string | null;
  loading: boolean;
  error: boolean;
};

export function ProjectEditorDialog({
  project,
  close,
  save,
}: {
  project?: ProjectView;
  close: () => void;
  save: Open;
}) {
  const [name, setName] = useState(project?.name ?? '');
  const [look, setLook] = useState<Pick<ProjectView, 'icon' | 'color'>>({
    icon: projectIcons.find((i) => i === project?.icon) ?? null,
    color: projectColors.find((i) => i === project?.color) ?? null,
  });
  const [instructions, setInstructions] = useState(project?.instructions ?? '');
  const [description, setDescription] = useState(project?.description ?? '');
  const [useUserMemory, setMemory] = useState(project?.useUserMemory ?? false);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="pw-dialog">
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            const data = { ...look, name: name.trim(), description, instructions, useUserMemory };
            try {
              save(await (project ? projects.update(project.id, data) : projects.create(data)));
              close();
            } catch (error) {
              failed(error);
              setBusy(false);
            }
          }}
        >
          <DialogTitle>{project ? '项目设置' : '新建项目'}</DialogTitle>
          <DialogDescription>
            项目内的新对话共享指令和资料，彼此的聊天记录保持独立。
          </DialogDescription>
          <label>
            项目名称
            <input
              required
              autoFocus
              maxLength={120}
              placeholder="例如，行业研究"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <AppearancePicker look={look} change={setLook} />
          <label>
            简介
            <input
              maxLength={2000}
              value={description}
              placeholder="仅在项目主页展示"
              onChange={(e) => setDescription(e.target.value)}
            />
          </label>
          <label>
            项目指令 <small>{instructions.length} / 8000</small>
            <textarea
              rows={5}
              maxLength={8000}
              placeholder="说明背景、分析框架或输出格式，修改将在下一次任务生效。"
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
            />
          </label>
          <div>
            <label>
              <input
                type="checkbox"
                checked={useUserMemory}
                onChange={(e) => setMemory(e.target.checked)}
              />{' '}
              允许读取全局记忆
            </label>
            <p className="mt-1 text-xs text-text-secondary">
              开启后可能召回其他会话中的偏好和事实，仍受全局设置限制。项目内不写入全局记忆。
            </p>
          </div>
          <DialogFooter>
            <DialogCancel type="button">取消</DialogCancel>
            <DialogAction disabled={busy || !name.trim()} type="submit">
              {project ? '保存' : '创建项目'}
            </DialogAction>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function RenameProjectDialog({
  project,
  close,
  save,
}: {
  project: ProjectView;
  close: () => void;
  save: Open;
}) {
  const [name, setName] = useState(project.name);
  const [busy, setBusy] = useState(false);
  const trimmed = name.trim();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent className="pw-dialog">
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!trimmed || trimmed === project.name) return;
            setBusy(true);
            try {
              const updated = await projects.update(project.id, { name: trimmed });
              toast.success('已重命名项目');
              save(updated);
              close();
            } catch (error) {
              failed(error);
              setBusy(false);
            }
          }}
        >
          <DialogTitle>重命名项目</DialogTitle>
          <label>
            项目名称
            <input
              required
              autoFocus
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <DialogFooter>
            <DialogCancel type="button" disabled={busy}>
              取消
            </DialogCancel>
            <DialogAction disabled={busy || !trimmed || trimmed === project.name} type="submit">
              {busy ? '保存中…' : '保存'}
            </DialogAction>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RenameProjectSessionDialog({
  session,
  close,
  onRename,
}: {
  session: SessionSummary;
  close: () => void;
  onRename: (sessionId: string, title: string) => Promise<void>;
}) {
  const [title, setTitle] = useState(session.title);
  const [busy, setBusy] = useState(false);
  const trimmed = title.replace(/\s+/g, ' ').trim();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent className="pw-dialog">
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (
              !trimmed ||
              trimmed.length > AGENT_PROTOCOL_LIMITS.sessionTitleMaxLength ||
              trimmed === session.title
            ) {
              return;
            }
            setBusy(true);
            try {
              await onRename(session.id, trimmed);
              close();
            } catch (error) {
              failed(error);
              setBusy(false);
            }
          }}
        >
          <DialogTitle>编辑会话名称</DialogTitle>
          <label>
            会话名称
            <input
              required
              autoFocus
              maxLength={AGENT_PROTOCOL_LIMITS.sessionTitleMaxLength}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </label>
          <DialogFooter>
            <DialogCancel type="button" disabled={busy}>
              取消
            </DialogCancel>
            <DialogAction disabled={busy || !trimmed || trimmed === session.title} type="submit">
              {busy ? '保存中…' : '确认'}
            </DialogAction>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function DeleteProjectDialog({
  project,
  userId,
  open,
  onOpenChange,
  onDeleted,
}: {
  project: ProjectView;
  userId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onDeleted?: () => void;
}) {
  const [step, setStep] = useState<1 | 2>(1);
  const [busy, setBusy] = useState(false);
  const [info, setInfo] = useState(project);

  useEffect(() => {
    if (!open) return;
    setStep(1);
    setInfo(project);
    let live = true;
    void projects
      .get(project.id)
      .then((fresh) => {
        if (live) setInfo(fresh);
      })
      .catch(failed);
    return () => {
      live = false;
    };
  }, [open, project]);

  async function erase() {
    setBusy(true);
    try {
      const t = await projects.erase(project.id);
      localStorage.setItem('project-deletion:' + userId + ':' + t.deletionId, project.name);
      onOpenChange(false);
      if (onDeleted) onDeleted();
      else location.assign('/agent');
    } catch (e) {
      failed(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v && !busy) onOpenChange(false);
      }}
    >
      <DialogContent className="pw-dialog">
        <DialogTitle>
          {step === 1
            ? '删除项目「' + project.name + '」？'
            : '确认永久删除「' + project.name + '」？'}
        </DialogTitle>
        <DialogDescription>
          将删除 {info.sessionCount} 个会话、{info.fileCount}{' '}
          份项目资料，以及所有相关附件、产物版本、报告和沙箱。分享链接将失效。此操作无法撤销。
        </DialogDescription>
        <DialogFooter>
          <DialogCancel disabled={busy}>取消</DialogCancel>
          <DialogAction disabled={busy} onClick={() => (step === 1 ? setStep(2) : void erase())}>
            {step === 1 ? '继续' : '永久删除'}
          </DialogAction>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type ProjectNavProps = {
  activeProjectId?: string;
  homeProjectId?: string | null;
  selectedSessionId?: string | null;
  userId: string;
  revision: number;
  pendingSessions?: Record<string, boolean>;
  sessionStatuses?: Record<string, SessionStatus>;
  open: Open;
  onNewSession: Open;
  onSelectSession: (session: SessionSummary) => void;
  onRenameSession: (sessionId: string, title: string) => Promise<void>;
  onDeleteSession: (session: SessionSummary) => void;
  onProjectUpdated: (project: ProjectView) => void;
  onProjectArchived: (project: ProjectView) => void;
};

export function ProjectNav({
  activeProjectId,
  homeProjectId,
  selectedSessionId,
  userId,
  revision,
  pendingSessions,
  sessionStatuses,
  open,
  onNewSession,
  onSelectSession,
  onRenameSession,
  onDeleteSession,
  onProjectUpdated,
  onProjectArchived,
}: ProjectNavProps) {
  const [sectionExpanded, setSectionExpanded] = useState(true);
  const [creating, setCreating] = useState(false);
  const [page, setPage] = useState<Awaited<ReturnType<typeof projects.list>>>();
  const [error, setError] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [sessionsByProject, setSessionsByProject] = useState<Record<string, ProjectSessionCache>>(
    {},
  );
  const [openProjectMenuId, setOpenProjectMenuId] = useState<string | null>(null);
  const [openSessionMenuId, setOpenSessionMenuId] = useState<string | null>(null);

  const [editingProject, setEditingProject] = useState<ProjectView>();
  const [renamingProject, setRenamingProject] = useState<ProjectView>();
  const [deletingProject, setDeletingProject] = useState<ProjectView>();
  const [renamingSession, setRenamingSession] = useState<SessionSummary>();
  const [dropId, setDropId] = useState<string>();
  const [movingSession, setMovingSession] = useState<{
    session: SessionSummary;
    from?: string;
    target?: string;
  }>();
  const [sourceSession, setSourceSession] = useState<{
    session: SessionSummary;
    projectId: string;
  }>();

  const loadProjectSessions = useCallback(async (projectId: string, before?: string) => {
    setSessionsByProject((prev) => ({
      ...prev,
      [projectId]: {
        sessions: before ? (prev[projectId]?.sessions ?? []) : (prev[projectId]?.sessions ?? []),
        nextBefore: prev[projectId]?.nextBefore ?? null,
        loading: true,
        error: false,
      },
    }));
    try {
      const next = await projects.sessions(projectId, before ?? '');
      setSessionsByProject((prev) => {
        const existing = before ? (prev[projectId]?.sessions ?? []) : [];
        const existingIds = new Set(existing.map((s) => s.id));
        const merged = before
          ? [...existing, ...next.sessions.filter((s) => !existingIds.has(s.id))]
          : next.sessions;
        return {
          ...prev,
          [projectId]: {
            sessions: merged,
            nextBefore: next.nextBefore,
            loading: false,
            error: false,
          },
        };
      });
    } catch (e) {
      setSessionsByProject((prev) => ({
        ...prev,
        [projectId]: {
          sessions: prev[projectId]?.sessions ?? [],
          nextBefore: prev[projectId]?.nextBefore ?? null,
          loading: false,
          error: true,
        },
      }));
      failed(e);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    projects
      .list(false)
      .then((p) => {
        if (!cancelled) {
          setPage(p);
          setError(false);
        }
      })
      .catch(() => {
        if (!cancelled) setError(true);
      });
    return () => {
      cancelled = true;
    };
  }, [revision]);

  useEffect(() => {
    if (!selectedSessionId || !activeProjectId) return;
    setExpandedIds((prev) => {
      if (prev.has(activeProjectId)) return prev;
      const next = new Set(prev);
      next.add(activeProjectId);
      return next;
    });
  }, [selectedSessionId, activeProjectId]);

  useEffect(() => {
    for (const pid of expandedIds) {
      void loadProjectSessions(pid);
    }
  }, [expandedIds, revision, loadProjectSessions]);

  function handleProjectClick(p: ProjectView) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(p.id)) next.delete(p.id);
      else next.add(p.id);
      return next;
    });
  }

  function applyProjectUpdate(updated: ProjectView) {
    setPage((prev) =>
      prev
        ? {
            ...prev,
            projects: prev.projects.map((item) => (item.id === updated.id ? updated : item)),
          }
        : prev,
    );
    onProjectUpdated(updated);
  }

  async function archiveProject(p: ProjectView) {
    try {
      const updated = await projects.update(p.id, { isArchived: true });
      setPage((prev) =>
        prev
          ? {
              ...prev,
              projects: prev.projects.filter((item) => item.id !== p.id),
            }
          : prev,
      );
      setExpandedIds((prev) => {
        if (!prev.has(p.id)) return prev;
        const next = new Set(prev);
        next.delete(p.id);
        return next;
      });
      toast.success('已归档项目，可在设置中查看或恢复');
      onProjectArchived(updated);
    } catch (e) {
      failed(e);
    }
  }

  return (
    <section className="pw-nav" aria-label="项目">
      <div className="pw-row">
        <button
          type="button"
          aria-expanded={sectionExpanded}
          className="pw-link"
          onClick={() => setSectionExpanded(!sectionExpanded)}
        >
          {sectionExpanded ? <ChevronDown /> : <ChevronRight />}项目
        </button>
        <button
          type="button"
          className="icon-button"
          title="新建项目"
          aria-label="新建项目"
          onClick={() => setCreating(true)}
        >
          <FolderPlus />
        </button>
      </div>
      {sectionExpanded && (
        <>
          {error ? (
            <span className="pl-3 text-xs text-text-secondary">项目列表暂不可用</span>
          ) : (
            page?.projects.map((p) => {
              const cache = sessionsByProject[p.id];
              const isExpanded = expandedIds.has(p.id);
              const menuOpen = openProjectMenuId === p.id;
              return (
                <div key={p.id} className="pw-project-group">
                  <div
                    data-drop={dropId === p.id}
                    onDragOver={(e) => {
                      if (canDropSession(e.dataTransfer, p.id)) {
                        e.preventDefault();
                        e.dataTransfer.dropEffect = 'move';
                        setDropId(p.id);
                      }
                    }}
                    onDragLeave={(e) => {
                      if (
                        !(e.relatedTarget instanceof Node) ||
                        !e.currentTarget.contains(e.relatedTarget)
                      )
                        setDropId(undefined);
                    }}
                    onDrop={(e) => {
                      setDropId(undefined);
                      if (!canDropSession(e.dataTransfer, p.id)) return;
                      e.preventDefault();
                      const session = droppedSession(e.dataTransfer);
                      if (session && session.projectId !== p.id)
                        setMovingSession({
                          session,
                          from: session.projectId ?? undefined,
                          target: p.id,
                        });
                    }}
                    className={`pw-project-row${menuOpen ? ' is-menu-open' : ''}`}
                  >
                    <button
                      type="button"
                      className="pw-link pw-project-item"
                      aria-current={homeProjectId === p.id ? 'page' : undefined}
                      aria-expanded={isExpanded}
                      onClick={() => handleProjectClick(p)}
                    >
                      <ProjectIcon project={p} expanded={isExpanded} />
                      <span className="min-w-0 flex-1 truncate">{p.name}</span>
                    </button>
                    <div className="pw-project-actions">
                      <DropdownMenu
                        open={menuOpen}
                        onOpenChange={(isOpen) => setOpenProjectMenuId(isOpen ? p.id : null)}
                      >
                        <DropdownMenuTrigger asChild>
                          <button
                            type="button"
                            className="pw-project-action icon-button icon-button--small"
                            aria-label={`更多操作 ${p.name}`}
                            title="更多操作"
                            onClick={(e) => e.stopPropagation()}
                          >
                            <Ellipsis size={15} />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent
                          className="pw-project-menu"
                          align="start"
                          side="bottom"
                          sideOffset={6}
                        >
                          <DropdownMenuItem onSelect={() => open(p)}>
                            <Folder size={15} />
                            <span>项目主页</span>
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => setEditingProject(p)}>
                            <Settings2 size={15} />
                            <span>项目设置</span>
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => setRenamingProject(p)}>
                            <Pencil size={15} />
                            <span>重命名</span>
                          </DropdownMenuItem>
                          <DropdownMenuItem onSelect={() => void archiveProject(p)}>
                            <Archive size={15} />
                            <span>归档项目</span>
                          </DropdownMenuItem>
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            variant="destructive"
                            onSelect={() => setDeletingProject(p)}
                          >
                            <Trash2 size={15} />
                            <span>删除项目</span>
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                      <button
                        type="button"
                        className="pw-project-action icon-button icon-button--small"
                        aria-label={`在 ${p.name} 下新建会话`}
                        title="新建项目会话"
                        onClick={(e) => {
                          e.stopPropagation();
                          onNewSession(p);
                        }}
                      >
                        <Plus size={15} />
                      </button>
                    </div>
                  </div>
                  {isExpanded && (
                    <div className="pw-project-sessions" role="group" aria-label={`${p.name} 会话`}>
                      {cache?.error ? (
                        <div className="pw-project-sessions-hint">会话列表暂不可用</div>
                      ) : cache?.loading && !cache.sessions.length ? (
                        <div className="pw-project-sessions-hint">正在加载…</div>
                      ) : cache && cache.sessions.length === 0 ? (
                        <div className="pw-project-sessions-hint">暂无会话</div>
                      ) : (
                        cache?.sessions.map((s) => {
                          const status =
                            sessionStatuses?.[s.id] ??
                            (pendingSessions?.[s.id] ? 'running' : undefined);
                          const statusLabel =
                            status === 'waiting_for_user'
                              ? `${s.title}，等待你的操作`
                              : status === 'paused'
                                ? `${s.title}，已暂停`
                                : status === 'failed'
                                  ? `${s.title}，上次回答未完成`
                                  : status === 'running'
                                    ? `${s.title}，正在生成回复`
                                    : s.title;
                          const sMenuOpen = openSessionMenuId === s.id;
                          return (
                            <div
                              key={s.id}
                              className={`session-row pw-project-session-row${sMenuOpen ? ' is-menu-open' : ''}`}
                            >
                              <button
                                type="button"
                                {...sessionDrag(s)}
                                className={`session-item pw-project-session-item mb-0.5 flex min-h-9 w-full items-center gap-2 rounded-control border border-transparent px-2.5 py-2 pr-12 text-left text-text-primary transition-colors hover:bg-surface-hover ${selectedSessionId === s.id ? 'is-active bg-surface-hover' : ''}`}
                                aria-label={statusLabel}
                                aria-current={selectedSessionId === s.id ? 'page' : undefined}
                                onClick={() => onSelectSession(s)}
                              >
                                {status === 'running' ? (
                                  <span
                                    className="activity-bars session-activity"
                                    aria-hidden="true"
                                  >
                                    <i />
                                    <i />
                                    <i />
                                  </span>
                                ) : status === 'waiting_for_user' ? (
                                  <span
                                    className="session-status-dot session-status-dot--waiting"
                                    aria-hidden="true"
                                  />
                                ) : status === 'paused' ? (
                                  <span
                                    className="session-status-dot session-status-dot--paused"
                                    aria-hidden="true"
                                  />
                                ) : status === 'failed' ? (
                                  <span
                                    className="session-status-dot session-status-dot--failed"
                                    aria-hidden="true"
                                  />
                                ) : null}
                                <span className="session-item__title min-w-0 flex-1 overflow-hidden text-ellipsis whitespace-nowrap text-content font-normal">
                                  {s.title}
                                </span>
                              </button>
                              <div className="session-actions">
                                <DropdownMenu
                                  open={sMenuOpen}
                                  onOpenChange={(isOpen) =>
                                    setOpenSessionMenuId(isOpen ? s.id : null)
                                  }
                                >
                                  <DropdownMenuTrigger asChild>
                                    <button
                                      type="button"
                                      className="session-more icon-button icon-button--small"
                                      aria-label={`更多操作 ${s.title}`}
                                      title="更多操作"
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      <Ellipsis size={16} />
                                    </button>
                                  </DropdownMenuTrigger>
                                  <DropdownMenuContent
                                    className="pw-project-menu"
                                    align="start"
                                    side="bottom"
                                    sideOffset={6}
                                  >
                                    <DropdownMenuItem onSelect={() => setRenamingSession(s)}>
                                      <Pencil size={15} />
                                      <span>重命名</span>
                                    </DropdownMenuItem>
                                    <DropdownMenuItem
                                      onSelect={() =>
                                        setSourceSession({ session: s, projectId: p.id })
                                      }
                                    >
                                      <Upload size={15} />
                                      <span>保存资料</span>
                                    </DropdownMenuItem>
                                    <DropdownMenuItem
                                      onSelect={() => setMovingSession({ session: s, from: p.id })}
                                    >
                                      <FolderInput size={15} />
                                      <span>移动会话</span>
                                    </DropdownMenuItem>
                                    <DropdownMenuSeparator />
                                    <DropdownMenuItem
                                      variant="destructive"
                                      onSelect={() => onDeleteSession(s)}
                                    >
                                      <Trash2 size={15} />
                                      <span>删除</span>
                                    </DropdownMenuItem>
                                  </DropdownMenuContent>
                                </DropdownMenu>
                              </div>
                            </div>
                          );
                        })
                      )}
                      {cache?.nextBefore && (
                        <button
                          type="button"
                          className="pw-link pw-project-more-sessions"
                          disabled={cache.loading}
                          onClick={() => void loadProjectSessions(p.id, cache.nextBefore!)}
                        >
                          加载更多会话
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })
          )}
          {page?.nextBefore && (
            <button
              type="button"
              className="pw-link"
              onClick={() =>
                void projects
                  .list(false, page.nextBefore!)
                  .then((next) =>
                    setPage({ ...next, projects: [...page.projects, ...next.projects] }),
                  )
                  .catch(failed)
              }
            >
              加载更多项目
            </button>
          )}
        </>
      )}
      {creating && (
        <ProjectEditorDialog
          close={() => setCreating(false)}
          save={(p) => {
            setSectionExpanded(true);
            onNewSession(p);
          }}
        />
      )}
      {editingProject && (
        <ProjectEditorDialog
          project={editingProject}
          close={() => setEditingProject(undefined)}
          save={applyProjectUpdate}
        />
      )}
      {renamingProject && (
        <RenameProjectDialog
          project={renamingProject}
          close={() => setRenamingProject(undefined)}
          save={applyProjectUpdate}
        />
      )}
      {deletingProject && (
        <DeleteProjectDialog
          project={deletingProject}
          userId={userId}
          open
          onOpenChange={(v) => {
            if (!v) setDeletingProject(undefined);
          }}
          onDeleted={
            deletingProject.id === activeProjectId
              ? undefined
              : () => {
                  setPage((prev) =>
                    prev
                      ? {
                          ...prev,
                          projects: prev.projects.filter((item) => item.id !== deletingProject.id),
                        }
                      : prev,
                  );
                  setDeletingProject(undefined);
                }
          }
        />
      )}
      {renamingSession && (
        <RenameProjectSessionDialog
          session={renamingSession}
          close={() => setRenamingSession(undefined)}
          onRename={onRenameSession}
        />
      )}
      {movingSession && (
        <MoveDialog
          sid={movingSession.session.id}
          title={movingSession.session.title}
          from={movingSession.from}
          initialTarget={movingSession.target}
          close={() => setMovingSession(undefined)}
        />
      )}
      {sourceSession && (
        <SourceDialog
          id={sourceSession.projectId}
          session={sourceSession.session}
          close={() => setSourceSession(undefined)}
          saved={() => {
            toast.success('已保存为项目资料');
            void projects
              .list(false)
              .then(setPage)
              .catch(() => undefined);
          }}
        />
      )}
    </section>
  );
}

export function ProjectHeading({
  project,
  save,
  userId,
}: {
  project: ProjectView;
  save: Open;
  userId: string;
}) {
  const [editing, setEditing] = useState(false);
  return (
    <div className="pw-wrap mt-10 mb-6">
      <div className="pw-row pw-heading">
        <ProjectIcon project={project} size={25} />
        <h1 className="min-w-0 flex-1 truncate text-2xl font-semibold">{project.name}</h1>
        <button type="button" className="pw-action" onClick={() => setEditing(true)}>
          <Settings2 />
          项目设置
        </button>
        <button
          type="button"
          className="pw-action"
          onClick={() =>
            void projects
              .update(project.id, { isArchived: !project.isArchived })
              .then(save)
              .catch(failed)
          }
        >
          <Archive />
          {project.isArchived ? '恢复' : '归档'}
        </button>
        <DeleteProject project={project} userId={userId} />
      </div>
      {project.description && (
        <p className="mt-2 text-sm break-words text-text-secondary">{project.description}</p>
      )}
      {editing && (
        <ProjectEditorDialog project={project} save={save} close={() => setEditing(false)} />
      )}
    </div>
  );
}

const sourceLabels = {
  upload: '上传文件',
  text: '粘贴文本',
  message: '聊天回复',
  session_file: '会话附件',
  artifact: '项目产物',
};

function SessionPicker({
  id,
  choose,
  close,
}: {
  id: string;
  choose: (s: SessionSummary) => void;
  close: () => void;
}) {
  const [items, setItems] = useState<SessionSummary[]>();
  useEffect(() => {
    let live = true;
    async function load() {
      let before: string | null = '';
      const rows: SessionSummary[] = [];
      do {
        const page = await projects.sessions(id, before);
        rows.push(...page.sessions);
        before = page.nextBefore;
      } while (live && before);
      if (live) setItems(rows);
    }
    void load().catch(failed);
    return () => {
      live = false;
    };
  }, [id]);
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <DialogContent className="pw-dialog">
        <DialogTitle>从会话中选择</DialogTitle>
        <DialogDescription>选择本项目的会话，再选择附件或产物版本。</DialogDescription>
        {!items
          ? '正在加载…'
          : items.length === 0
            ? '暂无会话'
            : items.map((item) => (
                <button
                  type="button"
                  className="pw-link"
                  key={item.id}
                  onClick={() => choose(item)}
                >
                  <MessagesSquare />
                  <span className="truncate">{item.title}</span>
                </button>
              ))}
      </DialogContent>
    </Dialog>
  );
}

export function ProjectAssets({ id }: { id: string }) {
  const [files, setFiles] = useState<ProjectFileView[]>([]);
  const [tab, setTab] = useState<'files' | 'outputs'>('files');
  const [revision, refresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState<ProjectFileView>();
  const input = useRef<HTMLInputElement>(null);
  const [dialog, setDialog] = useState<'text' | 'sessions' | SessionSummary>();
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState('');
  const [status, setStatus] = useState('');
  const [draggingFiles, setDraggingFiles] = useState(false);
  const [duplicate, setDuplicate] = useState<{ name: string; resolve: (allow: boolean) => void }>();
  const visible = files.filter(
    (f) =>
      (!kind || (f.sourceKind ?? 'upload') === kind) &&
      (!status || f.status === status) &&
      projectNameKey(f.fileName).includes(projectNameKey(query.trim())),
  );
  function saved() {
    setKind('');
    setStatus('');
    setQuery('');
    refresh((n) => n + 1);
  }
  function upload(items: File[]) {
    if (busy || !items.length) return;
    void perform(async () => {
      const names = new Set(files.map((f) => projectNameKey(f.fileName)));
      const confirmName = (name: string) =>
        new Promise<boolean>((resolve) => setDuplicate({ name, resolve }));
      for (const item of items) {
        const name = projectNameKey(item.name);
        const known = names.has(name);
        if (known && !(await confirmName(item.name))) continue;
        try {
          try {
            await projects.upload(id, item, known);
          } catch (e) {
            if (!(e instanceof DuplicateNameError)) throw e;
            if (!(await confirmName(item.name))) continue;
            await projects.upload(id, item, true);
          }
          names.add(name);
          setQuery('');
          setKind('');
          setStatus('');
        } catch (e) {
          toast.error(item.name + ' · ' + (e instanceof Error ? e.message : '上传失败'));
        }
      }
    });
  }
  function decide(allow: boolean) {
    duplicate?.resolve(allow);
    setDuplicate(undefined);
  }
  useEffect(() => {
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      const rows = await projects.files(id);
      if (!live) return;
      setFiles(rows);
      if (rows.some((f) => f.status === 'processing'))
        timer = setTimeout(() => void load().catch(failed), 1500);
    }
    void load().catch(failed);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [id, revision]);
  async function perform(fn: () => Promise<unknown>) {
    setBusy(true);
    try {
      await fn();
    } catch (e) {
      failed(e);
    } finally {
      setBusy(false);
      refresh((n) => n + 1);
    }
  }
  return (
    <div className="pw-wrap mt-7">
      <div className="pw-row border-b border-border-subtle pb-2">
        <button
          type="button"
          className="pw-action"
          aria-pressed={tab === 'files'}
          onClick={() => setTab('files')}
        >
          项目资料 · {files.length}
        </button>
        <button
          type="button"
          className="pw-action"
          aria-pressed={tab === 'outputs'}
          onClick={() => setTab('outputs')}
        >
          项目产物
        </button>
      </div>
      {dialog === 'text' && (
        <MarkdownDialog id={id} close={() => setDialog(undefined)} saved={saved} />
      )}
      {dialog === 'sessions' && (
        <SessionPicker id={id} close={() => setDialog(undefined)} choose={setDialog} />
      )}
      {typeof dialog === 'object' && (
        <SourceDialog id={id} session={dialog} close={() => setDialog(undefined)} saved={saved} />
      )}
      {duplicate && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v) decide(false);
          }}
        >
          <DialogContent className="pw-dialog">
            <DialogTitle>已有同名资料</DialogTitle>
            <DialogDescription>
              项目中已有「{duplicate.name}」。继续上传将保留两份文件。
            </DialogDescription>
            <DialogFooter>
              <DialogCancel onClick={() => decide(false)}>跳过</DialogCancel>
              <DialogAction onClick={() => decide(true)}>仍然上传</DialogAction>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {tab === 'outputs' ? (
        <Outputs id={id} saved={saved} />
      ) : (
        <>
          <div
            className="pw-drop"
            data-drop={draggingFiles}
            onDragOver={(e) => {
              if (!e.dataTransfer.types.includes('Files')) return;
              e.preventDefault();
              e.dataTransfer.dropEffect = busy ? 'none' : 'copy';
              setDraggingFiles(!busy);
            }}
            onDragLeave={(e) => {
              if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget))
                setDraggingFiles(false);
            }}
            onDrop={(e) => {
              setDraggingFiles(false);
              e.preventDefault();
              e.stopPropagation();
              upload(Array.from(e.dataTransfer.files));
            }}
          >
            <DropdownMenu>
              <DropdownMenuTrigger className="pw-action" disabled={busy}>
                <Plus />
                {busy ? '正在处理…' : '添加资料'}
                <ChevronDown />
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem onSelect={() => input.current?.click()}>
                  <Upload size={16} />
                  上传文件
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setDialog('text')}>
                  <FileText size={16} />
                  粘贴文本
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setDialog('sessions')}>
                  <MessagesSquare size={16} />
                  从会话中选择
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setTab('outputs')}>
                  <Layers size={16} />
                  从项目产物中选择
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            <span>
              {draggingFiles ? '松开以上传' : '或拖入文件'} · {files.length} / 50
            </span>
            <input
              ref={input}
              hidden
              type="file"
              multiple
              aria-label="上传项目资料"
              disabled={busy}
              onChange={(e) => {
                upload(Array.from(e.target.files ?? []));
                e.target.value = '';
              }}
            />
          </div>
          {files.length > 0 && (
            <div className="pw-row pw-filter">
              <input
                aria-label="搜索项目资料"
                type="search"
                placeholder="搜索标题或文件名"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <select aria-label="资料来源" value={kind} onChange={(e) => setKind(e.target.value)}>
                <option value="">全部来源</option>
                {Object.entries(sourceLabels).map(([k, label]) => (
                  <option key={k} value={k}>
                    {label}
                  </option>
                ))}
              </select>
              <select
                aria-label="资料状态"
                value={status}
                onChange={(e) => setStatus(e.target.value)}
              >
                <option value="">全部状态</option>
                <option value="ready">可用</option>
                <option value="processing">解析中</option>
                <option value="failed">解析失败</option>
                <option value="rejected">已拒绝</option>
              </select>
            </div>
          )}
          {files.length > 0 && !visible.length && (
            <p className="py-4 text-text-secondary">未找到匹配的资料</p>
          )}
          {visible.map((f) => (
            <div className="pw-row border-b border-border-subtle py-2" key={f.id}>
              <FileText />
              <span className="min-w-0 flex-1 truncate" title={f.fileName}>
                {f.fileName}
                <small className="block">
                  {sourceLabels[f.sourceKind ?? 'upload']}
                  {f.sourceAvailable === false
                    ? ' · 原来源不可访问'
                    : f.sourceSessionId && (
                        <a
                          className="underline"
                          href={'/agent?sessionId=' + encodeURIComponent(f.sourceSessionId)}
                        >
                          {' '}
                          · 查看原会话
                        </a>
                      )}
                </small>
              </span>
              {f.status === 'ready' ? (
                <>
                  {!f.hasReadableText && <small>无可读正文</small>}
                  <a
                    className="pw-action"
                    href={projects.content(id, f.id, true)}
                    target="_blank"
                    rel="noreferrer"
                  >
                    预览
                  </a>
                  <a
                    className="pw-action"
                    aria-label={'下载 ' + f.fileName}
                    href={projects.content(id, f.id, false)}
                  >
                    <Download />
                  </a>
                </>
              ) : (
                <span title={f.errorCode ?? ''}>
                  {f.status === 'processing'
                    ? '解析中'
                    : f.status === 'rejected'
                      ? '已拒绝'
                      : '解析失败'}
                </span>
              )}
              {f.retryable && (
                <button
                  type="button"
                  className="pw-action"
                  disabled={busy}
                  onClick={() => void perform(() => projects.retry(id, f.id))}
                >
                  重试
                </button>
              )}
              <button
                type="button"
                className="pw-action"
                aria-label={'删除 ' + f.fileName}
                onClick={() => setDeleting(f)}
              >
                <Trash2 />
              </button>
            </div>
          ))}
          <Dialog
            open={!!deleting}
            onOpenChange={(open) => {
              if (!open) setDeleting(undefined);
            }}
          >
            <DialogContent>
              <DialogTitle>删除项目资料？</DialogTitle>
              <DialogDescription>
                删除「{deleting?.fileName}
                」后，工具将无法再次读取它。已经进入聊天历史的内容和下载副本会保留。
              </DialogDescription>
              <DialogFooter>
                <DialogCancel>取消</DialogCancel>
                <DialogAction
                  onClick={() => {
                    if (deleting) void perform(() => projects.remove(id, deleting.id));
                    setDeleting(undefined);
                  }}
                >
                  确认删除
                </DialogAction>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </>
      )}
    </div>
  );
}

export function ProjectCrumb({
  project,
  sessionId,
  open,
}: {
  project: ProjectView;
  sessionId: string;
  open: Open;
}) {
  const [info, setInfo] = useState<{
    files: ProjectFileView[];
    context: Awaited<ReturnType<typeof projects.context>>;
    current: ProjectView;
  }>();
  return (
    <div className="pw-row max-w-full">
      <button type="button" className="pw-action min-w-0" onClick={() => open(project)}>
        <ProjectIcon project={project} />
        <span className="truncate">{project.name}</span>
      </button>
      <button
        type="button"
        className="pw-action"
        aria-label="查看项目上下文"
        onClick={() =>
          void Promise.all([
            projects.files(project.id),
            projects.context(project.id, sessionId),
            projects.get(project.id),
          ])
            .then(([files, context, current]) => setInfo({ files, context, current }))
            .catch(failed)
        }
      >
        <Info />
      </button>
      <Dialog
        open={!!info}
        onOpenChange={(v) => {
          if (!v) setInfo(undefined);
        }}
      >
        <DialogContent className="pw-dialog">
          <DialogTitle>项目上下文</DialogTitle>
          <DialogDescription>
            其他会话历史不自动共享。全局记忆
            {info?.current.useUserMemory ? '允许读取，受全局设置限制' : '已关闭'}。
          </DialogDescription>
          <h3>当前指令 · 版本 {info?.current.contextVersion}</h3>
          <p className="whitespace-pre-wrap text-text-secondary">
            {info?.current.instructions || '未设置'}
          </p>
          <h3>项目资料 · {info?.files.length}</h3>
          {info?.context.latest && (
            <p>
              最近一次任务使用版本 {info.context.latest.projectContextVersion ?? '待加载'}，可用{' '}
              {info.context.latest.projectFileIds.length} 份，已读取{' '}
              {new Set(info.context.latest.readProjectFileIds).size} 份，已加载到沙箱{' '}
              {new Set(info.context.latest.stagedProjectFileIds).size} 份。加载不代表已分析。
            </p>
          )}
          {info?.files.map((f) => (
            <div key={f.id} className="pw-row">
              <span className="flex-1 truncate">{f.fileName}</span>
              <small>
                {info.context.latest?.stagedProjectFileIds.includes(f.id) && '已加载 · '}
                {info.context.latest?.readProjectFileIds.includes(f.id)
                  ? '已读取'
                  : info.context.latest?.projectFileIds.includes(f.id)
                    ? '已列入目录'
                    : '未列入任务'}
              </small>
            </div>
          ))}
        </DialogContent>
      </Dialog>
    </div>
  );
}

export function MoveDialog({
  sid,
  title,
  from,
  initialTarget,
  close,
}: {
  sid: string;
  title: string;
  from?: string;
  initialTarget?: string;
  close: () => void;
}) {
  const [list, setList] = useState<ProjectView[]>([]);
  const [name, setName] = useState(from ? '当前项目' : '普通会话');
  const [target, setTarget] = useState(initialTarget ?? '');
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(false);
  useEffect(() => {
    if (from)
      void projects
        .get(from)
        .then((p) => setName(p.name))
        .catch(failed);
    async function load() {
      let before: string | null = '';
      const items: ProjectView[] = [];
      do {
        const page = await projects.list(false, before);
        items.push(...page.projects);
        before = page.nextBefore;
      } while (before);
      setList(items.filter((p) => p.id !== from));
    }
    void load().catch(failed);
  }, [from]);
  const chosen = list.find((p) => p.id === target);
  async function move() {
    setBusy(true);
    try {
      const result = await projects.move(sid, target || null);
      if (result.status === 'completed')
        location.assign('/agent?sessionId=' + encodeURIComponent(sid));
      else setRetry(true);
    } catch (e) {
      failed(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) close();
      }}
    >
      <DialogContent className="pw-dialog">
        <DialogTitle>移动「{title}」</DialogTitle>
        <DialogDescription>从「{name}」移动到</DialogDescription>
        <select
          aria-label="目标项目"
          disabled={busy || retry}
          value={target}
          onChange={(e) => setTarget(e.target.value)}
        >
          <option value="" disabled={!from}>
            {from ? '普通会话' : '选择项目'}
          </option>
          {list.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <p>历史消息、摘要、附件和产物会保留，原项目资料不随会话移动。旧沙箱和后台任务将被销毁。</p>
        <p>
          {target
            ? '后续任务使用目标项目的指令，' +
              (chosen?.useUserMemory ? '允许读取全局记忆。' : '不读取全局记忆。') +
              '项目会话不会写入全局记忆。'
            : '移出后恢复普通会话的记忆策略，保留的历史可能写入全局记忆。'}
        </p>
        {chosen && (
          <a className="underline" href={'/agent?project=' + target}>
            在目标项目新建会话
          </a>
        )}
        {retry && (
          <p role="alert">旧环境清理失败，归属暂未改变。系统将继续尝试，也可以立即重试。</p>
        )}
        <DialogFooter>
          <DialogCancel disabled={busy}>{retry ? '关闭' : '取消'}</DialogCancel>
          <DialogAction disabled={busy || (target ? !chosen : !from)} onClick={() => void move()}>
            {retry ? '重试迁移' : '确认移动'}
          </DialogAction>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type FileChoice = {
  sessionId: string;
  fileId?: string;
  artifactId: string | null;
  versionNumber: number | null;
  reportId: string | null;
};

function SaveCopy({ id, item, saved }: { id: string; item: FileChoice; saved: () => void }) {
  const [key] = useState(() => crypto.randomUUID());
  const [state, setState] = useState('保存为资料');
  async function save() {
    setState('保存中');
    try {
      const result = await projects.saveFile(id, {
        sessionId: item.sessionId,
        idempotencyKey: key,
        ...(item.artifactId
          ? {
              artifactId: item.artifactId,
              versionNumber: item.versionNumber!,
              reportId: item.reportId ?? undefined,
            }
          : { fileId: item.fileId }),
      });
      setState(result.status === 'ready' ? '已保存' : '查询进度');
      saved();
    } catch (e) {
      failed(e);
      setState('重试保存');
    }
  }
  return (
    <button
      type="button"
      className="pw-action"
      disabled={state === '保存中' || state === '已保存'}
      onClick={() => void save()}
    >
      {state}
    </button>
  );
}

const copyNote = (
  <p className="my-3 text-sm text-text-secondary">
    保存独立副本，不继承分享链接。外部依赖不会复制，请先导出可独立使用的文件。
  </p>
);

function Outputs({ id, saved }: { id: string; saved: () => void }) {
  const [page, setPage] = useState<Awaited<ReturnType<typeof projects.artifacts>>>();
  useEffect(() => {
    void projects.artifacts(id).then(setPage).catch(failed);
  }, [id]);
  return (
    <>
      {copyNote}
      {page?.artifacts.length === 0 && <p>暂无可用产物</p>}
      {page?.artifacts.map((a) => (
        <div key={a.artifactId} className="pw-row border-b border-border-subtle py-2">
          <a className="pw-link flex-1" href={'/agent?sessionId=' + a.sessionId}>
            <FileText />
            <span className="flex-1 truncate">{a.title}</span>
            <small>
              {a.reportId ? '报告 · ' : ''}v{a.versionNumber}
            </small>
          </a>
          <SaveCopy id={id} item={a} saved={saved} />
        </div>
      ))}
      {page?.nextBefore && (
        <button
          type="button"
          className="pw-action"
          onClick={() =>
            void projects
              .artifacts(id, page.nextBefore!)
              .then((p) => setPage({ ...p, artifacts: [...page.artifacts, ...p.artifacts] }))
              .catch(failed)
          }
        >
          加载更多产物
        </button>
      )}
    </>
  );
}

function SourceDialog({
  id,
  session,
  close,
  saved,
}: {
  id: string;
  session: SessionSummary;
  close: () => void;
  saved: () => void;
}) {
  const [rows, setRows] = useState<Awaited<ReturnType<typeof projects.sources>>>();
  useEffect(() => {
    void projects.sources(id, session.id).then(setRows).catch(failed);
  }, [id, session.id]);
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v) close();
      }}
    >
      <DialogContent className="pw-dialog">
        <DialogTitle>从「{session.title}」保存资料</DialogTitle>
        <DialogDescription>选择会话附件或具体产物版本。</DialogDescription>
        {copyNote}
        {rows?.length === 0 && <p>暂无可保存的文件</p>}
        {rows?.map((f) => (
          <div className="pw-row" key={f.fileId}>
            <span className="flex-1 truncate">{f.fileName}</span>
            <small>{f.versionNumber ? 'v' + f.versionNumber : '附件'}</small>
            <SaveCopy id={id} item={{ ...f, sessionId: session.id }} saved={saved} />
          </div>
        ))}
      </DialogContent>
    </Dialog>
  );
}

function DeleteProject({ project, userId }: { project: ProjectView; userId: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label="永久删除项目"
        className="pw-action"
        onClick={() => setOpen(true)}
      >
        <Trash2 />
      </button>
      <DeleteProjectDialog project={project} userId={userId} open={open} onOpenChange={setOpen} />
    </>
  );
}

export function DeletionNotice({ userId }: { userId: string }) {
  const prefix = 'project-deletion:' + userId + ':';
  const [keys, setKeys] = useState(() =>
    Object.keys(localStorage).filter((k) => k.startsWith(prefix)),
  );
  return (
    <>
      {keys.map((k) => (
        <DeletionProgress
          key={k}
          taskKey={k}
          id={k.slice(prefix.length)}
          done={() => setKeys((prev) => prev.filter((x) => x !== k))}
        />
      ))}
    </>
  );
}

function DeletionProgress({
  id,
  taskKey,
  done,
}: {
  id: string;
  taskKey: string;
  done: () => void;
}) {
  const [task, setTask] = useState<Awaited<ReturnType<typeof projects.deletion>>>();
  const [error, setError] = useState(false);
  useEffect(() => {
    if (task?.status === 'completed' || task?.status === 'failed') return;
    const timer = setTimeout(
      () =>
        void projects
          .deletion(id)
          .then((t) => {
            setTask(t);
            setError(false);
          })
          .catch(() => setError(true)),
      task ? 2500 : 300,
    );
    return () => clearTimeout(timer);
  }, [id, task, error]);
  const complete = task?.status === 'completed';
  return (
    <div className="pw-progress pw-row" role="status">
      <span>
        {localStorage.getItem(taskKey)} ·{' '}
        {error
          ? '暂时无法查询进度'
          : complete
            ? '清理完成'
            : task?.status === 'failed'
              ? '清理失败'
              : task?.deletedAt
                ? '已删除，正在清理外部资源'
                : '正在删除项目'}
      </span>
      {(error || task?.status === 'failed') && (
        <button
          type="button"
          className="pw-action"
          onClick={() =>
            void projects
              .deletion(id, true)
              .then((t) => {
                setTask(t);
                setError(false);
              })
              .catch(failed)
          }
        >
          重试
        </button>
      )}
      {complete && (
        <button
          type="button"
          className="pw-action"
          onClick={() => {
            localStorage.removeItem(taskKey);
            done();
          }}
        >
          知道了
        </button>
      )}
    </div>
  );
}
