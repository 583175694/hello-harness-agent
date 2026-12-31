import "./random-uuid";
import { initializePlugins } from "../services/plugins/runtime";
import { createHttpStorage } from "../services/storage/http";
import { initializeStorage } from "../services/storage/runtime";
import { initializeChannels } from "../services/channels/runtime";
import { createHttpChannels } from "../services/channels/http";
import { initializeModels } from "../services/api/models/runtime";
import { initializeNetwork } from "../services/network/runtime";
import { initializeWorkspaceConfig } from "../services/workspace-config/runtime";
import { initializeStorageInspection } from "../services/storage-inspection/runtime";
import { createHttpStorageInspection } from "../services/storage-inspection/http";
import { DEFAULT_PLUGIN_REGISTRY, PluginError } from "@infinite-canvas/shared/plugins";

/**
 * 嵌入 pipishrimp 宿主时使用的启动入口：
 * - 不挂载 /api/network 外部代理
 * - 不请求 GitHub 插件市场或远端更新
 * - 不读取/保存独立的 WebDAV 或对象存储凭据
 * - 媒体模型渠道由后端 .env 统一托管（只读）
 */
export async function startLocal() {
    const response = await fetch("/api/storage/projects");
    if (!response.ok) throw new Error("WORKSPACE_UNAVAILABLE");
    initializeStorage(createHttpStorage());
    initializeStorageInspection(createHttpStorageInspection());
    initializeWorkspaceConfig({
        load: async () => null,
        save: async () => undefined,
        update: async () => false,
    });
    initializeNetwork({
        kind: "server",
        url: (url) => url,
    });
    initializeChannels(createHttpChannels());
    const { loadChannelConfig } = await import("../stores/use-config-store");
    await loadChannelConfig();
    const { createHttpModels } = await import("../services/api/models/http");
    initializeModels(createHttpModels());
    initializePlugins({
        list: async () => [],
        config: async () => ({ registry: DEFAULT_PLUGIN_REGISTRY, skipThirdPartyPlugins: true }),
        index: async () => ({ version: 1, plugins: [] }),
        configure: async () => undefined,
        install: async () => { throw new PluginError("PLUGIN_OPERATION_FAILED"); },
        inspectPackage: async () => { throw new PluginError("PLUGIN_OPERATION_FAILED"); },
        installPackage: async () => { throw new PluginError("PLUGIN_OPERATION_FAILED"); },
        remove: async () => undefined,
        enable: async () => undefined,
        source: async () => { throw new PluginError("PLUGIN_NOT_FOUND"); },
        asset: async () => { throw new PluginError("PLUGIN_NOT_FOUND"); },
    });
}
