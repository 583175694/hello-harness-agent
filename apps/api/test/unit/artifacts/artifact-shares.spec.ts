import { BadRequestException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';

import { ArtifactsService } from '../../../src/artifacts/artifacts.service';
import { PublicArtifactSharesController } from '../../../src/artifacts/public-artifact-shares.controller';

type ShareRow = {
  id: string;
  artifactId: string;
  userId: string;
  token: string;
  revokedAt: Date | null;
  expiresAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
};

function createTestHarness(fileKind: 'html' | 'markdown' = 'html') {
  const htmlArtifact = {
    id: 'artifact-html-1',
    fileId: 'file-html-1',
    userId: 'user-1',
    sessionId: 'session-1',
    runId: 'run-1',
    toolCallId: 'call-1',
    status: 'ready',
    errorCode: null,
    createdAt: new Date('2026-12-14T10:00:00.000Z'),
    seriesId: 'series-1',
    versionNumber: 2,
    operation: 'revise',
    series: { logicalName: 'report.html', currentArtifactId: 'artifact-html-1' },
    file: {
      id: 'file-html-1',
      fileName: 'report.html',
      mediaType: 'text/html',
      fileKind,
      origin: 'agent_generated',
      size: 128,
      status: 'ready',
      errorCode: null,
      originalKey: 'sessions/session-1/files/file-html-1/original',
    },
  };

  const shares: ShareRow[] = [];

  const shareDelegate = {
    findFirst: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
      const now = new Date();
      const filtered = shares.filter((row) => {
        if (where.artifactId && row.artifactId !== where.artifactId) return false;
        if (where.token && row.token !== where.token) return false;
        if (where.revokedAt === null && row.revokedAt !== null) return false;
        if (Array.isArray(where.OR)) {
          const validExpiry = row.expiresAt === null || row.expiresAt > now;
          if (!validExpiry) return false;
        }
        return true;
      });
      const hit = filtered.at(-1);
      if (!hit) return null;
      return { ...hit, artifact: htmlArtifact };
    }),
    create: vi.fn(async ({ data }: { data: Omit<ShareRow, 'revokedAt' | 'createdAt' | 'updatedAt'> }) => {
      const now = new Date();
      const row: ShareRow = {
        ...data,
        revokedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      shares.push(row);
      return row;
    }),
    update: vi.fn(async ({ where, data }: { where: { id: string }; data: Partial<ShareRow> }) => {
      const row = shares.find((item) => item.id === where.id);
      if (!row) throw new Error('share not found');
      Object.assign(row, data, { updatedAt: new Date() });
      return row;
    }),
    updateMany: vi.fn(async ({ where, data }: { where: { artifactId?: string; revokedAt?: null }; data: Partial<ShareRow> }) => {
      let count = 0;
      for (const row of shares) {
        if (where.artifactId && row.artifactId !== where.artifactId) continue;
        if (where.revokedAt === null && row.revokedAt !== null) continue;
        Object.assign(row, data, { updatedAt: new Date() });
        count += 1;
      }
      return { count };
    }),
  };

  const prisma = {
    artifact: {
      findFirst: vi.fn(async ({ where }: { where: { id: string; userId?: string } }) => {
        if (where.id === htmlArtifact.id && (!where.userId || where.userId === htmlArtifact.userId)) {
          return htmlArtifact;
        }
        return null;
      }),
    },
    artifactShare: shareDelegate,
    $transaction: vi.fn(async (callback: (tx: { artifactShare: typeof shareDelegate }) => unknown) =>
      callback({ artifactShare: shareDelegate }),
    ),
  };

  const storage = {
    readObject: vi.fn(async () => ({
      content: Buffer.from('<!doctype html><html><body>Hello</body></html>'),
      contentType: 'text/html',
    })),
  };

  const service = new ArtifactsService(prisma as never, {} as never, storage as never);
  const controller = new PublicArtifactSharesController(service);

  return { service, controller, shares };
}

describe('Artifact sharing', () => {
  it('creates shares with 7d, 30d, and never expiry presets', async () => {
    const { service } = createTestHarness();

    const s7 = await service.upsertShare('user-1', 'artifact-html-1', { expiresIn: '7d' });
    expect(s7.enabled).toBe(true);
    expect(s7.sharePath).toBe(`/s/${s7.token}`);
    expect(s7.expiresAt).not.toBeNull();
    const diff7 = Date.parse(s7.expiresAt!) - Date.parse(s7.createdAt!);
    expect(diff7).toBeGreaterThan(6.9 * 86400_000);
    expect(diff7).toBeLessThan(7.1 * 86400_000);

    // Updating expiry without rotate preserves the existing token.
    const s30 = await service.upsertShare('user-1', 'artifact-html-1', { expiresIn: '30d' });
    expect(s30.token).toBe(s7.token);
    const diff30 = Date.parse(s30.expiresAt!) - Date.now();
    expect(diff30).toBeGreaterThan(29.9 * 86400_000);

    const sNever = await service.upsertShare('user-1', 'artifact-html-1', { expiresIn: 'never' });
    expect(sNever.token).toBe(s7.token);
    expect(sNever.expiresAt).toBeNull();
  });

  it('rotates token and invalidates the previous token', async () => {
    const { service } = createTestHarness();
    const first = await service.upsertShare('user-1', 'artifact-html-1', { expiresIn: 'never' });
    const second = await service.upsertShare('user-1', 'artifact-html-1', {
      expiresIn: 'never',
      rotate: true,
    });

    expect(second.token).toBeTruthy();
    expect(second.token).not.toBe(first.token);

    await expect(service.getPublicShareMeta(first.token!)).rejects.toThrow(NotFoundException);
    const meta = await service.getPublicShareMeta(second.token!);
    expect(meta.fileName).toBe('report.html');
    expect(meta.contentUrl).toBe(`/api/public/shares/${encodeURIComponent(second.token!)}/content`);
  });

  it('revokes share and rejects subsequent public access', async () => {
    const { service } = createTestHarness();
    const created = await service.upsertShare('user-1', 'artifact-html-1', { expiresIn: 'never' });

    const revoked = await service.revokeShare('user-1', 'artifact-html-1');
    expect(revoked.enabled).toBe(false);
    expect(revoked.token).toBeNull();

    await expect(service.getPublicShareMeta(created.token!)).rejects.toThrow(NotFoundException);
    await expect(service.getPublicShareHtmlContent(created.token!)).rejects.toThrow(NotFoundException);
  });

  it('treats expired shares as disabled and returns 404 publicly', async () => {
    const { service, shares } = createTestHarness();
    const created = await service.upsertShare('user-1', 'artifact-html-1', { expiresIn: '7d' });
    shares[0]!.expiresAt = new Date(Date.now() - 1000);

    const state = await service.getShare('user-1', 'artifact-html-1');
    expect(state.enabled).toBe(false);
    await expect(service.getPublicShareMeta(created.token!)).rejects.toThrow(NotFoundException);
  });

  it('rejects non-html artifacts from being shared', async () => {
    const { service } = createTestHarness('markdown');
    await expect(
      service.upsertShare('user-1', 'artifact-html-1', { expiresIn: 'never' }),
    ).rejects.toThrow(BadRequestException);
    await expect(service.getShare('user-1', 'artifact-html-1')).rejects.toThrow(BadRequestException);
  });

  it('sets strict sandbox CSP and noindex headers on public HTML content', async () => {
    const { service, controller } = createTestHarness();
    const created = await service.upsertShare('user-1', 'artifact-html-1', { expiresIn: 'never' });

    const headers = new Map<string, string>();
    const response = {
      setHeader: vi.fn((name: string, value: string) => {
        headers.set(name, value);
      }),
      type: vi.fn(),
      send: vi.fn((body: unknown) => body),
    };
    const httpsRequest = {
      headers: {
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'pipishrimp.cn',
      },
      protocol: 'http',
      get: vi.fn(() => '127.0.0.1:4318'),
    };

    await controller.getContent(created.token!, httpsRequest as never, response as never);
    const csp = headers.get('Content-Security-Policy') ?? '';
    expect(csp).toContain('sandbox allow-scripts allow-popups');
    expect(csp).not.toContain('allow-same-origin');
    expect(csp).toContain('img-src https://pipishrimp.cn data:');
    expect(csp).toContain('upgrade-insecure-requests');
    expect(headers.get('X-Robots-Tag')).toBe('noindex, nofollow');
    expect(headers.get('Cache-Control')).toBe('private, no-store');

    headers.clear();
    const httpRequest = {
      headers: {},
      protocol: 'http',
      get: vi.fn(() => '127.0.0.1:4317'),
    };
    await controller.getContent(created.token!, httpRequest as never, response as never);
    const localCsp = headers.get('Content-Security-Policy') ?? '';
    expect(localCsp).toContain('img-src http://127.0.0.1:4317 data:');
    expect(localCsp).not.toContain('upgrade-insecure-requests');

    headers.clear();
    const proxiedRequest = {
      headers: {
        referer: `http://127.0.0.1:4317/s/${created.token!}`,
      },
      protocol: 'http',
      get: vi.fn(() => '127.0.0.1:4318'),
    };
    await controller.getContent(created.token!, proxiedRequest as never, response as never);
    const proxiedCsp = headers.get('Content-Security-Policy') ?? '';
    expect(proxiedCsp).toContain('img-src http://127.0.0.1:4318 http://127.0.0.1:4317 data:');
    expect(proxiedCsp).not.toContain('upgrade-insecure-requests');
  });
});
