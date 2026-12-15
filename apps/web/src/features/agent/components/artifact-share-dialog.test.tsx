import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ArtifactRef } from '@harness/agent-protocol';

const clientMocks = vi.hoisted(() => ({
  getArtifactShare: vi.fn(),
  createArtifactShare: vi.fn(),
  revokeArtifactShare: vi.fn(),
}));

const toastMocks = vi.hoisted(() => ({
  success: vi.fn(),
  error: vi.fn(),
  message: vi.fn(),
}));

vi.mock('../../../api/client', async (importOriginal) => {
  const actual = (await importOriginal()) as Record<string, unknown>;
  return {
    ...actual,
    getArtifactShare: clientMocks.getArtifactShare,
    createArtifactShare: clientMocks.createArtifactShare,
    revokeArtifactShare: clientMocks.revokeArtifactShare,
  };
});

vi.mock('../../../components/ui/toast', () => ({
  toast: toastMocks,
}));

import { ArtifactShareDialog } from './artifact-share-dialog';

const htmlArtifact: ArtifactRef = {
  artifactId: 'artifact-html-1',
  fileId: 'file-html-1',
  fileName: 'deck.html',
  mediaType: 'text/html',
  fileKind: 'html',
  size: 1024,
  status: 'ready',
  createdAt: '2026-12-14T10:00:00.000Z',
  seriesId: 'series-1',
  logicalName: 'deck.html',
  versionNumber: 3,
  runId: 'run-1',
  operation: 'revise',
  isCurrent: true,
};

describe('ArtifactShareDialog', () => {
  beforeEach(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: vi.fn().mockResolvedValue(undefined),
      },
    });
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('creates, updates expiry, rotates, and revokes a version-locked share link', async () => {
    clientMocks.getArtifactShare.mockResolvedValue({
      enabled: false,
      artifactId: 'artifact-html-1',
      token: null,
      sharePath: null,
      expiresAt: null,
      createdAt: null,
    });
    clientMocks.createArtifactShare
      .mockResolvedValueOnce({
        enabled: true,
        artifactId: 'artifact-html-1',
        token: 'tok-1',
        sharePath: '/s/tok-1',
        expiresAt: '2026-12-21T10:00:00.000Z',
        createdAt: '2026-12-14T10:00:00.000Z',
      })
      .mockResolvedValueOnce({
        enabled: true,
        artifactId: 'artifact-html-1',
        token: 'tok-1',
        sharePath: '/s/tok-1',
        expiresAt: '2027-01-13T10:00:00.000Z',
        createdAt: '2026-12-14T10:00:00.000Z',
      })
      .mockResolvedValueOnce({
        enabled: true,
        artifactId: 'artifact-html-1',
        token: 'tok-2',
        sharePath: '/s/tok-2',
        expiresAt: '2027-01-13T10:00:00.000Z',
        createdAt: '2026-12-14T10:01:00.000Z',
      });
    clientMocks.revokeArtifactShare.mockResolvedValue({
      enabled: false,
      artifactId: 'artifact-html-1',
      token: null,
      sharePath: null,
      expiresAt: null,
      createdAt: null,
    });

    render(<ArtifactShareDialog artifact={htmlArtifact} open onClose={vi.fn()} />);

    expect(await screen.findByText('分享 HTML 页面')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: '7 天' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: '30 天' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: '永久' })).toBeChecked();

    fireEvent.click(screen.getByRole('radio', { name: '7 天' }));
    fireEvent.click(screen.getByRole('button', { name: '生成并复制分享链接' }));

    await waitFor(() => {
      expect(clientMocks.createArtifactShare).toHaveBeenCalledWith('artifact-html-1', {
        expiresIn: '7d',
      });
    });
    expect(await screen.findByDisplayValue(`${window.location.origin}/s/tok-1`)).toBeInTheDocument();
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(`${window.location.origin}/s/tok-1`);

    fireEvent.click(screen.getByRole('radio', { name: '30 天' }));
    await waitFor(() => {
      expect(clientMocks.createArtifactShare).toHaveBeenCalledWith('artifact-html-1', {
        expiresIn: '30d',
      });
    });

    fireEvent.click(screen.getByRole('button', { name: '重置链接' }));
    await waitFor(() => {
      expect(clientMocks.createArtifactShare).toHaveBeenCalledWith('artifact-html-1', {
        expiresIn: '30d',
        rotate: true,
      });
    });
    expect(await screen.findByDisplayValue(`${window.location.origin}/s/tok-2`)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '关闭分享' }));
    await waitFor(() => {
      expect(clientMocks.revokeArtifactShare).toHaveBeenCalledWith('artifact-html-1');
    });
    expect(await screen.findByRole('button', { name: '生成并复制分享链接' })).toBeInTheDocument();
  });
});
