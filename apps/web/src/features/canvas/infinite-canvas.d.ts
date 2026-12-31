declare module '@infinite-canvas/workbench/styles/app.css';

declare module '@infinite-canvas/workbench/components/layout/app-providers' {
  import type { ReactNode } from 'react';
  export function AppProviders(props: { children: ReactNode }): JSX.Element;
}

declare module '@infinite-canvas/workbench/components/plugins/plugin-contributions' {
  export function PluginPageView(): JSX.Element;
}

declare module '@infinite-canvas/workbench/components/agent/agent-panel-slot' {
  import type { ComponentType, ReactNode } from 'react';
  export type AgentPanelSlotProps = {
    projectId: string;
    clientId: string;
    onClose: () => void;
  };
  export function AgentPanelSlotProvider(props: {
    value: ComponentType<AgentPanelSlotProps> | null;
    children: ReactNode;
  }): JSX.Element;
  export function useAgentPanelSlot(): ComponentType<AgentPanelSlotProps> | null;
}

declare module '@infinite-canvas/workbench/constant/navigation-tools' {
  import type { ComponentType, Context } from 'react';
  export type NavigationTool = {
    slug: string;
    label: string;
    icon: ComponentType<{ className?: string }>;
  };
  export const NavigationContext: Context<readonly NavigationTool[]>;
}

declare module '@infinite-canvas/workbench/layouts/user-layout' {
  import type { ReactNode } from 'react';
  export default function UserLayout(props: { children: ReactNode }): JSX.Element;
}

declare module '@infinite-canvas/workbench/pages/assets' {
  export default function AssetsPage(): JSX.Element;
}

declare module '@infinite-canvas/workbench/pages/canvas' {
  export default function CanvasPage(): JSX.Element;
}

declare module '@infinite-canvas/workbench/pages/canvas/project' {
  export default function CanvasProjectPage(): JSX.Element;
}

declare module '@infinite-canvas/workbench/pages/create' {
  export default function CreatePage(): JSX.Element;
}

declare module '@infinite-canvas/workbench/pages/create/history' {
  export default function CreateHistoryPage(): JSX.Element;
}

declare module '@infinite-canvas/workbench/pages/home' {
  export default function HomePage(): JSX.Element;
}

declare module '@infinite-canvas/workbench/pages/not-found' {
  export default function NotFound(): JSX.Element;
}

declare module '@infinite-canvas/workbench/pages/prompts' {
  export default function PromptsPage(): JSX.Element;
}

declare module '@infinite-canvas/workbench/startup/local' {
  export function startLocal(): Promise<void>;
}

declare module '@infinite-canvas/workbench/stores/use-canvas-mcp-store' {
  export const canvasMcpClientId: string;
  export const useCanvasMcpStore: {
    getState(): {
      enabled: boolean;
      connected: boolean;
      error: string;
      connect(): void;
      disconnect(): void;
    };
  };
}

declare module '@infinite-canvas/workbench/components/agent/agent-panel' {
  export function AgentPanel(): JSX.Element;
}

declare module '@infinite-canvas/workbench/components/agent/canvas-mcp-bridge' {
  export function CanvasMcpBridge(): JSX.Element | null;
}

declare module '@infinite-canvas/workbench/stores/use-theme-store' {
  export const useThemeStore: {
    getState(): {
      theme: 'light' | 'dark';
      setTheme(theme: 'light' | 'dark'): void;
    };
  };
}
