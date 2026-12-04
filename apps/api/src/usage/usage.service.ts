import { Inject, Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service';
import { describeLogError } from '../shared/logging.utils';
import type {
  AdminTopUserUsage,
  AdminUsageSummary,
  RecordTokenUsageInput,
  TokenUsageSource,
  UsageByModel,
  UsageBySource,
  UsageDailyPoint,
  UsageTotals,
  UserUsageSummary,
} from './usage.types';

const DEFAULT_WINDOW_DAYS = 30;
const DEFAULT_ADMIN_TOP_USERS_LIMIT = 20;
const MAX_ADMIN_TOP_USERS_LIMIT = 100;

type AggregatableRecord = {
  userId?: string;
  source: TokenUsageSource;
  provider: string;
  model: string;
  promptTokens: number;
  completionTokens: number;
  cachedTokens: number;
  totalTokens: number;
  createdAt: Date;
};

function nonNegativeInt(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return 0;
  return Math.max(0, Math.trunc(value));
}

function emptyTotals(): UsageTotals {
  return {
    promptTokens: 0,
    completionTokens: 0,
    cachedTokens: 0,
    totalTokens: 0,
    recordCount: 0,
  };
}

function addToTotals(target: UsageTotals, row: AggregatableRecord): void {
  target.promptTokens += row.promptTokens;
  target.completionTokens += row.completionTokens;
  target.cachedTokens += row.cachedTokens;
  target.totalTokens += row.totalTokens;
  target.recordCount += 1;
}

@Injectable()
export class UsageService {
  private readonly logger = new Logger(UsageService.name);

  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  async record(input: RecordTokenUsageInput): Promise<void> {
    if (!input.userId) return;
    const promptTokens = nonNegativeInt(input.promptTokens);
    const completionTokens = nonNegativeInt(input.completionTokens);
    const cachedTokens = nonNegativeInt(input.cachedTokens);
    const totalTokens = promptTokens + completionTokens;
    if (totalTokens === 0 && cachedTokens === 0) return;

    try {
      await this.prisma.tokenUsageRecord.create({
        data: {
          userId: input.userId,
          sessionId: input.sessionId ?? null,
          runId: input.runId ?? null,
          roundSequence: input.roundSequence ?? null,
          source: input.source,
          provider: input.provider,
          model: input.model,
          promptTokens,
          completionTokens,
          cachedTokens,
          totalTokens,
          isEstimated: input.isEstimated ?? false,
        },
      });
    } catch (error) {
      this.logger.warn(
        `写入 Token 用量失败 | userId=${input.userId} | source=${input.source} | model=${input.model} | 原因=${describeLogError(error)}`,
      );
    }
  }

  async getUserSummary(
    userId: string,
    options?: { from?: Date; to?: Date },
  ): Promise<UserUsageSummary> {
    const { from, to } = this.resolveWindow(options);
    const rows = await this.prisma.tokenUsageRecord.findMany({
      where: {
        userId,
        createdAt: { gte: from, lte: to },
      },
      select: {
        source: true,
        provider: true,
        model: true,
        promptTokens: true,
        completionTokens: true,
        cachedTokens: true,
        totalTokens: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'asc' },
    });

    const aggregated = this.aggregateRecords(rows);
    return {
      userId,
      from: from.toISOString(),
      to: to.toISOString(),
      ...aggregated,
    };
  }

  async getAdminSummary(options?: {
    from?: Date;
    to?: Date;
    limit?: number;
  }): Promise<AdminUsageSummary> {
    const { from, to } = this.resolveWindow(options);
    const rawLimit = options?.limit ?? DEFAULT_ADMIN_TOP_USERS_LIMIT;
    const limit = Math.min(
      MAX_ADMIN_TOP_USERS_LIMIT,
      Math.max(1, Math.trunc(Number.isFinite(rawLimit) ? rawLimit : DEFAULT_ADMIN_TOP_USERS_LIMIT)),
    );

    const rows = await this.prisma.tokenUsageRecord.findMany({
      where: {
        createdAt: { gte: from, lte: to },
      },
      select: {
        userId: true,
        source: true,
        provider: true,
        model: true,
        promptTokens: true,
        completionTokens: true,
        cachedTokens: true,
        totalTokens: true,
        createdAt: true,
      },
      orderBy: { createdAt: 'asc' },
    });

    const aggregated = this.aggregateRecords(rows);
    const userBuckets = new Map<string, UsageTotals>();
    for (const row of rows) {
      let bucket = userBuckets.get(row.userId);
      if (!bucket) {
        bucket = emptyTotals();
        userBuckets.set(row.userId, bucket);
      }
      addToTotals(bucket, row);
    }

    const sortedUsers = [...userBuckets.entries()]
      .sort((a, b) => b[1].totalTokens - a[1].totalTokens)
      .slice(0, limit);

    const userIds = sortedUsers.map(([id]) => id);
    const users = userIds.length
      ? await this.prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, displayName: true, email: true, phone: true },
        })
      : [];
    const userMap = new Map(users.map((user) => [user.id, user]));

    const topUsers: AdminTopUserUsage[] = sortedUsers.map(([userId, totals]) => {
      const profile = userMap.get(userId);
      return {
        userId,
        displayName: profile?.displayName ?? null,
        email: profile?.email ?? null,
        phone: profile?.phone ?? null,
        ...totals,
      };
    });

    return {
      from: from.toISOString(),
      to: to.toISOString(),
      ...aggregated,
      topUsers,
    };
  }

  private resolveWindow(options?: { from?: Date; to?: Date }): { from: Date; to: Date } {
    const to = options?.to ?? new Date();
    const from =
      options?.from ?? new Date(to.getTime() - DEFAULT_WINDOW_DAYS * 24 * 60 * 60 * 1000);
    return { from, to };
  }

  private aggregateRecords(rows: AggregatableRecord[]): {
    totals: UsageTotals;
    byModel: UsageByModel[];
    bySource: UsageBySource[];
    daily: UsageDailyPoint[];
  } {
    const totals = emptyTotals();
    const modelMap = new Map<string, UsageByModel>();
    const sourceMap = new Map<TokenUsageSource, UsageBySource>();
    const dailyMap = new Map<string, UsageDailyPoint>();

    for (const row of rows) {
      addToTotals(totals, row);

      const modelKey = `${row.provider}\0${row.model}`;
      let modelBucket = modelMap.get(modelKey);
      if (!modelBucket) {
        modelBucket = { provider: row.provider, model: row.model, ...emptyTotals() };
        modelMap.set(modelKey, modelBucket);
      }
      addToTotals(modelBucket, row);

      let sourceBucket = sourceMap.get(row.source);
      if (!sourceBucket) {
        sourceBucket = { source: row.source, ...emptyTotals() };
        sourceMap.set(row.source, sourceBucket);
      }
      addToTotals(sourceBucket, row);

      const date = row.createdAt.toISOString().slice(0, 10);
      let dailyBucket = dailyMap.get(date);
      if (!dailyBucket) {
        dailyBucket = { date, ...emptyTotals() };
        dailyMap.set(date, dailyBucket);
      }
      addToTotals(dailyBucket, row);
    }

    return {
      totals,
      byModel: [...modelMap.values()].sort((a, b) => b.totalTokens - a.totalTokens),
      bySource: [...sourceMap.values()].sort((a, b) => b.totalTokens - a.totalTokens),
      daily: [...dailyMap.values()].sort((a, b) => a.date.localeCompare(b.date)),
    };
  }
}
