import { ProjectReplyTarget, type Target } from '../model/project-interactions';
import { useContext, useState } from 'react';
import { BookmarkPlus } from 'lucide-react';
import { AGENT_PROTOCOL_LIMITS } from '@harness/agent-protocol';
import { projects } from '../../../api/projects';
import {
  Dialog,
  DialogAction,
  DialogCancel,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogTitle,
} from '../../../components/ui/dialog';
import { toast } from '../../../components/ui/toast';

export function SaveProjectReply({ messageId, text }: { messageId: string; text: string }) {
  const target = useContext(ProjectReplyTarget);
  const [open, setOpen] = useState(false);
  if (!target || !text.trim()) return null;
  return (
    <>
      <button
        type="button"
        className="icon-button message-action-button"
        title="保存到项目资料"
        aria-label="保存到项目资料"
        onClick={() => setOpen(true)}
      >
        <BookmarkPlus size={14} />
      </button>
      {open && (
        <MarkdownDialog
          key={target.sessionId + messageId}
          id={target.id}
          reply={{ ...target, messageId, text }}
          close={() => setOpen(false)}
        />
      )}
    </>
  );
}

export function MarkdownDialog({
  id,
  reply,
  close,
  saved,
}: {
  id: string;
  reply?: Target & { messageId: string; text: string };
  close: () => void;
  saved?: () => void;
}) {
  const [title, setTitle] = useState(
    reply?.text
      .trim()
      .split('\n')[0]
      ?.replace(/^#+\s*/, '')
      .slice(0, 60) ?? '',
  );
  const [text, setText] = useState(reply?.text ?? '');
  const [manual, setManual] = useState(!reply);
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [key, setKey] = useState(() => crypto.randomUUID());
  function changed() {
    setKey(crypto.randomUUID());
    setError('');
  }
  const count = Array.from(text).length;
  const bytes = new TextEncoder().encode(text).length;
  const tooLarge =
    count > AGENT_PROTOCOL_LIMITS.uploadParsedContentMaxCodePoints || bytes > 1048576;
  const disabled = busy || !title.trim() || !text.trim() || tooLarge;
  async function submit() {
    if (disabled) return;
    setBusy(true);
    try {
      const base = { title: title.trim(), idempotencyKey: key };
      const file = await projects.saveMarkdown(
        id,
        reply && !manual
          ? { ...base, sessionId: reply.sessionId, messageId: reply.messageId }
          : { ...base, text },
      );
      if (file.status !== 'ready') {
        setError('正在保存，请稍后再次查询。');
        return;
      }
      toast.success('已保存为项目资料', {
        action: {
          label: '查看资料',
          onClick: () => location.assign('/agent?project=' + encodeURIComponent(id)),
        },
      });
      saved?.();
      close();
    } catch (e) {
      setError(e instanceof Error ? e.message : '保存失败，请重试。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(v) => {
        if (!v && !busy) close();
      }}
    >
      <DialogContent variant="settings-form" className="pw-markdown-dialog">
        <form
          className="settings-dialog__form"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <DialogTitle>{manual ? '粘贴文本' : '保存到项目资料'}</DialogTitle>
          <DialogDescription>
            {reply ? '保存到「' + reply.name + '」。' : ''}生成独立的 Markdown
            副本，不复制附件和外部资源。
          </DialogDescription>
          <label className="settings-dialog__field">
            <span className="settings-dialog__field-label">资料标题</span>
            <input
              className="settings-dialog__field-input"
              autoFocus
              required
              maxLength={120}
              disabled={busy}
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                changed();
              }}
            />
          </label>
          <div className="settings-dialog__field">
            <div className="pw-row justify-between">
              <span className="settings-dialog__field-label">正文</span>
              {manual ? (
                <button type="button" className="pw-action" onClick={() => setPreview(!preview)}>
                  {preview ? '继续编辑' : '预览'}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  className="pw-action"
                  onClick={() => {
                    setManual(true);
                    changed();
                  }}
                >
                  改为手动文本
                </button>
              )}
            </div>
            {preview || !manual ? (
              <pre className="pw-text-preview">{text || '暂无内容'}</pre>
            ) : (
              <textarea
                className="settings-dialog__field-input settings-dialog__field-textarea pw-markdown-textarea"
                rows={9}
                aria-label="正文"
                required
                disabled={busy}
                placeholder="粘贴笔记、会议纪要或 Markdown 内容"
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  changed();
                }}
              />
            )}
            <small className="text-xs text-text-secondary">
              {count.toLocaleString()} / 60,000 字符 · {(bytes / 1024).toFixed(1)} KiB（上限 1 MiB）
            </small>
          </div>
          {(tooLarge || error) && (
            <p role="alert">{tooLarge ? '正文过长，请缩短后保存。' : error}</p>
          )}
          <DialogFooter className="settings-dialog__form-footer">
            <DialogCancel type="button" disabled={busy}>
              取消
            </DialogCancel>
            <DialogAction type="submit" disabled={disabled}>
              {busy ? '保存中…' : '保存资料'}
            </DialogAction>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
