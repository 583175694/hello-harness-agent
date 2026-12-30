import { Check, Copy, Link2, Link2Off, RefreshCw } from 'lucide-react';
import { useEffect, useState } from 'react';
import type {
  ArtifactRef,
  ArtifactShareExpiryPreset,
  ArtifactShareState,
} from '@harness/agent-protocol';
import {
  createArtifactShare,
  getArtifactShare,
  revokeArtifactShare,
} from '../../../api/client';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '../../../components/ui/dialog';
import { toast } from '../../../components/ui/toast';

const EXPIRY_OPTIONS: ReadonlyArray<{ value: ArtifactShareExpiryPreset; label: string }> = [
  { value: '7d', label: '7 天' },
  { value: '30d', label: '30 天' },
  { value: 'never', label: '永久' },
];

function inferPresetFromShare(share: ArtifactShareState): ArtifactShareExpiryPreset {
  if (!share.enabled || !share.expiresAt) return 'never';
  const baseMs = share.createdAt ? Date.parse(share.createdAt) : Date.now();
  const diffDays = (Date.parse(share.expiresAt) - baseMs) / (24 * 60 * 60 * 1000);
  if (diffDays <= 10) return '7d';
  return '30d';
}

function formatExpiryLabel(expiresAt: string | null): string {
  if (!expiresAt) return '永久有效';
  const date = new Date(expiresAt);
  if (Number.isNaN(date.getTime())) return '限时有效';
  return `有效期至 ${date.toLocaleString('zh-CN', {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })}`;
}

async function copyShareLink(url: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.clipboard?.writeText) {
    return false;
  }
  try {
    await navigator.clipboard.writeText(url);
    return true;
  } catch {
    return false;
  }
}

export function ArtifactShareDialog({
  artifact,
  open,
  onClose,
}: {
  artifact: ArtifactRef;
  open: boolean;
  onClose: () => void;
}) {
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [share, setShare] = useState<ArtifactShareState | null>(null);
  const [expiresIn, setExpiresIn] = useState<ArtifactShareExpiryPreset>('never');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setLoading(true);
    setCopied(false);
    void getArtifactShare(artifact.artifactId, controller.signal)
      .then((state) => {
        setShare(state);
        setExpiresIn(inferPresetFromShare(state));
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        toast.error(error instanceof Error ? error.message : '加载分享状态失败。');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [open, artifact.artifactId]);

  const fullShareUrl =
    share?.enabled && share.sharePath && typeof window !== 'undefined'
      ? `${window.location.origin}${share.sharePath}`
      : '';

  async function handleCreateAndCopy() {
    if (submitting) return;
    setSubmitting(true);
    try {
      const next = await createArtifactShare(artifact.artifactId, { expiresIn });
      setShare(next);
      if (next.sharePath && typeof window !== 'undefined') {
        const url = `${window.location.origin}${next.sharePath}`;
        const ok = await copyShareLink(url);
        if (ok) {
          setCopied(true);
          toast.success('已创建并复制公开分享链接');
        } else {
          toast.success('已创建公开分享链接');
        }
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '创建分享链接失败。');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleChangeExpiry(nextPreset: ArtifactShareExpiryPreset) {
    setExpiresIn(nextPreset);
    if (!share?.enabled || submitting) return;
    setSubmitting(true);
    try {
      const next = await createArtifactShare(artifact.artifactId, { expiresIn: nextPreset });
      setShare(next);
      toast.success('已更新分享有效期');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '更新有效期失败。');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRotate() {
    if (submitting) return;
    setSubmitting(true);
    try {
      const next = await createArtifactShare(artifact.artifactId, {
        expiresIn,
        rotate: true,
      });
      setShare(next);
      if (next.sharePath && typeof window !== 'undefined') {
        const url = `${window.location.origin}${next.sharePath}`;
        const ok = await copyShareLink(url);
        setCopied(ok);
        toast.success(ok ? '已重置并复制新链接，旧链接已失效' : '已重置链接，旧链接已失效');
      }
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '重置分享链接失败。');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRevoke() {
    if (submitting) return;
    setSubmitting(true);
    try {
      const next = await revokeArtifactShare(artifact.artifactId);
      setShare(next);
      setCopied(false);
      toast.success('已关闭公开分享');
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '关闭分享失败。');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCopyExisting() {
    if (!fullShareUrl) return;
    const ok = await copyShareLink(fullShareUrl);
    if (ok) {
      setCopied(true);
      toast.success('分享链接已复制');
    } else {
      toast.error('复制失败，请手动复制链接');
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !submitting) onClose();
      }}
    >
      <DialogContent variant="settings-form" className="artifact-share-dialog">
        <DialogHeader>
          <DialogTitle>分享 HTML 页面</DialogTitle>
        </DialogHeader>

        <div className="artifact-share-dialog__section">
          <div className="artifact-share-dialog__label-row">
            <span className="artifact-share-dialog__label">链接有效期</span>
            {share?.enabled ? (
              <span className="artifact-share-dialog__expiry-meta">
                {formatExpiryLabel(share.expiresAt)}
              </span>
            ) : null}
          </div>
          <div
            className="artifact-share-dialog__segmented"
            role="radiogroup"
            aria-label="链接有效期"
          >
            {EXPIRY_OPTIONS.map((option) => {
              const active = expiresIn === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  className={`artifact-share-dialog__segment${active ? ' is-active' : ''}`}
                  disabled={loading || submitting}
                  onClick={() => {
                    void handleChangeExpiry(option.value);
                  }}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        </div>

        {loading ? (
          <div className="artifact-share-dialog__loading">正在加载分享状态…</div>
        ) : share?.enabled && fullShareUrl ? (
          <>
            <div className="artifact-share-dialog__section">
              <div className="artifact-share-dialog__link-bar">
                <Link2 size={15} className="artifact-share-dialog__link-icon" aria-hidden />
                <input
                  type="text"
                  readOnly
                  value={fullShareUrl}
                  aria-label="公开分享链接"
                  className="artifact-share-dialog__url-input"
                  onFocus={(event) => event.currentTarget.select()}
                />
                <button
                  type="button"
                  className={`artifact-share-dialog__copy-btn${copied ? ' is-copied' : ''}`}
                  onClick={() => {
                    void handleCopyExisting();
                  }}
                >
                  {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
                  <span>{copied ? '已复制' : '复制链接'}</span>
                </button>
              </div>
            </div>

            <div className="artifact-share-dialog__footer">
              <button
                type="button"
                className="artifact-share-dialog__ghost-btn"
                disabled={submitting}
                onClick={() => {
                  void handleRotate();
                }}
              >
                <RefreshCw size={14} aria-hidden />
                <span>重置链接</span>
              </button>
              <button
                type="button"
                className="artifact-share-dialog__danger-btn"
                disabled={submitting}
                onClick={() => {
                  void handleRevoke();
                }}
              >
                <Link2Off size={14} aria-hidden />
                <span>关闭分享</span>
              </button>
            </div>
          </>
        ) : (
          <div className="artifact-share-dialog__footer artifact-share-dialog__footer--end">
            <button
              type="button"
              className="artifact-share-dialog__primary-btn"
              disabled={submitting}
              onClick={() => {
                void handleCreateAndCopy();
              }}
            >
              <Link2 size={15} aria-hidden />
              <span>{submitting ? '正在生成…' : '生成并复制分享链接'}</span>
            </button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
