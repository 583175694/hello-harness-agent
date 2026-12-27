import type { ToolStreamEvent } from './api/client';
import type { FileRef, ArtifactRef, ArtifactSeriesRef } from '@harness/agent-protocol';
import type { AgentUiState, WorkbenchState } from './features/agent/model/types';

/** 合并会话级交付物，避免 Run 快照/工具流覆盖后「文件」Tab 消失。 */
export function mergeWorkbenchDeliverables(
  workbench: WorkbenchState,
  previous?: WorkbenchState,
  options?: { artifactSeries?: ArtifactSeriesRef[] },
): WorkbenchState {
  const seriesSnapshot = options?.artifactSeries?.length
    ? options.artifactSeries
    : workbench.artifactSeries?.length
      ? workbench.artifactSeries
      : previous?.artifactSeries;
  // A tool can deliver a new current version before the session refresh arrives.
  // Only advance a known series, never regress it on an older snapshot.
  const candidates = [...(previous?.artifacts ?? []), ...(workbench.artifacts ?? [])];
  const artifactSeries = seriesSnapshot?.map((series) => {
    let latest: ArtifactRef | undefined;
    const known = Math.max(0, ...series.versions.map((v) => v.versionNumber ?? 0));
    for (const file of candidates) {
      if (file.seriesId !== series.seriesId || !file.isCurrent || file.status !== 'ready') continue;
      if ((file.versionNumber ?? 0) > (latest?.versionNumber ?? known)) latest = file;
    }
    if (!latest) return series;
    return {
      ...series,
      currentArtifactId: latest.artifactId,
      versions: [...series.versions.map((v) => ({ ...v, isCurrent: false })), latest],
    };
  });
  const byId = new Map<string, ArtifactRef>();
  for (const artifact of [
    ...candidates,
    ...(artifactSeries?.flatMap((series) => series.versions) ?? []),
  ]) {
    byId.set(artifact.artifactId, artifact);
  }
  const artifacts = [...byId.values()];
  return {
    ...workbench,
    ...(artifactSeries?.length ? { artifactSeries } : {}),
    ...(artifacts.length ? { artifacts } : {}),
  };
}

/** 工具流事件是否应展开 Workbench（用户对本 run 点过收起则不再自动展开）。 */
export function resolveWorkbenchOpenOnToolEvent(
  existingOpen: boolean | undefined,
  event: ToolStreamEvent,
  options: { suppressed: boolean; hasNewResource: boolean },
): boolean {
  if (options.suppressed) return existingOpen === true;
  if (existingOpen === true) return true;
  if (event.type === 'tool.started' || event.type === 'tool.failed') return true;
  if (options.hasNewResource) return true;
  return false;
}

// 基于历史版本修改时，服务端会自动把基础 Artifact 追加到用户消息。
// 乐观消息同步派生同一文件卡片，避免等待 Run 快照刷新后才出现。
export function optimisticRevisionAttachments(
  explicitAttachments: FileRef[],
  revisionContext: AgentUiState['revisionContext'],
  workbench?: WorkbenchState,
): FileRef[] {
  if (!revisionContext) return explicitAttachments;
  const baseArtifact = workbench?.artifactSeries
    ?.flatMap((series) => series.versions)
    .find((artifact) => artifact.artifactId === revisionContext.baseArtifactId);
  if (!baseArtifact || explicitAttachments.some((item) => item.fileId === baseArtifact.fileId))
    return explicitAttachments;
  return [
    ...explicitAttachments,
    {
      fileId: baseArtifact.fileId,
      fileName: baseArtifact.fileName,
      mediaType: baseArtifact.mediaType,
      size: baseArtifact.size,
      status: 'ready',
      fileKind: baseArtifact.fileKind,
      origin: 'agent_generated',
      artifactId: baseArtifact.artifactId,
      ...(baseArtifact.lineCount === undefined ? {} : { lineCount: baseArtifact.lineCount }),
      ...(baseArtifact.characterCount === undefined
        ? {}
        : { characterCount: baseArtifact.characterCount }),
    },
  ];
}
