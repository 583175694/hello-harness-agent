import { BadRequestException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { RequestUser } from '../../src/auth/auth.types';
import type { PrismaService } from '../../src/database/prisma.service';
import { UsageController } from '../../src/usage/usage.controller';
import { UsageService } from '../../src/usage/usage.service';

describe('UsageService', () => {
  it('normalizes counts, computes totalTokens, and persists records', async () => {
    const create = vi.fn().mockResolvedValue({ id: 'rec-1' });
    const prisma = { tokenUsageRecord: { create } } as unknown as PrismaService;
    const service = new UsageService(prisma);

    await service.record({
      userId: 'user-1',
      sessionId: 'session-1',
      runId: 'run-1',
      roundSequence: 2,
      source: 'chat',
      provider: 'deepseek',
      model: 'deepseek-flash',
      promptTokens: 120.7,
      completionTokens: 45.2,
      cachedTokens: 30,
      isEstimated: false,
    });

    expect(create).toHaveBeenCalledWith({
      data: {
        userId: 'user-1',
        sessionId: 'session-1',
        runId: 'run-1',
        roundSequence: 2,
        source: 'chat',
        provider: 'deepseek',
        model: 'deepseek-flash',
        promptTokens: 120,
        completionTokens: 45,
        cachedTokens: 30,
        totalTokens: 165,
        isEstimated: false,
      },
    });
  });

  it('skips records with missing userId or zero usage', async () => {
    const create = vi.fn().mockResolvedValue({ id: 'rec-1' });
    const prisma = { tokenUsageRecord: { create } } as unknown as PrismaService;
    const service = new UsageService(prisma);

    await service.record({
      userId: '',
      source: 'chat',
      provider: 'deepseek',
      model: 'deepseek-flash',
      promptTokens: 100,
      completionTokens: 10,
    });

    await service.record({
      userId: 'user-1',
      source: 'chat',
      provider: 'deepseek',
      model: 'deepseek-flash',
      promptTokens: 0,
      completionTokens: 0,
      cachedTokens: 0,
    });

    expect(create).not.toHaveBeenCalled();
  });

  it('swallows database errors so main flows are never blocked', async () => {
    const create = vi.fn().mockRejectedValue(new Error('db down'));
    const prisma = { tokenUsageRecord: { create } } as unknown as PrismaService;
    const service = new UsageService(prisma);

    await expect(
      service.record({
        userId: 'user-1',
        source: 'chat',
        provider: 'deepseek',
        model: 'deepseek-flash',
        promptTokens: 10,
        completionTokens: 5,
      }),
    ).resolves.toBeUndefined();
  });

  it('aggregates user summary by totals, model, source, and daily buckets', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        source: 'chat',
        provider: 'deepseek',
        model: 'deepseek-flash',
        promptTokens: 100,
        completionTokens: 50,
        cachedTokens: 20,
        totalTokens: 150,
        createdAt: new Date('2026-12-01T10:00:00.000Z'),
      },
      {
        source: 'compaction',
        provider: 'deepseek',
        model: 'deepseek-flash',
        promptTokens: 200,
        completionTokens: 30,
        cachedTokens: 0,
        totalTokens: 230,
        createdAt: new Date('2026-12-01T12:00:00.000Z'),
      },
      {
        source: 'chat',
        provider: 'deepseek',
        model: 'deepseek-v4-pro',
        promptTokens: 300,
        completionTokens: 100,
        cachedTokens: 50,
        totalTokens: 400,
        createdAt: new Date('2026-12-02T08:00:00.000Z'),
      },
    ]);
    const prisma = { tokenUsageRecord: { findMany } } as unknown as PrismaService;
    const service = new UsageService(prisma);

    const summary = await service.getUserSummary('user-1', {
      from: new Date('2026-12-01T00:00:00.000Z'),
      to: new Date('2026-12-03T00:00:00.000Z'),
    });

    expect(summary.totals).toEqual({
      promptTokens: 600,
      completionTokens: 180,
      cachedTokens: 70,
      totalTokens: 780,
      recordCount: 3,
    });
    expect(summary.byModel).toHaveLength(2);
    expect(summary.byModel[0]?.model).toBe('deepseek-v4-pro');
    expect(summary.bySource.map((item) => item.source)).toEqual(['chat', 'compaction']);
    expect(summary.daily).toEqual([
      {
        date: '2026-12-01',
        promptTokens: 300,
        completionTokens: 80,
        cachedTokens: 20,
        totalTokens: 380,
        recordCount: 2,
      },
      {
        date: '2026-12-02',
        promptTokens: 300,
        completionTokens: 100,
        cachedTokens: 50,
        totalTokens: 400,
        recordCount: 1,
      },
    ]);
  });

  it('aggregates admin summary and enriches topUsers', async () => {
    const findManyRecords = vi.fn().mockResolvedValue([
      {
        userId: 'u-1',
        source: 'chat',
        provider: 'deepseek',
        model: 'deepseek-flash',
        promptTokens: 100,
        completionTokens: 20,
        cachedTokens: 0,
        totalTokens: 120,
        createdAt: new Date('2026-12-02T08:00:00.000Z'),
      },
      {
        userId: 'u-2',
        source: 'chat',
        provider: 'deepseek',
        model: 'deepseek-v4-pro',
        promptTokens: 500,
        completionTokens: 100,
        cachedTokens: 50,
        totalTokens: 600,
        createdAt: new Date('2026-12-02T09:00:00.000Z'),
      },
    ]);
    const findManyUsers = vi.fn().mockResolvedValue([
      { id: 'u-2', displayName: 'Alice', email: 'alice@example.com', phone: null },
      { id: 'u-1', displayName: 'Bob', email: null, phone: '13800138000' },
    ]);
    const prisma = {
      tokenUsageRecord: { findMany: findManyRecords },
      user: { findMany: findManyUsers },
    } as unknown as PrismaService;
    const service = new UsageService(prisma);

    const summary = await service.getAdminSummary({ limit: 10 });
    expect(summary.totals.totalTokens).toBe(720);
    expect(summary.topUsers).toEqual([
      {
        userId: 'u-2',
        displayName: 'Alice',
        email: 'alice@example.com',
        phone: null,
        promptTokens: 500,
        completionTokens: 100,
        cachedTokens: 50,
        totalTokens: 600,
        recordCount: 1,
      },
      {
        userId: 'u-1',
        displayName: 'Bob',
        email: null,
        phone: '13800138000',
        promptTokens: 100,
        completionTokens: 20,
        cachedTokens: 0,
        totalTokens: 120,
        recordCount: 1,
      },
    ]);
  });
});

describe('UsageController', () => {
  const user: RequestUser = {
    id: 'user-1',
    role: 'user',
    status: 'active',
  };

  it('rejects invalid date query parameters and inverted ranges', () => {
    const usage = {
      getUserSummary: vi.fn(),
      getAdminSummary: vi.fn(),
    } as unknown as UsageService;
    const controller = new UsageController(usage);

    expect(() => controller.getMyUsage(user, 'not-a-date')).toThrow(BadRequestException);
    expect(() =>
      controller.getMyUsage(user, '2026-12-05T00:00:00.000Z', '2026-12-01T00:00:00.000Z'),
    ).toThrow(BadRequestException);
    expect(() => controller.getAdminSummary(undefined, undefined, '0')).toThrow(
      BadRequestException,
    );
  });
});
