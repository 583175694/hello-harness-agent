import { KeyboardAvoidMode, LengthMetrics, ListScroller, router, ScrollAlign } from '@kit.ArkUI';
import { util } from '@kit.ArkTS';
import { inputMethod } from '@kit.IMEKit';
import { connection } from '@kit.NetworkKit';
import { HarnessColors } from '../coreui/HarnessColors';
import { exceedsLongPasteThreshold, nextPastedTextFileName } from '../preview/ComposerPasteHelper';
import { ChatTopBar } from '../preview/ChatTopBar';
import { PreviewSessionState } from '../preview/PreviewFixtureLoader';
import { PreviewAgentSessionPort } from '../preview/PreviewAgentSessionPort';
import { CoreAgentSessionPort } from '../core/CoreAgentSessionPort';
import { HarmonyAttachmentPicker } from '../core/HarmonyAttachmentPicker';
import { ArtifactCardRow, ChatLine } from '../preview/PreviewModels';
import { ConversationTurnRow } from '../preview/ConversationPatterns';
import { PreviewComposerStack } from '../preview/PreviewComposerStack';
import { PreviewChromeFlags } from '../preview/PreviewChromeFlags';
import { PlanFloatingCard } from '../preview/PlanFloatingCard';
import { AppSheet } from '../coreui/AppSheet';
import { AppToast } from '../coreui/AppFeedback';
import { PreviewLocalPreferences } from '../preview/PreviewLocalPreferences';
import { PreviewDrawerOverlay } from '../preview/PreviewDrawerOverlay';
import { ProblemDetailsCard, ServiceBanner } from '../preview/ConnectionChrome';
import { PreviewReplayController } from '../preview/PreviewReplayController';
import { PreviewWorkbenchSheet } from '../preview/PreviewWorkbenchSheet';
import { ChatLandingHero } from '../preview/ChatLandingHero';
import { PreviewSessionReducer, PreviewUiAction } from '../preview/PreviewSessionReducer';
import { SessionDrawerRow } from '../preview/PreviewModels';
import {
  PreviewComposerModelSheet,
  PreviewModelDef,
  formatComposerModelChip,
  resolveModelIdFromLabel,
  resolveReasoningFromLabel,
} from '../preview/PreviewComposerModelSheet';
import { harnessPageTransition } from '../coreui/HarnessPageTransition';
import { previewUiActionScrollsConversationToBottom } from '../preview/ConversationListScroll';
import { getSharedHarmonyMobileEngine } from '../core/CoreAgentSessionPort';
import { HarmonyDeliverableExporter } from '../core/HarmonyDeliverableExporter';
import { common } from '@kit.AbilityKit';

@Entry
@Component
struct PreviewChatPage {
  @State session: PreviewSessionState | null = null;
  @State lines: ChatLine[] = [];
  @State drawerOpen: boolean = false;
  @State workbenchOpen: boolean = false;
  @State focusedToolStepId: string = '';
  @State modelSheetOpen: boolean = false;
  @State attachSheetOpen: boolean = false;
  @State skillSheetOpen: boolean = false;
  @State selectedModelId: string = 'deepseek-reasoner';
  @State reasoningEffort: string = 'high';
  @State coreModelCatalog: PreviewModelDef[] = [];
  @State coreSkillRows: string[] = ['/research', '/code-review', '/summarize'];
  @State serviceBannerDismissed: boolean = false;
  @State themeDark: boolean = PreviewLocalPreferences.themeDark;
  @State reduceMotion: boolean = PreviewLocalPreferences.reduceMotion;
  @State contentFontSize: number = PreviewLocalPreferences.contentFontSize;
  @State drawerRefreshing: boolean = false;
  @State drawerSessions: SessionDrawerRow[] = [];
  @State composerChromeHeight: number = 0;
  @State showScrollToBottom: boolean = false;
  @State composerDraft: string = '';
  @State composerExpanded: boolean = false;
  private conversationScroller: ListScroller = new ListScroller();
  private replayController: PreviewReplayController = new PreviewReplayController();
  private corePort: CoreAgentSessionPort | null = null;
  private authGeneration: number = -1;
  private lastSessionKey: string = '';
  private netConn: connection.NetConnection | null = null;
  private networkLost: boolean = false;
  private static readonly DEMO_FIXTURE: string = 'rich-session-showcase.json';
  private static readonly MAX_IMAGE_ATTACHMENTS: number = 9;
  private static readonly MAX_FILE_ATTACHMENTS: number = 4;
  private static readonly MAX_ATTACHMENT_BYTES: number = 20 * 1024 * 1024;

  private handleLongPasteText(text: string): void {
    if (this.session === null) {
      return;
    }
    const items = this.session.composer.attachmentItems ?? [];
    const currentImages = items.filter((item) => item.mediaType.startsWith('image/')).length;
    const currentFiles = (items.length > 0 ? items.length : this.session.composer.attachmentNames.length) - currentImages;
    if (currentFiles >= PreviewChatPage.MAX_FILE_ATTACHMENTS) {
      AppToast.show(`超出数量限制，文件最多 ${PreviewChatPage.MAX_FILE_ATTACHMENTS} 个`);
      return;
    }
    const encoded = new util.TextEncoder().encodeInto(text);
    if (encoded.byteLength > PreviewChatPage.MAX_ATTACHMENT_BYTES) {
      AppToast.show('粘贴文本超过 20MB 限制，无法转为文件');
      return;
    }
    const existingNames = items.length > 0
      ? items.map((item) => item.fileName)
      : this.session.composer.attachmentNames;
    const fileName = nextPastedTextFileName(existingNames);
    if (this.corePort !== null) {
      const buffer = encoded.buffer.slice(encoded.byteOffset, encoded.byteOffset + encoded.byteLength);
      void this.corePort.uploadComposerAttachment(fileName, buffer, 'text/plain')
        .then(() => {
          AppToast.show(`已将超长文本转为 ${fileName}`);
        })
        .catch((error: Object) => {
          AppToast.show(error instanceof Error ? error.message : '粘贴文本上传失败');
        });
    } else {
      this.applyPreviewAction({ kind: 'addAttachment', text: fileName });
      AppToast.show(`已将超长文本转为 ${fileName}`);
    }
  }

  private dismissKeyboard(): void {
    try {
      inputMethod.getController().stopInputSession();
    } catch (_e) {
      // 模拟器或无输入法时忽略
    }
  }

  private scrollConversationToBottom(): void {
    if (this.lines.length === 0) {
      return;
    }
    const last = this.lines.length - 1;
    setTimeout(() => {
      try {
        this.conversationScroller.scrollToIndex(last, false, ScrollAlign.END);
      } catch (_e) {
        // Preview：列表尚未布局完成时忽略
      }
    }, 0);
  }

  @Watch('workbenchOpen')
  onWorkbenchOpenChange(): void {
    if (this.workbenchOpen) {
      this.blurComposer();
    } else {
      this.focusedToolStepId = '';
      if (this.corePort !== null) {
        this.corePort.setWorkbenchOpen?.(false);
      }
    }
  }

  @Watch('skillSheetOpen')
  onSkillSheetOpenChange(): void {
    if (!this.skillSheetOpen || this.corePort === null) {
      return;
    }
    this.syncCoreComposerMenus();
  }

  @Watch('drawerOpen')
  onDrawerOpenChange(): void {
    if (this.drawerOpen) {
      this.blurComposer();
    }
  }

  private blurComposer(): void {
    try {
      this.getUIContext().getFocusController().clearFocus();
    } catch (_e) {
      // Preview：部分 DevEco 版本 API 差异，忽略
    }
  }

  aboutToAppear(): void {
    const params = router.getParams() as Record<string, string>;
    if (params?.['fileName']) {
      this.applyFixture(params['fileName'], params['title']);
      return;
    }
    this.applyCorePort();
  }

  private applyCorePort(): void {
    this.authGeneration = PreviewLocalPreferences.authGeneration;
    this.composerDraft = PreviewLocalPreferences.takeRestoredDraft();
    this.composerExpanded = false;
    this.coreSkillRows = [];
    this.coreModelCatalog = [];
    this.lastSessionKey = '';
    this.replayController.stop();
    this.corePort = new CoreAgentSessionPort();
    this.corePort.onSessionStateChange = (loaded) => {
      if (this.authGeneration !== PreviewLocalPreferences.authGeneration && !PreviewLocalPreferences.isLoggedIn) {
        PreviewLocalPreferences.saveExpiredDraft(this.composerDraft);
        this.composerDraft = '';
        this.composerExpanded = false;
      }
      const sessionKey = loaded.fileName;
      if (sessionKey.length > 0 && sessionKey !== this.lastSessionKey) {
        this.workbenchOpen = false;
        this.focusedToolStepId = '';
        this.lastSessionKey = sessionKey;
        this.corePort?.setWorkbenchOpen?.(false);
      }
      this.session = loaded;
      this.lines = loaded.lines.slice();
      this.drawerSessions = loaded.sessionDrawer.sessions.slice();
      if (loaded.uiHints.workbenchFocusedToolCallId !== undefined &&
        loaded.uiHints.workbenchFocusedToolCallId.length > 0) {
        this.focusedToolStepId = loaded.uiHints.workbenchFocusedToolCallId;
      }
      if (loaded.uiHints.workbenchFocusHint !== undefined &&
        loaded.uiHints.workbenchFocusHint.length > 0) {
        AppToast.show(loaded.uiHints.workbenchFocusHint);
        this.corePort?.clearWorkbenchFocusHint();
      }
      if (previewUiActionScrollsConversationToBottom('sendText')) {
        this.scrollConversationToBottom();
      }
    };
    this.session = this.corePort.sessionState;
    this.lines = this.session.lines.slice();
    this.drawerSessions = this.session.sessionDrawer.sessions.slice();
    this.drawerOpen = false;
    this.workbenchOpen = false;
    const port = this.corePort;
    void port.bootstrapIfConfigured().then(() => {
      if (this.corePort === port) this.syncCoreComposerMenus();
    }).catch(() => {
      if (this.corePort === port) AppToast.show('服务连接失败，请检查网络后重试');
    });
    this.registerNetworkListener();
  }

  private registerNetworkListener(): void {
    if (this.corePort === null || this.netConn !== null) {
      return;
    }
    try {
      const conn = connection.createNetConnection();
      conn.on('netLost', () => {
        this.networkLost = true;
      });
      conn.on('netUnavailable', () => {
        this.networkLost = true;
      });
      conn.on('netAvailable', () => {
        if (!this.networkLost) {
          return;
        }
        this.networkLost = false;
        void this.corePort?.refreshReadiness().catch(() => AppToast.show('服务连接失败'));
        void this.corePort?.onAppForeground().catch(() => AppToast.show('会话刷新失败'));
      });
      conn.register(() => {});
      this.netConn = conn;
    } catch (_e) {
      // 模拟器或无网络权限时忽略
    }
  }

  private pickCoreAttachment(): void {
    if (this.corePort === null || this.session === null) {
      return;
    }
    const items = this.session.composer.attachmentItems ?? [];
    const currentImages = items.filter((item) => item.mediaType.startsWith('image/')).length;
    const currentFiles = items.length - currentImages;
    const remainingTotal = Math.max(
      (PreviewChatPage.MAX_IMAGE_ATTACHMENTS - currentImages) +
        (PreviewChatPage.MAX_FILE_ATTACHMENTS - currentFiles),
      0,
    );
    if (remainingTotal <= 0) {
      AppToast.show('附件数量已达上限');
      return;
    }
    const port = this.corePort;
    const sessionKey = this.lastSessionKey;
    void HarmonyAttachmentPicker.pickMany(remainingTotal).then(async (pickedList) => {
      if (pickedList.length === 0 || this.corePort === null) {
        return;
      }
      let remImg = Math.max(PreviewChatPage.MAX_IMAGE_ATTACHMENTS - currentImages, 0);
      let remFile = Math.max(PreviewChatPage.MAX_FILE_ATTACHMENTS - currentFiles, 0);
      let skipped = 0;
      for (const picked of pickedList) {
        const isImg = picked.mediaType.startsWith('image/');
        if (isImg) {
          if (remImg <= 0) {
            skipped += 1;
            continue;
          }
          remImg -= 1;
        } else {
          if (remFile <= 0) {
            skipped += 1;
            continue;
          }
          remFile -= 1;
        }
        if (this.corePort !== port || this.lastSessionKey !== sessionKey) return;
        await port.uploadComposerAttachment(picked.fileName, picked.data, picked.mediaType);
      }
      if (skipped > 0) {
        AppToast.show('超出数量限制，部分附件未添加（图片最多 9 张，文件最多 4 个）');
      }
    }).catch(() => AppToast.show('附件上传失败，请重试'));
  }

  private syncCoreComposerMenus(): void {
    if (this.corePort === null) {
      return;
    }
    const models = this.corePort.getComposerModelOptions();
    if (models.length > 0) {
      this.coreModelCatalog = models.map((m) => ({
        id: m.id,
        label: m.label,
        reasoningOptions: m.reasoningOptions.slice(),
      }));
      if (this.coreModelCatalog.find((m) => m.id === this.selectedModelId) === undefined) {
        this.selectedModelId = this.coreModelCatalog[0].id;
        this.reasoningEffort = this.coreModelCatalog[0].reasoningOptions[0] ?? 'high';
      }
    }
    if (!PreviewLocalPreferences.isLoggedIn) return;
    const port = this.corePort;
    void port.refreshSkillPicker().then(() => {
      if (this.corePort !== port) {
        return;
      }
      const names = port.getSkillPickerNames();
      if (names.length > 0) {
        this.coreSkillRows = names.map((n) => (n.startsWith('/') ? n : `/${n}`));
      }
    }).catch(() => AppToast.show('技能列表加载失败'));
  }

  private applyFixture(fileName: string, titleOverride?: string): void {
    this.replayController.stop();
    const resMgr = getContext(this).resourceManager;
    const port = new PreviewAgentSessionPort(resMgr);
    const loaded = port.loadPreviewFixture(fileName);
    if (titleOverride && titleOverride.length > 0) {
      loaded.title = titleOverride;
    }
    this.session = loaded;
    this.drawerSessions = loaded.sessionDrawer.sessions.slice();
    this.drawerOpen = loaded.uiHints.initialDrawerOpen;
    this.selectedModelId = resolveModelIdFromLabel(loaded.composer.modelLabel);
    this.reasoningEffort = resolveReasoningFromLabel(loaded.composer.modelLabel);
    this.serviceBannerDismissed = false;
    this.workbenchOpen = false;
    this.focusedToolStepId = '';
    this.lastSessionKey = loaded.fileName;
    this.lines = loaded.lines.slice();
    if (loaded.replay !== null) {
      const replay = loaded.replay;
      this.replayController.start(
        this.lines,
        replay.tailTarget,
        replay.tickMs,
        replay.codepointsPerTick,
        (next: ChatLine[]) => {
          this.lines = next;
        },
      );
    }
    if (!loaded.isLanding) {
      this.scrollConversationToBottom();
    }
  }

  loadDemoFixture(): void {
    this.applyFixture(PreviewChatPage.DEMO_FIXTURE);
  }

  applyPreviewAction(action: PreviewUiAction): void {
    if (this.session === null) {
      return;
    }
    if (this.corePort !== null) {
      if (action.kind === 'addSkill' && action.text) {
        this.corePort.addComposerSkill(action.text);
      } else if (action.kind === 'retryAttachment') {
        void getSharedHarmonyMobileEngine().retryAttachment(action.id ?? '').catch(() => AppToast.show('重试失败'));
      } else if (action.kind === 'removeAttachment') {
        void this.corePort.removeComposerAttachment?.(action.id ?? '');
      } else if (action.kind === 'sendText' && action.text) {
        const skills = this.session?.composer.selectedSkills ?? [];
        void this.corePort.submitComposerText(
          action.text,
          action.modelId ?? this.selectedModelId,
          action.reasoningEffort ?? this.reasoningEffort,
          skills,
        ).then((accepted: boolean) => {
          if (accepted && this.session !== null) {
            this.session.composer = { ...this.session.composer, submitting: true };
          }
        }).catch((error: Object) => {
          AppToast.show(error instanceof Error ? error.message : '发送失败，请重试');
        });
      } else if (action.kind === 'cancelRun' || action.kind === 'stopRun') {
        void this.corePort.cancelActiveRun();
      } else if (action.kind === 'sendFollowUp') {
        void this.corePort.sendPendingInput(action.id).catch((error: Object) => {
          AppToast.show(error instanceof Error ? error.message : '操作失败，请重试');
        });
      } else if (action.kind === 'dismissFollowUp') {
        void this.corePort.cancelPendingInput(action.id).catch((error: Object) => {
          AppToast.show(error instanceof Error ? error.message : '操作失败，请重试');
        });
      } else if (action.kind === 'submitClarification' && action.text) {
        void this.corePort.respondClarification?.(action.text);
      } else if (action.kind === 'approveTools') {
        void this.corePort.approveToolCalls?.();
      } else if (action.kind === 'rejectTools') {
        void this.corePort.rejectToolCalls?.();
      }
      return;
    }
    const result = PreviewSessionReducer.reduce(this.session, this.lines, action);
    this.session = result.session;
    this.lines = result.lines;
    if (previewUiActionScrollsConversationToBottom(action.kind)) {
      this.scrollConversationToBottom();
    }
  }

  aboutToDisappear(): void {
    this.replayController.stop();
    this.corePort?.onAppBackground?.();
    if (this.netConn !== null) {
      try {
        this.netConn.unregister(() => {});
      } catch (_e) {
        // ignore
      }
      this.netConn = null;
    }
  }

  onPageShow(): void {
    this.themeDark = PreviewLocalPreferences.themeDark;
    this.reduceMotion = PreviewLocalPreferences.reduceMotion;
    this.contentFontSize = PreviewLocalPreferences.contentFontSize;
    if (this.corePort !== null) {
      if (this.authGeneration !== PreviewLocalPreferences.authGeneration) {
        this.applyCorePort();
      } else {
        void this.corePort.onAppForeground().catch(() => AppToast.show('会话刷新失败'));
      }
    }
  }

  refreshDrawerSessions(): void {
    this.drawerRefreshing = true;
    if (this.corePort !== null) {
      void this.corePort.refreshSessionList?.().then(() => {
        if (this.session !== null) {
          this.drawerSessions = this.session.sessionDrawer.sessions.slice();
        }
        this.drawerRefreshing = false;
      }).catch(() => {
        this.drawerRefreshing = false;
        AppToast.show('会话列表加载失败');
      });
      return;
    }
    setTimeout(() => {
      if (this.session !== null) {
        this.drawerSessions = this.session.sessionDrawer.sessions.slice();
      }
      this.drawerRefreshing = false;
    }, 700);
  }

  private isInDraftMode(): boolean {
    const active = this.drawerSessions.find((row) => row.active);
    return active !== undefined && active.id.startsWith('draft-');
  }

  startNewConversation(): boolean {
    if (this.session === null) {
      return false;
    }
    if (this.isInDraftMode()) {
      this.drawerOpen = false;
      AppToast.show('已在新对话中');
      return false;
    }
    if (this.corePort !== null) {
      void this.corePort.beginNewConversation?.();
      this.drawerOpen = false;
      return true;
    }
    const title = this.session.sessionDrawer.draftTitle;
    const newRow: SessionDrawerRow = {
      id: `draft-${Date.now()}`,
      title,
      time: '刚刚',
      active: true,
      pinned: false,
      running: false,
    };
    const inactive = this.drawerSessions.map((row) => {
      const copy: SessionDrawerRow = {
        id: row.id,
        title: row.title,
        time: row.time,
        active: false,
        pinned: row.pinned,
        running: row.running,
      };
      return copy;
    });
    const pinned = inactive.filter((row) => row.pinned);
    const recent = inactive.filter((row) => !row.pinned);
    this.drawerSessions = [...pinned, newRow, ...recent];
    this.drawerOpen = false;
    return true;
  }

  selectDrawerSession(sessionId: string): void {
    if (this.corePort !== null) {
      void this.corePort.selectSession(sessionId);
      this.drawerOpen = false;
      return;
    }
    this.drawerSessions = this.drawerSessions.map((row) => {
      const copy: SessionDrawerRow = {
        id: row.id,
        title: row.title,
        time: row.time,
        active: row.id === sessionId,
        pinned: row.pinned,
        running: row.running,
      };
      return copy;
    });
    AppToast.show(`已选择会话 ${sessionId}（Preview 假切换）`);
  }

  openReader(title: string, body: string, isArtifact: boolean): void {
    router.pushUrl({
      url: 'pages/PreviewReaderPage',
      params: { title, body, isArtifact },
    });
  }

  private openArtifactReader(artifact: ArtifactCardRow): void {
    router.pushUrl({
      url: 'pages/PreviewReaderPage',
      params: {
        title: artifact.fileName,
        body: '',
        isArtifact: true,
        artifactId: artifact.artifactId,
        fileId: artifact.fileId ?? '',
        fileName: artifact.fileName,
        mediaType: artifact.mediaType ?? '',
        fileKind: artifact.fileKind ?? '',
      },
    });
  }

  private async shareWorkbenchDeliverable(artifactId: string, fileId: string, fileName: string): Promise<void> {
    if (this.corePort === null) {
      return;
    }
    try {
      const engine = getSharedHarmonyMobileEngine();
      const content =
        artifactId.length > 0 ? await engine.downloadArtifact(artifactId) :
          await engine.downloadFile(fileId);
      const uiContext = getContext(this) as common.UIAbilityContext;
      await HarmonyDeliverableExporter.shareBytes(
        uiContext,
        content.data,
        content.fileName.length > 0 ? content.fileName : fileName,
        content.contentType,
      );
    } catch (error) {
      AppToast.show('下载失败，请稍后重试');
    }
  }

  pageTransition() {
    harnessPageTransition()
  }

  build() {
    if (this.session === null) {
      Text('加载中…')
        .width('100%')
        .height('100%')
        .fontColor(HarnessColors.primaryText(this.themeDark))
        .backgroundColor(HarnessColors.canvas(this.themeDark))
      return;
    }
    const s = this.session;
    Stack({ alignContent: Alignment.BottomStart }) {
      Column() {
        ChatTopBar({
          title: s.title,
          connectionState: s.chrome.connectionState,
          runSummary: s.chrome.runSummary,
          useDark: this.themeDark,
          onOpenDrawer: () => {
            this.blurComposer();
            this.drawerOpen = true;
          },
          onNewConversation: () => {
            this.blurComposer();
            this.startNewConversation();
          },
          onOpenWorkbench: () => {
            this.blurComposer();
            this.focusedToolStepId = '';
            if (this.corePort !== null) {
              void this.corePort.openWorkbenchPanel();
            } else {
              this.workbenchOpen = true;
            }
          },
        })

        Stack() {
          Column({ space: 8 }) {
          if (s.chrome.connectionState === 'offline' && this.corePort !== null) {
            Button('重新连接').onClick(() => {
              void this.corePort?.onAppForeground().catch(() => AppToast.show('重连失败'));
            })
          }
          ServiceBanner({
            serviceState: s.chrome.serviceState,
            dismissed: this.serviceBannerDismissed,
            useDark: this.themeDark,
            onRetry: () => {
              this.serviceBannerDismissed = false;
              void this.corePort?.onAppForeground().catch(() => AppToast.show('重连失败'));
            },
            onDismiss: () => {
              this.serviceBannerDismissed = true;
            },
          })

        if (s.chrome.serviceState === 'ready') {
          ProblemDetailsCard({
            title: s.problemTitle,
            detail: s.problemDetail,
            useDark: this.themeDark,
          })
        }

        if (s.isLanding) {
          Column() {
            ChatLandingHero({
              welcomeText: '欢迎回来，想从哪里开始？',
              useDark: this.themeDark,
              showDemoEntry: s.fileName === 'empty-landing.json',
              onOpenDemo: () => {
                this.loadDemoFixture();
              },
            })
          }
          .layoutWeight(1)
          .justifyContent(FlexAlign.Center)
          .width('100%')
        } else {
          List({ scroller: this.conversationScroller }) {
            if (s.canLoadOlderMessages === true) {
              ListItem() {
                Text(s.loadingOlderMessages === true ? '正在加载更早消息…' : '加载更早消息')
                  .fontSize(13)
                  .fontColor(HarnessColors.mutedText(this.themeDark))
                  .width('100%')
                  .textAlign(TextAlign.Center)
                  .padding({ top: 12, bottom: 12 })
                  .onClick(() => {
                    if (s.loadingOlderMessages === true || this.corePort === null) {
                      return;
                    }
                    const sessionId = s.fileName;
                    if (sessionId.length === 0 || sessionId === 'core-landing') {
                      return;
                    }
                    void this.corePort.loadOlderMessages(sessionId);
                  })
              }
            }
            ForEach(this.lines, (line: ChatLine, index: number) => {
              ListItem() {
                ConversationTurnRow({
                  line: line,
                  canRegenerate: this.corePort !== null && index === this.lines.length - 1 &&
                    !s.composer.submitting && (line.id ?? '').startsWith('message:'),
                  onReply: (action: string) => {
                    if (this.corePort === null) return;
                    void getSharedHarmonyMobileEngine().replyAction(line.id ?? '', action, this.selectedModelId, this.reasoningEffort)
                      .then(() => AppToast.show(action === 'regenerate' ? '正在重新生成' :
                        action === 'clear' ? '已撤销反馈' : '已提交反馈'))
                      .catch((error: Object) => AppToast.show(error instanceof Error ? error.message : '操作失败，请重试'));
                  },
                  streamingTail: (s.replay !== null || line.deliveryStatus === 'streaming' || line.deliveryStatus === 'running') && line.role === 'assistant' &&
                    index === this.lines.length - 1,
                  fontSize: this.contentFontSize,
                  useDark: this.themeDark,
                  reduceMotion: this.reduceMotion,
                  onOpenWorkbenchStep: (toolId: string) => {
                    this.focusedToolStepId = toolId;
                    this.workbenchOpen = true;
                    if (this.corePort !== null) {
                      const runId = s.workbench.runId ?? s.fileName;
                      void this.corePort.focusWorkbenchToolCall(runId, toolId);
                      void this.corePort.setWorkbenchOpen?.(true);
                    }
                  },
                  onOpenArtifact: (artifact: ArtifactCardRow) => {
                    this.openArtifactReader(artifact);
                  },
                })
              }
            }, (line: ChatLine, index: number) => `${line.id ?? index}-${line.role}-${line.deliveryStatus ?? ""}-${line.text.length}-${line.richParts?.length ?? 0}`)
            ListItem() {
              Row().width('100%').height(28)
            }
          }
          .layoutWeight(1)
          .padding({ left: 12, right: 12, top: 4 })
          .scrollBar(BarState.Off)
          .onScrollStart(() => {
            this.dismissKeyboard();
          })
          .onScrollIndex((_start: number, end: number) => {
            this.showScrollToBottom = this.lines.length > 0 && end < this.lines.length - 1;
          })
          Row()
            .width('100%')
            .height(44)
            .align(Alignment.Top)
            .linearGradient({
              angle: 180,
              colors: this.themeDark
                ? [['#FF101010', 0], ['#EB101010', 0.25], ['#8F101010', 0.55], ['#2E101010', 0.82], ['#00101010', 1]]
                : [['#FFF7F7F6', 0], ['#EBF7F7F6', 0.25], ['#8FF7F7F6', 0.55], ['#2EF7F7F6', 0.82], ['#00F7F7F6', 1]],
            })
            .hitTestBehavior(HitTestMode.None)
          Row()
            .width('100%')
            .height(44)
            .align(Alignment.Bottom)
            .linearGradient({
              angle: 180,
              colors: this.themeDark
                ? [['#00101010', 0], ['#2E101010', 0.18], ['#8F101010', 0.45], ['#EB101010', 0.75], ['#FF101010', 1]]
                : [['#00F7F7F6', 0], ['#2EF7F7F6', 0.18], ['#8FF7F7F6', 0.45], ['#EBF7F7F6', 0.75], ['#FFF7F7F6', 1]],
            })
            .hitTestBehavior(HitTestMode.None)
          if (this.showScrollToBottom) {
            Row() {
              Text('↓')
                .fontSize(16)
                .fontWeight(FontWeight.Medium)
                .fontColor(HarnessColors.secondaryText(this.themeDark))
            }
            .width(36)
            .height(36)
            .borderRadius(18)
            .backgroundColor(HarnessColors.surface(this.themeDark))
            .border({ width: 1, color: HarnessColors.composerBorder(this.themeDark) })
            .justifyContent(FlexAlign.Center)
            .align(Alignment.BottomEnd)
            .margin({ right: 14, bottom: 14 })
            .onClick(() => {
              this.showScrollToBottom = false;
              this.scrollConversationToBottom();
            })
          }
        }
          }
          .width('100%')
          .height('100%')
          .backgroundColor(HarnessColors.canvas(this.themeDark))
        }
        .layoutWeight(1)
        .width('100%')

        PreviewComposerStack({
          composer: s.composer,
          draft: this.$composerDraft,
          modelLabelOverride: formatComposerModelChip(
            this.selectedModelId,
            this.reasoningEffort,
            this.corePort !== null && this.coreModelCatalog.length > 0 ? this.coreModelCatalog : undefined,
          ),
          selectedModelId: this.selectedModelId,
          selectedReasoningEffort: this.reasoningEffort,
          useDark: this.themeDark,
          workbenchOpen: this.workbenchOpen,
          composerBlock: PreviewLocalPreferences.resolveComposerBlock(),
          onLoginClick: () => {
            router.pushUrl({ url: 'pages/PreviewLoginPage' });
          },
          onModelClick: () => {
            this.blurComposer();
            this.modelSheetOpen = true;
          },
          onAttachClick: () => {
            this.blurComposer();
            this.attachSheetOpen = true;
          },
          onSkillClick: () => {
            this.blurComposer();
            this.skillSheetOpen = true;
          },
          onPreviewAction: (action: PreviewUiAction) => {
            this.applyPreviewAction(action);
          },
          onSendComposerText: (text: string, modelId: string, reasoningEffort: string,
            skillNames: string[], onAccepted: (accepted: boolean) => void) => {
            if (this.corePort !== null) {
              void this.corePort.submitComposerText(text, modelId, reasoningEffort, skillNames)
                .then((accepted: boolean) => {
                  onAccepted(accepted);
                })
                .catch((error: Object) => {
                  onAccepted(false);
                  AppToast.show(error instanceof Error ? error.message : '发送失败，请重试');
                });
              return;
            }
            this.applyPreviewAction({ kind: 'sendText', text, modelId, reasoningEffort });
            onAccepted(true);
          },
          onClearComposerRevisionSeed: () => {
            this.corePort?.clearComposerRevisionSeed?.();
          },
          onLongPasteText: (text: string) => {
            this.handleLongPasteText(text);
          },
          onExpandClick: () => {
            this.composerExpanded = true;
          },
        })
          .onAreaChange((_old, area) => {
            this.composerChromeHeight = area.height as number;
          })
      }
      .width('100%')
      .height('100%')
      .backgroundColor(HarnessColors.canvas(this.themeDark))

      if ((PreviewChromeFlags.showPlanOverlay || this.corePort !== null) &&
        !this.workbenchOpen && s.composer.showPlan &&
        s.composer.composerMode !== 'clarification' &&
        s.composer.composerMode !== 'hitl' && s.composer.planSteps.length > 0) {
        Column() {
          PlanFloatingCard({
            explanation: s.composer.planExplanation,
            steps: s.composer.planSteps,
            initialExpanded: s.composer.planInitialExpanded,
            lockCollapsed: this.workbenchOpen,
            useDark: this.themeDark,
          })
        }
        .width('100%')
        .alignItems(HorizontalAlign.Center)
        .margin({ bottom: this.composerChromeHeight + 8 })
      }

      PreviewDrawerOverlay({
        visible: $drawerOpen,
        sessions: this.drawerSessions,
        refreshing: this.drawerRefreshing,
        loadingMore: s.loadingOlderSessionSummaries === true,
        canLoadMore: s.canLoadOlderSessionSummaries === true,
        newConversationEnabled: !this.isInDraftMode(),
        reduceMotion: this.reduceMotion,
        useDark: this.themeDark,
        liveSessionActions: this.corePort !== null,
        onRefresh: () => {
          this.refreshDrawerSessions();
        },
        onLoadMore: () => {
          void this.corePort?.loadOlderSessionSummaries?.().then(() => {
            if (this.session !== null) {
              this.drawerSessions = this.session.sessionDrawer.sessions.slice();
            }
          });
        },
        onNewConversation: () => {
          this.startNewConversation();
        },
        onOpenSettings: () => {
          router.pushUrl({ url: 'pages/PreviewSettingsPage' });
        },
        onSelectSession: (sessionId: string) => {
          this.selectDrawerSession(sessionId);
        },
        onRenameSession: (sessionId: string, title: string) => {
          void this.corePort?.renameSession(sessionId, title);
        },
        onTogglePinSession: (sessionId: string) => {
          void this.corePort?.togglePinSession(sessionId);
        },
        onDeleteSession: (sessionId: string) => {
          void this.corePort?.deleteSession(sessionId);
        },
      })

      PreviewWorkbenchSheet({
        state: s.workbench,
        visible: $workbenchOpen,
        sessionKey: s.fileName,
        initialFocusedToolId: this.focusedToolStepId,
        reduceMotion: this.reduceMotion,
        useDark: this.themeDark,
        coreRestoreEnabled: this.corePort !== null,
        onOpenReader: (title: string, body: string, isArtifact: boolean) => {
          this.openReader(title, body, isArtifact);
        },
        onOpenArtifactReader: (artifactId: string, fileId: string, fileName: string,
          mediaType: string, fileKind: string) => {
          this.openArtifactReader({
            artifactId,
            fileId,
            fileName,
            mediaType,
            fileKind,
          });
        },
        onRestoreArtifactVersion: (restoreId: string, expectedId: string) => {
          void this.corePort?.restoreArtifactVersion?.(restoreId, expectedId);
        },
        onBeginArtifactRevision: (artifactId: string) => {
          if (this.corePort !== null) {
            this.corePort.beginArtifactRevision?.(artifactId);
            this.workbenchOpen = false;
          } else {
            AppToast.show('Preview：已预填修改草稿（未写服务器）');
          }
        },
        onDownloadDeliverable: (artifactId: string, fileId: string, fileName: string) => {
          void this.shareWorkbenchDeliverable(artifactId, fileId, fileName);
        },
      })

      AppSheet({
        visible: this.attachSheetOpen,
        title: '',
        actionLabel: '',
        minBodyHeight: 220,
        contentBottomPadding: 32,
        useDark: this.themeDark,
        reduceMotion: this.reduceMotion,
        rows: ['照片与图片', '文件', 'Skill'],
        onPick: (row: string) => {
          if (row === 'Skill') {
            this.attachSheetOpen = false;
            this.skillSheetOpen = true;
          } else if (row === '照片与图片' || row === '文件') {
            if (this.corePort !== null) {
              this.attachSheetOpen = false;
              this.pickCoreAttachment();
            } else if (row === '照片与图片') {
              this.applyPreviewAction({ kind: 'addAttachment', text: 'preview-photo.jpg' });
              this.attachSheetOpen = false;
            } else {
              this.applyPreviewAction({ kind: 'addAttachment', text: 'document-preview.pdf' });
              this.attachSheetOpen = false;
            }
          } else {
            this.attachSheetOpen = false;
          }
        },
        onClose: () => {
          this.attachSheetOpen = false;
        },
      })
      PreviewComposerModelSheet({
        visible: this.modelSheetOpen,
        useDark: this.themeDark,
        reduceMotion: this.reduceMotion,
        modelCatalog: this.corePort !== null ? this.coreModelCatalog : [],
        selectedModelId: $selectedModelId,
        reasoningEffort: $reasoningEffort,
        onClose: () => {
          this.modelSheetOpen = false;
        },
      })
      AppSheet({
        visible: this.skillSheetOpen,
        title: '',
        actionLabel: '',
        minBodyHeight: 240,
        contentBottomPadding: 32,
        useDark: this.themeDark,
        reduceMotion: this.reduceMotion,
        rows: this.corePort !== null ? this.coreSkillRows : ['/research', '/code-review', '/summarize'],
        onPick: (row: string) => {
          const skill = row.startsWith('/') ? row.substring(1) : row;
          this.applyPreviewAction({ kind: 'addSkill', text: skill });
          this.skillSheetOpen = false;
        },
        onClose: () => {
          this.skillSheetOpen = false;
        },
      })

      if (this.composerExpanded) {
        Column() {
          Row() {
            Text('编辑内容')
              .fontSize(16)
              .fontWeight(FontWeight.SemiBold)
              .fontColor(HarnessColors.primaryText(this.themeDark))
            Blank().layoutWeight(1)
            Row() {
              Text('收起')
                .fontSize(12)
                .fontColor(HarnessColors.secondaryText(this.themeDark))
            }
            .height(30)
            .padding({ left: 10, right: 10 })
            .borderRadius(15)
            .backgroundColor(HarnessColors.subtleBg(this.themeDark))
            .onClick(() => {
              this.composerExpanded = false;
            })
          }
          .width('100%')
          .padding({ left: 16, right: 16, top: 12, bottom: 10 })

          Divider().color(HarnessColors.borderColor(this.themeDark)).strokeWidth(1)

          TextArea({
            placeholder: s.composer.placeholder,
            text: $$this.composerDraft,
          })
            .width('100%')
            .layoutWeight(1)
            .fontSize(15)
            .lineHeight(23)
            .padding({ left: 16, right: 16, top: 12, bottom: 12 })
            .backgroundColor(Color.Transparent)
            .fontColor(HarnessColors.primaryText(this.themeDark))
            .onPaste((value: string, event?: PasteEvent) => {
              if (exceedsLongPasteThreshold(value)) {
                event?.preventDefault();
                this.handleLongPasteText(value);
              }
            })

          Divider().color(HarnessColors.borderColor(this.themeDark)).strokeWidth(1)

          Row() {
            Blank().layoutWeight(1)
            Row() {
              Text('发送')
                .fontSize(13)
                .fontWeight(FontWeight.Medium)
                .fontColor(HarnessColors.primaryForeground(this.themeDark))
            }
            .height(34)
            .padding({ left: 16, right: 16 })
            .borderRadius(17)
            .backgroundColor(
              this.composerDraft.trim().length > 0
                ? HarnessColors.primaryText(this.themeDark)
                : HarnessColors.subtleBg(this.themeDark),
            )
            .enabled(this.composerDraft.trim().length > 0)
            .onClick(() => {
              const text = this.composerDraft;
              if (text.trim().length === 0) {
                return;
              }
              if (this.corePort !== null) {
                void this.corePort.submitComposerText(
                  text,
                  this.selectedModelId,
                  this.reasoningEffort,
                  s.composer.selectedSkills,
                ).then((accepted: boolean) => {
                  if (accepted && this.composerDraft === text) {
                    this.composerDraft = '';
                    this.composerExpanded = false;
                  }
                }).catch((error: Object) => {
                  AppToast.show(error instanceof Error ? error.message : '发送失败，请重试');
                });
              } else {
                this.applyPreviewAction({
                  kind: 'sendText',
                  text,
                  modelId: this.selectedModelId,
                  reasoningEffort: this.reasoningEffort,
                });
                this.composerDraft = '';
                this.composerExpanded = false;
              }
            })
          }
          .width('100%')
          .padding({ left: 16, right: 16, top: 10, bottom: 16 })
        }
        .width('100%')
        .height('100%')
        .backgroundColor(HarnessColors.surface(this.themeDark))
        .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP, SafeAreaEdge.BOTTOM])
      }
    }
    .width('100%')
    .height('100%')
    .backgroundColor(HarnessColors.canvas(this.themeDark))
    .expandSafeArea([SafeAreaType.SYSTEM], [SafeAreaEdge.TOP])
    .keyboardAvoidMode(KeyboardAvoidMode.RESIZE)
  }
}
