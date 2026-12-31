import '@infinite-canvas/workbench/styles/app.css';
import { useEffect, useMemo } from 'react';
import {
  createBrowserRouter,
  Navigate,
  Outlet,
  RouterProvider,
  useMatch,
} from 'react-router-dom';
import { AgentPanel } from '@infinite-canvas/workbench/components/agent/agent-panel';
import { AgentPanelSlotProvider } from '@infinite-canvas/workbench/components/agent/agent-panel-slot';
import { CanvasMcpBridge } from '@infinite-canvas/workbench/components/agent/canvas-mcp-bridge';
import { AppProviders } from '@infinite-canvas/workbench/components/layout/app-providers';
import CanvasPage from '@infinite-canvas/workbench/pages/canvas';
import CanvasProjectPage from '@infinite-canvas/workbench/pages/canvas/project';
import { useCanvasMcpStore } from '@infinite-canvas/workbench/stores/use-canvas-mcp-store';
import { useThemeStore } from '@infinite-canvas/workbench/stores/use-theme-store';
import { useDocumentTheme } from '../../theme';
import { EmbeddedAgentChat } from '../agent/components/embedded-agent-chat';
import type { CanvasStudioAppProps } from './canvas-studio-shell';

function EmbeddedCanvasLayout({
  onEditorActiveChange,
}: {
  onEditorActiveChange?: (active: boolean) => void;
}) {
  const isEditor = Boolean(useMatch('/canvas/:id'));
  const docTheme = useDocumentTheme();

  useEffect(() => {
    useThemeStore.getState().setTheme(docTheme);
  }, [docTheme]);

  useEffect(() => {
    onEditorActiveChange?.(isEditor);
    return () => {
      onEditorActiveChange?.(false);
    };
  }, [isEditor, onEditorActiveChange]);

  return (
    <div className="relative flex h-full min-h-0 w-full flex-1 overflow-hidden bg-surface text-text-primary">
      <div className="h-full min-h-0 min-w-0 flex-1 overflow-hidden">
        <Outlet />
      </div>
      <CanvasMcpBridge />
      <AgentPanel />
    </div>
  );
}

export default function CanvasStudioApp({ onEditorActiveChange }: CanvasStudioAppProps) {
  useEffect(() => {
    useCanvasMcpStore.getState().connect();
  }, []);

  const router = useMemo(
    () =>
      createBrowserRouter(
        [
          {
            element: <EmbeddedCanvasLayout onEditorActiveChange={onEditorActiveChange} />,
            children: [
              { path: '/', element: <CanvasPage /> },
              { path: '/canvas', element: <Navigate to="/" replace /> },
              { path: '/canvas/:id', element: <CanvasProjectPage /> },
              { path: '*', element: <Navigate to="/" replace /> },
            ],
          },
        ],
        { basename: '/canvas' },
      ),
    [onEditorActiveChange],
  );

  return (
    <AgentPanelSlotProvider value={EmbeddedAgentChat}>
      <AppProviders>
        <RouterProvider router={router} />
      </AppProviders>
    </AgentPanelSlotProvider>
  );
}
