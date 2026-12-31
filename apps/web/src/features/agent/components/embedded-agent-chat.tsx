import { History, PanelRightClose, Plus } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  AGENT_PROTOCOL_LIMITS,
  type FileRef,
  PendingUserInputView,
  PublicModelConfig,
  ReasoningEffort,
  SessionSummary,
  ToolApprovalDecision,
} from '@harness/agent-protocol';
import { observeRunConnection } from '@harness/agent-conversation';
import {
  applyRunEventToSession,
  applyRunSnapshotToSession,
} from '@harness/agent-run-state';
import type { AgentUiState, ServiceState } from '@harness/agent-ui-types';
import {
  ApiProblem,
  cancelPendingInput,
  cancelRun,
  controlRun,
  createRun,
  createSession,
  getPublicAgentConfig,
  getRun,
  getSession,
  listSessions,
  promotePendingInput,
  sendPendingInput,
  subscribeRun,
  uploadFile,
} from '../../../api/client';
import { runReducerDeps } from '../../../app';
import { Conversation } from './conversation';

const PROJECT_SESSIONS_STORAGE_KEY = 'harness.canvas.projectSessions.v1';

function readProjectSessionMap(): Record<string, string[]> {
  try {
    const raw = window.localStorage.getItem(PROJECT_SESSIONS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, string[]>) : {};
  } catch {
    return {};
  }
}

function recordProjectSession(projectId: string, sessionId: string): string[] {
  const map = readProjectSessionMap();
  const existing = map[projectId] ?? [];
  const next = [sessionId, ...existing.filter((id) => id !== sessionId)].slice(0, 30);
  map[projectId] = next;
  try {
    window.localStorage.setItem(PROJECT_SESSIONS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
  return next;
}

function emptyUiState(label = '新对话'): AgentUiState {
  return {
    label,
    subtitle: '',
    conversation: [],
  };
}

function errorMessage(error: unknown): string {
  if (error instanceof ApiProblem) return error.problem.detail;
  if (error instanceof Error) return error.message;
  return '请求暂时无法完成。';
}

export type EmbeddedAgentChatProps = {
  projectId: string;
  clientId: string;
  onClose: () => void;
};

/**
 * 嵌入无限画布右侧 AgentPanel 的 Harness 对话组件。
 * 复用主站 Conversation 与 SSE 状态归约，并在发起 Run 时附带 canvasContext ({ clientId, projectId })。
 */
export function EmbeddedAgentChat({ projectId, clientId, onClose }: EmbeddedAgentChatProps) {
  const [serviceState, setServiceState] = useState<ServiceState>('checking');
  const [models, setModels] = useState<PublicModelConfig[]>([]);
  const [selectedModel, setSelectedModel] = useState<string>('');
  const [reasoningEffort, setReasoningEffort] = useState<ReasoningEffort>('high');
  const [sessions, setSessions] = useState<SessionSummary[]>([]);
  const [projectSessionIds, setProjectSessionIds] = useState<string[]>(
    () => readProjectSessionMap()[projectId] ?? [],
  );
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [uiState, setUiState] = useState<AgentUiState>(() => emptyUiState());
  const [pendingInputs, setPendingInputs] = useState<PendingUserInputView[]>([]);
  const [prompt, setPrompt] = useState('');
  const [attachments, setAttachments] = useState<FileRef[]>([]);
  const [attachmentUploading, setAttachmentUploading] = useState(false);
  const [selectedSkills, setSelectedSkills] = useState<string[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [sessionLoading, setSessionLoading] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const sessionIdRef = useRef<string | null>(null);
  const uiStateRef = useRef<AgentUiState>(uiState);
  const pendingInputsRef = useRef<PendingUserInputView[]>(pendingInputs);
  const submittingRef = useRef(submitting);
  const activeRunIdRef = useRef<string | null>(null);
  const runControllersRef = useRef<Record<string, AbortController>>({});
  const runSequencesRef = useRef<Record<string, number>>({});
  const projectIdRef = useRef(projectId);

  sessionIdRef.current = sessionId;
  uiStateRef.current = uiState;
  pendingInputsRef.current = pendingInputs;
  submittingRef.current = submitting;
  projectIdRef.current = projectId;

  const stopAllObservers = useCallback(() => {
    for (const controller of Object.values(runControllersRef.current)) {
      controller.abort();
    }
    runControllersRef.current = {};
  }, []);

  const loadSessionDetail = useCallback(async (targetId: string) => {
    setSessionLoading(true);
    setError(null);
    try {
      const { session: detail } = await getSession(targetId);
      if (sessionIdRef.current !== targetId) return;
      const conversation = detail.messages.map(runReducerDeps.toConversationItem);
      const latestActiveRunId = detail.activeRun?.runId;
      const nextState: AgentUiState = {
        label: detail.title,
        subtitle: '',
        conversation,
        ...(latestActiveRunId ? { activeRunId: latestActiveRunId } : {}),
      };
      setUiState(nextState);
      uiStateRef.current = nextState;
      setPendingInputs([]);
      pendingInputsRef.current = [];
      if (latestActiveRunId) {
        activeRunIdRef.current = latestActiveRunId;
        setSubmitting(true);
        submittingRef.current = true;
      } else {
        activeRunIdRef.current = null;
        setSubmitting(false);
        submittingRef.current = false;
      }
    } catch (err) {
      if (sessionIdRef.current === targetId) {
        setError(errorMessage(err));
      }
    } finally {
      if (sessionIdRef.current === targetId) {
        setSessionLoading(false);
      }
    }
  }, []);

  const observeRun = useCallback(
    async (targetSessionId: string, runId: string, task = '') => {
      if (runControllersRef.current[runId]) return;
      const controller = new AbortController();
      runControllersRef.current[runId] = controller;
      activeRunIdRef.current = runId;
      try {
        await observeRunConnection(
          targetSessionId,
          runId,
          {
            getRun,
            subscribeRun,
            getCursor: (id) => runSequencesRef.current[id],
            applySnapshot: (sid, snapshot) => {
              if (sessionIdRef.current !== sid) return;
              const cursor = runSequencesRef.current[snapshot.runId] ?? 0;
              const result = applyRunSnapshotToSession(
                sid,
                uiStateRef.current,
                snapshot,
                pendingInputsRef.current,
                cursor,
                runReducerDeps,
              );
              if (result.skipped) return;
              runSequencesRef.current[snapshot.runId] = result.nextCursor;
              setUiState(result.sessionState);
              uiStateRef.current = result.sessionState;
              setPendingInputs(result.pendingInputs);
              pendingInputsRef.current = result.pendingInputs;
              setSubmitting(result.sessionPending);
              submittingRef.current = result.sessionPending;
              if (result.errorDetail) setError(result.errorDetail);
            },
            applyEvent: (sid, event, eventTask) => {
              if (sessionIdRef.current !== sid) return;
              const cursor = runSequencesRef.current[event.runId] ?? 0;
              const result = applyRunEventToSession(
                sid,
                uiStateRef.current,
                pendingInputsRef.current,
                submittingRef.current,
                event,
                cursor,
                eventTask,
                runReducerDeps,
              );
              if (result.duplicate) return;
              if (result.gap) throw new Error('RUN_EVENT_SEQUENCE_GAP');
              runSequencesRef.current[event.runId] = result.nextCursor;
              setUiState(result.sessionState);
              uiStateRef.current = result.sessionState;
              setPendingInputs(result.pendingInputs);
              pendingInputsRef.current = result.pendingInputs;
              setSubmitting(result.sessionPending);
              submittingRef.current = result.sessionPending;
              if (result.errorDetail) setError(result.errorDetail);
            },
          },
          { task, signal: controller.signal },
        );
      } catch (err) {
        if (!controller.signal.aborted && sessionIdRef.current === targetSessionId) {
          setError(errorMessage(err));
        }
      } finally {
        delete runControllersRef.current[runId];
        if (activeRunIdRef.current === runId) {
          activeRunIdRef.current = null;
          setSubmitting(false);
          submittingRef.current = false;
        }
      }
    },
    [],
  );

  // 初始化模型配置与会话列表
  useEffect(() => {
    const controller = new AbortController();
    void Promise.all([
      getPublicAgentConfig(controller.signal),
      listSessions(controller.signal),
    ])
      .then(([config, loadedSessions]) => {
        if (controller.signal.aborted) return;
        setModels(config.models);
        const defaultModel = config.defaultModel || config.models[0]?.id || '';
        setSelectedModel((prev) => prev || defaultModel);
        const matched = config.models.find((item) => item.id === defaultModel);
        if (matched?.reasoning.default) {
          setReasoningEffort(matched.reasoning.default);
        }
        setSessions(loadedSessions);
        setServiceState('ready');
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setServiceState('unavailable');
        setError(errorMessage(err));
      });
    return () => controller.abort();
  }, []);

  // 切换画布项目时：停止上一画布的活跃 Run 观察并切换到该画布关联的最新会话（或新建草稿）。
  useEffect(() => {
    const prevRunId = activeRunIdRef.current;
    if (prevRunId) {
      void cancelRun(prevRunId).catch(() => undefined);
    }
    stopAllObservers();
    activeRunIdRef.current = null;
    setSubmitting(false);
    submittingRef.current = false;
    setHistoryOpen(false);
    setError(null);
    setPrompt('');
    setAttachments([]);

    const linked = readProjectSessionMap()[projectId] ?? [];
    setProjectSessionIds(linked);
    const latestLinked = linked[0] ?? null;
    setSessionId(latestLinked);
    sessionIdRef.current = latestLinked;
    if (latestLinked) {
      void loadSessionDetail(latestLinked);
    } else {
      const draft = emptyUiState();
      setUiState(draft);
      uiStateRef.current = draft;
      setPendingInputs([]);
      pendingInputsRef.current = [];
    }
    return () => {
      stopAllObservers();
    };
  }, [projectId, loadSessionDetail, stopAllObservers]);

  const handleNewChat = () => {
    stopAllObservers();
    activeRunIdRef.current = null;
    setSubmitting(false);
    submittingRef.current = false;
    setSessionId(null);
    sessionIdRef.current = null;
    const draft = emptyUiState();
    setUiState(draft);
    uiStateRef.current = draft;
    setPendingInputs([]);
    pendingInputsRef.current = [];
    setAttachments([]);
    setSelectedSkills([]);
    setPrompt('');
    setError(null);
    setHistoryOpen(false);
  };

  const handleSelectSession = (targetId: string) => {
    if (targetId === sessionIdRef.current) {
      setHistoryOpen(false);
      return;
    }
    stopAllObservers();
    setSessionId(targetId);
    sessionIdRef.current = targetId;
    setHistoryOpen(false);
    setProjectSessionIds(recordProjectSession(projectId, targetId));
    void loadSessionDetail(targetId);
  };

  const handleUploadAttachments = async (files: File[]) => {
    if (!files.length) return;
    setAttachmentUploading(true);
    setError(null);
    try {
      let targetSessionId = sessionIdRef.current;
      if (!targetSessionId) {
        const created = await createSession('画布对话');
        targetSessionId = created.id;
        setSessionId(created.id);
        sessionIdRef.current = created.id;
        setSessions((prev) => [created, ...prev.filter((item) => item.id !== created.id)]);
        setProjectSessionIds(recordProjectSession(projectIdRef.current, created.id));
      }
      const uploaded: FileRef[] = [];
      for (const file of files) {
        const ref = await uploadFile(targetSessionId, file);
        uploaded.push(ref);
      }
      setAttachments((prev) => [...prev, ...uploaded]);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setAttachmentUploading(false);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>, promptOverride?: string) => {
    event.preventDefault();
    const content = (promptOverride ?? prompt).trim();
    if (!content) return;
    if (!selectedModel) {
      setError('当前没有可用模型，请稍后重试。');
      return;
    }
    setError(null);
    if (!promptOverride) setPrompt('');
    try {
      let targetSessionId = sessionIdRef.current;
      if (!targetSessionId) {
        const provisionalTitle = content
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, AGENT_PROTOCOL_LIMITS.sessionTitleMaxLength);
        const created = await createSession(provisionalTitle || '画布对话');
        targetSessionId = created.id;
        setSessionId(created.id);
        sessionIdRef.current = created.id;
        setSessions((prev) => [created, ...prev.filter((item) => item.id !== created.id)]);
        setProjectSessionIds(recordProjectSession(projectIdRef.current, created.id));
      } else {
        setProjectSessionIds(recordProjectSession(projectIdRef.current, targetSessionId));
      }

      const attachmentIds = attachments.filter((item) => item.status === 'ready').map((item) => item.fileId);
      setAttachments([]);
      const skillNames = [...selectedSkills];
      setSelectedSkills([]);
      setSubmitting(true);
      submittingRef.current = true;

      const createdRun = await createRun(
        targetSessionId,
        content,
        selectedModel,
        reasoningEffort,
        attachmentIds,
        undefined,
        skillNames,
        { clientId, projectId: projectIdRef.current },
      );
      activeRunIdRef.current = createdRun.runId;
      void observeRun(targetSessionId, createdRun.runId, content);
    } catch (err) {
      setSubmitting(false);
      submittingRef.current = false;
      setError(errorMessage(err));
    }
  };

  const handleCancel = async () => {
    const runId = activeRunIdRef.current;
    if (!runId) return;
    try {
      await cancelRun(runId);
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const handleClarificationRespond = async (interruptId: string, answer: string) => {
    const runId = activeRunIdRef.current;
    if (!runId) return;
    try {
      await controlRun(runId, { type: 'respond', interruptId, payload: { answer } });
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const handleApprovalSubmit = async (interruptId: string, decisions: ToolApprovalDecision[]) => {
    const runId = activeRunIdRef.current;
    if (!runId) return;
    try {
      await controlRun(runId, { type: 'approve', interruptId, decisions });
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  const linkedSessions = useMemo(() => {
    const byId = new Map(sessions.map((item) => [item.id, item]));
    const preferred = projectSessionIds
      .map((id) => byId.get(id))
      .filter((item): item is SessionSummary => Boolean(item));
    const preferredSet = new Set(preferred.map((item) => item.id));
    const others = sessions.filter((item) => !preferredSet.has(item.id)).slice(0, 15);
    return { preferred, others };
  }, [sessions, projectSessionIds]);

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-surface text-text-primary">
      <div className="flex h-11 shrink-0 items-center justify-between border-b border-border px-3">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-xs font-medium">画布助手</span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="历史对话"
            title="历史对话"
            className="inline-flex size-7 items-center justify-center rounded-md text-text-secondary transition hover:bg-surface-hover hover:text-text-primary"
            onClick={() => setHistoryOpen((prev) => !prev)}
          >
            <History className="size-4" />
          </button>
          <button
            type="button"
            aria-label="新对话"
            title="新对话"
            className="inline-flex size-7 items-center justify-center rounded-md text-text-secondary transition hover:bg-surface-hover hover:text-text-primary"
            onClick={handleNewChat}
          >
            <Plus className="size-4" />
          </button>
          <button
            type="button"
            aria-label="收起面板"
            title="收起面板"
            className="inline-flex size-7 items-center justify-center rounded-md text-text-secondary transition hover:bg-surface-hover hover:text-text-primary"
            onClick={onClose}
          >
            <PanelRightClose className="size-4" />
          </button>
        </div>
      </div>

      {historyOpen ? (
        <div className="min-h-0 flex-1 overflow-y-auto p-3 text-xs">
          {linkedSessions.preferred.length > 0 && (
            <div className="mb-3">
              <div className="mb-1.5 px-2 text-[11px] font-medium text-text-muted">当前画布</div>
              <div className="space-y-1">
                {linkedSessions.preferred.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectSession(item.id)}
                    className={`flex w-full items-center truncate rounded-md px-2 py-1.5 text-left transition hover:bg-surface-hover ${item.id === sessionId ? 'bg-surface-hover font-medium' : ''}`}
                  >
                    {item.title}
                  </button>
                ))}
              </div>
            </div>
          )}
          {linkedSessions.others.length > 0 && (
            <div>
              <div className="mb-1.5 px-2 text-[11px] font-medium text-text-muted">其他会话</div>
              <div className="space-y-1">
                {linkedSessions.others.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelectSession(item.id)}
                    className={`flex w-full items-center truncate rounded-md px-2 py-1.5 text-left transition hover:bg-surface-hover ${item.id === sessionId ? 'bg-surface-hover font-medium' : ''}`}
                  >
                    {item.title}
                  </button>
                ))}
              </div>
            </div>
          )}
          {linkedSessions.preferred.length === 0 && linkedSessions.others.length === 0 && (
            <div className="px-2 py-8 text-center text-text-muted">暂无历史会话</div>
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <Conversation
            scopeKey={`canvas:${projectId}:${sessionId ?? 'draft'}`}
            sessionId={sessionId}
            sessionLoading={sessionLoading}
            state={uiState}
            error={error}
            onDismissError={() => setError(null)}
            onFocusWorkbench={() => undefined}
            prompt={prompt}
            submitting={submitting}
            serviceState={serviceState}
            composerMode={submitting && !uiState.activeInterrupt ? 'steer' : 'new-run'}
            onPromptChange={setPrompt}
            onSubmit={handleSubmit}
            onCancel={handleCancel}
            onClarificationRespond={handleClarificationRespond}
            onApprovalSubmit={handleApprovalSubmit}
            pendingInputs={pendingInputs}
            onPromotePending={async (inputId) => {
              const updated = (await promotePendingInput(inputId)) as PendingUserInputView;
              setPendingInputs((prev) =>
                runReducerDeps.uniquePendingInputs(
                  prev.map((item) => (item.id === inputId ? updated : item)),
                ),
              );
            }}
            onCancelPending={async (inputId) => {
              await cancelPendingInput(inputId);
              setPendingInputs((prev) => prev.filter((item) => item.id !== inputId));
            }}
            onSendPending={async (inputId) => {
              await sendPendingInput(inputId);
            }}
            models={models}
            selectedModel={selectedModel}
            onModelChange={setSelectedModel}
            reasoningEffort={reasoningEffort}
            onReasoningEffortChange={setReasoningEffort}
            attachments={attachments}
            attachmentUploading={attachmentUploading}
            onAttachmentSelected={(files) => void handleUploadAttachments(files)}
            onAttachmentRemove={(fileId) =>
              setAttachments((prev) => prev.filter((item) => item.fileId !== fileId))
            }
            selectedSkills={selectedSkills}
            onSkillsChange={setSelectedSkills}
          />
        </div>
      )}
    </div>
  );
}
