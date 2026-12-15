import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const clientMocks = vi.hoisted(() => ({
  getPublicArtifactShare: vi.fn(),
}));

vi.mock('../../../api/client', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    getPublicArtifactShare: clientMocks.getPublicArtifactShare,
  };
});

import { ApiProblem } from '../../../api/client';
import { PublicArtifactSharePage } from './public-artifact-share-page';

describe('PublicArtifactSharePage', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('renders a pure full-screen sandboxed iframe without extra chrome', async () => {
    clientMocks.getPublicArtifactShare.mockResolvedValue({
      token: 'share-token-1',
      fileName: 'market-report.html',
      contentUrl: '/api/public/shares/share-token-1/content',
      expiresAt: null,
      createdAt: '2026-12-14T10:00:00.000Z',
    });

    render(<PublicArtifactSharePage token="share-token-1" />);

    const iframe = await screen.findByTitle('market-report.html');
    expect(iframe).toHaveAttribute('src', '/api/public/shares/share-token-1/content');
    expect(iframe).toHaveAttribute('sandbox', 'allow-scripts allow-popups');
    expect(iframe.getAttribute('sandbox')).not.toContain('allow-same-origin');
    expect(document.title).toBe('market-report.html');
    expect(document.querySelector('meta[name="robots"]')?.getAttribute('content')).toBe(
      'noindex, nofollow',
    );
  });

  it('renders an invalid state when the share link is missing or expired', async () => {
    clientMocks.getPublicArtifactShare.mockRejectedValue(
      new ApiProblem({
        type: 'about:blank',
        title: 'Not Found',
        status: 404,
        code: 'ARTIFACT_SHARE_NOT_FOUND',
        detail: '该分享链接不存在或已失效。',
      }),
    );

    render(<PublicArtifactSharePage token="expired-token" />);

    await waitFor(() => {
      expect(screen.getByText('无法访问该分享页面')).toBeInTheDocument();
      expect(screen.getByText('该分享链接不存在或已失效。')).toBeInTheDocument();
    });
  });
});
