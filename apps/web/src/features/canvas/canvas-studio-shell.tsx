import { useEffect, useState, type ComponentType } from 'react';
import { startLocal } from '@infinite-canvas/workbench/startup/local';

export type CanvasStudioAppProps = {
  onEditorActiveChange?: (active: boolean) => void;
};

type CanvasStudioAppComponent = ComponentType<CanvasStudioAppProps>;

// StrictMode 双挂载安全：startLocal() 只允许执行一次，且必须在任何 workbench UI/store 模块加载之前完成。
let bootPromise: Promise<CanvasStudioAppComponent> | null = null;

function bootCanvasStudio(): Promise<CanvasStudioAppComponent> {
  if (!bootPromise) {
    bootPromise = startLocal()
      .then(() => import('./canvas-studio-app'))
      .then((mod) => mod.default)
      .catch((err) => {
        bootPromise = null;
        throw err;
      });
  }
  return bootPromise;
}

export default function CanvasStudioShell({ onEditorActiveChange }: CanvasStudioAppProps) {
  const [StudioApp, setStudioApp] = useState<CanvasStudioAppComponent | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void bootCanvasStudio()
      .then((Component) => {
        if (!active) return;
        setStudioApp(() => Component);
      })
      .catch((err) => {
        if (!active) return;
        console.error('[canvas-studio] startup failed', err);
        setError(err instanceof Error ? err.message : '无法连接创意画布服务');
      });
    return () => {
      active = false;
    };
  }, []);

  if (error) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-text-primary">
        <p className="text-base font-medium">创意画布启动失败</p>
        <p className="text-sm text-text-muted">{error}</p>
        <button
          type="button"
          className="rounded-control border border-border px-3 py-1.5 text-sm text-text-primary transition-colors hover:bg-surface-hover"
          onClick={() => window.location.reload()}
        >
          重试
        </button>
      </div>
    );
  }

  if (!StudioApp) {
    return (
      <div className="flex h-full min-h-0 flex-1 items-center justify-center text-sm text-text-muted">
        <span>正在加载创意画布…</span>
      </div>
    );
  }

  return <StudioApp onEditorActiveChange={onEditorActiveChange} />;
}
