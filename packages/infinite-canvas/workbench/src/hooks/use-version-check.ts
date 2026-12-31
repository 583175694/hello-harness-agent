import { useCallback, useMemo, useState } from "react";
import { APP_VERSION } from "@workbench/constant/env";
import type { ReleaseInfo } from "@workbench/lib/release";

function readLocalReleases(): ReleaseInfo[] {
    return __APP_RELEASES__ || [];
}

/**
 * 外部 GitHub 版本检查已移除，仅保留本地版本信息。
 */
export function useVersionCheck() {
    const currentVersion = APP_VERSION;
    const releases = useMemo(readLocalReleases, []);
    const [open, setOpen] = useState(false);

    const checkUpdate = useCallback(async () => false, []);
    const openModal = useCallback(() => setOpen(true), []);

    return {
        currentVersion,
        latestVersion: currentVersion,
        hasNewVersion: false,
        checking: false,
        releases,
        open,
        setOpen,
        openModal,
        checkUpdate,
    };
}
