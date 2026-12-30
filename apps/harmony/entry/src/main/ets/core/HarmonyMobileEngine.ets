import { richParts } from './RichMessage';
import { PreviewLocalPreferences } from '../preview/PreviewLocalPreferences';
import { PreviewSessionState } from '../preview/PreviewFixtureLoader';
import { ComposerAttachmentRow, parseComposer } from '../preview/PreviewModels';
import { HarnessAgentHttp } from './HarnessAgentHttp';
import { HarmonyCoreSessionMapper } from './HarmonyCoreSessionMapper';
import { HarmonyRunLiveReducer } from './HarmonyRunLiveReducer';
import { HarmonyWorkbenchProjector } from './HarmonyWorkbenchProjector';
import { HarmonyWorkbenchArtifactProjector } from './HarmonyWorkbenchArtifactProjector';
import {
  HarmonyWorkbenchFocusProjector,
  WorkbenchFocusTargetRow,
} from './HarmonyWorkbenchFocusProjector';
import { ArtifactSeriesRow } from './HarmonyCoreTypes';
import { ArtifactCardRow, ChatLine, WorkbenchDeliverableFileRow } from '../preview/PreviewModels';
import {
  CreateRunResponseRow,
  FileRefRow,
  LiveRunStateRow,
  PendingUserInputRow,
  PublicAgentConfigRow,
  RunDetailRow,
  RunSnapshotRow,
  SessionDetailRow,
  SessionSummaryRow,
  PersistedMessageRow,
  SubmitPendingInputRow,
} from './HarmonyCoreTypes';

/** 对齐 packages/mobile-core SessionEngineController（鸿蒙薄 HTTP 子集）。 */
const MAX_IMAGE_ATTACHMENTS: number = 9;
const MAX_FILE_ATTACHMENTS: number = 4;

interface DraftUpload {
  name: string;
  mediaType: string;
  bytes?: ArrayBuffer;
  remote?: string;
  busy: boolean;
}

export class HarmonyMobileEngine {
  private uploads: Map<string, DraftUpload> = new Map();
  private background: boolean = false;
  private streamGeneration: number = 0;
  private reconnectTimer: number = -1;
  private retryIndex: number = 0;
  private summaries: SessionSummaryRow[] = [];
  private sessionListBefore: string | undefined = undefined;
  private sessionListHasMore: boolean = false;
  private loadingOlderSessionSummaries: boolean = false;
  private selectedSessionId: string | undefined = undefined;
  private pendingSessions: Set<string> = new Set();
  private liveRun: LiveRunStateRow | undefined = undefined;
  private observingRunId: string | undefined = undefined;
  private sseBusy: boolean = false;
  private publicConfig: PublicAgentConfigRow | undefined = undefined;
  private reducer: HarmonyRunLiveReducer = new HarmonyRunLiveReducer();
  private workbenchRunId: string | undefined = undefined;
  private sessionMessages: Map<string, import('./HarmonyCoreTypes').PersistedMessageRow[]> = new Map();
  private sessionArtifactSeries: Map<string, ArtifactSeriesRow[]> = new Map();
  private sessionFollowUps: Map<string, import('../preview/PreviewModels').FollowUpRow[]> = new Map();
  private paginationBefore: Map<string, string | undefined> = new Map();
  private loadingOlderSessions: Set<string> = new Set();
  private draftGeneration: number = 0;
  private composerSkills: string[] = [];
  private composerRevisionContext: Record<string, string> | undefined = undefined;
  private composerRevisionSeed: string | undefined = undefined;
  private composerAttachmentIds: string[] = [];
  private composerAttachmentNames: string[] = [];
  private composerAttachmentMediaTypes: string[] = [];
  private skillPickerNames: string[] = [];
  private cancelRunStream: (() => void) | undefined = undefined;
  private emitTimer: number = -1;
  private workbenchChrome: {
    open: boolean;
    followMode: string;
    focusedToolCallId?: string;
    focusHint?: string;
  } = { open: false, followMode: 'auto' };
  private lastProblemTitle: string = '';
  private lastProblemDetail: string = '';
  snapshot: PreviewSessionState = HarmonyCoreSessionMapper.emptyLanding();
  onSnapshot: (state: PreviewSessionState) => void = () => {};

  private disposed: boolean = false;

  private checkingIdentity: boolean = false;
  private readonly unauthorized = (): void => { void this.validateIdentity(); };

  constructor() {
    HarnessAgentHttp.onUnauthorized = this.unauthorized;
  }

  async validateIdentity(): Promise<boolean> {
    if (this.disposed || this.checkingIdentity || !PreviewLocalPreferences.isLoggedIn) return false;
    this.checkingIdentity = true;
    const generation = PreviewLocalPreferences.authGeneration;
    try {
      const result = await HarnessAgentHttp.getJson<{ user: Record<string, string> }>('/api/auth/me');
      if (this.disposed || generation !== PreviewLocalPreferences.authGeneration) return false;
      if (result.user?.id && result.user.status === 'active') {
        PreviewLocalPreferences.authProfile = {
          displayName: result.user.displayName || result.user.phone || '',
          phone: result.user.phone ?? PreviewLocalPreferences.authProfile?.phone ?? '',
        };
        return true;
      }
      if (!result.user?.id) return false;
    } catch (error) {
      if (this.disposed || generation !== PreviewLocalPreferences.authGeneration ||
          !HarnessAgentHttp.isAuthRequiredFromError(error)) return false;
    } finally {
      this.checkingIdentity = false;
    }
    PreviewLocalPreferences.expire();
    this.disconnect();
    this.resetDraft();
    this.liveRun = undefined;
    this.selectedSessionId = undefined;
    this.summaries = [];
    this.pendingSessions.clear();
    this.sessionMessages.clear();
    this.sessionFollowUps.clear();
    this.sessionArtifactSeries.clear();
    this.snapshot = HarmonyCoreSessionMapper.emptyLanding();
    this.lastProblemTitle = '登录已过期';
    this.lastProblemDetail = '请重新登录';
    this.emit(false);
    this.dispose();
    return false;
  }

  dispose(): void {
    if (HarnessAgentHttp.onUnauthorized === this.unauthorized) HarnessAgentHttp.onUnauthorized = undefined;
    this.disposed = true;
    this.resetDraft();
    this.onSnapshot = () => {};
    this.onAppBackground();
  }

  private clearLastProblem(): void {
    this.lastProblemTitle = '';
    this.lastProblemDetail = '';
  }

  private captureLastProblem(error: Object): void {
    const parsed = HarnessAgentHttp.problemFromThrownError(error);
    this.lastProblemTitle = parsed.title;
    this.lastProblemDetail = parsed.detail;
  }

  /** E9：401 mid-run — 停止 SSE，保留会话 UI，提示重新登录。 */
  private abortRunObserversForAuth(): void {
    this.disconnect();
    this.pendingSessions.clear();
    if (this.liveRun !== undefined) {
      this.liveRun = { ...this.liveRun, deliveryStatus: 'failed' };
    }
    this.emit(false);
  }

  private handleHttpFailure(error: Object, rethrow: boolean = false): void {
    this.captureLastProblem(error);
    if (HarnessAgentHttp.isAuthRequiredFromError(error)) {
      this.abortRunObserversForAuth();
    } else {
      this.emit(false);
    }
    if (rethrow) {
      throw error as Error;
    }
  }

  private applyWorkbenchUiHints(state: PreviewSessionState): PreviewSessionState {
    return {
      ...state,
      problemTitle: this.lastProblemTitle,
      problemDetail: this.lastProblemDetail,
      uiHints: {
        ...state.uiHints,
        workbenchOpen: this.workbenchChrome.open,
        workbenchFocusedToolCallId: this.workbenchChrome.focusedToolCallId,
        workbenchFocusHint: this.workbenchChrome.focusHint,
      },
    };
  }

  /** 对齐 mobile-core 33ms live UI 合并：token 级 SSE 更新不得逐帧刷新整棵树。 */
  private emitCoalesced(loading: boolean = false): void {
    if (loading) {
      this.emit(loading);
      return;
    }
    if (this.emitTimer >= 0) {
      return;
    }
    this.emitTimer = setTimeout((): void => {
      this.emitTimer = -1;
      this.emit(false);
    }, 33);
  }

  private flushCoalescedEmit(): void {
    if (this.emitTimer < 0) {
      return;
    }
    clearTimeout(this.emitTimer);
    this.emitTimer = -1;
    this.emit(false);
  }

  private emit(loading: boolean = false): void {
    this.snapshot = this.applyWorkbenchUiHints(
      HarmonyCoreSessionMapper.mergeLive(
        this.snapshot,
        this.liveRun,
        this.summaries,
        this.selectedSessionId,
        this.pendingSessions,
        loading,
      ),
    );
    this.publishSnapshot();
  }

  private resetWorkbenchChrome(): void {
    this.workbenchChrome = { open: false, followMode: 'auto' };
  }

  async refreshReadiness(): Promise<void> {
    const ready = await HarnessAgentHttp.getReadyz();
    if (ready) {
      this.clearLastProblem();
    }
    this.snapshot = {
      ...this.snapshot,
      chrome: {
        ...this.snapshot.chrome,
        connectionState: ready ? 'live' : 'offline',
        serviceState: ready ? 'ready' : 'unavailable',
      },
    };
    this.emit(false);
  }

  async refreshSkillPicker(): Promise<void> {
    const response = await HarnessAgentHttp.getJson<{ skills: { name: string }[] }>('/api/skills');
    this.skillPickerNames = response.skills.map((s) => s.name.trim()).filter((n) => n.length > 0);
  }

  getComposerModelOptions(): { id: string; label: string; reasoningOptions: string[] }[] {
    if (!this.publicConfig) {
      return [];
    }
    return this.publicConfig.models.map((raw) => {
      const id = `${raw['id'] ?? ''}`;
      const label = `${raw['label'] ?? id}`;
      const reasoning = raw['reasoning'] as Record<string, Object> | undefined;
      const supported = reasoning !== undefined && `${reasoning['supported']}` === 'true';
      const levelsRaw = reasoning !== undefined ? reasoning['levels'] as string[] | undefined : undefined;
      const levels =
        supported && levelsRaw !== undefined && levelsRaw.length > 0 ?
          levelsRaw.map((l) => `${l}`) :
          [`${reasoning !== undefined ? reasoning['default'] ?? 'off' : 'off'}`];
      return { id, label, reasoningOptions: levels };
    }).filter((m) => m.id.length > 0);
  }

  getSkillPickerNames(): string[] {
    return this.skillPickerNames.slice();
  }

  async refreshPublicConfig(): Promise<void> {
    const config = await HarnessAgentHttp.getJson<PublicAgentConfigRow>('/api/agent/config/public');
    this.publicConfig = config;
  }

  async refreshSessionList(): Promise<void> {
    if (this.disposed || !PreviewLocalPreferences.isLoggedIn) return;
    const response = await HarnessAgentHttp.getJson<{
      sessions: SessionSummaryRow[];
      pagination?: { limit: number; hasMore: boolean; nextBefore?: string };
    }>('/api/agent/sessions?limit=100');
    const firstPage = response.sessions ?? [];
    const byId = new Map<string, SessionSummaryRow>();
    firstPage.forEach((row) => byId.set(row.id, row));
    this.summaries.forEach((row) => {
      if (!byId.has(row.id)) {
        byId.set(row.id, row);
      }
    });
    this.summaries = Array.from(byId.values());
    this.sessionListBefore = response.pagination?.nextBefore;
    this.sessionListHasMore = response.pagination?.hasMore === true;
    this.snapshot = {
      ...this.snapshot,
      canLoadOlderSessionSummaries: this.sessionListHasMore,
      loadingOlderSessionSummaries: false,
      sessionDrawer: {
        ...this.snapshot.sessionDrawer,
        sessions: HarmonyCoreSessionMapper.drawerRows(this.summaries, this.selectedSessionId, this.pendingSessions),
      },
    };
    this.emit(false);
  }

  async loadOlderSessionSummaries(): Promise<void> {
    if (!this.sessionListHasMore || this.sessionListBefore === undefined ||
      this.sessionListBefore.length === 0 || this.loadingOlderSessionSummaries) {
      return;
    }
    this.loadingOlderSessionSummaries = true;
    this.snapshot = { ...this.snapshot, loadingOlderSessionSummaries: true };
    this.publishSnapshot();
    try {
      const response = await HarnessAgentHttp.getJson<{
        sessions: SessionSummaryRow[];
        pagination?: { limit: number; hasMore: boolean; nextBefore?: string };
      }>(`/api/agent/sessions?limit=100&before=${encodeURIComponent(this.sessionListBefore)}`);
      const byId = new Map<string, SessionSummaryRow>();
      this.summaries.forEach((row) => byId.set(row.id, row));
      (response.sessions ?? []).forEach((row) => byId.set(row.id, row));
      this.summaries = Array.from(byId.values());
      this.sessionListBefore = response.pagination?.nextBefore;
      this.sessionListHasMore = response.pagination?.hasMore === true;
      this.snapshot = {
        ...this.snapshot,
        canLoadOlderSessionSummaries: this.sessionListHasMore,
        loadingOlderSessionSummaries: false,
        sessionDrawer: {
          ...this.snapshot.sessionDrawer,
          sessions: HarmonyCoreSessionMapper.drawerRows(this.summaries, this.selectedSessionId, this.pendingSessions),
        },
      };
    } finally {
      this.loadingOlderSessionSummaries = false;
      this.emit(false);
    }
  }

  private deleteDraftFile(id: string): void {
    if (!this.disposed && PreviewLocalPreferences.isLoggedIn && !this.submittingFiles.has(id)) {
      void HarnessAgentHttp.delete(`/api/agent/files/${id}`).catch(() => {});
    }
  }

  private submittingFiles: Set<string> = new Set<string>();

  private resetDraft(): void {
    this.composerAttachmentIds.forEach((id) => this.deleteDraftFile(id));
    this.uploads.forEach((item) => { if (item.remote) this.deleteDraftFile(item.remote); });
    this.draftGeneration++;
    this.uploads.clear();
    this.composerSkills = [];
    this.composerRevisionContext = undefined;
    this.composerRevisionSeed = undefined;
    this.composerAttachmentIds = [];
    this.composerAttachmentNames = [];
    this.composerAttachmentMediaTypes = [];
    this.snapshot.composer = {
      ...this.snapshot.composer,
      selectedSkills: [],
      attachmentItems: [],
      attachmentNames: [],
      revisionDraftSeed: undefined,
    };
  }

  async selectSession(sessionId: string): Promise<void> {
    if (this.selectedSessionId !== sessionId) {
      this.resetWorkbenchChrome();
      this.resetDraft();
    }
    this.selectedSessionId = sessionId;
    // Only the observed run can be resumed from the in-memory cache.
    if (this.liveRun?.sessionId !== sessionId) this.pendingSessions.delete(sessionId);
    if (this.pendingSessions.has(sessionId)) {
      this.refreshSnapshotShellFromSessionCache(sessionId);
      this.emit(false);
      return;
    }
    await this.loadSessionDetail(sessionId, false);
  }

  async loadSessionDetail(sessionId: string, force: boolean): Promise<void> {
    if (this.pendingSessions.has(sessionId) && !force) {
      if (this.selectedSessionId === sessionId) {
        this.refreshSnapshotShellFromSessionCache(sessionId);
        this.emit(false);
      }
      return;
    }
    this.emit(true);
    const response = await HarnessAgentHttp.getJson<{ session: SessionDetailRow }>(
      `/api/agent/sessions/${sessionId}?limit=100`,
    );
    const detail = response.session;
    if (this.pendingSessions.has(sessionId)) {
      return;
    }
    if (detail.activeRun) {
      this.pendingSessions.add(sessionId);
    } else {
      this.pendingSessions.delete(sessionId);
    }
    this.sessionMessages.set(sessionId, detail.messages);
    this.sessionArtifactSeries.set(sessionId, detail.artifactSeries ?? []);
    this.sessionFollowUps.set(sessionId, HarmonyMobileEngine.followUpsFromDetail(detail));
    this.paginationBefore.set(sessionId, detail.pagination?.nextBefore);
    const canLoadOlder = HarmonyMobileEngine.canLoadOlderFromPagination(detail);
    const isCurrentSelection = this.selectedSessionId === sessionId;
    if (!isCurrentSelection) {
      // E1：晚到 detail 不写当前 UI。E6：仅当当前 Session 无进行中 Run 时为后台 Session 挂 SSE。
      if (detail.activeRun) {
        const selectedId = this.selectedSessionId;
        const selectedHasLiveRun =
          selectedId !== undefined &&
          this.liveRun !== undefined &&
          this.liveRun.sessionId === selectedId &&
          !HarmonyRunLiveReducer.isTerminal(this.liveRun.deliveryStatus);
        if (!selectedHasLiveRun) {
          const live = this.reducer.fromActiveRun(detail, detail.activeRun);
          this.attachRunObserver(live);
        }
      }
      this.emit(false);
      return;
    }
    let lines = HarmonyMobileEngine.linesFromMessages(detail.messages, detail.artifactSeries);
    lines = this.mergeConversationWithLiveRun(sessionId, lines);
    const followUps = HarmonyMobileEngine.followUpsFromDetail(detail);
    const composer = parseComposer(undefined);
    composer.followUps = followUps;
    if (this.selectedSessionId === sessionId) {
      composer.attachmentNames = this.composerAttachmentNames.slice();
      composer.attachmentItems = this.composerAttachmentIds.map((fileId, index) => ({
        fileId,
        fileName: this.composerAttachmentNames[index] ?? fileId,
        mediaType: this.composerAttachmentMediaTypes[index] ?? 'application/octet-stream',
      }));
      composer.selectedSkills = this.composerSkills.slice();
    }
    const series = detail.artifactSeries ?? [];
    const workbench =
      series.length > 0
        ? HarmonyWorkbenchArtifactProjector.applySeries(
          this.snapshot.workbench ?? HarmonyWorkbenchArtifactProjector.placeholderFromSeries(series),
          series,
        )
        : this.snapshot.workbench;
    this.snapshot = {
      ...HarmonyCoreSessionMapper.emptyLanding(),
      fileName: detail.id,
      title: detail.title,
      isLanding: detail.messages.length === 0,
      lines,
      composer,
      workbench,
      canLoadOlderMessages: canLoadOlder,
      loadingOlderMessages: false,
      canLoadOlderSessionSummaries: this.sessionListHasMore,
      loadingOlderSessionSummaries: this.loadingOlderSessionSummaries,
      sessionDrawer: {
        draftTitle: '新对话',
        searchPlaceholder: '搜索会话',
        sessions: HarmonyCoreSessionMapper.drawerRows(this.summaries, sessionId, this.pendingSessions),
      },
    };
    this.emit(false);
    if (detail.activeRun) {
      const live = this.reducer.fromActiveRun(detail, detail.activeRun);
      this.attachRunObserver(live);
    } else {
      const runId = HarmonyMobileEngine.latestAssistantRunId(detail);
      if (runId !== undefined) {
        void this.hydrateRunDetail(sessionId, runId);
      }
    }
  }

  async loadOlderMessages(sessionId: string): Promise<void> {
    const before = this.paginationBefore.get(sessionId);
    if (before === undefined || before.length === 0 || this.loadingOlderSessions.has(sessionId)) {
      return;
    }
    this.loadingOlderSessions.add(sessionId);
    if (this.selectedSessionId === sessionId) {
      this.snapshot = { ...this.snapshot, loadingOlderMessages: true };
      this.publishSnapshot();
    }
    try {
      const response = await HarnessAgentHttp.getJson<{ session: SessionDetailRow }>(
        `/api/agent/sessions/${sessionId}?limit=100&before=${encodeURIComponent(before)}`,
      );
      const detail = response.session;
      this.paginationBefore.set(sessionId, detail.pagination?.nextBefore);
      const merged = HarmonyMobileEngine.mergeMessagePages(
        this.sessionMessages.get(sessionId) ?? [],
        detail.messages,
      );
      this.sessionMessages.set(sessionId, merged);
      if (this.selectedSessionId === sessionId) {
        this.snapshot = {
          ...this.snapshot,
          lines: HarmonyMobileEngine.linesFromMessages(merged, this.sessionArtifactSeries.get(sessionId)),
          canLoadOlderMessages: HarmonyMobileEngine.canLoadOlderFromPagination(detail),
          loadingOlderMessages: false,
        };
        this.emit(false);
      }
    } finally {
      this.loadingOlderSessions.delete(sessionId);
      if (this.selectedSessionId === sessionId && this.snapshot.loadingOlderMessages === true) {
        this.snapshot = { ...this.snapshot, loadingOlderMessages: false };
        this.publishSnapshot();
      }
    }
  }

  async beginNewConversation(): Promise<void> {
    this.disconnect();
    this.selectedSessionId = undefined;
    this.liveRun = undefined;
    this.workbenchRunId = undefined;
    this.resetDraft();
    this.resetWorkbenchChrome();
    this.snapshot = HarmonyCoreSessionMapper.emptyLanding();
    this.snapshot.sessionDrawer.sessions =
      HarmonyCoreSessionMapper.drawerRows(this.summaries, undefined, this.pendingSessions);
    this.emit(false);
  }

  private async awaitFileReady(fileId: string, generation: number): Promise<FileRefRow> {
    for (let attempt = 0; attempt < 40; attempt++) {
      if (generation !== this.draftGeneration) throw new Error('会话已切换');
      const ref = await HarnessAgentHttp.getJson<FileRefRow>(`/api/agent/files/${fileId}`);
      if (ref.status === 'ready') {
        return ref;
      }
      if (ref.status === 'failed' || ref.status === 'rejected') {
        throw new Error(ref.errorCode ?? `文件处理失败（${ref.status}）`);
      }
      await new Promise<void>((resolve) => setTimeout(resolve, 500));
    }
    throw new Error('文件处理超时');
  }

  private async ensureSessionForComposer(titleHint: string): Promise<string> {
    const generation = this.draftGeneration;
    let sessionId = this.selectedSessionId;
    if (sessionId === undefined) {
      const created = await HarnessAgentHttp.postJson<{ session: SessionSummaryRow }>(
        '/api/agent/sessions',
        { title: titleHint.trim().substring(0, 28).trim() || '新对话' },
      );
      if (generation !== this.draftGeneration || this.selectedSessionId !== undefined) {
        throw new Error('会话已切换，请重新操作');
      }
      this.summaries = this.summaries.filter((s) => s.id !== created.session.id).concat([created.session]);
      sessionId = created.session.id;
      this.selectedSessionId = sessionId;
    }
    return sessionId;
  }

  async uploadComposerAttachment(fileName: string, fileData: ArrayBuffer, mediaType: string): Promise<void> {
    // 图片与非图片附件分别计数，与服务端按 fileKind 的校验保持一致。
    const isImage: boolean = mediaType.startsWith('image/');
    let imageCount: number = 0;
    for (let index: number = 0; index < this.composerAttachmentMediaTypes.length; index += 1) {
      if (this.composerAttachmentMediaTypes[index].startsWith('image/')) {
        imageCount += 1;
      }
    }
    const fileCount: number = this.composerAttachmentMediaTypes.length - imageCount;
    if (isImage && imageCount >= MAX_IMAGE_ATTACHMENTS) {
      return;
    }
    if (!isImage && fileCount >= MAX_FILE_ATTACHMENTS) {
      return;
    }
    if (this.disposed || !PreviewLocalPreferences.isLoggedIn) throw new Error('请先登录');
    const key = HarnessAgentHttp.randomClientId();
    this.uploads.set(key, { name: fileName, mediaType, bytes: fileData, busy: false });
    await this.retryAttachment(key);
  }

  private publishSnapshot(): void {
    this.snapshot.composer.failedUploads = this.failedUploads();
    this.onSnapshot(this.snapshot);
  }

  private failedUploads(): ComposerAttachmentRow[] {
    const rows: ComposerAttachmentRow[] = [];
    this.uploads.forEach((item, key) => {
      if (!item.busy) rows.push({ fileName: item.name, fileId: key, mediaType: item.mediaType });
    });
    return rows;
  }

  async retryAttachment(key: string): Promise<void> {
    const item = this.uploads.get(key);
    if (!item || item.busy) return;
    item.busy = true;
    this.emit(false);
    const generation = this.draftGeneration;
    const check = (): void => {
      if (this.uploads.get(key) !== item || this.disposed) throw new Error('会话已切换');
    };
    try {
      const sessionId = await this.ensureSessionForComposer(item.name);
      check();
      if (item.remote === undefined) {
        const uploaded = await HarnessAgentHttp.uploadSessionFile(sessionId, item.name, item.mediaType, item.bytes!);
        if (this.uploads.get(key) !== item) this.deleteDraftFile(uploaded.fileId);
        item.remote = uploaded.fileId;
        item.bytes = undefined;
      } else {
        const ref = await HarnessAgentHttp.getJson<FileRefRow>(`/api/agent/files/${item.remote}`);
        check();
        if (ref.status === 'failed') {
          await HarnessAgentHttp.postJson<FileRefRow>(`/api/agent/files/${item.remote}/retry`);
        }
      }
      check();
      const ready = await this.awaitFileReady(item.remote!, generation);
      check();
      this.uploads.delete(key);
      this.composerAttachmentIds.push(ready.fileId);
      this.composerAttachmentNames.push(ready.fileName);
      this.composerAttachmentMediaTypes.push(ready.mediaType);
      this.snapshot.composer.attachmentNames = this.composerAttachmentNames.slice();
      this.snapshot.composer.attachmentItems = this.composerAttachmentIds.map((fileId, index) => ({
        fileId, fileName: this.composerAttachmentNames[index], mediaType: this.composerAttachmentMediaTypes[index],
      }));
    } finally {
      item.busy = false;
      if (generation === this.draftGeneration) this.emit(false);
    }
  }

  removeComposerAttachment(fileId: string): void {
    const remote = this.uploads.get(fileId)?.remote;
    if (remote) this.deleteDraftFile(remote);
    if (this.uploads.delete(fileId)) { this.emit(false); return; }
    const index = this.composerAttachmentIds.indexOf(fileId);
    if (index < 0) {
      return;
    }
    this.deleteDraftFile(fileId);
    this.composerAttachmentIds.splice(index, 1);
    this.composerAttachmentNames.splice(index, 1);
    this.composerAttachmentMediaTypes.splice(index, 1);
    this.snapshot = {
      ...this.snapshot,
      composer: {
        ...this.snapshot.composer,
        attachmentNames: this.composerAttachmentNames.slice(),
        attachmentItems: this.composerAttachmentIds.map((id, i) => ({
          fileId: id,
          fileName: this.composerAttachmentNames[i] ?? id,
          mediaType: this.composerAttachmentMediaTypes[i] ?? 'application/octet-stream',
        })),
      },
    };
    this.emit(false);
  }

  addComposerSkill(skill: string): void {
    const normalized = skill.trim();
    if (normalized.length === 0 || this.composerSkills.includes(normalized) || this.composerSkills.length >= 6) {
      return;
    }
    this.composerSkills.push(normalized);
    this.snapshot = {
      ...this.snapshot,
      composer: {
        ...this.snapshot.composer,
        selectedSkills: this.composerSkills.slice(),
      },
    };
    this.publishSnapshot();
  }

  private sending: boolean = false;

  async submitComposer(text: string, modelId?: string, reasoningEffort?: string, skillNames?: string[]): Promise<boolean> {
    if (this.sending) return false;
    this.sending = true;
    try {
      return await this.sendDraft(text, modelId, reasoningEffort, skillNames);
    } finally {
      this.sending = false;
    }
  }

  private async sendDraft(text: string, modelId?: string, reasoningEffort?: string, skillNames?: string[]): Promise<boolean> {
    if (this.disposed || !PreviewLocalPreferences.isLoggedIn) throw new Error('请先登录');
    const trimmed = text.trim();
    if (trimmed.length === 0) {
      return false;
    }
    const generation = this.draftGeneration;
    if (this.uploads.size > 0) throw new Error('请等待附件就绪或重试失败的附件');
    const sessionId = await this.ensureSessionForComposer(trimmed);
    if (generation !== this.draftGeneration) return false;
    if (this.runtimeActiveFor(sessionId)) {
      if (this.composerAttachmentIds.length || this.composerSkills.length || skillNames?.length || this.composerRevisionContext) {
        throw new Error('运行中只能追加文字，请移除附件和技能或等待任务结束');
      }
      const submitted = await HarnessAgentHttp.postJson<SubmitPendingInputRow>(
        `/api/agent/sessions/${sessionId}/pending-inputs`,
        {
          content: trimmed,
          idempotencyKey: HarnessAgentHttp.randomClientId(),
        },
      );
      if (generation !== this.draftGeneration) return false;
      if (submitted.kind === 'pending') {
        await this.refreshPendingInputsUi(sessionId).catch(() => this.refreshSessionList().catch(() => {}));
        return true;
      }
      if (submitted.kind !== 'run') return false;
      this.disconnect();
      this.pendingSessions.delete(sessionId);
      this.liveRun = undefined;
    }
    const config = this.publicConfig;
    if (!config) {
      throw new Error('Public agent config not loaded');
    }
    const model =
      modelId !== undefined && modelId.trim().length > 0 ? modelId.trim() : config.defaultModel;
    const reasoning =
      reasoningEffort !== undefined && reasoningEffort.trim().length > 0 ?
        reasoningEffort.trim() :
        'off';
    this.pendingSessions.add(sessionId);
    const userAttachments: FileRefRow[] = this.composerAttachmentIds.map((fileId, index) => ({
      fileId,
      fileName: this.composerAttachmentNames[index] ?? fileId,
      mediaType: this.composerAttachmentMediaTypes[index] ?? 'application/octet-stream',
      size: 0,
      status: 'ready',
      previewUrl: `/api/agent/files/${fileId}/preview`,
    }));
    this.snapshot = {
      ...this.snapshot,
      composer: { ...this.snapshot.composer, submitting: true },
    };
    this.emit(true);
    userAttachments.forEach((file) => this.submittingFiles.add(file.fileId));
    let response: CreateRunResponseRow;
    try {
      const skills = (skillNames !== undefined && skillNames.length > 0) ? skillNames : this.composerSkills;
      const body: Record<string, string | string[] | number | boolean | Object | null | undefined> = {
        content: trimmed,
        model,
        reasoningEffort: reasoning,
        idempotencyKey: HarnessAgentHttp.randomClientId(),
      };
      if (skills.length > 0) {
        body['skillNames'] = skills;
      }
      if (this.composerAttachmentIds.length > 0) {
        body['attachmentIds'] = this.composerAttachmentIds.slice();
      }
      if (this.composerRevisionContext !== undefined) {
        body['artifactVersionContext'] = this.composerRevisionContext;
      }
      response = await HarnessAgentHttp.postJson<CreateRunResponseRow>(
        `/api/agent/sessions/${sessionId}/runs`,
        body,
      );
      if (generation !== this.draftGeneration) {
        this.pendingSessions.delete(sessionId);
        return false;
      }
      this.composerSkills = [];
      this.composerAttachmentIds = [];
      this.composerAttachmentNames = [];
      this.composerAttachmentMediaTypes = [];
      this.snapshot = {
        ...this.snapshot,
        composer: {
          ...this.snapshot.composer,
          selectedSkills: [],
          attachmentNames: [],
          attachmentItems: [],
        },
      };
      this.composerRevisionContext = undefined;
      this.composerRevisionSeed = undefined;
    } catch (failure) {
      this.pendingSessions.delete(sessionId);
      if (generation !== this.draftGeneration) return false;
      const problem = HarnessAgentHttp.problemFromThrownError(failure);
      if (HarnessAgentHttp.isAuthRequiredFromError(failure)) {
        this.handleHttpFailure(failure);
      } else {
        this.lastProblemTitle = problem.title;
        this.lastProblemDetail = problem.detail;
        this.publishCreateRunFailure(
          sessionId,
          trimmed,
          problem.detail.length > 0 ? problem.detail : problem.title,
        );
      }
      throw failure as Error;
    } finally {
      userAttachments.forEach((file) => this.submittingFiles.delete(file.fileId));
    }
    const live = this.reducer.fromCreateRun(sessionId, trimmed, response, userAttachments);
    this.liveRun = live;
    this.attachRunObserver(live);
    this.emit(false);
    return true;
  }

  async renameSession(sessionId: string, title: string): Promise<void> {
    const trimmed = title.trim();
    if (trimmed.length === 0) {
      return;
    }
    const response = await HarnessAgentHttp.patchJson<{ session: SessionSummaryRow }>(
      `/api/agent/sessions/${sessionId}`,
      { title: trimmed },
    );
    const updated = response.session;
    this.summaries = this.summaries.map((s) => (s.id === sessionId ? updated : s));
    if (this.selectedSessionId === sessionId) {
      this.snapshot = { ...this.snapshot, title: updated.title };
    }
    this.snapshot = {
      ...this.snapshot,
      sessionDrawer: {
        ...this.snapshot.sessionDrawer,
        sessions: HarmonyCoreSessionMapper.drawerRows(
          this.summaries,
          this.selectedSessionId,
          this.pendingSessions,
        ),
      },
    };
    this.emit(false);
    if (this.selectedSessionId === sessionId) {
      await this.loadSessionDetail(sessionId, true);
    }
  }

  async togglePinSession(sessionId: string): Promise<void> {
    const row = this.summaries.find((s) => s.id === sessionId);
    const nextPinned = !(row?.isPinned ?? false);
    const response = await HarnessAgentHttp.patchJson<{ session: SessionSummaryRow }>(
      `/api/agent/sessions/${sessionId}`,
      { isPinned: nextPinned },
    );
    const updated = response.session;
    this.summaries = this.summaries.map((s) => (s.id === sessionId ? updated : s));
    this.snapshot = {
      ...this.snapshot,
      sessionDrawer: {
        ...this.snapshot.sessionDrawer,
        sessions: HarmonyCoreSessionMapper.drawerRows(
          this.summaries,
          this.selectedSessionId,
          this.pendingSessions,
        ),
      },
    };
    this.emit(false);
  }

  async deleteSession(sessionId: string): Promise<void> {
    await HarnessAgentHttp.delete(`/api/agent/sessions/${sessionId}`);
    this.summaries = this.summaries.filter((s) => s.id !== sessionId);
    this.pendingSessions.delete(sessionId);
    this.sessionMessages.delete(sessionId);
    this.sessionArtifactSeries.delete(sessionId);
    this.sessionFollowUps.delete(sessionId);
    this.paginationBefore.delete(sessionId);
    if (this.liveRun?.sessionId === sessionId) {
      this.disconnect();
      this.liveRun = undefined;
    }
    if (this.selectedSessionId === sessionId) {
      const next = this.summaries[0];
      if (next) {
        await this.selectSession(next.id);
      } else {
        await this.beginNewConversation();
      }
    } else {
      this.emit(false);
    }
    return true;
  }

  async cancelActiveRun(): Promise<void> {
    const runId = this.liveRun?.runId;
    if (!runId) {
      return;
    }
    await HarnessAgentHttp.postJson(`/api/agent/runs/${runId}/cancel`, {});
  }

  async respondClarification(answer: string): Promise<void> {
    const live = this.liveRun;
    const clarification = live?.composerClarification;
    if (live === undefined || clarification === undefined) {
      return;
    }
    const trimmed = answer.trim();
    if (trimmed.length === 0) {
      return;
    }
    const response = await HarnessAgentHttp.postJson<{ snapshot: RunSnapshotRow }>(
      `/api/agent/runs/${live.runId}/commands`,
      {
        type: 'respond',
        interruptId: clarification.interruptId,
        payload: { answer: trimmed },
      },
    );
    this.applyControlSnapshot(live, response.snapshot);
  }

  async approveToolCalls(): Promise<void> {
    const live = this.liveRun;
    const approval = live?.composerToolApproval;
    if (live === undefined || approval === undefined) {
      return;
    }
    const decisions = approval.items.map((item) => ({
      itemId: item.itemId,
      toolCallId: item.toolCallId,
      argumentsHash: item.argumentsHash,
      decision: 'approve',
    }));
    const response = await HarnessAgentHttp.postJson<{ snapshot: RunSnapshotRow }>(
      `/api/agent/runs/${live.runId}/commands`,
      {
        type: 'approve',
        interruptId: approval.interruptId,
        decisions,
      },
    );
    this.applyControlSnapshot(live, response.snapshot);
  }

  async rejectToolCalls(): Promise<void> {
    const live = this.liveRun;
    const approval = live?.composerToolApproval;
    if (live === undefined || approval === undefined) {
      return;
    }
    const decisions = approval.items.map((item) => ({
      itemId: item.itemId,
      toolCallId: item.toolCallId,
      argumentsHash: item.argumentsHash,
      decision: 'reject',
    }));
    const response = await HarnessAgentHttp.postJson<{ snapshot: RunSnapshotRow }>(
      `/api/agent/runs/${live.runId}/commands`,
      {
        type: 'reject',
        interruptId: approval.interruptId,
        decisions,
      },
    );
    this.applyControlSnapshot(live, response.snapshot);
  }

  onAppBackground(): void {
    this.background = true;
    this.disconnect();
  }

  private disconnect(): void {
    this.streamGeneration++;
    clearTimeout(this.reconnectTimer);
    this.reconnectTimer = -1;
    this.flushCoalescedEmit();
    this.cancelRunStream?.();
    this.cancelRunStream = undefined;
    this.sseBusy = false;
    this.observingRunId = undefined;
  }

  beginArtifactRevision(artifactId: string): void {
    const ver = this.snapshot.workbench.artifactVersions.find((v) => v.id === artifactId);
    if (ver === undefined || ver.seriesId === undefined || ver.expectedCurrentArtifactId === undefined ||
      ver.versionNumber === undefined) {
      return;
    }
    const logicalName = ver.logicalName ?? '文件';
    this.composerRevisionContext = {
      seriesId: ver.seriesId,
      baseArtifactId: artifactId,
      expectedCurrentArtifactId: ver.expectedCurrentArtifactId,
    };
    this.composerRevisionSeed = `请基于 ${logicalName} v${ver.versionNumber} 修改：`;
    this.snapshot = {
      ...this.snapshot,
      composer: {
        ...this.snapshot.composer,
        revisionDraftSeed: this.composerRevisionSeed,
      },
    };
    this.publishSnapshot();
  }

  clearComposerRevisionSeed(): void {
    this.composerRevisionSeed = undefined;
    this.snapshot = {
      ...this.snapshot,
      composer: {
        ...this.snapshot.composer,
        revisionDraftSeed: undefined,
      },
    };
    this.publishSnapshot();
  }

  async restoreArtifactVersion(artifactId: string, expectedCurrentArtifactId: string): Promise<void> {
    const artifact = artifactId.trim();
    const expected = expectedCurrentArtifactId.trim();
    if (artifact.length === 0 || expected.length === 0) {
      return;
    }
    try {
      await HarnessAgentHttp.postJson(
        `/api/agent/artifacts/${artifact}/restore`,
        {
          expectedCurrentArtifactId: expected,
          idempotencyKey: `harmony-${Date.now()}`,
        },
      );
      this.clearLastProblem();
      const sessionId = this.selectedSessionId;
      if (sessionId !== undefined) {
        await this.loadSessionDetail(sessionId, true);
        await this.refreshWorkbench();
      }
    } catch (error) {
      this.handleHttpFailure(error);
    }
  }

  async onAppForeground(): Promise<void> {
    this.background = false;
    if (this.disposed || !PreviewLocalPreferences.isLoggedIn) return;
    const live = this.liveRun;
    if (live && !HarmonyRunLiveReducer.isTerminal(live.deliveryStatus)) {
      this.disconnect();
      this.retryIndex = 0;
      await this.recover(live, this.streamGeneration);
    } else if (this.selectedSessionId !== undefined) {
      await this.loadSessionDetail(this.selectedSessionId, true);
    }
    await this.refreshSessionList();
  }

  private applyControlSnapshot(prior: LiveRunStateRow, snapshot: RunSnapshotRow): void {
    let next = this.reducer.applySnapshot(prior, snapshot);
    next = {
      ...next,
      composerClarification: undefined,
      composerToolApproval: undefined,
    };
    this.liveRun = next;
    this.emit(false);
  }

  private updatingReplies: Set<string> = new Set<string>();

  async replyAction(lineId: string, action: string, model: string, effort: string): Promise<void> {
    const sessionId = this.selectedSessionId;
    const lines = this.snapshot.lines;
    const index = lines.findIndex((line) => line.id === lineId && line.role === 'assistant');
    if (this.disposed || !sessionId || !lineId.startsWith('message:') || index < 0 ||
        this.updatingReplies.has(lineId)) throw new Error('回复不可用或正在处理');
    const path = `/api/agent/sessions/${sessionId}/messages/${lineId.substring(8)}`;
    this.updatingReplies.add(lineId);
    try {
      if (action === 'clear') {
        await HarnessAgentHttp.delete(`${path}/feedback`);
      } else if (action === 'up' || action === 'down') {
        await HarnessAgentHttp.postJson<Object>(`${path}/feedback`, { rating: action });
      } else if (action === 'regenerate') {
        if (this.sending || this.runtimeActiveFor(sessionId) || index !== lines.length - 1 ||
            index < 1 || lines[index - 1].role !== 'user') throw new Error('仅支持重新生成最新的已结束回复');
        const prompt = lines[index - 1];
        const generation = this.draftGeneration;
        this.sending = true;
        try {
          const response = await HarnessAgentHttp.postJson<CreateRunResponseRow>(`${path}/regenerate`, {
            model: model || this.publicConfig?.defaultModel,
            reasoningEffort: effort || 'off',
            idempotencyKey: HarnessAgentHttp.randomClientId(),
          });
          if (this.disposed || generation !== this.draftGeneration) return;
          const messages = this.sessionMessages.get(sessionId) ?? [];
          const original = messages.find((m) => `message:${m.id}` === prompt.id);
          this.sessionMessages.set(sessionId, messages.filter((m) =>
            `message:${m.id}` !== prompt.id && `message:${m.id}` !== lineId));
          this.attachRunObserver(this.reducer.fromCreateRun(sessionId, prompt.text, response, original?.attachments ?? []));
        } finally { this.sending = false; }
      } else throw new Error('不支持的操作');
    } finally { this.updatingReplies.delete(lineId); }
  }

  async promotePendingInput(inputId: string): Promise<void> {
    await HarnessAgentHttp.postJson(`/api/agent/pending-inputs/${inputId}/steer`, {});
    const sessionId = this.selectedSessionId;
    if (sessionId !== undefined) {
      await this.refreshPendingInputsUi(sessionId);
    }
  }

  async sendPendingInput(inputId: string): Promise<void> {
    const sessionId = this.selectedSessionId;
    if (sessionId === undefined) {
      return;
    }
    const row = this.snapshot.composer.followUps.find((f) => f.id === inputId);
    const content = row?.content ?? '';
    const response = await HarnessAgentHttp.postJson<CreateRunResponseRow>(
      `/api/agent/pending-inputs/${inputId}/send`,
      {},
    );
    if (this.disposed || this.selectedSessionId !== sessionId) return;
    const live = this.reducer.fromCreateRun(sessionId, content, response);
    this.liveRun = live;
    this.attachRunObserver(live);
    await this.refreshPendingInputsUi(sessionId);
  }

  async cancelPendingInput(inputId: string): Promise<void> {
    await HarnessAgentHttp.postJson(`/api/agent/pending-inputs/${inputId}/cancel`, {});
    const sessionId = this.selectedSessionId;
    if (sessionId !== undefined) {
      await this.refreshPendingInputsUi(sessionId);
    }
  }

  async previewArtifact(artifactId: String): Promise<{ data: ArrayBuffer; contentType: string; fileName: string }> {
    const result = await HarnessAgentHttp.getBinary(`/api/agent/artifacts/${artifactId}/preview`);
    return { data: result.data, contentType: result.contentType, fileName: result.fileName };
  }

  async downloadArtifact(artifactId: String): Promise<{ data: ArrayBuffer; contentType: string; fileName: string }> {
    const result = await HarnessAgentHttp.getBinary(`/api/agent/artifacts/${artifactId}/download`);
    return { data: result.data, contentType: result.contentType, fileName: result.fileName };
  }

  async previewFile(fileId: String): Promise<{ data: ArrayBuffer; contentType: string; fileName: string }> {
    const result = await HarnessAgentHttp.getBinary(`/api/agent/files/${fileId}/preview`);
    return { data: result.data, contentType: result.contentType, fileName: result.fileName };
  }

  /** fileId-only 资源的下载：走原始文件变体，避免 preview 对 docx/xlsx 返回文本预览。 */
  async downloadFile(fileId: String): Promise<{ data: ArrayBuffer; contentType: string; fileName: string }> {
    const result = await HarnessAgentHttp.getBinary(`/api/agent/files/${fileId}/content/original`);
    return { data: result.data, contentType: result.contentType, fileName: result.fileName };
  }

  async refreshWorkbench(): Promise<void> {
    await this.openWorkbenchPanel(true);
  }

  async openWorkbenchPanel(hydrateOnly: boolean = false): Promise<void> {
    const sessionId = this.selectedSessionId;
    if (sessionId === undefined) {
      return;
    }
    const msgs = this.sessionMessages.get(sessionId) ?? [];
    const activeRunId = this.liveRun !== undefined && !HarmonyRunLiveReducer.isTerminal(this.liveRun.deliveryStatus)
      ? this.liveRun.runId
      : undefined;
    const runId = activeRunId ?? this.workbenchRunId ?? HarmonyMobileEngine.latestAssistantRunIdFromMessages(msgs);
    if (runId === undefined) {
      return;
    }
    try {
      await this.hydrateRunDetail(sessionId, runId);
    } catch (_e) {
      // hydrate 失败静默（45 §4.7）
    }
    if (!hydrateOnly) {
      this.workbenchChrome = { ...this.workbenchChrome, open: true };
      this.emit(false);
    }
  }

  async focusWorkbenchToolCall(runId: string, toolCallId: string): Promise<void> {
    const target: WorkbenchFocusTargetRow = {
      kind: 'tool_call',
      runId,
      toolCallId,
      stepId: toolCallId,
    };
    await this.focusWorkbench(target, true);
  }

  async focusWorkbench(target: WorkbenchFocusTargetRow, pinned: boolean = true): Promise<void> {
    const sessionId = this.selectedSessionId;
    if (sessionId === undefined) {
      return;
    }
    try {
      await this.hydrateRunDetail(sessionId, target.runId);
    } catch (_e) {
      // 静默
    }
    const wb = this.snapshot.workbench;
    const activeRunId = this.workbenchRunId ?? target.runId;
    if (activeRunId !== target.runId) {
      this.workbenchChrome = {
        open: true,
        followMode: pinned ? 'pinned' : 'auto',
        focusHint: '无法定位到该步骤，已打开 Activity 总览',
      };
      this.snapshot = {
        ...this.snapshot,
        workbench: { ...wb, initialView: 'activity' },
      };
      this.emit(false);
      return;
    }
    const resolved = HarmonyWorkbenchFocusProjector.apply(wb, target);
    this.workbenchChrome = {
      open: true,
      followMode: pinned ? 'pinned' : 'auto',
      focusedToolCallId: resolved.focusedToolCallId,
      focusHint: resolved.degraded ? resolved.hint : undefined,
    };
    this.snapshot = {
      ...this.snapshot,
      workbench: { ...wb, initialView: resolved.view },
    };
    this.emit(false);
  }

  setWorkbenchOpen(open: boolean): void {
    this.workbenchChrome = { ...this.workbenchChrome, open };
    this.emit(false);
  }

  clearWorkbenchFocusHint(): void {
    if (this.workbenchChrome.focusHint === undefined) {
      return;
    }
    this.workbenchChrome = { ...this.workbenchChrome, focusHint: undefined };
    this.emit(false);
  }

  async bootstrapIfConfigured(): Promise<void> {
    if (HarnessAgentHttp.baseUrl().length === 0) {
      return;
    }
    await this.refreshReadiness();
    if (this.disposed) return;
    await this.refreshPublicConfig();
    if (await this.validateIdentity()) await this.refreshSessionList();
  }

  private syncFollowUpAfterTerminal(sessionId: string): void {
    const delaysMs = [0, 150, 350, 700, 1200];
    delaysMs.forEach((delayMs, index) => {
      setTimeout(() => {
        void (async () => {
          if (this.disposed || this.background || this.pendingSessions.has(sessionId)) {
            return;
          }
          try {
            const response = await HarnessAgentHttp.getJson<{ session: SessionDetailRow }>(
              `/api/agent/sessions/${sessionId}?limit=100`,
            );
            if (response.session.activeRun) {
              await this.loadSessionDetail(sessionId, true);
              return;
            }
            if (index === delaysMs.length - 1) {
              await this.loadSessionDetail(sessionId, true);
            }
          } catch (_e) {
            // 与 Web 一致：轮询失败可忽略
          }
        })();
      }, delayMs);
    });
  }

  private async refreshPendingInputsUi(sessionId: string): Promise<void> {
    const response = await HarnessAgentHttp.getJson<{ session: SessionDetailRow }>(
      `/api/agent/sessions/${sessionId}?limit=100`,
    );
    const followUps = HarmonyMobileEngine.followUpsFromDetail(response.session);
    this.sessionFollowUps.set(sessionId, followUps);
    if (sessionId !== this.selectedSessionId) return;
    this.snapshot = {
      ...this.snapshot,
      composer: {
        ...this.snapshot.composer,
        followUps,
      },
    };
    this.emit(false);
  }

  /** E2 / R6：不以 stale detail 覆盖更长的 live assistant。 */
  private mergeConversationWithLiveRun(sessionId: string, detailLines: import('../preview/PreviewModels').ChatLine[]):
    import('../preview/PreviewModels').ChatLine[] {
    const live = this.liveRun;
    if (
      live === undefined ||
      live.sessionId !== sessionId ||
      HarmonyRunLiveReducer.isTerminal(live.deliveryStatus)
    ) {
      return detailLines;
    }
    let detailAssistantLen = 0;
    for (let i = detailLines.length - 1; i >= 0; i--) {
      if (detailLines[i].role === 'assistant') {
        detailAssistantLen = detailLines[i].text.length;
        break;
      }
    }
    if (live.assistantText.length >= detailAssistantLen) {
      return HarmonyCoreSessionMapper.linesFromLive(live);
    }
    return detailLines;
  }

  private refreshSnapshotShellFromSessionCache(sessionId: string): void {
    const messages = this.sessionMessages.get(sessionId) ?? [];
    const summary = this.summaries.find((s) => s.id === sessionId);
    const series = this.sessionArtifactSeries.get(sessionId) ?? [];
    let lines = HarmonyMobileEngine.linesFromMessages(messages, series);
    lines = this.mergeConversationWithLiveRun(sessionId, lines);
    const workbench =
      series.length > 0
        ? HarmonyWorkbenchArtifactProjector.applySeries(
          this.snapshot.workbench ?? HarmonyWorkbenchArtifactProjector.placeholderFromSeries(series),
          series,
        )
        : this.snapshot.workbench;
    this.snapshot = {
      ...this.snapshot,
      fileName: sessionId,
      title: summary?.title ?? this.snapshot.title,
      isLanding: lines.length === 0,
      lines,
      workbench,
      canLoadOlderMessages: (this.paginationBefore.get(sessionId)?.length ?? 0) > 0,
      composer: {
        ...this.snapshot.composer,
        followUps: this.sessionFollowUps.get(sessionId) ?? [],
      },
      sessionDrawer: {
        ...this.snapshot.sessionDrawer,
        sessions: HarmonyCoreSessionMapper.drawerRows(this.summaries, sessionId, this.pendingSessions),
      },
    };
  }

  private async hydrateRunDetail(sessionId: string, runId: string): Promise<void> {
    if (this.selectedSessionId !== sessionId) {
      return;
    }
    try {
      const detail = await HarnessAgentHttp.getJson<RunDetailRow>(`/api/agent/runs/${runId}/detail`);
      const projected = HarmonyWorkbenchProjector.fromRunDetail(detail);
      const merged = HarmonyWorkbenchProjector.mergeDeliverables(projected, this.snapshot.workbench);
      const withArtifacts = HarmonyWorkbenchArtifactProjector.applySeries(
        merged,
        this.sessionArtifactSeries.get(sessionId) ?? [],
      );
      if (this.selectedSessionId !== sessionId) {
        return;
      }
      this.workbenchRunId = runId;
      this.snapshot = {
        ...this.snapshot,
        workbench: withArtifacts,
      };
      this.emit(false);
    } catch (_e) {
      // hydrate 可失败静默（对齐 Web）
    }
  }

  private static canLoadOlderFromPagination(detail: SessionDetailRow): boolean {
    const page = detail.pagination;
    if (page === undefined) {
      return false;
    }
    return page.hasMore === true || (page.nextBefore !== undefined && `${page.nextBefore}`.length > 0);
  }

  private static linesFromMessages(
    messages: PersistedMessageRow[],
    series?: ArtifactSeriesRow[],
  ): import('../preview/PreviewModels').ChatLine[] {
    return messages.map((m, index) => {
      const line: ChatLine = {
        id: m.id.length > 0 ? `message:${m.id}` : `message-fallback:${m.sessionId}:${m.role}:${index}`,
        role: m.role,
        text: m.content,
        process: m.role === 'assistant' ? HarmonyMobileEngine.processBlocksFromMetadata(m.metadata) : [],
      };
      if (m.role === 'assistant') {
        line.deliveryStatus = m.deliveryStatus ?? 'completed';
        const blocks = m.metadata?.['blocks'] as Array<Record<string, Object>> | undefined;
        const finalText = blocks?.filter((block) => block['type'] === 'text' && block['phase'] === 'final')
          .map((block) => `${block['content'] ?? ''}`).join('');
        line.richParts = richParts(finalText || m.content, blocks, line.deliveryStatus === 'streaming');
        line.artifacts = HarmonyMobileEngine.artifactsFromMetadata(m.metadata, series);
      } else {
        line.attachments = (m.attachments ?? []).map((ref) => ({
          fileId: ref.fileId,
          fileName: ref.fileName,
          mediaType: ref.mediaType,
          size: ref.size,
          status: ref.status,
          fileKind: ref.fileKind,
          previewUrl: ref.previewUrl,
        }));
      }
      return line;
    });
  }

  private static artifactsFromMetadata(
    metadata: Record<string, Object> | undefined,
    series?: ArtifactSeriesRow[],
  ): ArtifactCardRow[] {
    const blocks = metadata?.['blocks'] as Array<Record<string, Object>> | undefined;
    if (blocks === undefined) {
      return [];
    }
    // session 快照的 currentArtifactId 是唯一真源；仅当整份 series 都没有 current 时才用 metadata。
    const currentArtifactIds = (series ?? [])
      .map((s) => s.currentArtifactId)
      .filter((id): id is string => id !== undefined && id.length > 0);
    return blocks
      .filter((block) => `${block['type'] ?? ''}` === 'artifact')
      .map((block) => ({
        artifactId: `${block['artifactId'] ?? ''}`,
        fileId: `${block['fileId'] ?? ''}`,
        fileName: `${block['fileName'] ?? '文件'}`,
        mediaType: `${block['mediaType'] ?? 'text/plain'}`,
        fileKind: `${block['fileKind'] ?? 'text'}`,
        size: Number(block['size'] ?? 0),
        status: `${block['status'] ?? 'ready'}`,
        seriesId: block['seriesId'] !== undefined ? `${block['seriesId']}` : undefined,
        versionNumber: block['versionNumber'] !== undefined ? Number(block['versionNumber']) : undefined,
        isCurrent: currentArtifactIds.length > 0 ?
          currentArtifactIds.indexOf(`${block['artifactId'] ?? ''}`) >= 0 :
          block['isCurrent'] === true,
      }))
      .filter((row) => row.artifactId.length > 0);
  }

  private static processBlocksFromMetadata(metadata: Record<string, Object> | undefined): Array<Object> {
    const blocks = metadata?.['blocks'] as Array<Record<string, Object>> | undefined;
    if (blocks === undefined) {
      return [];
    }
    return blocks.flatMap((block) => {
      const type = `${block['type'] ?? ''}`;
      if (type === 'reasoning') {
        return [{
          kind: 'reasoning', id: `${block['id'] ?? ''}`, name: '', summary: '',
          status: '', duration: '', statusLabel: '', content: `${block['content'] ?? ''}`,
          durationMs: Number(block['durationMs'] ?? 0), streaming: false,
        }];
      }
      if (type === 'tool_activity') {
        return [{
          kind: 'tool', id: `${block['id'] ?? ''}`,
          name: `${block['toolName'] ?? block['name'] ?? ''}`,
          summary: `${block['summary'] ?? ''}`, status: `${block['status'] ?? ''}`,
          duration: `${block['elapsed'] ?? block['duration'] ?? ''}`, statusLabel: '',
          content: '', durationMs: 0, streaming: false,
        }];
      }
      if (type === 'text' && `${block['phase'] ?? ''}` === 'process') {
        return [{
          kind: 'text', id: `${block['id'] ?? ''}`, name: '', summary: '', status: '',
          duration: '', statusLabel: '', content: `${block['content'] ?? ''}`,
          durationMs: 0, streaming: false,
        }];
      }
      return [];
    });
  }

  private static mergeMessagePages(
    existing: PersistedMessageRow[],
    olderPage: PersistedMessageRow[],
  ): PersistedMessageRow[] {
    const byId = new Map<string, PersistedMessageRow>();
    for (const m of olderPage) {
      byId.set(m.id, m);
    }
    for (const m of existing) {
      byId.set(m.id, m);
    }
    return Array.from(byId.values()).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  private static followUpsFromDetail(detail: SessionDetailRow): import('../preview/PreviewModels').FollowUpRow[] {
    const rows: PendingUserInputRow[] = detail.pendingUserInputs ?? [];
    return rows.filter((p) => p.status === 'pending')
      .sort((a, b) => a.sequence - b.sequence)
      .map((p) => ({ id: p.id, content: p.content }));
  }

  private static latestAssistantRunId(detail: SessionDetailRow): string | undefined {
    for (let i = detail.messages.length - 1; i >= 0; i--) {
      const msg = detail.messages[i];
      if (msg.role === 'assistant' && msg.runId !== undefined && `${msg.runId}`.length > 0) {
        return msg.runId;
      }
    }
    return undefined;
  }

  private static latestAssistantRunIdFromMessages(messages: PersistedMessageRow[]): string | undefined {
    for (let i = messages.length - 1; i >= 0; i--) {
      const msg = messages[i];
      if (msg.role === 'assistant' && msg.runId !== undefined && `${msg.runId}`.length > 0) {
        return msg.runId;
      }
    }
    return undefined;
  }

  private runtimeActiveFor(sessionId: string): boolean {
    if (this.pendingSessions.has(sessionId)) {
      return true;
    }
    const live = this.liveRun;
    if (live && live.sessionId === sessionId && !HarmonyRunLiveReducer.isTerminal(live.deliveryStatus)) {
      return true;
    }
    return false;
  }

  private currentStream(epoch: number): boolean {
    return !this.disposed && !this.background && epoch === this.streamGeneration;
  }

  private reconnect(live: LiveRunStateRow, epoch: number, message: string = ''): void {
    if (!this.currentStream(epoch)) return;
    this.disconnect();
    if (HarnessAgentHttp.isAuthRequiredFromError(new Error(message))) {
      void this.validateIdentity();
      this.handleHttpFailure(new Error(message));
      return;
    }
    const delays = [1000, 2000, 4000, 8000, 30000, 60000, 120000, 30000, 60000];
    const delay = delays[this.retryIndex++];
    this.snapshot.chrome.connectionState = delay === undefined ? 'offline' : 'reconnecting';
    this.emit(false);
    if (delay === undefined) return;
    const next = this.streamGeneration;
    this.reconnectTimer = setTimeout(() => { void this.recover(live, next); }, delay);
  }

  private async recover(live: LiveRunStateRow, epoch: number): Promise<void> {
    if (!this.currentStream(epoch)) return;
    try {
      const snap = await HarnessAgentHttp.getJson<RunSnapshotRow>(`/api/agent/runs/${live.runId}`);
      if (!this.currentStream(epoch)) return;
      const next = this.reducer.applySnapshot(live, snap);
      if (HarmonyRunLiveReducer.isTerminal(next.deliveryStatus)) this.finishRun(next);
      else this.attachRunObserver(next);
    } catch (error) {
      this.reconnect(live, epoch, error instanceof Error ? error.message : '重连失败');
    }
  }

  private finishRun(live: LiveRunStateRow): void {
    this.disconnect();
    this.pendingSessions.delete(live.sessionId);
    this.liveRun = live;
    this.snapshot.composer.submitting = false;
    this.snapshot.chrome.connectionState = 'live';
    this.emit(false);
    this.syncFollowUpAfterTerminal(live.sessionId);
    void this.refreshSessionList().catch(() => {});
  }

  private attachRunObserver(initial: LiveRunStateRow): void {
    if (this.disposed || (this.observingRunId === initial.runId && this.sseBusy)) return;
    if (initial.runId !== this.liveRun?.runId) this.retryIndex = 0;
    this.disconnect();
    const epoch = this.streamGeneration;
    this.liveRun = initial;
    this.pendingSessions.add(initial.sessionId);
    if (this.background) return;
    this.observingRunId = initial.runId;
    this.sseBusy = true;
    this.snapshot.chrome.connectionState = 'live';
    this.emit(false);
    let live = initial;
    void HarnessAgentHttp.subscribeRunEvents(initial.runId, initial.cursor, (event) => {
      if (!this.currentStream(epoch) || event.seq <= live.cursor) return;
      if (event.seq > live.cursor + 1) {
        this.reconnect(live, epoch);
        return;
      }
      this.retryIndex = 0;
      live = this.reducer.applyEvent(live, event);
      this.liveRun = live;
      if (HarmonyRunLiveReducer.isTerminal(live.deliveryStatus)) this.finishRun(live);
      else this.emitCoalesced(false);
    }, () => this.reconnect(live, epoch), (message) => this.reconnect(live, epoch, message),
    (cancel) => { this.cancelRunStream = cancel; }).catch(() => this.reconnect(live, epoch));
  }

  private publishCreateRunFailure(sessionId: string, userText: string, detail: string): void {
    const title = this.summaries.find((s) => s.id === sessionId)?.title ?? userText.substring(0, 40);
    this.snapshot = {
      ...HarmonyCoreSessionMapper.emptyLanding(),
      fileName: sessionId,
      title,
      isLanding: false,
      lines: [
        { role: 'user', text: userText, process: [] },
        { role: 'assistant', text: detail, process: [] },
      ],
      composer: { ...this.snapshot.composer, submitting: false },
      workbench: this.snapshot.workbench,
      sessionDrawer: {
        ...this.snapshot.sessionDrawer,
        sessions: HarmonyCoreSessionMapper.drawerRows(
          this.summaries,
          sessionId,
          this.pendingSessions,
        ),
      },
    };
    this.emit(false);
  }
}
