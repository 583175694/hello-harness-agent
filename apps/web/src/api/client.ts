import {
  authBindEmailRequestSchema,
  authBindPhoneRequestSchema,
  authLoginResponseSchema,
  authMeResponseSchema,
  authSendEmailCodeRequestSchema,
  authSendPhoneCodeRequestSchema,
  authVerifyEmailRequestSchema,
  authVerifyPhoneRequestSchema,
  problemDetailsSchema,
  type AuthUserView,
  type SessionSummary,
} from '@harness/agent-protocol';
import {
  ApiProblem,
  createAgentClient,
  createClientId,
  type MessageDeltaEvent,
  type MessageDiscardedEvent,
  type MessagePhaseCompletedEvent,
  type ModelRoundCompletedEvent,
  type ReasoningDeltaEvent,
  type ToolStreamEvent,
} from '@harness/agent-client';

export {
  ApiProblem,
  createClientId,
  type MessageDeltaEvent,
  type MessageDiscardedEvent,
  type MessagePhaseCompletedEvent,
  type ModelRoundCompletedEvent,
  type ReasoningDeltaEvent,
  type ToolStreamEvent,
};

const apiBaseUrl = import.meta.env.VITE_API_BASE_URL ?? '';

function apiFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  return fetch(input, { credentials: 'include', ...init });
}

const agent = createAgentClient({
  baseUrl: apiBaseUrl,
  credentials: 'include',
  fetch: apiFetch,
});

export const {
  getReadiness,
  createSession,
  listSessions,
  getSession,
  deleteSession,
  updateSession,
  generateSessionTitle,
  submitMessageFeedback,
  deleteMessageFeedback,
  createRun,
  regenerateMessage,
  listSkills,
  getArtifactSeries,
  restoreArtifact,
  uploadFile,
  getFile,
  getFilePreview,
  getFilePreviewUrl,
  retryFile,
  deleteFile,
  getArtifact,
  getReport,
  deleteReport,
  getArtifactPreview,
  getArtifactPreviewUrl,
  getArtifactDownloadUrl,
  downloadArtifact,
  downloadSessionArtifactsBundle,
  exportArtifactPptx,
  loadArtifactPreviewImageObjectUrl,
  deleteArtifact,
  getArtifactShare,
  createArtifactShare,
  revokeArtifactShare,
  getPublicArtifactShare,
  submitPendingInput,
  promotePendingInput,
  cancelPendingInput,
  resumePendingQueue,
  sendPendingInput,
  getPublicAgentConfig,
  getRun,
  getRunDetail,
  getRunToolOutputUrl,
  cancelRun,
  controlRun,
  subscribeRun,
  listMcpServers,
  createMcpServer,
  updateMcpServer,
  patchMcpServer,
  deleteMcpServer,
  testMcpServer,
  listMemories,
  createMemory,
  updateMemory,
  deleteMemory,
  readMemorySettings,
  patchMemorySettings,
} = agent;

const AUTH_RESPONSE_PARSE_ERROR = '登录状态同步失败，请刷新页面后重试。';

async function parseResponse(response: Response): Promise<unknown> {
  const data: unknown = await response.json();
  if (!response.ok) throw new ApiProblem(problemDetailsSchema.parse(data));
  return data;
}

function parseAuthLoginUser(data: unknown): AuthUserView {
  const parsed = authLoginResponseSchema.safeParse(data);
  if (parsed.success) return parsed.data.user;
  if (import.meta.env.DEV) console.error('[auth] login response schema mismatch', parsed.error.flatten());
  throw new Error(AUTH_RESPONSE_PARSE_ERROR);
}

function parseAuthMeUser(data: unknown): AuthUserView {
  const parsed = authMeResponseSchema.safeParse(data);
  if (parsed.success) return parsed.data.user;
  if (import.meta.env.DEV) console.error('[auth] me response schema mismatch', parsed.error.flatten());
  throw new Error(AUTH_RESPONSE_PARSE_ERROR);
}

export async function sendEmailCode(email: string): Promise<void> {
  authSendEmailCodeRequestSchema.parse({ email });
  const response = await apiFetch(`${apiBaseUrl}/api/auth/email/send-code`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email }),
  });
  if (!response.ok) await parseResponse(response);
}

export async function verifyEmailLogin(email: string, code: string): Promise<AuthUserView> {
  authVerifyEmailRequestSchema.parse({ email, code });
  const response = await apiFetch(`${apiBaseUrl}/api/auth/email/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, code }),
  });
  return parseAuthLoginUser(await parseResponse(response));
}

export async function sendPhoneCode(phone: string): Promise<void> {
  authSendPhoneCodeRequestSchema.parse({ phone });
  const response = await apiFetch(`${apiBaseUrl}/api/auth/phone/send-code`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ phone }),
  });
  if (!response.ok) await parseResponse(response);
}

export async function verifyPhoneLogin(phone: string, code: string): Promise<AuthUserView> {
  authVerifyPhoneRequestSchema.parse({ phone, code });
  const response = await apiFetch(`${apiBaseUrl}/api/auth/phone/verify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ phone, code }),
  });
  return parseAuthLoginUser(await parseResponse(response));
}

export async function getMe(signal?: AbortSignal): Promise<AuthUserView> {
  const response = await apiFetch(`${apiBaseUrl}/api/auth/me`, { signal });
  return parseAuthMeUser(await parseResponse(response));
}

export async function logout(): Promise<void> {
  const response = await apiFetch(`${apiBaseUrl}/api/auth/logout`, { method: 'POST' });
  if (!response.ok) await parseResponse(response);
}

export async function bindEmail(email: string, code: string): Promise<AuthUserView> {
  authBindEmailRequestSchema.parse({ email, code });
  const response = await apiFetch(`${apiBaseUrl}/api/auth/bind/email`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, code }),
  });
  return parseAuthLoginUser(await parseResponse(response));
}

export async function bindPhone(phone: string, code: string): Promise<AuthUserView> {
  authBindPhoneRequestSchema.parse({ phone, code });
  const response = await apiFetch(`${apiBaseUrl}/api/auth/bind/phone`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ phone, code }),
  });
  return parseAuthLoginUser(await parseResponse(response));
}

export type SessionSearchMessageHit = {
  messageId: string;
  sessionId: string;
  sessionTitle: string;
  role: 'user' | 'assistant';
  snippet: string;
  matchStart: number;
  matchLength: number;
  createdAt: string;
};

export type SessionSearchResponse = {
  query: string;
  scope: 'all' | 'session';
  sessions: SessionSummary[];
  messages: SessionSearchMessageHit[];
};

export async function searchSessionsAndMessages(
  params: {
    query: string;
    scope?: 'all' | 'session';
    sessionId?: string;
    limit?: number;
  },
  signal?: AbortSignal,
): Promise<SessionSearchResponse> {
  const searchParams = new URLSearchParams();
  searchParams.set('q', params.query.trim());
  if (params.scope) searchParams.set('scope', params.scope);
  if (params.sessionId) searchParams.set('sessionId', params.sessionId);
  if (params.limit !== undefined) searchParams.set('limit', String(params.limit));
  const response = await apiFetch(
    `${apiBaseUrl}/api/agent/sessions/search?${searchParams.toString()}`,
    { signal },
  );
  const data = (await parseResponse(response)) as Partial<SessionSearchResponse>;
  return {
    query: typeof data.query === 'string' ? data.query : params.query.trim(),
    scope: data.scope === 'session' ? 'session' : 'all',
    sessions: Array.isArray(data.sessions) ? data.sessions : [],
    messages: Array.isArray(data.messages) ? data.messages : [],
  };
}

export type TokenUsageSource = 'chat' | 'compaction' | 'session_title' | 'memory_embedding';

export type UsageTotals = {
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  totalTokens: number;
  recordCount: number;
};

export type UsageByModel = UsageTotals & {
  provider: string;
  model: string;
};

export type UsageBySource = UsageTotals & {
  source: TokenUsageSource;
};

export type UsageDailyPoint = UsageTotals & {
  date: string;
};

export type UserUsageSummary = {
  userId: string;
  from: string;
  to: string;
  totals: UsageTotals;
  byModel: UsageByModel[];
  bySource: UsageBySource[];
  daily: UsageDailyPoint[];
};

export async function fetchMyUsage(
  params?: { from?: string; to?: string },
  signal?: AbortSignal,
): Promise<UserUsageSummary> {
  const searchParams = new URLSearchParams();
  if (params?.from) searchParams.set('from', params.from);
  if (params?.to) searchParams.set('to', params.to);
  const qs = searchParams.toString();
  const response = await apiFetch(`${apiBaseUrl}/api/usage/me${qs ? `?${qs}` : ''}`, {
    signal,
  });
  return (await parseResponse(response)) as UserUsageSummary;
}
