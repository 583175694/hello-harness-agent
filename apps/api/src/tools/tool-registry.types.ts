import type { ToolPhase } from '../agent-runtime/tool-turn-budget';
import type { RunCanvasContext } from '../canvas/canvas-tools.service';
import type { RunMcpSnapshot } from '../mcp/mcp.types';
import type { DeferredToolSearchIndex } from './tool-exposure/deferred-tool-search-index';

export type ToolRegistryContext = {
  userId: string;
  mcpSnapshot?: RunMcpSnapshot;
  canvasContext?: RunCanvasContext;
  toolPhase?: ToolPhase;
  activatedTools?: ReadonlySet<string>;
  /** 原生 Responses tool_search_output 路径下，新加载工具已随消息末尾下发，不再追加进顶层 tools[]。 */
  omitActivatedFromDefinitions?: boolean;
  deferredSearchIndex?: DeferredToolSearchIndex | null;
};
