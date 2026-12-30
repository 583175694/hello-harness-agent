import { useCallback, useEffect, useState } from 'react';
import { ArchiveRestore, Trash2 } from 'lucide-react';
import type { ProjectView } from '@harness/agent-protocol';
import { projects } from '../../../api/projects';
import { toast } from '../../../components/ui/toast';
import { ProjectIcon } from './project-appearance';
import { DeleteProjectDialog } from './project-workspace';

type ArchivedProjectsSectionProps = {
  authUser: { id: string } | null | undefined;
  onProjectsChanged?: () => void;
  onOpenProject?: (project: ProjectView) => void;
};

export function ArchivedProjectsSection({
  authUser,
  onProjectsChanged,
  onOpenProject,
}: ArchivedProjectsSectionProps) {
  const [items, setItems] = useState<ProjectView[]>([]);
  const [nextBefore, setNextBefore] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [deletingProject, setDeletingProject] = useState<ProjectView>();

  const load = useCallback(
    async (before?: string) => {
      if (!authUser) return;
      setLoading(true);
      setError(null);
      try {
        const page = await projects.list(true, before ?? '');
        setItems((current) => {
          if (!before) return page.projects;
          const ids = new Set(current.map((p) => p.id));
          return [...current, ...page.projects.filter((p) => !ids.has(p.id))];
        });
        setNextBefore(page.nextBefore);
      } catch (err) {
        setError(err instanceof Error ? err.message : '加载已归档项目失败。');
      } finally {
        setLoading(false);
      }
    },
    [authUser],
  );

  useEffect(() => {
    if (!authUser) {
      setItems([]);
      setNextBefore(null);
      setError(null);
      return;
    }
    void load();
  }, [authUser, load]);

  async function handleRestore(project: ProjectView) {
    setRestoringId(project.id);
    setError(null);
    try {
      await projects.update(project.id, { isArchived: false });
      setItems((current) => current.filter((item) => item.id !== project.id));
      toast.success('已恢复项目');
      onProjectsChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : '恢复项目失败。');
    } finally {
      setRestoringId(null);
    }
  }

  if (!authUser) {
    return <p className="settings-dialog__page-intro">请先登录后管理已归档项目。</p>;
  }

  return (
    <div className="settings-dialog__mcp-page">
      {error ? <div className="settings-dialog__error-banner">{error}</div> : null}
      <div className="settings-dialog__mcp-toolbar">
        <div>
          <h2 className="settings-dialog__page-heading">归档项目</h2>
          <p className="settings-dialog__page-intro">
            归档只隐藏侧边栏入口。其他聊天仍可按记忆范围引用归档项目的聊天和附件。
          </p>
        </div>
      </div>
      <ul className="settings-dialog__mcp-cards">
        {loading && items.length === 0 ? (
          <li className="settings-dialog__empty-card">正在加载…</li>
        ) : null}
        {!loading && items.length === 0 ? (
          <li className="settings-dialog__empty-card">暂无已归档项目</li>
        ) : null}
        {items.map((project) => (
          <li key={project.id} className="settings-dialog__mcp-card">
            <div className="settings-dialog__mcp-card-header">
              <div className="settings-dialog__mcp-card-trigger">
                <span className="settings-dialog__mcp-card-trigger-main">
                  <span className="settings-dialog__mcp-card-title">
                    <ProjectIcon project={project} />
                    <span className="truncate">{project.name}</span>
                  </span>
                  <span className="settings-dialog__mcp-card-summary">
                    {project.sessionCount} 个会话 · {project.fileCount} 份资料
                  </span>
                </span>
              </div>
              <div className="settings-dialog__mcp-card-actions">
                <button
                  type="button"
                  className="settings-dialog__outline-btn settings-dialog__outline-btn--sm"
                  onClick={() => onOpenProject?.(project)}
                >
                  打开
                </button>
                <button
                  type="button"
                  className="settings-dialog__outline-btn settings-dialog__outline-btn--sm"
                  disabled={restoringId === project.id}
                  onClick={() => void handleRestore(project)}
                >
                  <ArchiveRestore size={14} aria-hidden="true" />
                  恢复
                </button>
                <button
                  type="button"
                  className="settings-dialog__icon-btn settings-dialog__icon-btn--danger"
                  aria-label={`删除 ${project.name}`}
                  onClick={() => setDeletingProject(project)}
                >
                  <Trash2 size={16} />
                </button>
              </div>
            </div>
          </li>
        ))}
      </ul>
      {nextBefore ? (
        <button
          type="button"
          className="settings-dialog__outline-btn settings-dialog__outline-btn--sm"
          disabled={loading}
          onClick={() => void load(nextBefore)}
        >
          加载更多
        </button>
      ) : null}
      {deletingProject ? (
        <DeleteProjectDialog
          project={deletingProject}
          userId={authUser.id}
          open
          onOpenChange={(open) => {
            if (!open) setDeletingProject(undefined);
          }}
          onDeleted={() => {
            const deletedId = deletingProject.id;
            setItems((current) => current.filter((item) => item.id !== deletedId));
            setDeletingProject(undefined);
            onProjectsChanged?.();
          }}
        />
      ) : null}
    </div>
  );
}
