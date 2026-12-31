import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  Copy,
  FileText,
  Globe,
  LayoutTemplate,
  LoaderCircle,
  Palette,
  Paperclip,
  Pencil,
  Plus,
  Presentation,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Square,
  ThumbsDown,
  ThumbsUp,
  Trash2,
  X,
} from 'lucide-react';
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { useVirtualizer } from '@tanstack/react-virtual';

import { Skeleton } from '../../../components/ui/skeleton';
import { useDampedScroll } from '../../../lib/use-damped-scroll';
import { copyTextToClipboard } from '../../../lib/clipboard';
import {
  Message,
  MessageActions,
  MessageContent,
} from '../../../components/ai-elements/message';
import {
  Conversation as AiConversation,
  ConversationContent,
} from '../../../components/ai-elements/conversation';
import { Shimmer } from '../../../components/ai-elements/shimmer';
import { Attachments, Attachment } from '../../../components/ai-elements/attachments';
import {
  Artifact,
  ArtifactDescription,
  ArtifactHeader,
  ArtifactTitle,
} from '../../../components/ai-elements/artifact';
import {
  PromptInput,
  PromptInputBody,
  PromptInputFooter,
  PromptInputHeader,
  PromptInputTools,
} from '../../../components/ai-elements/prompt-input';
import {
  ComposerSkillPickerEmpty,
  ComposerSkillPickerRow,
} from '../composer/composer-skill-picker';
import type { SkillCatalogStatus } from '../composer/skill-catalog';
import {
  attachmentFilesFromDataTransfer,
  normalizeAttachmentFiles,
} from '../composer/composer-attachment-paste';
import {
  SkillPromptEditor,
  type SkillPromptEditorHandle,
} from '../composer/skill-prompt-editor';
import { resolveUserMessageDisplay } from '../user-message-skills';
import { UserBubbleText } from './user-bubble-text';
import { listSkills } from '../../../api/client';
import { UserSkillMentions } from './user-skill-chips';
import { LandingHero } from './landing-hero';
import { Context } from '../../../components/ai-elements/context';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '../../../components/ui/dropdown-menu';
import type {
  AgentUiState,
  ServiceState,
  WorkbenchFocusTarget,
  WorkbenchState,
} from '../model/types';
import {
  AGENT_PROTOCOL_LIMITS,
  type InterruptSnapshot,
  type PlanSnapshot,
  type PublicModelConfig,
  type ReasoningEffort,
  type ToolApprovalDecision,
  type FileRef,
  type AssistantArtifactBlock,
  type RunContextDebug,
  type PendingUserInputView,
} from '@harness/agent-protocol';
import { SaveProjectReply } from './project-markdown';
import { flattenAssistantText } from '../model/conversation-blocks';
import { AGENT_UI_BEHAVIOR, AGENT_UI_COPY, STARTER_PROMPTS } from '../config/ui.constants';
import { getPptThemeCard, type PptStyleId } from '../config/ppt-themes';
import { PptTemplateGallery } from './ppt-template-gallery';
import { AssistantAvatar } from './assistant-avatar';
import {
  getFilePreview,
  getFilePreviewUrl,
  searchSessionsAndMessages,
  type SessionSearchMessageHit,
} from '../../../api/client';
import {
  mergeConversationMatches,
  searchLocalConversation,
  type ConversationSearchMatch,
} from '../model/conversation-search';
import { applyDomSearchHighlights, clearDomSearchHighlights } from '../model/dom-text-highlight';
import { DeliverableMarkdownPanel, HtmlPreviewPanel } from './deliverable-document-preview';
import { isHtmlFilePreview, isNormalizedDocumentPreview } from './document-preview-utils';
import { collectMessageWidgets } from '../slots/message-widgets';
import { RichMessageResponse } from '../slots/rich-message-response';
import { presentAssistantBlocks } from '../elements/assistant-message-adapter';
import { AgentChainOfThought } from '../elements/agent-chain-of-thought';
import {
  extractTrailingAutoSourceSection,
  resolveMessageSources,
} from '../model/message-sources';
import { MessageSourcesControl } from './message-sources-control';
import { toolInputSummary, toolTitle, type ToolCopyInput } from '../model/tool-copy';
import {
  Confirmation,
  ConfirmationAction,
  ConfirmationActions,
  ConfirmationContent,
  ConfirmationRequest,
  ConfirmationTitle,
} from '../../../components/ai-elements/confirmation';

// 将消息创建时间格式化为当前本地时间。
function formatMessageTime(createdAt?: string, fallback?: string): string {
  if (createdAt)
    return new Intl.DateTimeFormat('zh-CN', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).format(new Date(createdAt));
  if (fallback && fallback !== '刚刚') return fallback;
  return new Intl.DateTimeFormat('zh-CN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(new Date());
}

const FILE_MAX_MB = AGENT_PROTOCOL_LIMITS.agentFileMaxBytes / (1024 * 1024);

const FILE_ERROR_MESSAGES: Record<string, string> = {
  FILE_EMPTY: '文件为空',
  FILE_TOO_LARGE: `文件超过 ${FILE_MAX_MB} MB 限制`,
  FILE_TYPE_UNSUPPORTED: '文件类型不受支持',
  FILE_SIGNATURE_MISMATCH: '文件类型与实际内容不一致',
  FILE_PARSE_FAILED: '文件格式无法解析',
  FILE_PARSE_TIMEOUT: '文件解析超时',
  PDF_PAGE_LIMIT_EXCEEDED: 'PDF 页数超过 200 页限制',
  PDF_TEXT_UNAVAILABLE: 'PDF 不包含可提取文本，当前不支持 OCR',
  FILE_NOT_READY: '文件尚未准备好',
  FILE_CONTEXT_TOO_LARGE: '文件内容超过当前模型上下文预算',
  UPLOAD_FAILED: '文件上传失败',
};

// 将服务端稳定错误码转换为用户可读的简短提示。
function fileErrorMessage(errorCode?: string): string {
  if (errorCode === 'FILE_CONTENT_TOO_LARGE') {
    return '文件解析后内容过大，请压缩或拆分后重新上传';
  }
  return FILE_ERROR_MESSAGES[errorCode ?? ''] ?? '文件处理失败';
}

type AttachmentPreviewState =
  | { kind: 'image'; src: string; alt: string }
  | { kind: 'file'; fileId: string; fileName: string; fileKind?: string; mediaType?: string };

function artifactStatusLabel(status: string): string {
  if (status === 'ready') return '已就绪';
  if (status === 'processing') return '处理中';
  if (status === 'failed') return '生成失败';
  return '已删除';
}

function attachmentStatusLabel(status: string, errorCode?: string): string {
  if (status === 'ready') return '已就绪';
  if (status === 'processing') return '解析中';
  return fileErrorMessage(errorCode);
}

function composerPlaceholder(mode: string): string {
  if (mode === 'steer') return AGENT_UI_COPY.composerPlaceholders.steer;
  if (mode === 'clarification') return AGENT_UI_COPY.composerPlaceholders.clarification;
  if (mode === 'disabled') return AGENT_UI_COPY.composerPlaceholders.disabled;
  return AGENT_UI_COPY.composerPlaceholders.newRun;
}

function sendActionLabel(submitting: boolean, prompt: string, mode: string): string {
  if (submitting && !prompt.trim()) return '停止任务';
  if (mode === 'steer') return '提交后续消息';
  return '发送任务';
}

function AttachmentPreviewOverlay({
  preview,
  onClose,
}: {
  preview: AttachmentPreviewState | null;
  onClose: () => void;
}) {
  if (preview?.kind === 'image') {
    return <ImageLightbox src={preview.src} alt={preview.alt} onClose={onClose} />;
  }
  if (preview?.kind === 'file') {
    return (
      <FilePreviewDialog
        fileId={preview.fileId}
        fileName={preview.fileName}
        fileKind={preview.fileKind}
        mediaType={preview.mediaType}
        onClose={onClose}
      />
    );
  }
  return null;
}

function formatFileSize(size: number): string {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function dataTransferHasFiles(dataTransfer: DataTransfer): boolean {
  if (dataTransfer.files?.length) return true;
  return Array.from(dataTransfer.items ?? []).some((item) => item.kind === 'file');
}

function fileExtension(fileName: string): string {
  return (fileName.split('.').pop() ?? 'FILE').toUpperCase();
}

function splitFileName(fileName: string): { prefix: string; suffix: string } {
  const dot = fileName.lastIndexOf('.');
  return dot > 0
    ? { prefix: fileName.slice(0, dot), suffix: fileName.slice(dot) }
    : { prefix: fileName, suffix: '' };
}

// 提供仅在悬停或键盘聚焦时出现的消息复制操作。
export function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  async function copyMessage(): Promise<void> {
    try {
      await copyTextToClipboard(text);
    } catch {
      return;
    }
    setCopied(true);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setCopied(false);
    }, AGENT_UI_BEHAVIOR.copyFeedbackDurationMs);
  }
  return (
    <button
      className="message-copy"
      type="button"
      aria-label={copied ? '已复制消息' : '复制消息'}
      title={copied ? '已复制' : '复制消息'}
      onClick={() => void copyMessage()}
    >
      <span
        className="message-copy__icons"
        data-copied={copied ? 'true' : 'false'}
        aria-hidden="true"
      >
        <Copy className="message-copy__icon message-copy__icon--copy" size={14} />
        <Check className="message-copy__icon message-copy__icon--check" size={14} />
      </span>
    </button>
  );
}

type ConversationItem = AgentUiState['conversation'][number];
type AssistantItem = Extract<ConversationItem, { kind: 'assistant' }>;

type RenderedConversationItem = Extract<ConversationItem, { kind: 'user' }> | AssistantItem;

// 将图片以顶层遮罩形式展示，并统一处理点击遮罩、关闭按钮和 Esc 退出。
function ImageLightbox({ src, alt, onClose }: { src: string; alt: string; onClose: () => void }) {
  // 挂载到 document.body，避免页面层叠上下文（尤其是 Composer）覆盖全屏预览。
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return createPortal(
    <div
      className="image-lightbox"
      role="dialog"
      aria-modal="true"
      aria-label="图片预览"
      onMouseDown={(event) => {
        if (event.currentTarget === event.target) onClose();
      }}
    >
      <button
        type="button"
        className="image-lightbox__close"
        aria-label="关闭图片预览"
        title="关闭预览"
        onClick={onClose}
      >
        <X size={22} />
      </button>
      <img src={src} alt={alt} onMouseDown={(event) => event.stopPropagation()} />
    </div>,
    document.body,
  );
}

// Office、PDF、HTML 和普通文本统一展示在预览弹框中；HTML 复用 iframe 渲染。
function FilePreviewDialog({
  fileName,
  fileId,
  fileKind,
  mediaType,
  onClose,
}: {
  fileName: string;
  fileId: string;
  fileKind?: string;
  mediaType?: string;
  onClose: () => void;
}) {
  const isHtml = isHtmlFilePreview(fileKind, mediaType, fileName);
  const htmlPreviewUrl = isHtml ? getFilePreviewUrl(fileId) : null;
  const [content, setContent] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setContent(null);
    setError(null);
    if (isHtml) return;
    const controller = new AbortController();
    void getFilePreview(fileId, controller.signal)
      .then((result) => setContent(result.content))
      .catch((requestError: unknown) => {
        if ((requestError as Error).name !== 'AbortError')
          setError(requestError instanceof Error ? requestError.message : '文件预览不可用。');
      });
    return () => controller.abort();
  }, [fileId, isHtml]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  return createPortal(
    <div
      className="file-preview-dialog"
      role="dialog"
      aria-modal="true"
      aria-label={`${fileName}预览`}
      onMouseDown={(event) => {
        if (event.currentTarget === event.target) onClose();
      }}
    >
      <section
        className={`file-preview-dialog__panel ${isHtml ? 'file-preview-dialog__panel--html' : ''}`}
        onMouseDown={(event) => event.stopPropagation()}
      >
        <header className="file-preview-dialog__header">
          <div>
            <span
              className={`file-card-icon file-card-icon--${fileExtension(fileName).toLowerCase()}`}
            >
              {fileExtension(fileName)}
            </span>
            <strong title={fileName}>{fileName}</strong>
          </div>
          <button
            type="button"
            className="file-preview-dialog__close"
            aria-label="关闭文件预览"
            title="关闭预览"
            onClick={onClose}
          >
            <X size={19} />
          </button>
        </header>
        <div
          className={`file-preview-dialog__body ${isHtml ? 'file-preview-dialog__body--html' : ''}`}
        >
          {isHtml && htmlPreviewUrl ? (
            <HtmlPreviewPanel
              previewKey={fileId}
              fileName={fileName}
              previewUrl={htmlPreviewUrl}
              errorActions={
                <a
                  className="secondary-button"
                  href={htmlPreviewUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  在新窗口打开
                </a>
              }
            />
          ) : (
            <>
              {error ? <p className="file-preview-dialog__error">{error}</p> : null}
              {content === null && !error ? (
                <div
                  className="file-preview-dialog__loading"
                  role="status"
                  aria-label="正在加载文件预览"
                >
                  <LoaderCircle className="spin" size={18} />
                  <span>正在加载预览</span>
                </div>
              ) : null}
              {content !== null ? (
                fileName.toLowerCase().endsWith('.json') ? (
                  <pre className="file-preview-dialog__json">{content}</pre>
                ) : (
                  <DeliverableMarkdownPanel
                    content={content}
                    showFormatNotice={isNormalizedDocumentPreview('', fileName)}
                  />
                )
              ) : null}
            </>
          )}
        </div>
      </section>
    </div>,
    document.body,
  );
}

function ArtifactCard({
  block,
  runId,
  onFocusWorkbench,
}: {
  block: AssistantArtifactBlock;
  runId: string;
  onFocusWorkbench: (target: WorkbenchFocusTarget) => void;
}) {
  const statusLabel = artifactStatusLabel(block.status);
  return (
    <Artifact className="assistant-artifact-file">
      <ArtifactHeader>
        <button
          type="button"
          className="user-attachment-button user-attachment-document"
          aria-label={`在工作空间中查看 ${block.fileName}`}
          disabled={block.status !== 'ready'}
          onClick={() => {
            onFocusWorkbench({ kind: 'artifact', runId, artifactId: block.artifactId });
          }}
        >
          <span
            className={`file-card-icon file-card-icon--${fileExtension(block.fileName).toLowerCase()}`}
          >
            {fileExtension(block.fileName)}
          </span>
          <span className="user-attachment-document__details">
            <ArtifactTitle className="file-card-name" title={block.fileName}>
              <span className="file-card-name__prefix">{splitFileName(block.fileName).prefix}</span>
              <span className="file-card-name__suffix">{splitFileName(block.fileName).suffix}</span>
            </ArtifactTitle>
            <ArtifactDescription>
              {formatFileSize(block.size)}
              {block.versionNumber
                ? ` · v${block.versionNumber}${block.isCurrent ? ' · 当前版本' : ''}`
                : ''}
              {block.status === 'ready' ? '' : ` · ${statusLabel}`}
            </ArtifactDescription>
          </span>
        </button>
      </ArtifactHeader>
    </Artifact>
  );
}

// 将一个包含 Steer 边界标记的 assistant draft 拆成可混排的顶层消息。
// Steer 使用同一条 UserMessage 组件渲染，避免在 assistant 容器内维护第二套用户气泡。
function expandConversationItem(item: ConversationItem): RenderedConversationItem[] {
  if (item.kind !== 'assistant' || !item.blocks.some((block) => block.type === 'user_intervention'))
    return [item];
  const result: RenderedConversationItem[] = [];
  let assistantBlocks: AssistantItem['blocks'] = [];
  let segment = 0;
  const flushAssistant = () => {
    if (!assistantBlocks.length) return;
    result.push({ ...item, id: `${item.id}:segment:${segment++}`, blocks: assistantBlocks });
    assistantBlocks = [];
  };
  for (const block of item.blocks) {
    if (block.type !== 'user_intervention') {
      assistantBlocks.push(block);
      continue;
    }
    flushAssistant();
    result.push({
      id: `${item.id}:intervention:${block.inputId}`,
      kind: 'user',
      content: block.content,
      pendingInputId: block.inputId,
      pendingState: 'steer_applied',
      createdAt: item.createdAt,
    });
  }
  flushAssistant();
  return result;
}

function expandConversation(conversation: ConversationItem[]): RenderedConversationItem[] {
  return conversation.flatMap(expandConversationItem);
}

// 流式事件只会改变当前 Assistant Item；隔离消息行可以避免每个 token 重建整条历史消息树。
// 将用户附件作为独立媒体块展示，避免图片撑进文本消息气泡。
const UserMessage = memo(function UserMessage({
  item,
}: {
  item: Extract<ConversationItem, { kind: 'user' }>;
}) {
  // 用户消息将附件独立渲染在文本气泡上方，点击后打开全屏预览。
  const [preview, setPreview] = useState<AttachmentPreviewState | null>(null);
  const display = resolveUserMessageDisplay({
    content: item.content,
    skillNames: item.skillNames,
  });
  const copyText =
    display.skillNames.length && display.body
      ? display.body
      : display.skillNames.length
        ? `${display.skillNames.map((name) => `/${name}`).join(' ')}${display.body ? ` ${display.body}` : ''}`
        : item.content;
  return (
    <Message
      from="user"
      className="message message--user flex justify-end gap-3 text-text-primary"
      data-user-message-anchor={item.id}
    >
      <MessageContent className="user-message-content">
        {item.attachments?.length ? (
          <Attachments className="user-attachment-stack">
            {item.attachments.map((attachment) =>
              // 图片沿用缩略图预览，文本类附件展示文件卡片。
              attachment.fileKind === 'image' || attachment.mediaType.startsWith('image/') ? (
                <Attachment key={attachment.fileId}>
                  <button
                    type="button"
                    className="user-attachment-button"
                    aria-label={`预览${attachment.fileName}`}
                    onClick={() =>
                      attachment.previewUrl &&
                      setPreview({
                        kind: 'image',
                        src: attachment.previewUrl,
                        alt: attachment.fileName,
                      })
                    }
                  >
                    <img
                      src={attachment.previewUrl}
                      alt={attachment.fileName}
                      className="user-attachment-tile"
                    />
                  </button>
                </Attachment>
              ) : (
                <Attachment key={attachment.fileId}>
                  <button
                    type="button"
                    className="user-attachment-button user-attachment-document"
                    aria-label={`预览${attachment.fileName}`}
                    disabled={attachment.status !== 'ready'}
                    onClick={() => {
                      if (attachment.status !== 'ready') return;
                      setPreview({
                        kind: 'file',
                        fileId: attachment.fileId,
                        fileName: attachment.fileName,
                        fileKind: attachment.fileKind,
                        mediaType: attachment.mediaType,
                      });
                    }}
                  >
                    <span
                      className={`file-card-icon file-card-icon--${fileExtension(attachment.fileName).toLowerCase()}`}
                    >
                      {fileExtension(attachment.fileName)}
                    </span>
                    <span className="user-attachment-document__details">
                      <strong className="file-card-name">
                        <span className="file-card-name__prefix">
                          {splitFileName(attachment.fileName).prefix}
                        </span>
                        <span className="file-card-name__suffix">
                          {splitFileName(attachment.fileName).suffix}
                        </span>
                      </strong>
                      <small>{formatFileSize(attachment.size)}</small>
                    </span>
                  </button>
                </Attachment>
              ),
            )}
          </Attachments>
        ) : null}
        {display.skillNames.length || display.body ? (
          <div className="user-bubble">
            <div className="user-bubble__composition">
              <UserSkillMentions skillNames={display.skillNames} />
              {display.body ? <UserBubbleText body={display.body} /> : null}
            </div>
          </div>
        ) : null}
        <MessageActions className="message-actions">
          {item.pendingState === 'steer_pending' ? <span>等待下一步骤应用</span> : null}
          {item.pendingState === 'steer_applied' ? <span>已应用到当前任务</span> : null}
          {item.pendingState === 'follow_up_pending' ? <span>等待下一轮处理</span> : null}
          <span>{formatMessageTime(item.createdAt, item.time)}</span>
          <CopyButton text={copyText.trim()} />
        </MessageActions>
      </MessageContent>
      <AttachmentPreviewOverlay preview={preview} onClose={() => setPreview(null)} />
    </Message>
  );
});

const FEEDBACK_DISLIKE_REASONS = [
  '回答不准确',
  '未按要求执行',
  '信息过时',
  '格式/排版不佳',
] as const;

type MessageFeedbackInput = {
  rating: 'up' | 'down';
  reasons?: string[];
  comment?: string;
};

const AssistantMessage = memo(
  function AssistantMessage({
    item,
    showThinking,
    isAnimating,
    latest,
    onFocusWorkbench,
    onRetry,
    onRegenerate,
    onFeedback,
  }: {
    item: AssistantItem;
    showThinking: boolean;
    isAnimating: boolean;
    latest: boolean;
    onFocusWorkbench: (target: WorkbenchFocusTarget) => void;
    onRetry?: () => void;
    onRegenerate?: () => void;
    onFeedback?: (messageId: string, feedback: MessageFeedbackInput | null) => void;
  }) {
    const isCompletedMessage = !item.pending && item.deliveryStatus !== 'streaming';
    const workbenchRunId = item.runId ?? item.workbench?.runId;
    const canJumpToWorkbench = isCompletedMessage && Boolean(workbenchRunId);
    const { presentation, displayFinalText, copyText, messageSources } = useMemo(() => {
      const nextText = flattenAssistantText(item.blocks);
      const nextPresentation = presentAssistantBlocks(item.blocks);
      const stripped = canJumpToWorkbench
        ? extractTrailingAutoSourceSection(nextPresentation.finalText)
        : { content: nextPresentation.finalText, extractedSources: [] };
      const nextSources = canJumpToWorkbench
        ? resolveMessageSources(item.workbench?.sources, stripped.extractedSources)
        : [];
      return {
        presentation: nextPresentation,
        displayFinalText: stripped.content,
        copyText: nextText,
        messageSources: nextSources,
      };
    }, [canJumpToWorkbench, item.blocks, item.workbench?.sources]);
    const executions = useMemo(() => item.workbench?.executions ?? [], [item.workbench?.executions]);
    const messageWidgets = useMemo(() => collectMessageWidgets(executions), [executions]);
    const artifactBlocks = presentation.artifacts;
    const hasVisibleBlocks =
      presentation.process.length > 0 ||
      Boolean(presentation.pendingText) ||
      Boolean(presentation.finalText) ||
      artifactBlocks.length > 0;
    const [reasonOpen, setReasonOpen] = useState(false);
    const [selectedReasons, setSelectedReasons] = useState<string[]>(
      () => item.feedback?.reasons ?? [],
    );
    const [commentDraft, setCommentDraft] = useState(() => item.feedback?.comment ?? '');
    useEffect(() => {
      setSelectedReasons(item.feedback?.reasons ?? []);
      setCommentDraft(item.feedback?.comment ?? '');
    }, [item.feedback]);
    return (
      <Message from="assistant" className="message message--assistant flex gap-3 text-text-primary">
        <AssistantAvatar latest={latest} running={!isCompletedMessage} />
        <MessageContent className="assistant-content min-w-0 flex-1 text-text-primary">
          {item.deliveryStatus === 'cancelled' ? (
            <div className="assistant-delivery-status">
              <div className="assistant-delivery-status__row">
                <span>本次回答已取消</span>
                {onRetry ? (
                  <button
                    type="button"
                    className="assistant-delivery-retry-button"
                    onClick={onRetry}
                  >
                    <RotateCcw size={12} aria-hidden="true" />
                    <span>重试</span>
                  </button>
                ) : null}
              </div>
            </div>
          ) : item.deliveryStatus === 'failed' ? (
            <div className="assistant-delivery-status assistant-delivery-status--failed">
              <div className="assistant-delivery-status__row">
                <span>
                  本次回答未完成
                  {item.error?.detail ? `：${item.error.detail}` : '，请稍后重试。'}
                </span>
                {onRetry ? (
                  <button
                    type="button"
                    className="assistant-delivery-retry-button"
                    onClick={onRetry}
                  >
                    <RotateCcw size={12} aria-hidden="true" />
                    <span>重试</span>
                  </button>
                ) : null}
              </div>
              {item.error?.code ? (
                <details className="assistant-delivery-status__details">
                  <summary>查看技术详情</summary>
                  <code>{item.error.code}</code>
                </details>
              ) : null}
            </div>
          ) : null}
          {showThinking ? (
            <Shimmer
              className={hasVisibleBlocks ? 'sr-only' : 'assistant-thinking'}
              role="status"
              aria-label="AI 正在回复"
              aria-live="polite"
            >
              {hasVisibleBlocks ? 'AI 正在回复' : '正在思考中'}
            </Shimmer>
          ) : null}
          <div className="assistant-blocks">
            <AgentChainOfThought
              process={presentation.process}
              finalOutputVisible={Boolean(messageWidgets.length && presentation.finalText)}
              workbench={item.workbench}
              running={Boolean(item.pending) || item.deliveryStatus === 'streaming'}
              onFocusWorkbench={onFocusWorkbench}
            />
            {item.runId &&
            !item.workbench &&
            presentation.process.some((entry) => entry.kind === 'tool') ? (
              <button
                type="button"
                className="text-button"
                onClick={() => onFocusWorkbench({ kind: 'activity', runId: item.runId! })}
              >
                查看工具详情
              </button>
            ) : null}
            <RichMessageResponse
              executions={executions}
              widgets={messageWidgets}
              onFocusWorkbench={onFocusWorkbench}
              text={displayFinalText}
              pending={presentation.pendingText}
              isAnimating={
                isAnimating &&
                !isCompletedMessage &&
                item.deliveryStatus !== 'cancelled' &&
                item.deliveryStatus !== 'failed'
              }
              complete={isCompletedMessage}
              stopped={item.deliveryStatus === 'cancelled' || item.deliveryStatus === 'failed'}
            />
            {artifactBlocks.length ? (
              <div className="assistant-artifact-list">
                {artifactBlocks.map((block) => (
                  <ArtifactCard
                    key={block.id}
                    block={block}
                    runId={item.workbench?.runId ?? item.id}
                    onFocusWorkbench={onFocusWorkbench}
                  />
                ))}
              </div>
            ) : null}
          </div>
          <MessageActions
            className={`message-actions${messageSources.length ? ' message-actions--has-sources' : ''}`}
          >
            <span>{formatMessageTime(item.createdAt, item.time)}</span>
            {copyText ? <CopyButton text={copyText} /> : null}
            {isCompletedMessage && item.deliveryStatus === 'completed' && <SaveProjectReply messageId={item.id} text={copyText} />}
            {isCompletedMessage && onRegenerate ? (
              <button
                type="button"
                className="icon-button message-action-button"
                aria-label="重新生成"
                title="重新生成"
                onClick={onRegenerate}
              >
                <RotateCcw size={14} aria-hidden="true" />
              </button>
            ) : null}
            {isCompletedMessage && onFeedback ? (
              <>
                <button
                  type="button"
                  className={`icon-button message-action-button${item.feedback?.rating === 'up' ? ' is-active' : ''}`}
                  aria-label="有帮助"
                  title="有帮助"
                  aria-pressed={item.feedback?.rating === 'up'}
                  onClick={() => {
                    setReasonOpen(false);
                    onFeedback(item.id, item.feedback?.rating === 'up' ? null : { rating: 'up' });
                  }}
                >
                  <ThumbsUp size={14} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className={`icon-button message-action-button${item.feedback?.rating === 'down' ? ' is-active is-negative' : ''}`}
                  aria-label="需改进"
                  title="需改进"
                  aria-pressed={item.feedback?.rating === 'down'}
                  onClick={() => {
                    if (item.feedback?.rating === 'down') {
                      setReasonOpen(false);
                      onFeedback(item.id, null);
                    } else {
                      setReasonOpen(true);
                      onFeedback(item.id, {
                        rating: 'down',
                        reasons: selectedReasons,
                        ...(commentDraft.trim() ? { comment: commentDraft.trim() } : {}),
                      });
                    }
                  }}
                >
                  <ThumbsDown size={14} aria-hidden="true" />
                </button>
              </>
            ) : null}
            {canJumpToWorkbench && workbenchRunId && messageSources.length > 0 ? (
              <MessageSourcesControl
                sources={messageSources}
                runId={workbenchRunId}
                onFocusWorkbench={onFocusWorkbench}
              />
            ) : null}
          </MessageActions>
          {reasonOpen && isCompletedMessage && onFeedback ? (
            <div className="message-feedback-panel" role="region" aria-label="反馈原因">
              <div className="message-feedback-panel__header">
                <span className="message-feedback-panel__title">哪里可以做得更好？</span>
                <button
                  type="button"
                  className="icon-button message-feedback-panel__close-icon"
                  aria-label="关闭反馈"
                  onClick={() => setReasonOpen(false)}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </div>
              <div className="message-feedback-panel__chips">
                {FEEDBACK_DISLIKE_REASONS.map((reason) => {
                  const active = selectedReasons.includes(reason);
                  return (
                    <button
                      key={reason}
                      type="button"
                      className={`message-feedback-chip${active ? ' is-active' : ''}`}
                      aria-pressed={active}
                      onClick={() => {
                        setSelectedReasons((prev) =>
                          prev.includes(reason)
                            ? prev.filter((r) => r !== reason)
                            : [...prev, reason],
                        );
                      }}
                    >
                      {reason}
                    </button>
                  );
                })}
              </div>
              <div className="message-feedback-panel__row">
                <input
                  type="text"
                  className="message-feedback-panel__input"
                  placeholder="补充具体原因（可选）"
                  value={commentDraft}
                  onChange={(event) => setCommentDraft(event.target.value)}
                  maxLength={300}
                />
                <button
                  type="button"
                  className="message-feedback-panel__submit"
                  onClick={() => {
                    onFeedback(item.id, {
                      rating: 'down',
                      reasons: selectedReasons,
                      ...(commentDraft.trim() ? { comment: commentDraft.trim() } : {}),
                    });
                    setReasonOpen(false);
                  }}
                >
                  提交
                </button>
              </div>
            </div>
          ) : null}
        </MessageContent>
      </Message>
    );
  },
  // 回调由上层渲染时重新创建，但它只通过 ref 定位当前会话，不影响消息内容。
  (previous, next) =>
    previous.item === next.item &&
    previous.showThinking === next.showThinking &&
    previous.isAnimating === next.isAnimating &&
    previous.latest === next.latest &&
    Boolean(previous.onRetry) === Boolean(next.onRetry) &&
    Boolean(previous.onRegenerate) === Boolean(next.onRegenerate) &&
    Boolean(previous.onFeedback) === Boolean(next.onFeedback),
);

// 计划模式的唯一用户可见入口：运行期间在输入框上方显示当前步骤，悬停后展开完整计划。
function PlanFloatingCard({ plan, visible }: { plan?: PlanSnapshot; visible: boolean }) {
  if (!visible || !plan?.plan.length || plan.plan.every((step) => step.status === 'completed')) {
    return null;
  }

  const activeIndex = Math.max(
    0,
    plan.plan.findIndex((step) => step.status === 'in_progress'),
  );
  return (
    <div
      className="plan-floating"
      role="status"
      aria-label={`执行计划，第 ${activeIndex + 1} / ${plan.plan.length} 步`}
    >
      <div className="plan-floating__trigger" tabIndex={0}>
        <span className="plan-floating__indicator" aria-hidden="true">
          <LoaderCircle size={14} />
        </span>
        <span>
          第 {activeIndex + 1} / {plan.plan.length} 步
        </span>
      </div>
      <div className="plan-floating__details">
        {plan.explanation ? <p className="plan-floating__explanation">{plan.explanation}</p> : null}
        <ol>
          {plan.plan.map((step, index) => (
            <li
              key={`${index}-${step.step}`}
              className={`plan-floating__step plan-floating__step--${step.status}`}
            >
              <span className="plan-floating__step-icon" aria-hidden="true">
                {step.status === 'completed' ? (
                  <Check size={14} />
                ) : step.status === 'in_progress' ? (
                  <LoaderCircle className="spin" size={14} />
                ) : (
                  <span />
                )}
              </span>
              <span>{step.step}</span>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

// 展示运行中的 Follow-up 队列及其可用操作。
function FollowUpQueue({
  state,
  pendingInputs,
  submitting,
  onPromotePending,
  onEditPending,
  onCancelPending,
  onSendPending,
}: {
  state: AgentUiState;
  pendingInputs: PendingUserInputView[];
  submitting: boolean;
  onPromotePending?: (inputId: string) => void;
  onEditPending?: (item: PendingUserInputView) => void;
  onCancelPending?: (inputId: string) => void | Promise<boolean | void>;
  onSendPending?: (inputId: string) => void;
}) {
  const queuedInputs = pendingInputs.filter(
    (item) => item.status === 'pending' && item.kind === 'follow_up',
  );
  if (!queuedInputs.length) return null;

  const canSendPending =
    !submitting &&
    Boolean(onSendPending) &&
    !state.activeRunId &&
    (state.workbench?.activityStatus === 'failed' ||
      state.workbench?.activityStatus === 'cancelled' ||
      state.workbench?.activityStatus === 'completed');

  return (
    <section className="pending-input-stack" aria-label="待发消息">
      <div className="pending-input-queue__list">
        {queuedInputs.map((item) => (
          <article className="pending-input-card" key={item.id}>
            <div className="pending-input-card__content">
              <span title={item.content}>{item.content}</span>
            </div>
            <div className="pending-input-card__actions">
              {canSendPending ? (
                <button
                  className="pending-input-card__icon"
                  type="button"
                  aria-label="立即发送"
                  title="立即发送"
                  onClick={() => onSendPending?.(item.id)}
                >
                  <ArrowRight size={15} aria-hidden="true" />
                </button>
              ) : onPromotePending ? (
                <button
                  className="pending-input-card__icon"
                  type="button"
                  aria-label="调整方向"
                  title="立即插队发送（调整方向）"
                  onClick={() => onPromotePending(item.id)}
                >
                  <ArrowRight size={15} aria-hidden="true" />
                </button>
              ) : null}
              {onEditPending ? (
                <button
                  className="pending-input-card__icon"
                  type="button"
                  aria-label="编辑后续消息"
                  title="编辑后续消息"
                  onClick={() => onEditPending(item)}
                >
                  <Pencil size={14} aria-hidden="true" />
                </button>
              ) : null}
              {onCancelPending ? (
                <button
                  className="pending-input-card__icon"
                  type="button"
                  aria-label="删除后续消息"
                  title="删除后续消息"
                  onClick={() => onCancelPending(item.id)}
                >
                  <Trash2 size={14} aria-hidden="true" />
                </button>
              ) : null}
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}

type UserMessageAnchor = { id: string; index: number; order: number; preview: string };

function buildUserAnchorPreview(
  item: Extract<ConversationItem, { kind: 'user' }>,
  order: number,
): string {
  const display = resolveUserMessageDisplay({
    content: item.content,
    skillNames: item.skillNames,
  });
  const skillPrefix = display.skillNames.map((name) => `/${name}`).join(' ');
  const combined = [skillPrefix, display.body].filter(Boolean).join(' ');
  const normalized = combined.replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return item.attachments?.length ? `[附件 ×${item.attachments.length}]` : `第 ${order} 条提问`;
  }
  const chars = Array.from(normalized);
  return chars.length > 80 ? `${chars.slice(0, 80).join('')}…` : normalized;
}

function distanceFromBottom(node: HTMLElement): number {
  return Math.max(0, node.scrollHeight - node.scrollTop - node.clientHeight);
}

function conversationHasLiveOutput(
  submitting: boolean,
  conversation: RenderedConversationItem[],
): boolean {
  if (submitting) return true;
  return conversation.some(
    (item) =>
      item.kind === 'assistant' &&
      (Boolean(item.pending) || item.deliveryStatus === 'streaming'),
  );
}

type VirtualMeasurementCache = Array<{ start: number; size: number } | undefined>;

/** 虚拟列表下 user 消息可能未挂载，用测量缓存或估算 offset 计算导航刻度。 */
function estimateMessageRowOffset(
  virtualizer: { measurementsCache?: VirtualMeasurementCache },
  index: number,
  estimateSize: number,
  paddingStart: number,
): number {
  const cache = virtualizer.measurementsCache;
  if (cache?.[index]?.start != null) return cache[index]!.start;
  let offset = paddingStart;
  for (let i = 0; i < index; i += 1) {
    offset += cache?.[i]?.size ?? estimateSize;
  }
  return offset;
}

const VIRTUAL_ROW_ESTIMATE_PX = 120;
const VIRTUAL_PADDING_START_PX = 34;

function ConversationMessageNavigator({
  anchors,
  activeUserMessageId,
  onNavigate,
}: {
  anchors: UserMessageAnchor[];
  activeUserMessageId: string | null;
  onNavigate: (renderIndex: number) => void;
}) {
  const navRef = useRef<HTMLElement>(null);
  const listRef = useRef<HTMLOListElement>(null);
  // 列表内部滚动时，仅在对应方向还有隐藏刻度时显示边界渐隐。
  const [fade, setFade] = useState({ top: false, bottom: false });
  const [hoveredAnchor, setHoveredAnchor] = useState<{
    id: string;
    order: number;
    preview: string;
    top: number;
  } | null>(null);
  const syncFade = useCallback(() => {
    const list = listRef.current;
    if (!list) return;
    const top = list.scrollTop > 1;
    const bottom = list.scrollTop + list.clientHeight < list.scrollHeight - 1;
    setFade((current) =>
      current.top === top && current.bottom === bottom ? current : { top, bottom },
    );
  }, []);
  const showTooltip = useCallback((anchor: UserMessageAnchor, buttonEl: HTMLButtonElement) => {
    const nav = navRef.current;
    if (!nav) {
      setHoveredAnchor({ id: anchor.id, order: anchor.order, preview: anchor.preview, top: 0 });
      return;
    }
    const navRect = nav.getBoundingClientRect();
    const btnRect = buttonEl.getBoundingClientRect();
    const rawTop = btnRect.top + btnRect.height / 2 - navRect.top;
    const top = navRect.height > 36 ? Math.min(Math.max(18, rawTop), navRect.height - 18) : 0;
    setHoveredAnchor({ id: anchor.id, order: anchor.order, preview: anchor.preview, top });
  }, []);
  useLayoutEffect(() => {
    syncFade();
    const list = listRef.current;
    if (!list || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(syncFade);
    observer.observe(list);
    return () => observer.disconnect();
  }, [anchors.length, syncFade]);
  useEffect(() => {
    syncFade();
  }, [anchors.length, syncFade]);
  useEffect(() => {
    if (!activeUserMessageId) return;
    const activeButton = listRef.current?.querySelector(
      `[data-nav-anchor="${CSS.escape(activeUserMessageId)}"]`,
    );
    activeButton?.scrollIntoView({ block: 'nearest' });
  }, [activeUserMessageId, anchors.length]);
  if (anchors.length < 2) return null;
  return (
    <nav ref={navRef} className="conversation-message-nav" aria-label="对话定位">
      <ol
        ref={listRef}
        className={`conversation-message-nav__list${fade.top ? ' is-fade-top' : ''}${fade.bottom ? ' is-fade-bottom' : ''}`}
        onScroll={() => {
          syncFade();
          setHoveredAnchor(null);
        }}
      >
        {anchors.map((anchor) => (
          <li key={anchor.id}>
            <button
              type="button"
              data-nav-anchor={anchor.id}
              className={`conversation-message-nav__tick${activeUserMessageId === anchor.id ? ' is-active' : ''}`}
              aria-label={`跳转到第 ${anchor.order} 条提问`}
              aria-current={activeUserMessageId === anchor.id ? 'true' : undefined}
              onClick={() => onNavigate(anchor.index)}
              onMouseEnter={(event) => showTooltip(anchor, event.currentTarget)}
              onFocus={(event) => showTooltip(anchor, event.currentTarget)}
              onMouseLeave={() =>
                setHoveredAnchor((current) => (current?.id === anchor.id ? null : current))
              }
              onBlur={() =>
                setHoveredAnchor((current) => (current?.id === anchor.id ? null : current))
              }
            >
              <span className="conversation-message-nav__tick-line" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ol>
      {hoveredAnchor ? (
        <div
          className="conversation-message-nav__tooltip"
          role="tooltip"
          style={{ top: hoveredAnchor.top }}
        >
          <span className="conversation-message-nav__tooltip-order">#{hoveredAnchor.order}</span>
          <span className="conversation-message-nav__tooltip-text">{hoveredAnchor.preview}</span>
        </div>
      ) : null}
    </nav>
  );
}

function ConversationSessionSkeleton() {
  return (
    <div className="conversation-scroll-region flex min-h-0 flex-1 flex-col">
      <ConversationContent
        className="conversation-scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
        aria-busy="true"
        aria-label="加载会话"
      >
        <div className="message-list message-list--static mx-auto w-full max-w-chat conversation-session-skeleton">
          <div className="message message--user">
            <div className="user-message-content">
              <Skeleton className="h-[46px] w-[min(240px,58%)] rounded-[22px]" />
            </div>
          </div>
          <div className="message">
            <Skeleton className="h-8 w-8 shrink-0 rounded-lg" aria-hidden="true" />
            <div className="flex min-w-0 flex-1 flex-col gap-2.5 pt-0.5">
              <Skeleton className="h-3.5 w-[92%]" />
              <Skeleton className="h-3.5 w-[78%]" />
              <Skeleton className="h-3.5 w-[64%]" />
            </div>
          </div>
          <div className="message message--user">
            <div className="user-message-content">
              <Skeleton className="h-11 w-[min(180px,44%)] rounded-[22px]" />
            </div>
          </div>
          <div className="message">
            <Skeleton className="h-8 w-8 shrink-0 rounded-lg" aria-hidden="true" />
            <div className="flex min-w-0 flex-1 flex-col gap-2.5 pt-0.5">
              <Skeleton className="h-3.5 w-[88%]" />
              <Skeleton className="h-3.5 w-[72%]" />
            </div>
          </div>
        </div>
      </ConversationContent>
    </div>
  );
}

type ConversationProps = {
  projectHeading?: React.ReactNode;
  projectAssets?: React.ReactNode;
  state: AgentUiState;
  error: string | null;
  onDismissError: () => void;
  onFocusWorkbench: (target: WorkbenchFocusTarget) => void;
  prompt: string;
  submitting: boolean;
  serviceState: ServiceState;
  composerMode: 'new-run' | 'steer' | 'clarification' | 'disabled';
  onPromptChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>, promptOverride?: string) => void;
  onCancel?: () => void;
  onClarificationRespond?: (interruptId: string, answer: string) => void;
  onApprovalSubmit?: (interruptId: string, decisions: ToolApprovalDecision[]) => void;
  pendingInputs?: PendingUserInputView[];
  onPromotePending?: (inputId: string) => void;
  onCancelPending?: (inputId: string) => void | Promise<boolean | void>;
  onSendPending?: (inputId: string) => void;
  onReconnect?: () => void;
  reasoningEffort?: ReasoningEffort;
  models?: PublicModelConfig[];
  selectedModel?: string;
  onModelChange?: (model: string) => void;
  onReasoningEffortChange?: (value: ReasoningEffort) => void;
  attachments?: FileRef[];
  attachmentUploading?: boolean;
  onAttachmentSelected?: (files: File[]) => void;
  onAttachmentRemove?: (fileId: string) => void;
  onAttachmentRetry?: (fileId: string) => void;
  onAttachmentCancel?: (fileId: string) => void;
  scopeKey?: string;
  sessionLoading?: boolean;
  onLoadOlder?: () => void;
  loadingOlder?: boolean;
  hideComposer?: boolean;
  selectedSkills?: string[];
  onSkillsChange?: (skills: string[]) => void;
  pptMode?: boolean;
  pptStyleId?: PptStyleId;
  onTogglePptMode?: () => void;
  onSelectPptStyle?: (styleId: PptStyleId) => void;
  sessionId?: string | null;
  findOpen?: boolean;
  findQuery?: string;
  findTargetMessageId?: string | null;
  onFindOpenChange?: (open: boolean) => void;
  onFindQueryChange?: (query: string) => void;
  onFindTargetHandled?: () => void;
  onOpenGlobalSearch?: (initialQuery: string) => void;
  onLoadOlderUntilMessage?: (messageId: string) => Promise<boolean>;
  onRetryPrompt?: (prompt: string) => void;
  onRegenerate?: (assistantMessageId: string, prompt: string) => void;
  onFeedback?: (messageId: string, feedback: MessageFeedbackInput | null) => void;
};

/** Workbench Tab / focus 变化不必重绘整段对话（Streamdown 重绘是 click 300ms+ 的主因）。 */
function conversationPropsAreEqual(prev: ConversationProps, next: ConversationProps): boolean {
  const prevWb = prev.state.workbench;
  const nextWb = next.state.workbench;
  if (prev.prompt !== next.prompt) return false;
  if (prev.error !== next.error) return false;
  if (prev.submitting !== next.submitting) return false;
  if (prev.serviceState !== next.serviceState) return false;
  if (prev.composerMode !== next.composerMode) return false;
  if (prev.sessionLoading !== next.sessionLoading) return false;
  if (prev.scopeKey !== next.scopeKey) return false;
  if (prev.sessionId !== next.sessionId) return false;
  if (prev.findOpen !== next.findOpen) return false;
  if (prev.findQuery !== next.findQuery) return false;
  if (prev.findTargetMessageId !== next.findTargetMessageId) return false;
  if (prev.loadingOlder !== next.loadingOlder) return false;
  if (prev.onLoadOlder !== next.onLoadOlder) return false;
  if (prev.projectHeading !== next.projectHeading || prev.projectAssets !== next.projectAssets)
    return false;
  if (prev.hideComposer !== next.hideComposer) return false;
  if (prev.selectedModel !== next.selectedModel) return false;
  if (prev.reasoningEffort !== next.reasoningEffort) return false;
  if (prev.selectedSkills !== next.selectedSkills) return false;
  if (prev.pptMode !== next.pptMode) return false;
  if (prev.pptStyleId !== next.pptStyleId) return false;
  if (prev.models !== next.models) return false;
  if (prev.attachments !== next.attachments) return false;
  if (prev.attachmentUploading !== next.attachmentUploading) return false;
  if (prev.pendingInputs !== next.pendingInputs) return false;
  if (prev.state.conversation !== next.state.conversation) return false;
  if (prev.state.activeRunId !== next.state.activeRunId) return false;
  if (prev.state.activeInterrupt !== next.state.activeInterrupt) return false;
  if (prev.state.context !== next.state.context) return false;
  if (prevWb !== nextWb) {
    if (!prevWb || !nextWb) return false;
    if (prevWb.open !== nextWb.open) return false;
    if (prevWb.activityStatus !== nextWb.activityStatus) return false;
    if (prevWb.plan !== nextWb.plan) return false;
    if (prevWb.activeInterrupt !== nextWb.activeInterrupt) return false;
  }
  return true;
}

// 渲染消息时间线、内联工具活动、错误提示和 Composer。
function ConversationBody({
  projectHeading,
  projectAssets,
  state,
  error,
  onDismissError,
  onFocusWorkbench,
  prompt,
  submitting,
  serviceState,
  composerMode,
  onPromptChange,
  onSubmit,
  onCancel,
  onClarificationRespond,
  onApprovalSubmit,
  pendingInputs = [],
  onPromotePending,
  onCancelPending,
  onSendPending,
  onReconnect,
  reasoningEffort = 'high',
  models = [],
  selectedModel = '',
  onModelChange = () => undefined,
  onReasoningEffortChange = () => undefined,
  attachments = [],
  attachmentUploading = false,
  onAttachmentSelected,
  onAttachmentRemove,
  onAttachmentRetry,
  onAttachmentCancel,
  scopeKey = 'default',
  sessionLoading = false,
  onLoadOlder,
  loadingOlder = false,
  hideComposer = false,
  selectedSkills = [],
  onSkillsChange = () => undefined,
  pptMode = false,
  pptStyleId = 'freestyle',
  onTogglePptMode,
  onSelectPptStyle,
  sessionId = null,
  findOpen = false,
  findQuery,
  findTargetMessageId = null,
  onFindOpenChange,
  onFindQueryChange,
  onFindTargetHandled,
  onOpenGlobalSearch,
  onLoadOlderUntilMessage,
  onRetryPrompt,
  onRegenerate,
  onFeedback,
}: ConversationProps) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const messageListRef = useRef<HTMLDivElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const flashTimerRef = useRef<number | null>(null);
  const pendingTargetMessageIdRef = useRef<string | null>(null);
  const lastAutoScrolledQueryRef = useRef('');
  const [internalFindQuery, setInternalFindQuery] = useState('');
  const [activeMatchIndex, setActiveMatchIndex] = useState(0);
  const [highlightedMessageId, setHighlightedMessageId] = useState<string | null>(null);
  const [jumpingOlder, setJumpingOlder] = useState(false);
  const [injectedDraft, setInjectedDraft] = useState<{
    key: number;
    text: string;
    mode?: 'append' | 'replace';
  } | null>(null);
  const injectedDraftSeqRef = useRef(0);
  const handleEditPending = useCallback(
    async (item: PendingUserInputView) => {
      if (!onCancelPending) return;
      const ok = await onCancelPending(item.id);
      if (ok === false) return;
      injectedDraftSeqRef.current += 1;
      setInjectedDraft({ key: injectedDraftSeqRef.current, text: item.content });
    },
    [onCancelPending],
  );
  const [remoteSessionHits, setRemoteSessionHits] = useState<{
    key: string;
    messages: SessionSearchMessageHit[];
  }>({ key: '', messages: [] });
  const effectiveFindQuery = findQuery ?? internalFindQuery;
  const updateFindQuery = useCallback(
    (nextQuery: string) => {
      if (findQuery === undefined) setInternalFindQuery(nextQuery);
      onFindQueryChange?.(nextQuery);
    },
    [findQuery, onFindQueryChange],
  );
  const composerAnchorRef = useRef<HTMLDivElement>(null);
  const composerMeasureRef = useRef<HTMLDivElement>(null);
  const landingComposerTopRef = useRef<number | null>(null);
  const pendingLandingComposerAnimRef = useRef(false);
  const stickToBottomRef = useRef(true);
  const { follow, cancel: cancelScheduledAutoScroll } = useDampedScroll();
  const suppressStickToBottomUntilRef = useRef(0);
  const programmaticScrollUntilRef = useRef(0);
  const lastScrollTopRef = useRef(0);
  const touchStartYRef = useRef<number | null>(null);
  const preservedScrollTopRef = useRef<number | null>(null);
  const prevWorkbenchOpenRef = useRef(Boolean(state.workbench?.open));
  const prevLoadingOlderRef = useRef(false);
  const scrollHeightBeforeOlderRef = useRef(0);
  const needsInitialAnchorScrollRef = useRef(true);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const workbenchOpen = Boolean(state.workbench?.open);
  const renderedConversation = useMemo(
    () => expandConversation(state.conversation),
    [state.conversation],
  );
  const liveOutput = conversationHasLiveOutput(submitting, renderedConversation);
  const liveOutputRef = useRef(liveOutput);
  liveOutputRef.current = liveOutput;
  const prevConversationLengthRef = useRef(renderedConversation.length);
  const userMessageAnchors = useMemo(() => {
    let order = 0;
    return renderedConversation.flatMap((item, index) => {
      if (item.kind !== 'user') return [];
      order += 1;
      return [{ id: item.id, index, order, preview: buildUserAnchorPreview(item, order) }];
    });
  }, [renderedConversation]);
  const [activeUserMessageId, setActiveUserMessageId] = useState<string | null>(null);
  const latestAssistantId = [...renderedConversation]
    .reverse()
    .find((item) => item.kind === 'assistant')?.id;
  // 短会话保留普通 DOM，避免为少量消息引入虚拟化开销；长会话才启用窗口化渲染。
  const shouldVirtualize = renderedConversation.length > 40;
  // TanStack Virtual 返回带内部状态的方法，不能交给 React Compiler 自动记忆。
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: renderedConversation.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 120,
    getItemKey: (index) => renderedConversation[index]?.id ?? index,
    overscan: 6,
    paddingStart: 34,
    paddingEnd: 22,
    // JSDOM 没有真实布局尺寸；浏览器挂载后会由测量结果替换这个初始视口。
    initialRect: { width: 0, height: 800 },
    onChange: () => undefined,
  });
  const disengageStickToBottom = useCallback(() => {
    stickToBottomRef.current = false;
    programmaticScrollUntilRef.current = 0;
    cancelScheduledAutoScroll();
  }, [cancelScheduledAutoScroll]);
  const pauseAutoScroll = useCallback(() => {
    disengageStickToBottom();
    suppressStickToBottomUntilRef.current = performance.now() + 2_000;
    const node = scrollRef.current;
    if (node) preservedScrollTopRef.current = node.scrollTop;
  }, [disengageStickToBottom]);
  const restorePreservedScroll = useCallback(() => {
    const node = scrollRef.current;
    const top = preservedScrollTopRef.current;
    if (!node || top === null) return;
    node.scrollTop = top;
    lastScrollTopRef.current = node.scrollTop;
  }, []);
  const handleFocusWorkbench = useCallback(
    (target: WorkbenchFocusTarget) => {
      pauseAutoScroll();
      onFocusWorkbench(target);
    },
    [onFocusWorkbench, pauseAutoScroll],
  );
  const userMessageCount = useMemo(
    () => renderedConversation.filter((item) => item.kind === 'user').length,
    [renderedConversation],
  );
  const prevUserMessageCountRef = useRef(0);
  const scrollConversationToBottom = useCallback(
    (options?: { behavior?: ScrollBehavior }) => {
      const node = scrollRef.current;
      if (!node || renderedConversation.length === 0) return;
      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const effectiveBehavior: ScrollBehavior =
        options?.behavior === 'smooth' && !prefersReducedMotion ? 'smooth' : 'auto';
      programmaticScrollUntilRef.current =
        performance.now() + (effectiveBehavior === 'smooth' ? 600 : 80);
      if (shouldVirtualize) {
        virtualizer.scrollToIndex(renderedConversation.length - 1, {
          align: 'end',
          behavior: effectiveBehavior,
        });
      } else if (effectiveBehavior === 'smooth' && typeof node.scrollTo === 'function') {
        node.scrollTo({ top: node.scrollHeight, behavior: 'smooth' });
      } else {
        node.scrollTop = node.scrollHeight;
      }
      lastScrollTopRef.current = node.scrollTop;
    },
    [renderedConversation.length, shouldVirtualize, virtualizer],
  );
  const scrollToUserMessageAnchor = useCallback(
    (anchor: UserMessageAnchor, options?: { behavior?: ScrollBehavior }) => {
      const node = scrollRef.current;
      if (!node) return;
      const prefersReducedMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const effectiveBehavior: ScrollBehavior =
        options?.behavior === 'smooth' && !prefersReducedMotion ? 'smooth' : 'auto';
      programmaticScrollUntilRef.current =
        performance.now() + (effectiveBehavior === 'smooth' ? 600 : 80);
      if (shouldVirtualize) {
        virtualizer.scrollToIndex(anchor.index, {
          align: 'start',
          behavior: effectiveBehavior,
        });
      } else {
        const element = node.querySelector(
          `[data-user-message-anchor="${CSS.escape(anchor.id)}"]`,
        ) as HTMLElement | null;
        if (element) {
          if (effectiveBehavior === 'smooth') {
            if (typeof element.scrollIntoView === 'function') {
              element.scrollIntoView({ block: 'start', behavior: 'smooth' });
            }
          } else {
            const elementTop = element.getBoundingClientRect().top;
            const containerTop = node.getBoundingClientRect().top;
            if (elementTop !== 0 || containerTop !== 0) {
              node.scrollTop = Math.max(0, node.scrollTop + (elementTop - containerTop));
            } else if (typeof element.scrollIntoView === 'function') {
              element.scrollIntoView({ block: 'start', behavior: 'auto' });
            }
          }
        }
      }
      lastScrollTopRef.current = node.scrollTop;
      if (preservedScrollTopRef.current !== null) {
        preservedScrollTopRef.current = node.scrollTop;
      }
    },
    [shouldVirtualize, virtualizer],
  );
  const latestRenderedLengthRef = useRef(renderedConversation.length);
  const latestUserMessageCountRef = useRef(userMessageCount);
  const scrollConversationToBottomRef = useRef(scrollConversationToBottom);
  useLayoutEffect(() => {
    latestRenderedLengthRef.current = renderedConversation.length;
    latestUserMessageCountRef.current = userMessageCount;
    scrollConversationToBottomRef.current = scrollConversationToBottom;
  }, [renderedConversation.length, scrollConversationToBottom, userMessageCount]);
  function handleComposerSubmit(event: FormEvent<HTMLFormElement>, promptOverride?: string): void {
    setInjectedDraft(null);
    if (renderedConversation.length === 0) {
      pendingLandingComposerAnimRef.current = true;
      if (composerMeasureRef.current) {
        landingComposerTopRef.current = composerMeasureRef.current.getBoundingClientRect().top;
      }
    }
    onSubmit(event, promptOverride);
  }
  const syncActiveUserMessage = useCallback(() => {
    const node = scrollRef.current;
    if (!node || userMessageAnchors.length === 0) return;
    const scrollRectTop = node.getBoundingClientRect().top;
    const marker = scrollRectTop + 96;
    let activeId = userMessageAnchors[0]!.id;
    for (const anchor of userMessageAnchors) {
      const element = node.querySelector(
        `[data-user-message-anchor="${CSS.escape(anchor.id)}"]`,
      ) as HTMLElement | null;
      const top = element
        ? element.getBoundingClientRect().top
        : shouldVirtualize
          ? scrollRectTop +
            estimateMessageRowOffset(
              virtualizer,
              anchor.index,
              VIRTUAL_ROW_ESTIMATE_PX,
              VIRTUAL_PADDING_START_PX,
            ) -
            node.scrollTop
          : undefined;
      if (top === undefined) continue;
      if (top <= marker) activeId = anchor.id;
      else break;
    }
    setActiveUserMessageId(activeId);
  }, [shouldVirtualize, userMessageAnchors, virtualizer]);
  const syncScrollBottomState = useCallback(() => {
    const node = scrollRef.current;
    if (!node) return;
    const distance = distanceFromBottom(node);
    const isNearBottom = distance <= AGENT_UI_BEHAVIOR.stickToBottomThresholdPx;
    const now = performance.now();
    const delta = node.scrollTop - lastScrollTopRef.current;
    const scrolledUp = delta < -0.5 && distance > 0;
    const scrolledDown = delta > 0.5;
    if (Math.abs(delta) >= 0.5) {
      lastScrollTopRef.current = node.scrollTop;
    }

    if (scrolledUp) {
      disengageStickToBottom();
    } else if (isNearBottom) {
      programmaticScrollUntilRef.current = 0;
      if (scrolledDown && now >= suppressStickToBottomUntilRef.current) {
        stickToBottomRef.current = true;
      }
    } else if (
      Math.abs(delta) >= 0.5 &&
      now >= programmaticScrollUntilRef.current &&
      now >= suppressStickToBottomUntilRef.current
    ) {
      disengageStickToBottom();
    }

    const nextShow =
      distance > AGENT_UI_BEHAVIOR.scrollToBottomButtonThresholdPx &&
      now >= programmaticScrollUntilRef.current;
    setShowScrollToBottom((current) => (current === nextShow ? current : nextShow));
  }, [disengageStickToBottom]);
  const handleScrollToBottomClick = useCallback(() => {
    cancelScheduledAutoScroll();
    suppressStickToBottomUntilRef.current = 0;
    stickToBottomRef.current = true;
    setShowScrollToBottom(false);
    scrollConversationToBottom({ behavior: 'smooth' });
  }, [cancelScheduledAutoScroll, scrollConversationToBottom]);
  const navigateToUserMessage = useCallback(
    (renderIndex: number) => {
      disengageStickToBottom();
      if (shouldVirtualize) virtualizer.scrollToIndex(renderIndex, { align: 'start' });
      else {
        const messageId = renderedConversation[renderIndex]?.id;
        if (!messageId) return;
        const element = scrollRef.current?.querySelector(
          `[data-user-message-anchor="${CSS.escape(messageId)}"]`,
        );
        element?.scrollIntoView({ block: 'start', behavior: 'smooth' });
      }
      requestAnimationFrame(() => {
        syncActiveUserMessage();
        syncScrollBottomState();
      });
    },
    [
      disengageStickToBottom,
      renderedConversation,
      shouldVirtualize,
      syncActiveUserMessage,
      syncScrollBottomState,
      virtualizer,
    ],
  );
  function handleConversationScroll(): void {
    syncActiveUserMessage();
    syncScrollBottomState();
    if (findOpen && effectiveFindQuery.trim()) {
      requestAnimationFrame(() => {
        applyDomSearchHighlights(
          messageListRef.current,
          effectiveFindQuery,
          activeFindMatch?.messageId ?? null,
        );
      });
    }
  }
  useEffect(() => {
    syncActiveUserMessage();
    syncScrollBottomState();
  }, [renderedConversation.length, syncActiveUserMessage, syncScrollBottomState]);
  useLayoutEffect(() => {
    if (userMessageCount <= prevUserMessageCountRef.current) return;
    prevUserMessageCountRef.current = userMessageCount;
    if (renderedConversation.at(-1)?.kind !== 'user') return;
    if (performance.now() < suppressStickToBottomUntilRef.current) return;
    stickToBottomRef.current = true;
    setShowScrollToBottom(false);
    scrollConversationToBottom({ behavior: 'auto' });
  }, [renderedConversation, scrollConversationToBottom, userMessageCount]);

  useLayoutEffect(() => {
    if (prevWorkbenchOpenRef.current === workbenchOpen) return;
    if (workbenchOpen) pauseAutoScroll();
    prevWorkbenchOpenRef.current = workbenchOpen;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        restorePreservedScroll();
        syncActiveUserMessage();
        syncScrollBottomState();
      });
    });
  }, [
    pauseAutoScroll,
    restorePreservedScroll,
    syncActiveUserMessage,
    syncScrollBottomState,
    workbenchOpen,
  ]);

  useLayoutEffect(() => {
    if (loadingOlder && !prevLoadingOlderRef.current) {
      scrollHeightBeforeOlderRef.current = scrollRef.current?.scrollHeight ?? 0;
      pauseAutoScroll();
    }
    if (!loadingOlder && prevLoadingOlderRef.current && scrollRef.current) {
      const node = scrollRef.current;
      const delta = node.scrollHeight - scrollHeightBeforeOlderRef.current;
      if (delta > 0) node.scrollTop += delta;
      preservedScrollTopRef.current = node.scrollTop;
      lastScrollTopRef.current = node.scrollTop;
      requestAnimationFrame(() => {
        syncActiveUserMessage();
        syncScrollBottomState();
      });
    }
    prevLoadingOlderRef.current = loadingOlder;
  }, [loadingOlder, pauseAutoScroll, syncActiveUserMessage, syncScrollBottomState]);

  const shellRef = useRef<HTMLDivElement>(null);
  const heroRef = useRef<HTMLDivElement>(null);
  const [heroExiting, setHeroExiting] = useState(false);

  const isLandingSession = !sessionLoading && renderedConversation.length === 0;

  useLayoutEffect(() => {
    cancelScheduledAutoScroll();
    needsInitialAnchorScrollRef.current = true;
    pendingLandingComposerAnimRef.current = false;
    setInjectedDraft(null);
    prevConversationLengthRef.current = latestRenderedLengthRef.current;
    prevUserMessageCountRef.current = latestUserMessageCountRef.current;
    setHeroExiting(false);
    stickToBottomRef.current = true;
    programmaticScrollUntilRef.current = 0;
    lastScrollTopRef.current = 0;
    touchStartYRef.current = null;
    preservedScrollTopRef.current = null;
    suppressStickToBottomUntilRef.current = 0;
    prevWorkbenchOpenRef.current = false;
    setShowScrollToBottom(false);
    const measure = composerMeasureRef.current;
    if (measure) {
      measure.style.transition = '';
      measure.style.transform = '';
    }
  }, [cancelScheduledAutoScroll, scopeKey]);

  useLayoutEffect(() => {
    if (!needsInitialAnchorScrollRef.current) return;
    if (sessionLoading || renderedConversation.length === 0) return;
    needsInitialAnchorScrollRef.current = false;
    if (findTargetMessageId) return;
    if (liveOutput) {
      stickToBottomRef.current = true;
      setShowScrollToBottom(false);
      scrollConversationToBottom({ behavior: 'auto' });
      return;
    }
    const lastAnchor = userMessageAnchors.at(-1);
    if (lastAnchor) {
      disengageStickToBottom();
      scrollToUserMessageAnchor(lastAnchor, { behavior: 'auto' });
      setActiveUserMessageId(lastAnchor.id);
      syncScrollBottomState();
    } else {
      scrollConversationToBottom({ behavior: 'auto' });
    }
  }, [
    disengageStickToBottom,
    findTargetMessageId,
    liveOutput,
    renderedConversation.length,
    scrollConversationToBottom,
    scrollToUserMessageAnchor,
    sessionLoading,
    syncScrollBottomState,
    userMessageAnchors,
  ]);

  const wasLive = useRef(liveOutput);
  const followOrUpdateBottomVisibility = useCallback(() => {
    const live = liveOutputRef.current;
    const finishing = wasLive.current && !live;
    wasLive.current = live;
    const node = scrollRef.current;
    if (!node) return;
    if (
      (live || finishing) &&
      stickToBottomRef.current &&
      performance.now() >= suppressStickToBottomUntilRef.current
    ) {
      follow(node, () => {
        programmaticScrollUntilRef.current = performance.now() + 80;
        lastScrollTopRef.current = node.scrollTop;
        setShowScrollToBottom(false);
      });
      return;
    }
    const distance = distanceFromBottom(node);
    if (!live && distance > AGENT_UI_BEHAVIOR.stickToBottomThresholdPx) {
      stickToBottomRef.current = false;
    }
    if (performance.now() >= programmaticScrollUntilRef.current) {
      const nextShow = distance > AGENT_UI_BEHAVIOR.scrollToBottomButtonThresholdPx;
      setShowScrollToBottom((current) => (current === nextShow ? current : nextShow));
    }
  }, [follow]);

  useEffect(() => {
    followOrUpdateBottomVisibility();
  }, [followOrUpdateBottomVisibility, liveOutput, state.conversation, submitting, shouldVirtualize]);

  const hasConversationRows = renderedConversation.length > 0;
  useEffect(() => {
    const list = messageListRef.current;
    if (!list || typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(() => {
      followOrUpdateBottomVisibility();
    });
    observer.observe(list);
    return () => observer.disconnect();
  }, [followOrUpdateBottomVisibility, liveOutput, hasConversationRows, scopeKey, sessionLoading]);

  useEffect(() => {
    return () => {
      if (flashTimerRef.current !== null) {
        window.clearTimeout(flashTimerRef.current);
      }
      clearDomSearchHighlights();
    };
  }, []);

  const trimmedFindQuery = effectiveFindQuery.trim();
  const localFindMatches = useMemo(
    () =>
      findOpen && trimmedFindQuery
        ? searchLocalConversation(renderedConversation, trimmedFindQuery)
        : [],
    [findOpen, renderedConversation, trimmedFindQuery],
  );
  const loadedMessageIds = useMemo(() => {
    const ids = new Set<string>();
    for (const item of renderedConversation) {
      ids.add(item.id);
      const segIdx = item.id.indexOf(':segment:');
      if (segIdx > 0) ids.add(item.id.slice(0, segIdx));
    }
    return ids;
  }, [renderedConversation]);

  const remoteSearchKey =
    findOpen && trimmedFindQuery && sessionId && onLoadOlder
      ? `${sessionId}:${trimmedFindQuery}`
      : '';

  useEffect(() => {
    if (!remoteSearchKey || !sessionId) {
      setRemoteSessionHits({ key: '', messages: [] });
      return undefined;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void searchSessionsAndMessages(
        {
          query: trimmedFindQuery,
          scope: 'session',
          sessionId,
          limit: 100,
        },
        controller.signal,
      )
        .then((response) => {
          if (controller.signal.aborted) return;
          setRemoteSessionHits({ key: remoteSearchKey, messages: response.messages });
        })
        .catch(() => {
          if (!controller.signal.aborted) {
            setRemoteSessionHits({ key: remoteSearchKey, messages: [] });
          }
        });
    }, 250);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [remoteSearchKey, sessionId, trimmedFindQuery]);

  const findMatches = useMemo<ConversationSearchMatch[]>(() => {
    if (!findOpen || !trimmedFindQuery) return [];
    const remoteMessages =
      remoteSearchKey && remoteSessionHits.key === remoteSearchKey
        ? remoteSessionHits.messages
        : [];
    return mergeConversationMatches(localFindMatches, remoteMessages, loadedMessageIds);
  }, [
    findOpen,
    loadedMessageIds,
    localFindMatches,
    remoteSearchKey,
    remoteSessionHits,
    trimmedFindQuery,
  ]);

  const boundedMatchIndex =
    findMatches.length > 0 ? Math.min(activeMatchIndex, findMatches.length - 1) : 0;
  const activeFindMatch = findMatches[boundedMatchIndex] ?? null;

  const triggerMessageFlash = useCallback((messageId: string) => {
    setHighlightedMessageId(messageId);
    if (flashTimerRef.current !== null) {
      window.clearTimeout(flashTimerRef.current);
    }
    flashTimerRef.current = window.setTimeout(() => {
      flashTimerRef.current = null;
      setHighlightedMessageId((current) => (current === messageId ? null : current));
    }, 1_600);
  }, []);

  const scrollToRenderedRow = useCallback(
    (messageId: string, renderIndex: number) => {
      disengageStickToBottom();
      if (shouldVirtualize) {
        virtualizer.scrollToIndex(renderIndex, { align: 'center' });
      } else {
        const element = scrollRef.current?.querySelector(
          `[data-message-id="${CSS.escape(messageId)}"]`,
        );
        element?.scrollIntoView({ block: 'center', behavior: 'smooth' });
      }
      triggerMessageFlash(messageId);
      requestAnimationFrame(() => {
        syncActiveUserMessage();
        syncScrollBottomState();
        applyDomSearchHighlights(messageListRef.current, trimmedFindQuery, messageId);
      });
    },
    [
      disengageStickToBottom,
      shouldVirtualize,
      syncActiveUserMessage,
      syncScrollBottomState,
      triggerMessageFlash,
      trimmedFindQuery,
      virtualizer,
    ],
  );

  const jumpToMatch = useCallback(
    async (match: ConversationSearchMatch) => {
      if (match.renderIndex !== null) {
        scrollToRenderedRow(match.messageId, match.renderIndex);
        return;
      }
      if (!match.unloaded || !onLoadOlderUntilMessage) return;
      setJumpingOlder(true);
      pendingTargetMessageIdRef.current = match.messageId;
      try {
        const loaded = await onLoadOlderUntilMessage(match.messageId);
        if (!loaded) {
          pendingTargetMessageIdRef.current = null;
        }
      } finally {
        setJumpingOlder(false);
      }
    },
    [onLoadOlderUntilMessage, scrollToRenderedRow],
  );

  useEffect(() => {
    if (!findOpen) {
      lastAutoScrolledQueryRef.current = '';
      clearDomSearchHighlights();
      return;
    }
    findInputRef.current?.focus();
    findInputRef.current?.select();
  }, [findOpen]);

  useEffect(() => {
    if (!findOpen || !trimmedFindQuery) {
      clearDomSearchHighlights();
      return;
    }
    applyDomSearchHighlights(
      messageListRef.current,
      trimmedFindQuery,
      activeFindMatch?.messageId ?? null,
    );
  }, [activeFindMatch?.messageId, findOpen, renderedConversation, trimmedFindQuery]);

  // 输入新搜索词时，自动跳到第一条已加载的命中位置（避免仅因流式输出打断用户阅读）。
  useEffect(() => {
    if (!findOpen || !trimmedFindQuery || findTargetMessageId) return;
    if (lastAutoScrolledQueryRef.current === trimmedFindQuery) return;
    lastAutoScrolledQueryRef.current = trimmedFindQuery;
    setActiveMatchIndex(0);
    const firstLoaded = findMatches.find((item) => item.renderIndex !== null);
    if (firstLoaded && firstLoaded.renderIndex !== null) {
      scrollToRenderedRow(firstLoaded.messageId, firstLoaded.renderIndex);
    }
  }, [findMatches, findOpen, findTargetMessageId, scrollToRenderedRow, trimmedFindQuery]);

  // 响应全局搜索弹窗跳入某条具体消息（含未加载的更早历史分页）。
  useEffect(() => {
    if (!findTargetMessageId) return;
    const renderIndex = renderedConversation.findIndex(
      (item) =>
        item.id === findTargetMessageId || item.id.startsWith(`${findTargetMessageId}:segment:`),
    );
    if (renderIndex >= 0) {
      const targetId = renderedConversation[renderIndex]!.id;
      const matchIdx = findMatches.findIndex((item) => item.messageId === targetId);
      if (matchIdx >= 0) setActiveMatchIndex(matchIdx);
      scrollToRenderedRow(targetId, renderIndex);
      pendingTargetMessageIdRef.current = null;
      onFindTargetHandled?.();
      return;
    }
    if (onLoadOlderUntilMessage && pendingTargetMessageIdRef.current !== findTargetMessageId) {
      pendingTargetMessageIdRef.current = findTargetMessageId;
      setJumpingOlder(true);
      void onLoadOlderUntilMessage(findTargetMessageId)
        .then((loaded) => {
          if (!loaded) {
            pendingTargetMessageIdRef.current = null;
            onFindTargetHandled?.();
          }
        })
        .finally(() => setJumpingOlder(false));
    }
  }, [
    findMatches,
    findTargetMessageId,
    onFindTargetHandled,
    onLoadOlderUntilMessage,
    renderedConversation,
    scrollToRenderedRow,
  ]);

  // 补齐点击「更早历史」命中项后的待定位滚动。
  useEffect(() => {
    const pendingId = pendingTargetMessageIdRef.current;
    if (!pendingId || findTargetMessageId === pendingId) return;
    const renderIndex = renderedConversation.findIndex(
      (item) => item.id === pendingId || item.id.startsWith(`${pendingId}:segment:`),
    );
    if (renderIndex < 0) return;
    const targetId = renderedConversation[renderIndex]!.id;
    pendingTargetMessageIdRef.current = null;
    const matchIdx = findMatches.findIndex((item) => item.messageId === targetId);
    if (matchIdx >= 0) setActiveMatchIndex(matchIdx);
    scrollToRenderedRow(targetId, renderIndex);
  }, [findMatches, findTargetMessageId, renderedConversation, scrollToRenderedRow]);

  const stepFindMatch = useCallback(
    (delta: 1 | -1) => {
      if (!findMatches.length) return;
      const nextIdx = (boundedMatchIndex + delta + findMatches.length) % findMatches.length;
      setActiveMatchIndex(nextIdx);
      const target = findMatches[nextIdx];
      if (target) void jumpToMatch(target);
    },
    [boundedMatchIndex, findMatches, jumpToMatch],
  );

  useLayoutEffect(() => {
    if (!isLandingSession) return;
    const composer = composerMeasureRef.current;
    if (composer) landingComposerTopRef.current = composer.getBoundingClientRect().top;
  }, [isLandingSession, prompt, attachments.length, error]);

  useLayoutEffect(() => {
    const previousCount = prevConversationLengthRef.current;
    const count = renderedConversation.length;

    const measureEl = composerMeasureRef.current;
    const clearInlineMotion = () => {
      if (!measureEl) return;
      measureEl.style.transition = '';
      measureEl.style.transform = '';
    };

    if (count === 0) {
      prevConversationLengthRef.current = count;
      setHeroExiting(false);
      clearInlineMotion();
      return;
    }

    if (previousCount === 0 && count > 0) {
      prevConversationLengthRef.current = count;
      if (!pendingLandingComposerAnimRef.current) {
        clearInlineMotion();
        return;
      }
      pendingLandingComposerAnimRef.current = false;

      setHeroExiting(true);
      const measure = composerMeasureRef.current;
      const landingTop = landingComposerTopRef.current;

      if (measureEl && measure && landingTop !== null) {
        const deltaY = landingTop - measure.getBoundingClientRect().top;
        if (Math.abs(deltaY) > 2) {
          measureEl.style.transition = 'none';
          measureEl.style.transform = `translate3d(0, ${deltaY}px, 0)`;
          void measureEl.offsetHeight;
          measureEl.style.transition = '';
          requestAnimationFrame(() => {
            measureEl.style.transform = 'translate3d(0, 0, 0)';
          });
          const onTransitionEnd = (event: TransitionEvent) => {
            if (event.propertyName !== 'transform') return;
            measureEl.removeEventListener('transitionend', onTransitionEnd);
            clearInlineMotion();
          };
          measureEl.addEventListener('transitionend', onTransitionEnd);
          window.setTimeout(clearInlineMotion, 650);
        }
      }

      window.setTimeout(() => setHeroExiting(false), 380);
      return;
    }

    prevConversationLengthRef.current = count;
  }, [renderedConversation.length]);

  const errorNotice = error ? (
    <div className="error-notice" role="alert">
      <CircleAlert size={17} />
      <span>{error}</span>
      {onReconnect ? (
        <button className="text-button" type="button" onClick={onReconnect}>
          重新连接
        </button>
      ) : null}
      <button
        className="icon-button icon-button--small"
        type="button"
        aria-label="关闭错误提示"
        title="关闭错误提示"
        onClick={onDismissError}
      >
        <X size={15} />
      </button>
    </div>
  ) : null;

  const planFloatingVisible = Boolean(
    !hideComposer &&
    submitting &&
    ['running', 'queued', 'cancel_requested'].includes(
      state.workbench?.activityStatus ?? 'running',
    ) &&
    state.workbench?.plan?.plan.length &&
    !state.workbench.plan.plan.every((step) => step.status === 'completed'),
  );

  const composerArea = (
    <div className="composer-area mx-auto w-full max-w-chat bg-surface pb-6">
      {errorNotice}
      {hideComposer ? null : (
        <div className={`composer-wrap ${submitting ? 'is-running' : ''}`}>
          <PlanFloatingCard plan={state.workbench?.plan} visible={planFloatingVisible} />
          <FollowUpQueue
            state={state}
            pendingInputs={pendingInputs}
            submitting={submitting}
            onPromotePending={onPromotePending}
            onEditPending={onCancelPending ? handleEditPending : undefined}
            onCancelPending={onCancelPending}
            onSendPending={onSendPending}
          />
          <Composer
            key={scopeKey}
            prompt={prompt}
            injectedDraft={injectedDraft}
            submitting={submitting}
            serviceState={serviceState}
            mode={composerMode}
            onPromptChange={onPromptChange}
            onSubmit={handleComposerSubmit}
            onCancel={onCancel}
            activeInterrupt={state.activeInterrupt ?? state.workbench?.activeInterrupt}
            onClarificationRespond={onClarificationRespond}
            onApprovalSubmit={onApprovalSubmit}
            controlState={state.workbench?.activityStatus}
            reasoningEffort={reasoningEffort}
            models={models}
            selectedModel={selectedModel}
            onModelChange={onModelChange}
            onReasoningEffortChange={onReasoningEffortChange}
            attachments={attachments}
            attachmentUploading={attachmentUploading}
            onAttachmentSelected={onAttachmentSelected}
            onAttachmentRemove={onAttachmentRemove}
            onAttachmentRetry={onAttachmentRetry}
            onAttachmentCancel={onAttachmentCancel}
            context={state.context}
            selectedSkills={selectedSkills}
            onSkillsChange={onSkillsChange}
            pptMode={pptMode}
            pptStyleId={pptStyleId}
            onTogglePptMode={onTogglePptMode}
            onSelectPptStyle={onSelectPptStyle}
            showInlineGallery={!isLandingSession}
          />
        </div>
      )}
    </div>
  );

  const showComposerAnchor = !hideComposer || Boolean(error);

  return (
    <AiConversation
      className="conversation conversation-font-scope flex min-h-0 min-w-0 flex-1 flex-col bg-surface text-text-primary"
      aria-label="对话"
    >
      <div ref={shellRef} className="conversation-shell relative flex min-h-0 flex-1 flex-col">
        {sessionLoading ? (
          <ConversationSessionSkeleton />
        ) : renderedConversation.length > 0 ? (
          <div className="conversation-scroll-region">
            <ConversationMessageNavigator
              anchors={userMessageAnchors}
              activeUserMessageId={activeUserMessageId}
              onNavigate={navigateToUserMessage}
            />
            <ConversationContent
              className="conversation-scroll min-h-0 flex-1 overflow-x-hidden overflow-y-auto"
              ref={scrollRef}
              onScroll={handleConversationScroll}
              onWheel={(event) => {
                if (event.deltaY < 0) {
                  disengageStickToBottom();
                } else {
                  programmaticScrollUntilRef.current = 0;
                }
              }}
              onTouchStart={(event) => {
                programmaticScrollUntilRef.current = 0;
                touchStartYRef.current = event.touches[0]?.clientY ?? null;
              }}
              onTouchMove={(event) => {
                const currentY = event.touches[0]?.clientY;
                if (
                  touchStartYRef.current !== null &&
                  currentY !== undefined &&
                  currentY > touchStartYRef.current + 2
                ) {
                  disengageStickToBottom();
                }
              }}
              onTouchEnd={() => {
                touchStartYRef.current = null;
              }}
              onTouchCancel={() => {
                touchStartYRef.current = null;
              }}
              onMouseEnter={(event) => event.currentTarget.classList.add('is-scroll-active')}
              onMouseLeave={(event) => event.currentTarget.classList.remove('is-scroll-active')}
            >
              {onLoadOlder ? (
                <div className="mx-auto w-full max-w-chat px-4 py-3 text-center">
                  <button
                    className="text-button"
                    type="button"
                    onClick={onLoadOlder}
                    disabled={loadingOlder}
                  >
                    {loadingOlder ? '正在加载更早消息…' : '加载更早消息'}
                  </button>
                </div>
              ) : null}
              <div
                ref={messageListRef}
                className={`message-list mx-auto w-full max-w-chat ${shouldVirtualize ? '' : 'message-list--static'}`}
                style={shouldVirtualize ? { height: virtualizer.getTotalSize() } : undefined}
              >
                {shouldVirtualize
                  ? virtualizer.getVirtualItems().map((virtualRow) => {
                      const item = renderedConversation[virtualRow.index];
                      if (!item) return null;
                      const precedingUserPrompt =
                        item.kind === 'assistant' && !submitting && !hideComposer
                          ? (() => {
                              for (let i = virtualRow.index - 1; i >= 0; i -= 1) {
                                const prev = renderedConversation[i];
                                if (prev?.kind === 'user' && prev.content.trim()) {
                                  return prev.content;
                                }
                              }
                              return '';
                            })()
                          : '';
                      const isFailedOrCancelled =
                        item.kind === 'assistant' &&
                        (item.deliveryStatus === 'failed' || item.deliveryStatus === 'cancelled');
                      const canRegenerate =
                        item.kind === 'assistant' &&
                        item.id === latestAssistantId &&
                        !item.pending &&
                        item.deliveryStatus !== 'streaming' &&
                        !isFailedOrCancelled &&
                        Boolean(precedingUserPrompt) &&
                        Boolean(onRegenerate);
                      return (
                        <div
                          className={`message-list__row${highlightedMessageId === item.id ? ' message-list__row--search-target' : ''}`}
                          data-index={virtualRow.index}
                          data-message-id={item.id}
                          key={virtualRow.key}
                          ref={virtualizer.measureElement}
                          style={{ transform: `translateY(${virtualRow.start}px)` }}
                        >
                          {item.kind === 'user' ? (
                            <UserMessage item={item} />
                          ) : (
                            <AssistantMessage
                              item={item}
                              showThinking={
                                Boolean(item.pending) ||
                                (submitting && item.id === latestAssistantId)
                              }
                              latest={item.id === latestAssistantId}
                              isAnimating={liveOutput && item.id === latestAssistantId}
                              onFocusWorkbench={handleFocusWorkbench}
                              onRetry={
                                isFailedOrCancelled && precedingUserPrompt
                                  ? item.id === latestAssistantId && onRegenerate
                                    ? () => onRegenerate(item.id, precedingUserPrompt)
                                    : onRetryPrompt
                                      ? () => onRetryPrompt(precedingUserPrompt)
                                      : undefined
                                  : undefined
                              }
                              onRegenerate={
                                canRegenerate
                                  ? () => onRegenerate!(item.id, precedingUserPrompt)
                                  : undefined
                              }
                              onFeedback={onFeedback}
                            />
                          )}
                        </div>
                      );
                    })
                  : renderedConversation.map((item, rowIndex) => {
                      const precedingUserPrompt =
                        item.kind === 'assistant' && !submitting && !hideComposer
                          ? (() => {
                              for (let i = rowIndex - 1; i >= 0; i -= 1) {
                                const prev = renderedConversation[i];
                                if (prev?.kind === 'user' && prev.content.trim()) {
                                  return prev.content;
                                }
                              }
                              return '';
                            })()
                          : '';
                      const isFailedOrCancelled =
                        item.kind === 'assistant' &&
                        (item.deliveryStatus === 'failed' || item.deliveryStatus === 'cancelled');
                      const canRegenerate =
                        item.kind === 'assistant' &&
                        item.id === latestAssistantId &&
                        !item.pending &&
                        item.deliveryStatus !== 'streaming' &&
                        !isFailedOrCancelled &&
                        Boolean(precedingUserPrompt) &&
                        Boolean(onRegenerate);
                      return (
                        <div
                          className={`message-list__row message-list__row--static${highlightedMessageId === item.id ? ' message-list__row--search-target' : ''}`}
                          data-message-id={item.id}
                          key={item.id}
                        >
                          {item.kind === 'user' ? (
                            <UserMessage item={item} />
                          ) : (
                            <AssistantMessage
                              item={item}
                              showThinking={
                                Boolean(item.pending) || (submitting && item.id === latestAssistantId)
                              }
                              latest={item.id === latestAssistantId}
                              isAnimating={liveOutput && item.id === latestAssistantId}
                              onFocusWorkbench={handleFocusWorkbench}
                              onRetry={
                                isFailedOrCancelled && precedingUserPrompt
                                  ? item.id === latestAssistantId && onRegenerate
                                    ? () => onRegenerate(item.id, precedingUserPrompt)
                                    : onRetryPrompt
                                      ? () => onRetryPrompt(precedingUserPrompt)
                                      : undefined
                                  : undefined
                              }
                              onRegenerate={
                                canRegenerate
                                  ? () => onRegenerate!(item.id, precedingUserPrompt)
                                  : undefined
                              }
                              onFeedback={onFeedback}
                            />
                          )}
                        </div>
                      );
                    })}
              </div>
            </ConversationContent>
            {findOpen ? (
              <div className="conversation-find-bar" role="search" aria-label="在当前对话中查找">
                <div className="conversation-find-bar__row">
                  <Search className="conversation-find-bar__icon" size={14} aria-hidden="true" />
                  <input
                    ref={findInputRef}
                    type="text"
                    className="conversation-find-bar__input"
                    aria-label="在当前对话中查找"
                    placeholder="查找当前对话…"
                    value={effectiveFindQuery}
                    onChange={(event) => {
                      updateFindQuery(event.target.value);
                      setActiveMatchIndex(0);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === 'Escape') {
                        event.preventDefault();
                        onFindOpenChange?.(false);
                        return;
                      }
                      if (event.key === 'Enter') {
                        event.preventDefault();
                        stepFindMatch(event.shiftKey ? -1 : 1);
                      }
                    }}
                  />
                  {jumpingOlder ? (
                    <LoaderCircle className="spin conversation-find-bar__spinner" size={13} aria-label="加载历史消息" />
                  ) : null}
                  <span className="conversation-find-bar__count" aria-live="polite">
                    {trimmedFindQuery
                      ? `${findMatches.length > 0 ? boundedMatchIndex + 1 : 0} / ${findMatches.length}`
                      : ''}
                  </span>
                  <button
                    type="button"
                    className="conversation-find-bar__btn"
                    aria-label="上一处"
                    title="上一处 (Shift+Enter)"
                    disabled={!findMatches.length || jumpingOlder}
                    onClick={() => stepFindMatch(-1)}
                  >
                    <ChevronUp size={15} />
                  </button>
                  <button
                    type="button"
                    className="conversation-find-bar__btn"
                    aria-label="下一处"
                    title="下一处 (Enter)"
                    disabled={!findMatches.length || jumpingOlder}
                    onClick={() => stepFindMatch(1)}
                  >
                    <ChevronDown size={15} />
                  </button>
                  <button
                    type="button"
                    className="conversation-find-bar__btn"
                    aria-label="关闭查找"
                    title="关闭 (Esc)"
                    onClick={() => onFindOpenChange?.(false)}
                  >
                    <X size={15} />
                  </button>
                </div>
                {trimmedFindQuery && findMatches.length === 0 && onOpenGlobalSearch ? (
                  <button
                    type="button"
                    className="conversation-find-bar__global-link"
                    onClick={() => {
                      onFindOpenChange?.(false);
                      onOpenGlobalSearch(trimmedFindQuery);
                    }}
                  >
                    在全部会话中搜索“{trimmedFindQuery}”
                  </button>
                ) : null}
              </div>
            ) : null}
            {showScrollToBottom ? (
              <div
                className={`conversation-scroll-bottom-float${planFloatingVisible ? ' is-above-plan' : ''}`}
              >
                <button
                  type="button"
                  className={`conversation-scroll-bottom-fab${submitting ? ' is-streaming' : ''}`}
                  aria-label="滚动到底部"
                  title={submitting ? '回到底部查看最新回复' : '滚动到底部'}
                  onClick={handleScrollToBottomClick}
                >
                  <span className="conversation-scroll-bottom-fab__arrow" aria-hidden="true">
                    <ArrowDown size={16} strokeWidth={2} aria-hidden="true" />
                  </span>
                  {submitting ? (
                    <span className="conversation-scroll-bottom-fab__dots" aria-hidden="true">
                      <span className="conversation-scroll-bottom-fab__dot" />
                      <span className="conversation-scroll-bottom-fab__dot" />
                      <span className="conversation-scroll-bottom-fab__dot" />
                    </span>
                  ) : null}
                </button>
              </div>
            ) : null}
          </div>
        ) : null}

        {showComposerAnchor ? (
          <div
            ref={composerAnchorRef}
            className={
              isLandingSession
                ? 'conversation-landing-stack flex min-h-0 flex-1 flex-col items-center justify-start gap-0 overflow-y-auto px-5'
                : 'composer-anchor relative mt-auto flex w-full shrink-0 justify-center px-5'
            }
          >
            {isLandingSession
              ? projectHeading ?? (
              <LandingHero
                heroRef={heroRef}
                active={submitting || Boolean(state.activeInterrupt)}
              />
            ) : null}
            <div ref={composerMeasureRef} className="composer-measure mx-auto w-full">
              {composerArea}
            </div>
            {isLandingSession && pptMode && !submitting && !hideComposer && onSelectPptStyle ? (
              <div key="ppt-panel" className="landing-mode-panel landing-mode-panel--ppt">
                <PptTemplateGallery selectedStyleId={pptStyleId} onSelect={onSelectPptStyle} />
              </div>
            ) : isLandingSession && !submitting && !hideComposer ? projectAssets ?? (
              <div key="starters-panel" className="landing-below-composer">
                <div className="starter-prompts" role="group" aria-label="推荐任务">
                  {STARTER_PROMPTS.map((starter, index) => {
                    const Icon =
                      starter.icon === 'research'
                        ? Globe
                        : starter.icon === 'document'
                          ? FileText
                          : starter.icon === 'slides'
                            ? Presentation
                            : LayoutTemplate;
                    const isPptStarter = starter.id === 'ppt-deck' && Boolean(onTogglePptMode);
                    const isActive = isPptStarter && pptMode;
                    return (
                      <button
                        key={starter.id}
                        type="button"
                        data-tone={starter.icon}
                        style={{ '--starter-index': index } as CSSProperties}
                        aria-pressed={isPptStarter ? isActive : undefined}
                        className={`starter-prompt-chip${isActive ? ' is-active' : ''}`}
                        onClick={() => {
                          if (isPptStarter && onTogglePptMode) {
                            onTogglePptMode();
                            return;
                          }
                          injectedDraftSeqRef.current += 1;
                          setInjectedDraft({
                            key: injectedDraftSeqRef.current,
                            text: starter.prompt,
                            mode: 'replace',
                          });
                        }}
                      >
                        <span className="starter-prompt-chip__icon" aria-hidden="true">
                          <Icon size={14} strokeWidth={1.8} />
                        </span>
                        <span className="starter-prompt-chip__label">{starter.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        {heroExiting ? (
          <div className="conversation-landing-layer conversation-landing-layer--exit pointer-events-none absolute inset-0 z-20 flex items-center justify-center px-5">
            <LandingHero active={submitting || Boolean(state.activeInterrupt)} />
          </div>
        ) : null}
      </div>
    </AiConversation>
  );
}

export const Conversation = memo(ConversationBody, conversationPropsAreEqual);

export function Composer({
  prompt,
  injectedDraft,
  submitting,
  serviceState,
  mode,
  onPromptChange,
  onSubmit,
  onCancel,
  activeInterrupt,
  onClarificationRespond,
  onApprovalSubmit,
  controlState,
  reasoningEffort = 'high',
  models = [],
  selectedModel = '',
  onModelChange = () => undefined,
  onReasoningEffortChange = () => undefined,
  attachments = [],
  attachmentUploading = false,
  onAttachmentSelected,
  onAttachmentRemove,
  onAttachmentRetry,
  onAttachmentCancel,
  context,
  selectedSkills: _selectedSkills = [],
  onSkillsChange = () => undefined,
  pptMode = false,
  pptStyleId = 'freestyle',
  onTogglePptMode,
  onSelectPptStyle,
  showInlineGallery = false,
}: {
  prompt: string;
  injectedDraft?: { key: number; text: string; mode?: 'append' | 'replace' } | null;
  submitting: boolean;
  serviceState: ServiceState;
  mode: 'new-run' | 'steer' | 'clarification' | 'disabled';
  onPromptChange?: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>, promptOverride?: string) => void;
  onCancel?: () => void;
  activeInterrupt?: InterruptSnapshot;
  onClarificationRespond?: (interruptId: string, answer: string) => void;
  onApprovalSubmit?: (interruptId: string, decisions: ToolApprovalDecision[]) => void;
  controlState?: WorkbenchState['activityStatus'];
  reasoningEffort?: ReasoningEffort;
  models?: PublicModelConfig[];
  selectedModel?: string;
  onModelChange?: (model: string) => void;
  onReasoningEffortChange?: (value: ReasoningEffort) => void;
  attachments?: FileRef[];
  attachmentUploading?: boolean;
  onAttachmentSelected?: (files: File[]) => void;
  onAttachmentRemove?: (fileId: string) => void;
  onAttachmentRetry?: (fileId: string) => void;
  onAttachmentCancel?: (fileId: string) => void;
  context?: RunContextDebug;
  selectedSkills?: string[];
  onSkillsChange?: (skills: string[]) => void;
  pptMode?: boolean;
  pptStyleId?: PptStyleId;
  onTogglePptMode?: () => void;
  onSelectPptStyle?: (styleId: PptStyleId) => void;
  showInlineGallery?: boolean;
}) {
  void _selectedSkills;
  const [draftPrompt, setDraftPrompt] = useState(prompt);
  const [editorResetKey, setEditorResetKey] = useState(() => (prompt.trim() ? 1 : 0));
  const [seedPlainText, setSeedPlainText] = useState(() => prompt);
  const lastInjectedDraftKeyRef = useRef<number | null>(null);
  const composerFormRef = useRef<HTMLFormElement>(null);
  const composerEditorRef = useRef<SkillPromptEditorHandle>(null);
  const composerDragDepthRef = useRef(0);
  const [composerDragOver, setComposerDragOver] = useState(false);
  const [interruptState, setInterruptState] = useState<{
    interruptId?: string;
    answer: string;
    submitting: boolean;
  }>({ answer: '', submitting: false });
  const fileInputRef = useRef<HTMLInputElement>(null);
  const addMenuRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [composerPanel, setComposerPanel] = useState<'all' | 'skills' | null>(null);
  const [composerPanelClosing, setComposerPanelClosing] = useState(false);
  const [panelLayout, setPanelLayout] = useState<{ placement: 'top' | 'bottom'; maxHeight?: number }>({
    placement: 'top',
  });
  const panelCloseTimerRef = useRef<number | null>(null);
  const [attachmentPreview, setAttachmentPreview] = useState<AttachmentPreviewState | null>(null);
  const currentInterruptState =
    interruptState.interruptId === activeInterrupt?.interruptId
      ? interruptState
      : { answer: '', submitting: false };
  const draftPromptRef = useRef(prompt);
  const updateDraftPrompt = useCallback((value: string) => {
    draftPromptRef.current = value;
    setDraftPrompt(value);
  }, []);
  useLayoutEffect(() => {
    if (!injectedDraft || injectedDraft.key === lastInjectedDraftKeyRef.current) return;
    lastInjectedDraftKeyRef.current = injectedDraft.key;
    const nextText =
      injectedDraft.mode === 'replace'
        ? injectedDraft.text
        : draftPromptRef.current.trim()
          ? `${draftPromptRef.current}\n${injectedDraft.text}`
          : injectedDraft.text;
    setSeedPlainText(nextText);
    updateDraftPrompt(nextText);
    onPromptChange?.(nextText);
    if (composerEditorRef.current) {
      composerEditorRef.current.setPlainText(nextText, true);
    } else {
      setEditorResetKey((k) => k + 1);
    }
  }, [injectedDraft, updateDraftPrompt, onPromptChange]);
  const submitDraft = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      onSubmit(event, draftPrompt);
      setSeedPlainText('');
      updateDraftPrompt('');
      onSkillsChange?.([]);
      composerEditorRef.current?.clear();
    },
    [onSubmit, draftPrompt, updateDraftPrompt, onSkillsChange],
  );
  const closeComposerPanel = useCallback(() => {
    if (!composerPanel || composerPanelClosing) return;
    setComposerPanelClosing(true);
    panelCloseTimerRef.current = window.setTimeout(() => {
      setComposerPanel(null);
      setComposerPanelClosing(false);
      panelCloseTimerRef.current = null;
    }, 140);
  }, [composerPanel, composerPanelClosing]);
  const updateInterruptState = (update: Partial<typeof currentInterruptState>) => {
    setInterruptState({
      interruptId: activeInterrupt?.interruptId,
      answer: currentInterruptState.answer,
      submitting: currentInterruptState.submitting,
      ...update,
    });
  };
  const attachmentModelUnsupported = Boolean(
    // 只有图片附件需要模型支持 Vision。
    attachments.some(
      (attachment) => attachment.fileKind === 'image' || attachment.mediaType.startsWith('image/'),
    ) &&
    selectedModel &&
    !models.find((model) => model.id === selectedModel)?.supportsVision,
  );
  const canUseImageAttachments = mode === 'new-run' && !activeInterrupt;
  const canPasteAttachments =
    canUseImageAttachments &&
    !submitting &&
    !attachmentUploading &&
    serviceState === 'ready' &&
    controlState !== 'waiting_for_user';
  useLayoutEffect(() => {
    if (!composerPanel) return undefined;
    const findClipContainer = (node: HTMLElement | null): HTMLElement | null => {
      let current = node?.parentElement ?? null;
      while (current) {
        const overflowY = window.getComputedStyle(current).overflowY;
        if (
          overflowY === 'auto' ||
          overflowY === 'scroll' ||
          overflowY === 'hidden' ||
          overflowY === 'clip'
        ) {
          return current;
        }
        current = current.parentElement;
      }
      return null;
    };
    const clipContainer = findClipContainer(composerFormRef.current);
    const updatePanelLayout = () => {
      const rect = composerFormRef.current?.getBoundingClientRect();
      if (!rect) return;
      const clipRect = clipContainer
        ? clipContainer.getBoundingClientRect()
        : { top: 0, bottom: window.innerHeight };
      const clipTop = Math.max(0, clipRect.top);
      const clipBottom = Math.min(window.innerHeight, clipRect.bottom);
      const spaceAbove = rect.top - clipTop - 16;
      const spaceBelow = clipBottom - rect.bottom - 16;
      if (spaceAbove < 280 && spaceBelow > spaceAbove) {
        setPanelLayout({
          placement: 'bottom',
          maxHeight: Math.min(380, Math.max(160, Math.floor(spaceBelow))),
        });
      } else {
        setPanelLayout({
          placement: 'top',
          maxHeight: Math.min(380, Math.max(160, Math.floor(spaceAbove))),
        });
      }
    };
    updatePanelLayout();
    window.addEventListener('resize', updatePanelLayout);
    clipContainer?.addEventListener('scroll', updatePanelLayout, { passive: true });
    return () => {
      window.removeEventListener('resize', updatePanelLayout);
      clipContainer?.removeEventListener('scroll', updatePanelLayout);
    };
  }, [composerPanel]);
  useEffect(() => {
    if (!composerPanel) return undefined;
    const handleOutsidePointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!addMenuRef.current?.contains(target) && !panelRef.current?.contains(target)) {
        closeComposerPanel();
      }
    };
    document.addEventListener('pointerdown', handleOutsidePointerDown);
    return () => document.removeEventListener('pointerdown', handleOutsidePointerDown);
  }, [composerPanel, closeComposerPanel]);
  const ingestAttachmentFiles = useCallback(
    (dataTransfer: DataTransfer) => {
      if (!canPasteAttachments) return;
      const files = normalizeAttachmentFiles(attachmentFilesFromDataTransfer(dataTransfer));
      if (files.length) onAttachmentSelected?.(files);
    },
    [canPasteAttachments, onAttachmentSelected],
  );
  const [catalogSkills, setCatalogSkills] = useState<
    Array<{ name: string; description: string }>
  >([]);
  const [catalogSkillsStatus, setCatalogSkillsStatus] = useState<SkillCatalogStatus>('idle');
  useEffect(() => {
    if (mode !== 'new-run' || !composerPanel) {
      setCatalogSkillsStatus('idle');
      return undefined;
    }
    let cancelled = false;
    setCatalogSkillsStatus('loading');
    void listSkills()
      .then((response) => {
        if (cancelled) return;
        setCatalogSkillsStatus('ready');
        setCatalogSkills(
          (response.skills ?? []).map((skill) => ({
            name: skill.name,
            description: skill.description,
          })),
        );
      })
      .catch(() => {
        if (!cancelled) {
          setCatalogSkillsStatus('error');
          setCatalogSkills([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [composerPanel, mode]);
  const visibleSkills = catalogSkills;
  const chooseSkill = (name: string) => {
    const skill = catalogSkills.find((item) => item.name === name);
    composerEditorRef.current?.insertSkillMention(name, skill?.name ?? name);
    closeComposerPanel();
  };
  const enableSkillComposer = mode === 'new-run' && !activeInterrupt;
  const composerCanSubmit = Boolean(draftPrompt.trim());
  const placeholder =
    pptMode && mode === 'new-run' ? '输入你的 PPT 主题或粘贴大纲…' : composerPlaceholder(mode);
  const activePptTheme = getPptThemeCard(pptStyleId);
  const hideComposerInput =
    activeInterrupt?.kind === 'clarification' || activeInterrupt?.kind === 'tool_approval';
  return (
    <PromptInput
      ref={composerFormRef}
      className={`composer rounded-[14px] bg-surface${composerDragOver ? ' is-drag-over' : ''}`}
      onSubmit={submitDraft}
      onDragEnter={(event) => {
        if (!canPasteAttachments || !dataTransferHasFiles(event.dataTransfer)) return;
        event.preventDefault();
        composerDragDepthRef.current += 1;
        setComposerDragOver(true);
      }}
      onDragLeave={() => {
        composerDragDepthRef.current -= 1;
        if (composerDragDepthRef.current <= 0) {
          composerDragDepthRef.current = 0;
          setComposerDragOver(false);
        }
      }}
      onDragOver={(event) => {
        if (!canPasteAttachments || !dataTransferHasFiles(event.dataTransfer)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
      }}
      onDrop={(event) => {
        composerDragDepthRef.current = 0;
        setComposerDragOver(false);
        if (!canPasteAttachments) return;
        event.preventDefault();
        ingestAttachmentFiles(event.dataTransfer);
      }}
    >
      {composerDragOver ? (
        <div className="composer-drop-overlay" aria-hidden="true">
          拖放文件或图片以添加附件（单文件最大 {FILE_MAX_MB} MB）
        </div>
      ) : null}
      {showInlineGallery && pptMode && mode === 'new-run' && onSelectPptStyle ? (
        <div className="composer-ppt-gallery-wrap">
          <PptTemplateGallery
            compact
            selectedStyleId={pptStyleId}
            onSelect={onSelectPptStyle}
            onClose={onTogglePptMode}
          />
        </div>
      ) : null}
      {composerPanel ? (
        <div
          className={`composer-quick-panel composer-skill-picker-shell${composerPanelClosing ? ' is-closing' : ''}`}
          ref={panelRef}
          data-placement={panelLayout.placement}
          style={panelLayout.maxHeight ? { maxHeight: `${panelLayout.maxHeight}px` } : undefined}
          role="dialog"
          aria-label={composerPanel === 'skills' ? '技能' : '添加'}
        >
          {composerPanel === 'all' ? (
            <>
              <div className="composer-quick-panel__title">添加</div>
              <button
                type="button"
                className="composer-quick-panel__row"
                disabled={attachmentUploading || submitting || serviceState !== 'ready'}
                onClick={() => {
                  closeComposerPanel();
                  fileInputRef.current?.click();
                }}
              >
                <Paperclip size={17} aria-hidden="true" />
                <span className="composer-quick-panel__file-copy"><strong>文件和图片</strong></span>
              </button>
              <div className="composer-quick-panel__section">技能</div>
            </>
          ) : null}
          <div className="composer-quick-panel__list composer-skill-picker">
            {visibleSkills.length ? (
              visibleSkills.map((skill) => (
                <ComposerSkillPickerRow
                  key={skill.name}
                  skill={skill}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => chooseSkill(skill.name)}
                />
              ))
            ) : (
              <ComposerSkillPickerEmpty status={catalogSkillsStatus} />
            )}
          </div>
        </div>
      ) : null}
      {activeInterrupt?.kind === 'clarification' ? (
        <div className="composer-hitl-panel composer-confirmation-panel" aria-label="需要补充信息">
          <Confirmation approval={{ id: activeInterrupt.interruptId }} state="approval-requested">
            <ConfirmationRequest>
              <div className="composer-confirmation-toolbar">
                <ConfirmationTitle>需要补充信息</ConfirmationTitle>
                <button
                  className="composer-hitl-cancel"
                  type="button"
                  aria-label="取消当前任务"
                  title="取消当前任务"
                  disabled={currentInterruptState.submitting || !onCancel}
                  onClick={onCancel}
                >
                  <X size={16} />
                </button>
              </div>
              <ConfirmationContent>
                <p className="composer-hitl-question">{activeInterrupt.payload.question}</p>
                {activeInterrupt.payload.options.length ? (
                  <div className="composer-hitl-options">
                    {activeInterrupt.payload.options.map((option) => (
                      <button
                        key={option}
                        type="button"
                        className={
                          currentInterruptState.answer === option
                            ? 'text-button composer-hitl-option is-active'
                            : 'text-button composer-hitl-option'
                        }
                        disabled={currentInterruptState.submitting}
                        onClick={() => updateInterruptState({ answer: option })}
                      >
                        {option}
                      </button>
                    ))}
                  </div>
                ) : null}
                {activeInterrupt.payload.allowFreeText ? (
                  <input
                    className="composer-hitl-input"
                    aria-label="澄清回答"
                    value={currentInterruptState.answer}
                    disabled={currentInterruptState.submitting}
                    onChange={(event) => updateInterruptState({ answer: event.target.value })}
                  />
                ) : null}
              </ConfirmationContent>
            </ConfirmationRequest>
            <ConfirmationActions>
              <ConfirmationAction
                disabled={
                  !currentInterruptState.answer.trim() ||
                  !onClarificationRespond ||
                  currentInterruptState.submitting
                }
                onClick={() => {
                  updateInterruptState({ submitting: true });
                  onClarificationRespond?.(
                    activeInterrupt.interruptId,
                    currentInterruptState.answer,
                  );
                }}
              >
                {currentInterruptState.submitting ? (
                  <LoaderCircle className="spin" size={14} />
                ) : null}
                {currentInterruptState.submitting ? '正在提交回答' : '提交回答'}
              </ConfirmationAction>
            </ConfirmationActions>
          </Confirmation>
        </div>
      ) : null}
      {activeInterrupt?.kind === 'tool_approval' ? (
        <div className="composer-hitl-panel composer-confirmation-panel" aria-label="工具审批">
          <Confirmation approval={{ id: activeInterrupt.interruptId }} state="approval-requested">
            <ConfirmationRequest>
              <div className="composer-confirmation-toolbar">
                <ConfirmationTitle>
                  需要批准工具调用
                  {activeInterrupt.payload.items.length > 1
                    ? `（${activeInterrupt.payload.items.length} 项）`
                    : ''}
                </ConfirmationTitle>
                <button
                  className="composer-hitl-cancel"
                  type="button"
                  aria-label="取消当前任务"
                  title="取消当前任务"
                  disabled={currentInterruptState.submitting || !onCancel}
                  onClick={onCancel}
                >
                  <X size={16} />
                </button>
              </div>
              <ul className="approval-item-list">
                {activeInterrupt.payload.items.map((item, index) => {
                  const input = item.input as ToolCopyInput;
                  const detail = toolInputSummary(item.toolName, input);
                  return (
                    <li className="approval-item" key={item.itemId}>
                      <div className="approval-item__summary">
                        <strong>
                          {activeInterrupt.payload.items.length > 1 ? `${index + 1}. ` : ''}
                          {toolTitle(item.toolName, input)}
                        </strong>
                        {detail ? <span className="approval-item__detail">{detail}</span> : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </ConfirmationRequest>
            <ConfirmationActions>
              <ConfirmationAction
                className="ai-confirmation__action--secondary"
                aria-label="拒绝"
                disabled={currentInterruptState.submitting || !onApprovalSubmit}
                onClick={() => {
                  const items = activeInterrupt.payload.items;
                  updateInterruptState({ submitting: true });
                  onApprovalSubmit?.(
                    activeInterrupt.interruptId,
                    items.map((entry) => ({
                      itemId: entry.itemId,
                      toolCallId: entry.toolCallId,
                      argumentsHash: entry.argumentsHash,
                      decision: 'reject' as const,
                    })),
                  );
                }}
              >
                拒绝
              </ConfirmationAction>
              <ConfirmationAction
                aria-label="批准"
                disabled={currentInterruptState.submitting || !onApprovalSubmit}
                onClick={() => {
                  const items = activeInterrupt.payload.items;
                  updateInterruptState({ submitting: true });
                  onApprovalSubmit?.(
                    activeInterrupt.interruptId,
                    items.map((entry) => ({
                      itemId: entry.itemId,
                      toolCallId: entry.toolCallId,
                      argumentsHash: entry.argumentsHash,
                      decision: 'approve' as const,
                    })),
                  );
                }}
              >
                {currentInterruptState.submitting ? (
                  <LoaderCircle className="spin" size={13} />
                ) : null}
                批准
              </ConfirmationAction>
            </ConfirmationActions>
          </Confirmation>
        </div>
      ) : null}
      {canUseImageAttachments ? (
        <PromptInputHeader className="composer-attachments px-4 pt-3">
          {attachments.map((item) => {
            const isFailed = item.status === 'failed' || item.status === 'rejected';
            return (
            // 附件卡片同时展示解析状态、错误原因和可用操作。
            <Attachment
              className={`composer-attachment-preview${item.fileKind !== 'image' && !item.mediaType.startsWith('image/') ? ' composer-attachment-preview--document' : ''}${isFailed ? ' composer-attachment-preview--failed' : ''}`}
              key={item.fileId}
              aria-label={`${item.fileName}，${attachmentStatusLabel(item.status, item.errorCode)}`}
            >
              {item.previewUrl &&
              (item.fileKind === 'image' || item.mediaType.startsWith('image/')) ? (
                <button
                  type="button"
                  className="composer-attachment-preview__open"
                  aria-label={`预览${item.fileName}`}
                  title={isFailed ? fileErrorMessage(item.errorCode) : item.fileName}
                  onClick={() =>
                    setAttachmentPreview({
                      kind: 'image',
                      src: item.previewUrl ?? '',
                      alt: item.fileName,
                    })
                  }
                >
                  <img src={item.previewUrl} alt={item.fileName} />
                  {item.status === 'processing' ? (
                    <span
                      className="composer-attachment-preview__processing"
                      aria-label="图片上传中"
                    >
                      <LoaderCircle className="spin" size={18} />
                    </span>
                  ) : null}
                  {isFailed ? (
                    <span
                      className="composer-attachment-preview__failed"
                      role="status"
                      aria-label={fileErrorMessage(item.errorCode)}
                    >
                      <CircleAlert size={16} />
                    </span>
                  ) : null}
                </button>
              ) : (
                <button
                  type="button"
                  className="composer-attachment-preview__file-open"
                  title={item.fileName}
                  aria-label={`预览${item.fileName}`}
                  disabled={item.status !== 'ready'}
                  onClick={() => {
                    if (item.status !== 'ready') return;
                    setAttachmentPreview({
                      kind: 'file',
                      fileId: item.fileId,
                      fileName: item.fileName,
                      fileKind: item.fileKind,
                      mediaType: item.mediaType,
                    });
                  }}
                >
                  <span
                    className={`composer-attachment-preview__loading file-card-icon file-card-icon--${fileExtension(item.fileName).toLowerCase()}`}
                  >
                    {item.status === 'failed' ? (
                      <CircleAlert size={16} />
                    ) : item.status === 'rejected' ? (
                      <CircleAlert size={16} />
                    ) : item.status === 'ready' ? (
                      <span className="composer-attachment-preview__file">
                        {fileExtension(item.fileName)}
                      </span>
                    ) : (
                      <LoaderCircle className="spin" size={16} />
                    )}
                  </span>
                  <span className="composer-attachment-preview__details">
                    <strong className="file-card-name" title={item.fileName}>
                      <span className="file-card-name__prefix">
                        {splitFileName(item.fileName).prefix}
                      </span>
                      <span className="file-card-name__suffix">
                        {splitFileName(item.fileName).suffix}
                      </span>
                    </strong>
                    <small>{formatFileSize(item.size)}</small>
                    {item.status === 'failed' || item.status === 'rejected' ? (
                      <span className="composer-attachment-preview__error" role="status">
                        {fileErrorMessage(item.errorCode)}
                      </span>
                    ) : null}
                  </span>
                </button>
              )}
              {item.status === 'failed' ? (
                // failed 表示可恢复错误，允许用户重新触发解析。
                <button
                  type="button"
                  className="text-button"
                  aria-label={`重试${item.fileName}`}
                  onClick={() => onAttachmentRetry?.(item.fileId)}
                >
                  重试
                </button>
              ) : null}
              <button
                className="composer-attachment-preview__remove"
                type="button"
                aria-label={`移除${item.fileName}`}
                title={`移除${item.fileName}`}
                onClick={() => {
                  if (item.status === 'processing') onAttachmentCancel?.(item.fileId);
                  else onAttachmentRemove?.(item.fileId);
                }}
              >
                <X size={14} />
              </button>
            </Attachment>
            );
          })}
          {attachmentModelUnsupported ? (
            <div className="composer-hints">当前模型不支持图片，请切换到 DeepSeek Vision。</div>
          ) : null}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,.txt,.md,.csv,.html,.htm,.json,.pdf,.docx,.xlsx,.pptx,text/html,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.openxmlformats-officedocument.presentationml.presentation"
            multiple
            hidden
            onChange={(event) => {
              const files = Array.from(event.target.files ?? []);
              event.target.value = '';
              if (files.length) onAttachmentSelected?.(files);
            }}
          />
        </PromptInputHeader>
      ) : null}
      <AttachmentPreviewOverlay
        preview={attachmentPreview}
        onClose={() => setAttachmentPreview(null)}
      />
      {!hideComposerInput ? (
        <PromptInputBody>
          <div className={pptMode && mode === 'new-run' ? 'composer-ppt-body' : undefined}>
            {pptMode && mode === 'new-run' ? (
              <div
                key={pptStyleId}
                className={`composer-ppt-thumb-chip${activePptTheme.previewUrl ? '' : ' is-freestyle'}`}
                title={`当前模板：${activePptTheme.name}`}
              >
                {activePptTheme.previewUrl ? (
                  <img src={activePptTheme.previewUrl} alt={activePptTheme.name} />
                ) : (
                  <span className="composer-ppt-thumb-chip__freestyle">
                    <Palette size={12} strokeWidth={1.8} aria-hidden="true" />
                    <span>自由</span>
                  </span>
                )}
              </div>
            ) : null}
            <div className={pptMode && mode === 'new-run' ? 'composer-ppt-editor-wrap' : undefined}>
              <SkillPromptEditor
                ref={composerEditorRef}
                placeholder={placeholder}
                disabled={mode === 'disabled' || controlState === 'waiting_for_user' || Boolean(activeInterrupt)}
                enableSkills={enableSkillComposer}
                resetKey={editorResetKey}
                seedPlainText={seedPlainText}
                onChange={({ plainText, skillNames }) => {
                  updateDraftPrompt(plainText);
                  onPromptChange?.(plainText);
                  onSkillsChange?.(skillNames);
                }}
                onBlurSync={(plainText) => {
                  draftPromptRef.current = plainText;
                  onPromptChange?.(plainText);
                }}
                onSubmitRequest={() => {
                  if (!composerCanSubmit || mode === 'disabled') return;
                  composerFormRef.current?.requestSubmit();
                }}
                canPasteAttachments={canPasteAttachments}
                attachments={attachments}
                onAttachmentSelected={onAttachmentSelected}
              />
            </div>
          </div>
        </PromptInputBody>
      ) : null}
      {!hideComposerInput ? (
        <PromptInputFooter className="composer-actions flex min-h-12 items-center justify-between px-4 py-[5px] pr-2 text-ui-xs text-text-muted">
          <PromptInputTools>
            {mode === 'clarification' ? (
              <div className="composer-hints">
                <SlidersHorizontal size={14} />
                <span>回答后继续当前任务</span>
              </div>
            ) : mode === 'new-run' ? (
              <div className="composer-tools-row">
                <div className="composer-add-wrap" ref={addMenuRef}>
                  <button
                    type="button"
                    className="composer-add-button"
                    aria-label="添加附件与 Skill"
                    aria-expanded={composerPanel === 'all'}
                    title="添加附件与 Skill"
                    disabled={attachmentUploading || submitting || serviceState !== 'ready'}
                onClick={() => {
                  if (composerPanel === 'all') closeComposerPanel();
                  else {
                    setComposerPanelClosing(false);
                    setComposerPanel('all');
                  }
                }}
                  >
                    <Plus size={18} />
                  </button>
                </div>
                {onTogglePptMode && pptMode ? (
                  <button
                    type="button"
                    aria-pressed={true}
                    title="点击退出 PPT 模式"
                    className="composer-ppt-pill is-active"
                    disabled={submitting || serviceState !== 'ready'}
                    onClick={onTogglePptMode}
                  >
                    <span className="composer-ppt-pill__icon" aria-hidden="true">
                      <Presentation
                        className="composer-ppt-pill__icon-default"
                        size={15}
                        strokeWidth={1.8}
                      />
                      <X
                        className="composer-ppt-pill__icon-close"
                        size={15}
                        strokeWidth={1.8}
                      />
                    </span>
                    <span>PPT</span>
                  </button>
                ) : null}
              </div>
            ) : (
              <span />
            )}
          </PromptInputTools>
          <div className="composer-submit-group">
            {context?.promptBudget ? (
              <Context
                usedTokens={context.estimatedInputTokens}
                budgetTokens={context.promptBudget}
                compactionTriggered={context.compactionTriggered}
              />
            ) : null}
            {mode !== 'steer' && mode !== 'clarification' ? (
              <ModelSettingsMenu
                modelId={selectedModel}
                models={models}
                reasoningEffort={reasoningEffort}
                disabled={submitting || mode === 'disabled'}
                onModelChange={onModelChange}
                onReasoningEffortChange={onReasoningEffortChange}
              />
            ) : null}
            <button
              className={`send-button composer-send-button${submitting && draftPrompt.trim() ? ' is-ready' : ''}${submitting && !draftPrompt.trim() ? ' is-stop' : ''}`}
              type={submitting && !draftPrompt.trim() ? 'button' : 'submit'}
              aria-label={sendActionLabel(submitting, draftPrompt, mode)}
              title={sendActionLabel(submitting, draftPrompt, mode)}
              disabled={
                submitting && !draftPrompt.trim()
                  ? !onCancel
                  : !composerCanSubmit ||
                    serviceState !== 'ready' ||
                    mode === 'disabled' ||
                    (mode !== 'new-run' && attachments.length > 0) ||
                    attachmentUploading ||
                    attachmentModelUnsupported ||
                    attachments.some((item) => item.status !== 'ready')
              }
              onClick={submitting && !draftPrompt.trim() ? onCancel : undefined}
            >
              {submitting && !draftPrompt.trim() ? (
                <Square size={14} fill="currentColor" />
              ) : (
                <ArrowUp size={18} strokeWidth={2.25} />
              )}
            </button>
          </div>
        </PromptInputFooter>
      ) : null}
    </PromptInput>
  );
}

const reasoningLabels: Record<ReasoningEffort, string> = {
  off: '无思考',
  low: '轻度',
  high: '中度',
  max: '高度',
};
const compactReasoningLabels: Record<ReasoningEffort, string> = {
  off: '无',
  low: '轻',
  high: '中',
  max: '高',
};

function ModelSettingsMenu({
  modelId,
  models,
  reasoningEffort,
  disabled,
  onModelChange,
  onReasoningEffortChange,
}: {
  modelId: string;
  models: PublicModelConfig[];
  reasoningEffort: ReasoningEffort;
  disabled: boolean;
  onModelChange: (model: string) => void;
  onReasoningEffortChange: (value: ReasoningEffort) => void;
}) {
  const selected = models.find((model) => model.id === modelId) ?? models[0];
  if (!selected) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="model-settings-trigger" type="button" disabled={disabled}>
          {selected.label} {compactReasoningLabels[reasoningEffort]}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="model-settings-menu" side="top" align="end">
        <DropdownMenuLabel>模型</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={selected.id} onValueChange={onModelChange}>
          {models.map((model) => (
            <DropdownMenuRadioItem key={model.id} value={model.id}>
              {model.label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>推理强度</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={reasoningEffort}
          onValueChange={(value) => onReasoningEffortChange(value as ReasoningEffort)}
        >
          {selected.reasoning.levels.map((level) => (
            <DropdownMenuRadioItem key={level} value={level}>
              {reasoningLabels[level]}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
