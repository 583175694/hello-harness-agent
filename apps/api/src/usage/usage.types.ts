export type TokenUsageSource = 'chat' | 'compaction' | 'session_title' | 'memory_embedding';

export type RecordTokenUsageInput = {
  userId: string;
  sessionId?: string | null;
  runId?: string | null;
  roundSequence?: number | null;
  source: TokenUsageSource;
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  cachedTokens?: number;
  isEstimated?: boolean;
};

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

export type AdminTopUserUsage = UsageTotals & {
  userId: string;
  displayName: string | null;
  email: string | null;
  phone: string | null;
};

export type AdminUsageSummary = {
  from: string;
  to: string;
  totals: UsageTotals;
  byModel: UsageByModel[];
  bySource: UsageBySource[];
  daily: UsageDailyPoint[];
  topUsers: AdminTopUserUsage[];
};
