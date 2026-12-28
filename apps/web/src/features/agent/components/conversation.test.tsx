import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';

import { AGENT_UI_COPY } from '../config/ui.constants';
import { buildPptPrompt } from '../config/ppt-themes';
import { Composer, Conversation, CopyButton } from './conversation';

function renderConversation(
  props: Partial<ComponentProps<typeof Conversation>> = {},
): ReturnType<typeof render> {
  return render(
    <Conversation
      state={{ label: 'test', subtitle: '', conversation: [] }}
      error={null}
      onDismissError={() => undefined}
      onFocusWorkbench={() => undefined}
      prompt=""
      submitting={false}
      serviceState="ready"
      composerMode="new-run"
      onPromptChange={() => undefined}
      onSubmit={() => undefined}
      {...props}
    />,
  );
}

describe('Conversation session loading', () => {
  it('shows message skeletons instead of the new-session landing', () => {
    renderConversation({ sessionLoading: true });
    expect(screen.getByLabelText('加载会话')).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByText(AGENT_UI_COPY.newSessionWelcome)).not.toBeInTheDocument();
  });
});

describe('Composer image paste', () => {
  it('shows a stable file error and routes retry for a failed document', () => {
    const retry = vi.fn();
    render(
      <Composer
        prompt=""
        submitting={false}
        serviceState="ready"
        mode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
        onAttachmentRetry={retry}
        attachments={[
          {
            fileId: 'file-invalid-json',
            fileName: 'bad.json',
            mediaType: 'application/json',
            fileKind: 'json',
            size: 12,
            status: 'failed',
            errorCode: 'FILE_PARSE_FAILED',
          },
        ]}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('文件格式无法解析');
    fireEvent.click(screen.getByRole('button', { name: '重试bad.json' }));
    expect(retry).toHaveBeenCalledWith('file-invalid-json');
  });

  it('shows rejected documents without a misleading loading indicator', () => {
    render(
      <Composer
        prompt=""
        submitting={false}
        serviceState="ready"
        mode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
        attachments={[
          {
            fileId: 'file-no-text-pdf',
            fileName: 'scan.pdf',
            mediaType: 'application/pdf',
            fileKind: 'pdf',
            size: 12,
            status: 'rejected',
            errorCode: 'PDF_TEXT_UNAVAILABLE',
          },
        ]}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('PDF 不包含可提取文本');
    expect(screen.queryByText('重试')).not.toBeInTheDocument();
  });

  it('shows failed image status and routes retry for a failed image attachment', () => {
    const retry = vi.fn();
    render(
      <Composer
        prompt=""
        submitting={false}
        serviceState="ready"
        mode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
        onAttachmentRetry={retry}
        attachments={[
          {
            fileId: 'pending-img-1',
            fileName: 'chart.jpg',
            mediaType: 'image/jpeg',
            size: 2048,
            status: 'failed',
            errorCode: 'FILE_SIGNATURE_MISMATCH',
            previewUrl: 'blob:test',
          },
        ]}
      />,
    );
    expect(screen.getByRole('status', { name: '文件类型与实际内容不一致' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '重试chart.jpg' }));
    expect(retry).toHaveBeenCalledWith('pending-img-1');
  });

  it('routes dropped files through the attachment callback', () => {
    const onAttachmentSelected = vi.fn();
    const { container } = render(
      <Composer
        prompt=""
        submitting={false}
        serviceState="ready"
        mode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
        onAttachmentSelected={onAttachmentSelected}
      />,
    );
    const document = new File(['doc'], 'notes.md', { type: 'text/markdown' });
    fireEvent.drop(container.querySelector('.composer')!, {
      dataTransfer: { files: [document], items: [] },
    });
    expect(onAttachmentSelected).toHaveBeenCalledWith([document]);
  });

  it('routes clipboard document files through the attachment callback', () => {
    const onAttachmentSelected = vi.fn();
    render(
      <Composer
        prompt=""
        submitting={false}
        serviceState="ready"
        mode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
        onAttachmentSelected={onAttachmentSelected}
      />,
    );
    const document = new File(['doc'], 'report.pdf', { type: 'application/pdf' });
    fireEvent.paste(screen.getByRole('textbox', { name: '任务输入' }), {
      clipboardData: { files: [document], getData: () => '' },
    });
    expect(onAttachmentSelected).toHaveBeenCalledWith([document]);
  });

  it('routes clipboard images through the attachment callback', () => {
    const onAttachmentSelected = vi.fn();
    render(
      <Composer
        prompt=""
        submitting={false}
        serviceState="ready"
        mode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
        onAttachmentSelected={onAttachmentSelected}
      />,
    );
    const image = new File(['image'], 'clip.png', { type: 'image/png' });
    fireEvent.paste(screen.getByRole('textbox', { name: '任务输入' }), {
      clipboardData: { files: [image] },
    });
    expect(onAttachmentSelected).toHaveBeenCalledWith([image]);
  });

  it('routes multiple selected images in their input order', () => {
    const onAttachmentSelected = vi.fn();
    render(
      <Composer
        prompt=""
        submitting={false}
        serviceState="ready"
        mode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
        onAttachmentSelected={onAttachmentSelected}
      />,
    );
    const first = new File(['one'], 'one.png', { type: 'image/png' });
    const second = new File(['two'], 'two.png', { type: 'image/png' });
    const input = document.querySelector('input[type="file"]');
    expect(input).toHaveAttribute('multiple');
    fireEvent.change(input as HTMLInputElement, { target: { files: [first, second] } });
    expect(onAttachmentSelected).toHaveBeenCalledWith([first, second]);
  });

  it('opens the thumbnail that was selected', () => {
    render(
      <Composer
        prompt=""
        submitting={false}
        serviceState="ready"
        mode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
        attachments={[
          {
            fileId: 'file-1',
            fileName: 'one.png',
            mediaType: 'image/png',
            size: 1,
            width: 1,
            height: 1,
            status: 'ready',
            previewUrl: '/one.png',
          },
          {
            fileId: 'file-2',
            fileName: 'two.png',
            mediaType: 'image/png',
            size: 1,
            width: 1,
            height: 1,
            status: 'ready',
            previewUrl: '/two.png',
          },
        ]}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '预览two.png' }));
    expect(screen.getByRole('dialog', { name: '图片预览' })).toBeInTheDocument();
    expect(screen.getByRole('dialog').querySelector('img')).toHaveAttribute('src', '/two.png');
  });

  it('opens the parsed preview for a ready document attachment', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('# Sheet: Summary\n\n| Name | Total |\n| --- | --- |\n| A | 1 |', {
        status: 200,
        headers: { 'content-type': 'text/plain' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <Composer
        prompt=""
        submitting={false}
        serviceState="ready"
        mode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
        attachments={[
          {
            fileId: 'file-xlsx',
            fileName: 'report.xlsx',
            mediaType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            fileKind: 'xlsx',
            size: 1024,
            status: 'ready',
          },
        ]}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '预览report.xlsx' }));
    expect(await screen.findByRole('dialog', { name: 'report.xlsx预览' })).toBeInTheDocument();
    expect(await screen.findByText('Sheet: Summary')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith(
      '/api/agent/files/file-xlsx/preview',
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    vi.unstubAllGlobals();
  });

  it('keeps a document preview unavailable until the attachment is ready', () => {
    render(
      <Composer
        prompt=""
        submitting={false}
        serviceState="ready"
        mode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
        attachments={[
          {
            fileId: 'file-processing',
            fileName: 'slides.pptx',
            mediaType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
            fileKind: 'pptx',
            size: 1024,
            status: 'processing',
            previewUrl: '/api/agent/files/file-processing/preview',
          },
        ]}
      />,
    );

    expect(screen.getByRole('button', { name: '预览slides.pptx' })).toBeDisabled();
  });

  it('does not intercept plain text paste', () => {
    const onAttachmentSelected = vi.fn();
    const onPromptChange = vi.fn();
    render(
      <Composer
        prompt=""
        submitting={false}
        serviceState="ready"
        mode="new-run"
        onPromptChange={onPromptChange}
        onSubmit={() => undefined}
        onAttachmentSelected={onAttachmentSelected}
      />,
    );
    fireEvent.paste(screen.getByRole('textbox', { name: '任务输入' }), {
      clipboardData: { files: [], getData: () => '普通文本' },
    });
    expect(onAttachmentSelected).not.toHaveBeenCalled();
  });

  it('keeps a short plain text paste as the browser default', async () => {
    const onAttachmentSelected = vi.fn();
    const onPromptChange = vi.fn();
    const onSubmit = vi.fn();
    // Let Lexical publish the initial prompt before observing paste events.
    await act(async () => {
      render(
        <Composer
          prompt="请分析这份材料"
          submitting={false}
          serviceState="ready"
          mode="new-run"
          onPromptChange={onPromptChange}
          onSubmit={onSubmit}
          onAttachmentSelected={onAttachmentSelected}
        />,
      );
    });
    onPromptChange.mockClear();
    const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: { files: [], getData: () => '普通文本' },
    });
    await act(async () => {
      fireEvent(screen.getByRole('textbox', { name: '任务输入' }), event);
    });
    expect(onAttachmentSelected).not.toHaveBeenCalled();
    expect(onPromptChange).not.toHaveBeenCalled();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('keeps exactly 4000 Unicode code points as a normal paste', async () => {
    const onAttachmentSelected = vi.fn();
    const text = '😀'.repeat(4_000);
    const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: { files: [], getData: () => text },
    });
    render(
      <Composer
        prompt=""
        submitting={false}
        serviceState="ready"
        mode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
        onAttachmentSelected={onAttachmentSelected}
      />,
    );
    await act(async () => {
      fireEvent(screen.getByRole('textbox', { name: '任务输入' }), event);
    });
    expect(onAttachmentSelected).not.toHaveBeenCalled();
  });

  it('uploads more than 4000 Unicode code points as a lossless TXT attachment', async () => {
    const onAttachmentSelected = vi.fn();
    const text = `任务\n${'😀'.repeat(3_998)}\n结束`;
    expect([...text].length).toBe(4_004);
    const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: { files: [], getData: () => text },
    });
    render(
      <Composer
        prompt="请分析这份材料"
        submitting={false}
        serviceState="ready"
        mode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
        onAttachmentSelected={onAttachmentSelected}
      />,
    );
    await act(async () => {
      fireEvent(screen.getByRole('textbox', { name: '任务输入' }), event);
    });
    expect(event.defaultPrevented).toBe(true);
    expect(onAttachmentSelected).toHaveBeenCalledTimes(1);
    const file = (onAttachmentSelected.mock.calls[0]![0] as File[])[0]!;
    expect(file.name).toBe('pasted-text.txt');
    expect(file.type).toBe('text/plain');
    const content = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error);
      reader.readAsText(file);
    });
    expect(content).toBe(text);
    expect(screen.getByRole('textbox', { name: '任务输入' })).toHaveTextContent('请分析这份材料');
    expect(screen.getByRole('textbox', { name: '任务输入' }).textContent).not.toContain('😀');
  });

  it('increments generated TXT names for repeated long text pastes', () => {
    const onAttachmentSelected = vi.fn();
    const text = 'a'.repeat(4_001);
    const { rerender } = render(
      <Composer
        prompt=""
        submitting={false}
        serviceState="ready"
        mode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
        onAttachmentSelected={(files) => {
          onAttachmentSelected(files);
        }}
        attachments={[
          {
            fileId: 'pasted-one',
            fileName: 'pasted-text.txt',
            mediaType: 'text/plain',
            size: text.length,
            fileKind: 'text',
            status: 'ready',
          },
        ]}
      />,
    );
    const makePasteEvent = () => {
      const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
      Object.defineProperty(event, 'clipboardData', {
        value: { files: [], getData: () => text },
      });
      return event;
    };
    const textbox = screen.getByRole('textbox', { name: '任务输入' });
    fireEvent(textbox, makePasteEvent());
    rerender(
      <Composer
        prompt=""
        submitting={false}
        serviceState="ready"
        mode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
        onAttachmentSelected={onAttachmentSelected}
        attachments={[
          {
            fileId: 'pasted-one',
            fileName: 'pasted-text.txt',
            mediaType: 'text/plain',
            size: text.length,
            fileKind: 'text',
            status: 'ready',
          },
          {
            fileId: 'pasted-two',
            fileName: 'pasted-text-2.txt',
            mediaType: 'text/plain',
            size: text.length,
            fileKind: 'text',
            status: 'ready',
          },
        ]}
      />,
    );
    fireEvent(textbox, makePasteEvent());
    expect(onAttachmentSelected).toHaveBeenCalledTimes(2);
    expect(onAttachmentSelected.mock.calls.map(([files]) => (files as File[])[0]?.name)).toEqual([
      'pasted-text-2.txt',
      'pasted-text-3.txt',
    ]);
  });

  it('prioritizes clipboard images over long text', () => {
    const onAttachmentSelected = vi.fn();
    const getData = vi.fn(() => 'a'.repeat(4_001));
    const image = new File(['image'], '', { type: 'image/png' });
    const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: { files: [image], getData },
    });
    render(
      <Composer
        prompt=""
        submitting={false}
        serviceState="ready"
        mode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
        onAttachmentSelected={onAttachmentSelected}
      />,
    );
    fireEvent(screen.getByRole('textbox', { name: '任务输入' }), event);
    expect(getData).not.toHaveBeenCalled();
    expect(onAttachmentSelected).toHaveBeenCalledWith([
      expect.objectContaining({ name: 'pasted-image-1.png', type: 'image/png' }),
    ]);
  });

  it.each([
    ['steer mode', { mode: 'steer' as const }],
    ['disabled mode', { mode: 'disabled' as const }],
    ['waiting for user', { mode: 'new-run' as const, controlState: 'waiting_for_user' as const }],
  ])('does not upload pasted content in %s', (_label, props) => {
    const onAttachmentSelected = vi.fn();
    const text = 'a'.repeat(4_001);
    render(
      <Composer
        prompt=""
        submitting={false}
        serviceState="ready"
        {...props}
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
        onAttachmentSelected={onAttachmentSelected}
      />,
    );
    const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(event, 'clipboardData', {
      value: { files: [], getData: () => text },
    });
    fireEvent(screen.getByRole('textbox', { name: '任务输入' }), event);
    expect(onAttachmentSelected).not.toHaveBeenCalled();
  });
});

describe('Conversation user message navigation', () => {
  it('shows a tick per user message and jumps when a tick is clicked', () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    render(
      <Conversation
        state={{
          label: 'test',
          subtitle: '',
          conversation: [
            { id: 'user-1', kind: 'user', content: '第一个问题', createdAt: '2026-09-10T00:00:00.000Z' },
            {
              id: 'assistant-1',
              kind: 'assistant',
              blocks: [{ id: 'text-1', type: 'text', content: '第一次回答' }],
            },
            { id: 'user-2', kind: 'user', content: '第二个问题', createdAt: '2026-09-10T00:01:00.000Z' },
            {
              id: 'assistant-2',
              kind: 'assistant',
              blocks: [{ id: 'text-2', type: 'text', content: '第二次回答' }],
            },
          ],
        }}
        error={null}
        onDismissError={() => undefined}
        onFocusWorkbench={() => undefined}
        prompt=""
        submitting={false}
        serviceState="ready"
        composerMode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );
    expect(screen.getByRole('navigation', { name: '对话定位' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '跳转到第 1 条提问' }));
    expect(scrollIntoView).toHaveBeenCalled();
  });

  it('keeps evenly spaced ticks when there are many user questions', () => {
    const conversation = Array.from({ length: 30 }, (_, index) => [
      {
        id: `user-${index}`,
        kind: 'user' as const,
        content: `问题 ${index + 1}`,
        createdAt: '2026-09-10T00:00:00.000Z',
      },
      {
        id: `assistant-${index}`,
        kind: 'assistant' as const,
        blocks: [{ id: `text-${index}`, type: 'text' as const, content: `回答 ${index + 1}` }],
      },
    ]).flat();
    const { container } = render(
      <Conversation
        state={{ label: 'test', subtitle: '', conversation }}
        error={null}
        onDismissError={() => undefined}
        onFocusWorkbench={() => undefined}
        prompt=""
        submitting={false}
        serviceState="ready"
        composerMode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );
    expect(container.querySelector('.conversation-message-nav--track')).toBeNull();
    expect(container.querySelectorAll('.conversation-message-nav__tick')).toHaveLength(30);
  });
});

describe('Conversation tool activity navigation', () => {
  it('renders generated artifacts with the shared attachment card and no inline file actions', () => {
    render(
      <Conversation
        state={{
          label: 'test',
          subtitle: '',
          conversation: [
            {
              id: 'assistant-1',
              kind: 'assistant',
              blocks: [
                {
                  id: 'artifact-block-1',
                  type: 'artifact',
                  artifactId: 'artifact-1',
                  fileId: 'file-1',
                  fileName: 'result.md',
                  mediaType: 'text/markdown',
                  fileKind: 'markdown',
                  size: 1024,
                  status: 'ready',
                  createdAt: '2026-09-10T00:00:00.000Z',
                },
              ],
              workbench: {
                runId: 'run-1',
                title: 'Artifact',
                subtitle: '',
                activeView: 'deliverables',
                executions: [],
                followMode: 'auto',
                sources: [],
                open: false,
              },
            },
          ],
        }}
        error={null}
        onDismissError={() => undefined}
        onFocusWorkbench={() => undefined}
        prompt=""
        submitting={false}
        serviceState="ready"
        composerMode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );

    const fileCard = screen.getByRole('button', { name: '在工作空间中查看 result.md' });
    expect(fileCard).toHaveClass('user-attachment-button', 'user-attachment-document');
    expect(screen.queryByRole('button', { name: '下载result.md' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '删除result.md' })).not.toBeInTheDocument();
  });

  it('renders generated artifacts while the assistant reply is still streaming', () => {
    render(
      <Conversation
        state={{
          label: 'test',
          subtitle: '',
          conversation: [
            {
              id: 'assistant-1',
              kind: 'assistant',
              pending: true,
              deliveryStatus: 'streaming',
              blocks: [
                {
                  id: 'artifact-block-1',
                  type: 'artifact',
                  artifactId: 'artifact-1',
                  fileId: 'file-1',
                  fileName: 'report.md',
                  mediaType: 'text/markdown',
                  fileKind: 'markdown',
                  size: 1024,
                  status: 'ready',
                  createdAt: '2026-09-10T00:00:00.000Z',
                },
              ],
              workbench: {
                runId: 'run-1',
                title: 'Artifact',
                subtitle: '',
                activeView: 'deliverables',
                executions: [],
                followMode: 'auto',
                sources: [],
                open: true,
              },
            },
          ],
        }}
        error={null}
        onDismissError={() => undefined}
        onFocusWorkbench={() => undefined}
        prompt=""
        submitting
        serviceState="ready"
        composerMode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );

    expect(
      screen.getByRole('button', { name: '在工作空间中查看 report.md' }),
    ).toBeInTheDocument();
  });

  it('opens the parsed preview for a historical document attachment', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('## Slides\n\n- Opening\n- Summary', {
        status: 200,
        headers: { 'content-type': 'text/plain' },
      }),
    );
    vi.stubGlobal('fetch', fetchMock);

    render(
      <Conversation
        state={{
          label: 'test',
          subtitle: '',
          conversation: [
            {
              id: 'user-file',
              kind: 'user',
              content: '请查看附件',
              attachments: [
                {
                  fileId: 'file-pptx',
                  fileName: 'slides.pptx',
                  mediaType:
                    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
                  fileKind: 'pptx',
                  size: 1024,
                  status: 'ready',
                  previewUrl: '/api/agent/files/file-pptx/preview',
                },
              ],
            },
          ],
        }}
        error={null}
        onDismissError={() => undefined}
        onFocusWorkbench={() => undefined}
        prompt=""
        submitting={false}
        serviceState="ready"
        composerMode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '预览slides.pptx' }));
    expect(await screen.findByRole('dialog', { name: 'slides.pptx预览' })).toBeInTheDocument();
    expect(await screen.findByText('Opening')).toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it('renders a consumed steer as the regular user message', () => {
    render(
      <Conversation
        state={{
          label: 'test',
          subtitle: '',
          conversation: [
            {
              id: 'assistant-1',
              kind: 'assistant',
              blocks: [
                {
                  id: 'text-1',
                  type: 'text',
                  content: '前文',
                  roundId: 'round-1',
                  roundSequence: 1,
                  blockSequence: 0,
                },
                {
                  id: 'intervention-1',
                  type: 'user_intervention',
                  inputId: 'input-1',
                  content: '重点关注机器人板块',
                  roundId: 'round-2',
                  roundSequence: 2,
                  blockSequence: 0,
                },
                {
                  id: 'text-2',
                  type: 'text',
                  content: '后文',
                  roundId: 'round-2',
                  roundSequence: 2,
                  blockSequence: 1,
                },
              ],
            },
          ],
        }}
        error={null}
        onDismissError={() => undefined}
        onFocusWorkbench={() => undefined}
        prompt=""
        submitting={false}
        serviceState="ready"
        composerMode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );
    expect(screen.getByText('重点关注机器人板块')).toBeInTheDocument();
    expect(screen.getByText('已应用到当前任务')).toBeInTheDocument();
  });

  it('submits a clarification answer from the active interrupt', () => {
    const respond = vi.fn();
    render(
      <Conversation
        state={{
          label: 'test',
          subtitle: '',
          conversation: [],
          activeInterrupt: {
            interruptId: 'interrupt-1',
            runId: 'run-1',
            kind: 'clarification',
            status: 'pending',
            createdAt: '2026-08-21T00:00:00.000Z',
            roundId: 'round-1',
            roundSequence: 1,
            payload: {
              question: '使用哪个环境？',
              options: ['测试', '生产'],
              allowFreeText: false,
            },
          },
        }}
        error={null}
        onDismissError={() => undefined}
        onFocusWorkbench={() => undefined}
        prompt=""
        submitting
        serviceState="ready"
        composerMode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
        onClarificationRespond={respond}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '测试' }));
    fireEvent.click(screen.getByRole('button', { name: '提交回答' }));
    expect(respond).toHaveBeenCalledWith('interrupt-1', '测试');
    expect(screen.getByRole('button', { name: '正在提交回答' })).toBeDisabled();
    expect(screen.getByRole('button', { name: '测试' })).toBeDisabled();
  });

  it('cancels a clarification interrupt from the header close button', () => {
    const cancel = vi.fn();
    render(
      <Conversation
        state={{
          label: 'test',
          subtitle: '',
          conversation: [],
          activeInterrupt: {
            interruptId: 'interrupt-cancel-1',
            runId: 'run-1',
            kind: 'clarification',
            status: 'pending',
            createdAt: '2026-08-21T00:00:00.000Z',
            roundId: 'round-1',
            roundSequence: 1,
            payload: {
              question: '使用哪个环境？',
              options: ['测试', '生产'],
              allowFreeText: false,
            },
          },
        }}
        error={null}
        onDismissError={() => undefined}
        onFocusWorkbench={() => undefined}
        prompt=""
        submitting
        serviceState="ready"
        composerMode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
        onCancel={cancel}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '取消当前任务' }));
    expect(cancel).toHaveBeenCalledTimes(1);
  });

  it('submits approval immediately from the aligned action group', () => {
    const submit = vi.fn();
    const cancel = vi.fn();
    render(
      <Conversation
        state={{
          label: 'test',
          subtitle: '',
          conversation: [],
          activeInterrupt: {
            interruptId: 'interrupt-2',
            runId: 'run-1',
            kind: 'tool_approval',
            status: 'pending',
            createdAt: '2026-08-21T00:00:00.000Z',
            roundId: 'round-1',
            roundSequence: 1,
            payload: {
              items: [
                {
                  itemId: 'one',
                  toolCallId: 'call-1',
                  toolName: 'approval_test',
                  input: { message: 'one' },
                  argumentsHash: 'h1',
                },
              ],
            },
          },
        }}
        error={null}
        onDismissError={() => undefined}
        onFocusWorkbench={() => undefined}
        prompt=""
        submitting
        serviceState="ready"
        composerMode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
        onApprovalSubmit={submit}
        onCancel={cancel}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '取消当前任务' }));
    expect(cancel).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: '批准' }));
    expect(submit).toHaveBeenCalledWith('interrupt-2', [
      expect.objectContaining({ itemId: 'one', decision: 'approve' }),
    ]);
    expect(screen.queryByRole('button', { name: '提交审批' })).not.toBeInTheDocument();
  });

  it('submits a decision for every approval item when the model batches tool calls', () => {
    const submit = vi.fn();
    render(
      <Conversation
        state={{
          label: 'test',
          subtitle: '',
          conversation: [],
          activeInterrupt: {
            interruptId: 'interrupt-batch',
            runId: 'run-1',
            kind: 'tool_approval',
            status: 'pending',
            createdAt: '2026-08-21T00:00:00.000Z',
            roundId: 'round-1',
            roundSequence: 1,
            payload: {
              items: [
                {
                  itemId: 'one',
                  toolCallId: 'call-1',
                  toolName: 'execute_command',
                  input: { command: "python3 -c \"print('step1')\"" },
                  argumentsHash: 'h1',
                },
                {
                  itemId: 'two',
                  toolCallId: 'call-2',
                  toolName: 'execute_command',
                  input: { command: "python3 -c \"print('step2')\"" },
                  argumentsHash: 'h2',
                },
              ],
            },
          },
        }}
        error={null}
        onDismissError={() => undefined}
        onFocusWorkbench={() => undefined}
        prompt=""
        submitting
        serviceState="ready"
        composerMode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
        onApprovalSubmit={submit}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '批准' }));
    expect(submit).toHaveBeenCalledWith('interrupt-batch', [
      expect.objectContaining({ itemId: 'one', toolCallId: 'call-1', decision: 'approve' }),
      expect.objectContaining({ itemId: 'two', toolCallId: 'call-2', decision: 'approve' }),
    ]);
  });

  it('submits reject decisions for all pending approval items when clicking 拒绝', () => {
    const submit = vi.fn();
    render(
      <Conversation
        state={{
          label: 'test',
          subtitle: '',
          conversation: [],
          activeInterrupt: {
            interruptId: 'interrupt-reject',
            runId: 'run-1',
            kind: 'tool_approval',
            status: 'pending',
            createdAt: '2026-08-21T00:00:00.000Z',
            roundId: 'round-1',
            roundSequence: 1,
            payload: {
              items: [
                {
                  itemId: 'one',
                  toolCallId: 'call-1',
                  toolName: 'execute_command',
                  input: { command: 'rm -rf /tmp/demo' },
                  argumentsHash: 'h1',
                },
                {
                  itemId: 'two',
                  toolCallId: 'call-2',
                  toolName: 'execute_command',
                  input: { command: 'echo ok' },
                  argumentsHash: 'h2',
                },
              ],
            },
          },
        }}
        error={null}
        onDismissError={() => undefined}
        onFocusWorkbench={() => undefined}
        prompt=""
        submitting
        serviceState="ready"
        composerMode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
        onApprovalSubmit={submit}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '拒绝' }));
    expect(submit).toHaveBeenCalledWith('interrupt-reject', [
      expect.objectContaining({ itemId: 'one', toolCallId: 'call-1', decision: 'reject' }),
      expect.objectContaining({ itemId: 'two', toolCallId: 'call-2', decision: 'reject' }),
    ]);
  });

  it('selects model and closes the settings popover when clicking outside', async () => {
    const onModelChange = vi.fn();
    render(
      <Conversation
        state={{ label: 'test', subtitle: '', conversation: [] }}
        error={null}
        onDismissError={() => undefined}
        onFocusWorkbench={() => undefined}
        prompt=""
        submitting={false}
        serviceState="ready"
        composerMode="new-run"
        models={[
          {
            id: 'deepseek-v4-flash',
            label: 'DeepSeek V4 Flash',
            reasoning: {
              supported: true,
              levels: ['off', 'low', 'high', 'max'],
              default: 'high',
            },
          },
          {
            id: 'deepseek-v4-pro',
            label: 'DeepSeek V4 Pro',
            reasoning: {
              supported: true,
              levels: ['off', 'low', 'high', 'max'],
              default: 'high',
            },
          },
        ]}
        selectedModel="deepseek-v4-flash"
        reasoningEffort="high"
        onModelChange={onModelChange}
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );

    const trigger = screen.getByRole('button', { name: 'DeepSeek V4 Flash 中' });
    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    fireEvent.click(await screen.findByRole('menuitemradio', { name: 'DeepSeek V4 Pro' }));
    expect(onModelChange).toHaveBeenCalledWith('deepseek-v4-pro');

    fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false });
    expect(await screen.findByRole('menu')).toBeInTheDocument();
    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
  });

  it('hides legacy reasoning and groups process blocks ahead of the final response', () => {
    const { container } = render(
      <Conversation
        state={{
          label: 'test',
          subtitle: '',
          conversation: [
            {
              id: 'assistant-1',
              kind: 'assistant',
              pending: false,
              deliveryStatus: 'completed',
              blocks: [
                {
                  id: 'reasoning-1',
                  type: 'reasoning',
                  content: '这是已经完成的思考过程。',
                  roundId: 'round-1',
                  roundSequence: 1,
                  blockSequence: 0,
                },
                {
                  id: 'preamble-1',
                  type: 'text',
                  content: '我先搜索。',
                  roundId: 'round-1',
                  roundSequence: 1,
                  blockSequence: 1,
                },
                {
                  id: 'tool-1',
                  type: 'tool_activity',
                  toolCallId: 'call-1',
                  toolName: 'web_search',
                  status: 'completed',
                  title: '搜索网页',
                  startedAt: '2026-08-12T09:00:00.000Z',
                  completedAt: '2026-08-12T09:00:01.000Z',
                  roundId: 'round-1',
                  roundSequence: 1,
                  blockSequence: 2,
                },
                {
                  id: 'text-final',
                  type: 'text',
                  content: '这是最终回答。',
                  roundId: 'round-2',
                  roundSequence: 2,
                  blockSequence: 0,
                },
              ],
            },
          ],
        }}
        error={null}
        onDismissError={() => undefined}
        onFocusWorkbench={() => undefined}
        prompt=""
        submitting={false}
        serviceState="ready"
        composerMode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );

    expect(screen.queryByText('思考过程')).not.toBeInTheDocument();
    expect(screen.getByText('这是已经完成的思考过程。')).toBeInTheDocument();
    expect(screen.getByText('这是最终回答。')).toBeInTheDocument();
    expect(container.querySelector('.ai-chain-step__markdown')?.textContent).toContain('我先搜索。');
    expect(
      [...container.querySelectorAll('.ai-chain-step__label')].map((block) => block.textContent),
    ).toEqual([expect.stringContaining('搜索网页')]);
    const processToggle = screen.getByRole('button', { name: '已用时 1 秒' });
    expect(processToggle).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(processToggle);
    expect(processToggle).toHaveAttribute('aria-expanded', 'true');
    expect(container.querySelector('.ai-chain__content')).toHaveAttribute('aria-hidden', 'false');
    expect(screen.getByText('这是最终回答。')).toBeInTheDocument();
  });

  it('shows the latest context budget beside the composer', () => {
    render(
      <Conversation
        state={{
          label: 'test',
          subtitle: '',
          conversation: [],
          context: {
            version: 1,
            roundSequence: 2,
            attempt: 1,
            estimatedInputTokens: 2_500,
            promptBudget: 10_000,
            compactionTriggered: true,
            finalResponseOnly: false,
            messages: [],
            tools: [],
          },
        }}
        error={null}
        onDismissError={() => undefined}
        onFocusWorkbench={() => undefined}
        prompt=""
        submitting={false}
        serviceState="ready"
        composerMode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '上下文已使用 25%' }));
    expect(screen.getByText('2,500 tokens')).toBeInTheDocument();
    expect(screen.getByText('10,000 tokens')).toBeInTheDocument();
    expect(screen.getByText('本轮已执行上下文压缩')).toBeInTheDocument();
  });

  it('hides the generic thinking status once a tool is visible', () => {
    render(
      <Conversation
        state={{
          label: 'test',
          subtitle: '',
          conversation: [
            {
              id: 'assistant-1',
              kind: 'assistant',
              pending: true,
              blocks: [
                {
                  id: 'tool-1',
                  type: 'tool_activity',
                  toolCallId: 'call-1',
                  toolName: 'web_search',
                  status: 'running',
                  title: '搜索网页',
                  startedAt: '2026-08-12T09:00:00.000Z',
                },
              ],
            },
          ],
        }}
        error={null}
        onDismissError={() => undefined}
        onFocusWorkbench={() => undefined}
        prompt=""
        submitting
        serviceState="ready"
        composerMode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );

    expect(screen.queryByText('正在思考中')).not.toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'AI 正在回复' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '停止任务' })).toBeInTheDocument();
  });

  it('shows the generic thinking status on the latest empty assistant while submitting', () => {
    render(
      <Conversation
        state={{
          label: 'test',
          subtitle: '',
          conversation: [
            {
              id: 'assistant-1',
              kind: 'assistant',
              pending: false,
              blocks: [{ id: 'text-1', type: 'text', content: '上一轮回答。' }],
            },
            { id: 'user-2', kind: 'user', content: '继续。' },
            { id: 'assistant-2', kind: 'assistant', pending: false, blocks: [] },
          ],
        }}
        error={null}
        onDismissError={() => undefined}
        onFocusWorkbench={() => undefined}
        prompt=""
        submitting
        serviceState="ready"
        composerMode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );

    expect(screen.getByText('正在思考中')).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'AI 正在回复' })).toBeInTheDocument();
  });

  it('uses the server message identity while the assistant still has an optimistic id', () => {
    const onFocusWorkbench = vi.fn();
    render(
      <Conversation
        state={{
          label: 'test',
          subtitle: '',
          conversation: [
            {
              id: 'local-assistant-1',
              kind: 'assistant',
              pending: true,
              blocks: [
                {
                  id: 'server-message-1-tool-call-1',
                  type: 'tool_activity',
                  toolCallId: 'call-1',
                  toolName: 'web_search',
                  status: 'running',
                  title: '搜索网页',
                  summary: '测试查询',
                  startedAt: '2026-08-07T09:00:00.000Z',
                  durationMs: 167,
                },
              ],
              workbench: {
                runId: 'server-message-1',
                title: '网页检索',
                subtitle: '执行中',
                activeView: 'tool_results',
                executions: [],
                followMode: 'auto',
                sources: [],
                open: true,
              },
            },
          ],
        }}
        error={null}
        onDismissError={() => undefined}
        onFocusWorkbench={onFocusWorkbench}
        prompt=""
        submitting
        serviceState="ready"
        composerMode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '搜索：测试查询，执行中' }));
    expect(screen.getByText(/已用时/)).toBeInTheDocument();
    expect(onFocusWorkbench).toHaveBeenCalledWith({
      kind: 'tool_call',
      runId: 'server-message-1',
      stepId: 'call-1',
      toolCallId: 'call-1',
    });
  });
});

describe('Conversation UX polish', () => {
  it('shows scroll-to-bottom FAB when scrolled up past threshold and scrolls back on click', () => {
    const { container } = renderConversation({
      submitting: true,
      state: {
        label: 'test',
        subtitle: '',
        conversation: [
          { id: 'u-1', kind: 'user', content: '你好', createdAt: '2026-09-10T00:00:00.000Z' },
          {
            id: 'a-1',
            kind: 'assistant',
            pending: true,
            deliveryStatus: 'streaming',
            blocks: [{ id: 't-1', type: 'text', content: '正在流式回复内容' }],
          },
        ],
      },
    });

    const scrollContainer = container.querySelector('.conversation-scroll') as HTMLElement;
    expect(scrollContainer).not.toBeNull();
    Object.defineProperty(scrollContainer, 'scrollHeight', { value: 1200, configurable: true });
    Object.defineProperty(scrollContainer, 'clientHeight', { value: 400, configurable: true });
    const scrollToMock = vi.fn(({ top }: { top?: number }) => {
      if (typeof top === 'number') scrollContainer.scrollTop = top;
    });
    scrollContainer.scrollTo = scrollToMock as unknown as typeof scrollContainer.scrollTo;

    scrollContainer.scrollTop = 800;
    fireEvent.scroll(scrollContainer);
    expect(screen.queryByRole('button', { name: '滚动到底部' })).not.toBeInTheDocument();

    scrollContainer.scrollTop = 200;
    fireEvent.scroll(scrollContainer);
    const fab = screen.getByRole('button', { name: '滚动到底部' });
    expect(fab).toBeInTheDocument();
    expect(fab).toHaveClass('is-streaming');
    expect(fab.querySelectorAll('.conversation-scroll-bottom-fab__dot')).toHaveLength(3);
    expect(fab.querySelector('.conversation-scroll-bottom-fab__arrow')).not.toBeNull();

    fireEvent.click(fab);
    expect(scrollToMock).toHaveBeenCalledWith({ top: 1200, behavior: 'smooth' });
    expect(screen.queryByRole('button', { name: '滚动到底部' })).not.toBeInTheDocument();
  });

  it('shows question preview tooltip on navigator tick hover and focus', () => {
    renderConversation({
      state: {
        label: 'test',
        subtitle: '',
        conversation: [
          {
            id: 'user-1',
            kind: 'user',
            content: '请帮我总结第三季度营收变化趋势',
            createdAt: '2026-09-10T00:00:00.000Z',
          },
          {
            id: 'assistant-1',
            kind: 'assistant',
            blocks: [{ id: 'text-1', type: 'text', content: '回答一' }],
          },
          {
            id: 'user-2',
            kind: 'user',
            content: '再对比一下华东与华南区毛利率',
            createdAt: '2026-09-10T00:01:00.000Z',
          },
        ],
      },
    });

    const firstTick = screen.getByRole('button', { name: '跳转到第 1 条提问' });
    fireEvent.mouseEnter(firstTick);
    const tooltip = screen.getByRole('tooltip');
    expect(tooltip).toHaveTextContent('#1');
    expect(tooltip).toHaveTextContent('请帮我总结第三季度营收变化趋势');

    fireEvent.mouseLeave(firstTick);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();

    const secondTick = screen.getByRole('button', { name: '跳转到第 2 条提问' });
    fireEvent.focus(secondTick);
    expect(screen.getByRole('tooltip')).toHaveTextContent('#2');
    expect(screen.getByRole('tooltip')).toHaveTextContent('再对比一下华东与华南区毛利率');

    fireEvent.blur(secondTick);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('omits disabled placeholder overflow button on follow-up queue cards', () => {
    renderConversation({
      submitting: true,
      pendingInputs: [
        {
          id: 'follow-1',
          kind: 'follow_up',
          status: 'pending',
          content: '补充对比今年同期数据',
          sequence: 1,
        },
      ],
      onPromotePending: () => undefined,
      onCancelPending: () => undefined,
    });

    expect(screen.getByText('补充对比今年同期数据')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '删除后续消息' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '更多后续消息操作' })).not.toBeInTheDocument();
  });

  it('renders follow-up queue items without collapsible header', () => {
    renderConversation({
      submitting: true,
      pendingInputs: [
        {
          id: 'follow-1',
          kind: 'follow_up',
          status: 'pending',
          content: '也就是test分支和master分支有没有差异',
          sequence: 1,
        },
        {
          id: 'follow-2',
          kind: 'follow_up',
          status: 'pending',
          content: '顺便看下最近的提交记录',
          sequence: 2,
        },
      ],
      onPromotePending: () => undefined,
      onCancelPending: () => undefined,
    });

    expect(screen.getByLabelText('待发消息')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /待发消息/ })).not.toBeInTheDocument();
    expect(screen.getByText('也就是test分支和master分支有没有差异')).toBeInTheDocument();
    expect(screen.getByText('顺便看下最近的提交记录')).toBeInTheDocument();
  });

  it('handles promote, edit back to composer, and delete actions on follow-up items', async () => {
    const onPromotePending = vi.fn();
    const onCancelPending = vi.fn().mockResolvedValue(true);
    const onPromptChange = vi.fn();

    renderConversation({
      submitting: true,
      onPromptChange,
      pendingInputs: [
        {
          id: 'follow-1',
          kind: 'follow_up',
          status: 'pending',
          content: '也就是test分支和master分支有没有差异',
          sequence: 1,
        },
      ],
      onPromotePending,
      onCancelPending,
    });

    fireEvent.click(screen.getByRole('button', { name: '调整方向' }));
    expect(onPromotePending).toHaveBeenCalledWith('follow-1');

    fireEvent.click(screen.getByRole('button', { name: '编辑后续消息' }));
    await waitFor(() => {
      expect(onCancelPending).toHaveBeenCalledWith('follow-1');
      expect(onPromptChange).toHaveBeenCalledWith('也就是test分支和master分支有没有差异');
    });

    fireEvent.click(screen.getByRole('button', { name: '删除后续消息' }));
    expect(onCancelPending).toHaveBeenCalledTimes(2);
    expect(onCancelPending).toHaveBeenLastCalledWith('follow-1');
  });

  it('shows manual send action and terminal hint when task has ended', () => {
    const onSendPending = vi.fn();
    renderConversation({
      submitting: false,
      state: {
        label: 'test',
        subtitle: '',
        conversation: [],
        workbench: {
          runId: 'run-1',
          title: '任务',
          subtitle: '',
          activeView: 'tool_results',
          executions: [],
          followMode: 'auto',
          sources: [],
          open: false,
          activityStatus: 'failed',
        },
      },
      pendingInputs: [
        {
          id: 'follow-1',
          kind: 'follow_up',
          status: 'pending',
          content: '重试上一条命令',
          sequence: 1,
        },
      ],
      onSendPending,
      onCancelPending: () => undefined,
    });

    expect(screen.getByLabelText('待发消息')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '立即发送' }));
    expect(onSendPending).toHaveBeenCalledWith('follow-1');
  });

  it('CopyButton toggles accessible copied state on click', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    render(<CopyButton text="复制这段回答" />);
    const button = screen.getByRole('button', { name: '复制消息' });
    fireEvent.click(button);

    await waitFor(() => {
      expect(writeText).toHaveBeenCalledWith('复制这段回答');
      expect(screen.getByRole('button', { name: '已复制消息' })).toBeInTheDocument();
    });
  });

  it('finds matches in Conversation Find Bar, steps through them, and pivots to global search on empty result', () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    const onOpenGlobalSearch = vi.fn();
    const onFindQueryChange = vi.fn();

    const { rerender } = renderConversation({
      findOpen: true,
      findQuery: 'timeout',
      onFindQueryChange,
      onOpenGlobalSearch,
      state: {
        label: 'test',
        subtitle: '',
        conversation: [
          {
            id: 'u-1',
            kind: 'user',
            content: '为什么网关经常报 timeout 错误？',
            createdAt: '2026-09-10T00:00:00.000Z',
          },
          {
            id: 'a-1',
            kind: 'assistant',
            blocks: [{ id: 't-1', type: 'text', content: '可以检查 upstream timeout 配置。' }],
            createdAt: '2026-09-10T00:00:05.000Z',
          },
        ],
      },
    });

    expect(screen.getByText('1 / 2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '下一处' }));
    expect(screen.getByText('2 / 2')).toBeInTheDocument();
    expect(scrollIntoView).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: '上一处' }));
    expect(screen.getByText('1 / 2')).toBeInTheDocument();

    rerender(
      <Conversation
        state={{
          label: 'test',
          subtitle: '',
          conversation: [
            {
              id: 'u-1',
              kind: 'user',
              content: '为什么网关经常报 timeout 错误？',
              createdAt: '2026-09-10T00:00:00.000Z',
            },
          ],
        }}
        error={null}
        onDismissError={() => undefined}
        onFocusWorkbench={() => undefined}
        prompt=""
        submitting={false}
        serviceState="ready"
        composerMode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
        findOpen
        findQuery="不存在的词"
        onFindQueryChange={onFindQueryChange}
        onOpenGlobalSearch={onOpenGlobalSearch}
      />,
    );

    expect(screen.getByText('0 / 0')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '在全部会话中搜索“不存在的词”' }));
    expect(onOpenGlobalSearch).toHaveBeenCalledWith('不存在的词');
  });

  it('previews a user-uploaded html attachment in a sandboxed iframe modal without fetching text preview', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    render(
      <Conversation
        state={{
          label: 'test',
          subtitle: '',
          conversation: [
            {
              id: 'user-html-file',
              kind: 'user',
              content: '请重新排版',
              attachments: [
                {
                  fileId: 'file-html',
                  fileName: '税务体系与高企治理.html',
                  mediaType: 'text/html',
                  fileKind: 'html',
                  size: 14336,
                  status: 'ready',
                  previewUrl: '/api/agent/files/file-html/preview',
                },
              ],
            },
          ],
        }}
        error={null}
        onDismissError={() => undefined}
        onFocusWorkbench={() => undefined}
        prompt=""
        submitting={false}
        serviceState="ready"
        composerMode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '预览税务体系与高企治理.html' }));
    const dialog = await screen.findByRole('dialog', { name: '税务体系与高企治理.html预览' });
    expect(dialog).toBeInTheDocument();

    const iframe = screen.getByTitle('预览 税务体系与高企治理.html');
    expect(iframe).toBeInstanceOf(HTMLIFrameElement);
    expect(iframe).toHaveAttribute('src', '/api/agent/files/file-html/preview');
    expect(iframe).toHaveAttribute('sandbox', 'allow-scripts allow-same-origin allow-popups');
    expect(fetchMock).not.toHaveBeenCalled();

    vi.unstubAllGlobals();
  });

  it('renders Starter Prompts on landing session even with draft text and replaces prompt on click', async () => {
    const onPromptChange = vi.fn();
    renderConversation({
      prompt: '已有草稿内容',
      onPromptChange,
      state: { label: '新任务', subtitle: '', conversation: [] },
    });

    const starterBtn = screen.getByRole('button', { name: '深度调研' });
    expect(starterBtn).toBeInTheDocument();
    fireEvent.click(starterBtn);

    await waitFor(() => {
      expect(onPromptChange).toHaveBeenCalledWith(
        expect.stringContaining('2026 年企业级 AI Agent'),
      );
    });
    expect(onPromptChange).not.toHaveBeenCalledWith(
      expect.stringContaining('已有草稿内容'),
    );
    expect(screen.getByRole('button', { name: 'PPT 演示' })).toBeInTheDocument();
  });

  it('renders retry action on failed and cancelled assistant messages and triggers onRetryPrompt', () => {
    const onRetryPrompt = vi.fn();
    renderConversation({
      onRetryPrompt,
      state: {
        label: 'test',
        subtitle: '',
        conversation: [
          { id: 'u-1', kind: 'user', content: '帮我分析这份财报' },
          {
            id: 'a-1',
            kind: 'assistant',
            deliveryStatus: 'failed',
            error: { code: 'PROVIDER_TIMEOUT', detail: '上游超时' },
            blocks: [],
          },
        ],
      },
    });

    expect(screen.getByText('本次回答未完成：上游超时')).toBeInTheDocument();
    expect(screen.getByText('查看技术详情')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument();
    const retryBtn = screen.getByRole('button', { name: '重试' });
    fireEvent.click(retryBtn);
    expect(onRetryPrompt).toHaveBeenCalledWith('帮我分析这份财报');
  });

  it('supports thumbs up/down feedback with reason chips and regenerate on completed assistant messages', () => {
    const onFeedback = vi.fn();
    const onRegenerate = vi.fn();
    renderConversation({
      onFeedback,
      onRegenerate,
      state: {
        label: 'test',
        subtitle: '',
        conversation: [
          { id: 'u-1', kind: 'user', content: '总结一下今天的会议纪要' },
          {
            id: 'a-1',
            kind: 'assistant',
            deliveryStatus: 'completed',
            blocks: [{ id: 'b-1', type: 'text', content: '这是会议纪要总结。' }],
          },
        ],
      },
    });

    fireEvent.click(screen.getByRole('button', { name: '重新生成' }));
    expect(onRegenerate).toHaveBeenCalledWith('a-1', '总结一下今天的会议纪要');

    fireEvent.click(screen.getByRole('button', { name: '有帮助' }));
    expect(onFeedback).toHaveBeenCalledWith('a-1', { rating: 'up' });

    fireEvent.click(screen.getByRole('button', { name: '需改进' }));
    expect(screen.getByRole('region', { name: '反馈原因' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '关闭反馈' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '回答不准确' }));
    fireEvent.click(screen.getByRole('button', { name: '提交' }));
    expect(onFeedback).toHaveBeenLastCalledWith('a-1', {
      rating: 'down',
      reasons: ['回答不准确'],
    });
  });

  it('renders deduplicated workbench sources in the action bar and jumps straight to the workbench on click', () => {
    const onFocusWorkbench = vi.fn();
    renderConversation({
      onFocusWorkbench,
      state: {
        label: 'test',
        subtitle: '',
        conversation: [
          { id: 'u-1', kind: 'user', content: '调研美妆行业' },
          {
            id: 'a-1',
            kind: 'assistant',
            runId: 'run-1',
            deliveryStatus: 'completed',
            blocks: [{ id: 'b-1', type: 'text', content: '这是调研结论。' }],
            workbench: {
              runId: 'run-1',
              title: '网页检索',
              subtitle: '',
              activeView: 'tool_results',
              executions: [],
              followMode: 'auto',
              open: false,
              sources: [
                {
                  id: 'R1',
                  title: '2025年美容院市场分析_报告大厅',
                  url: 'https://www.chinabgao.com/report/1.html',
                  domain: 'chinabgao.com',
                  excerpt: '市场规模突破9000亿元',
                  time: '',
                  kind: 'clue',
                  used: false,
                },
                {
                  id: 'R2',
                  title: '2025年美容院市场分析_报告大厅',
                  url: 'https://www.chinabgao.com/report/2.html',
                  domain: 'chinabgao.com',
                  excerpt: '',
                  time: '',
                  kind: 'clue',
                  used: false,
                },
                {
                  id: 'F1',
                  title: '中研网行业规模预测',
                  url: 'https://www.askci.com/news/3.html',
                  domain: 'askci.com',
                  excerpt: '有望达到8375亿元',
                  time: '',
                  kind: 'fetched',
                  used: true,
                },
                {
                  id: 'R3',
                  title: '艾媒咨询报告',
                  url: 'https://www.iimedia.cn/c1061/4.html',
                  domain: 'iimedia.cn',
                  excerpt: '',
                  time: '',
                  kind: 'clue',
                  used: false,
                },
                {
                  id: 'R4',
                  title: '头豹研究院分析',
                  url: 'https://www.leadleo.com/report/5.html',
                  domain: 'leadleo.com',
                  excerpt: '',
                  time: '',
                  kind: 'clue',
                  used: false,
                },
              ],
            },
          },
        ],
      },
    });

    const trigger = screen.getByRole('button', { name: '在工作台查看 4 条参考来源' });
    const actionsBar = trigger.closest('.message-actions');
    expect(actionsBar).toHaveClass('message-actions--has-sources');
    expect(actionsBar?.querySelector('.message-actions__divider')).toBeInTheDocument();
    expect(trigger.querySelector('img')).toBeNull();
    expect(trigger.querySelectorAll('.message-sources-favicon')).toHaveLength(3);

    fireEvent.click(trigger);
    expect(screen.queryByRole('dialog', { name: '参考来源' })).not.toBeInTheDocument();
    expect(onFocusWorkbench).toHaveBeenCalledWith({
      kind: 'source',
      runId: 'run-1',
      sourceId: 'F1',
    });
  });

  it('strips trailing auto-appended ### 搜索线索 section from historical assistant messages and jumps to workbench', () => {
    const onFocusWorkbench = vi.fn();
    renderConversation({
      onFocusWorkbench,
      state: {
        label: 'test',
        subtitle: '',
        conversation: [
          { id: 'u-1', kind: 'user', content: '调研问题' },
          {
            id: 'a-1',
            kind: 'assistant',
            runId: 'run-legacy',
            deliveryStatus: 'completed',
            blocks: [
              {
                id: 'b-1',
                type: 'text',
                content:
                  '这是核心结论。\n\n### 搜索线索\n\n- [中研网分析](https://www.askci.com/news/1.html)\n- [报告大厅](https://www.chinabgao.com/report/2.html)',
              },
            ],
          },
        ],
      },
    });

    expect(screen.getByText('这是核心结论。')).toBeInTheDocument();
    expect(screen.queryByText('搜索线索')).not.toBeInTheDocument();
    const trigger = screen.getByRole('button', { name: '在工作台查看 2 条参考来源' });
    fireEvent.click(trigger);
    expect(screen.queryByRole('dialog', { name: '参考来源' })).not.toBeInTheDocument();
    expect(onFocusWorkbench).toHaveBeenCalledWith({
      kind: 'source',
      runId: 'run-legacy',
      sourceId: 'E1',
    });
  });

  it('does not show the 参考来源 trigger while an assistant message is streaming', () => {
    renderConversation({
      state: {
        label: 'test',
        subtitle: '',
        conversation: [
          { id: 'u-1', kind: 'user', content: '调研问题' },
          {
            id: 'a-1',
            kind: 'assistant',
            pending: true,
            deliveryStatus: 'streaming',
            blocks: [{ id: 'b-1', type: 'text', content: '正在生成中...' }],
            workbench: {
              runId: 'run-stream',
              title: '网页检索',
              subtitle: '',
              activeView: 'tool_results',
              executions: [],
              followMode: 'auto',
              open: false,
              sources: [
                {
                  id: 'R1',
                  title: '来源一',
                  url: 'https://example.com/1',
                  domain: 'example.com',
                  excerpt: '',
                  time: '',
                  kind: 'clue',
                  used: false,
                },
              ],
            },
          },
        ],
      },
    });

    expect(screen.queryByRole('button', { name: /参考来源/ })).not.toBeInTheDocument();
  });
});

describe('Conversation stick-to-bottom during streaming', () => {
  function setupControlledRaf() {
    let nextId = 1;
    const queue = new Map<number, FrameRequestCallback>();
    const rafSpy = vi
      .spyOn(window, 'requestAnimationFrame')
      .mockImplementation((callback: FrameRequestCallback) => {
        const id = nextId++;
        queue.set(id, callback);
        return id;
      });
    const cancelSpy = vi
      .spyOn(window, 'cancelAnimationFrame')
      .mockImplementation((id: number) => {
        queue.delete(id);
      });
    const flushAll = () => {
      const entries = [...queue.entries()];
      queue.clear();
      for (const [, cb] of entries) {
        cb(performance.now());
      }
    };
    return {
      flushAll: () => act(flushAll),
      restore: () => {
        rafSpy.mockRestore();
        cancelSpy.mockRestore();
      },
    };
  }

  function makeStreamingState(text: string): ComponentProps<typeof Conversation>['state'] {
    return {
      label: 'test',
      subtitle: '',
      conversation: [
        { id: 'u-1', kind: 'user', content: '你好', createdAt: '2026-09-10T00:00:00.000Z' },
        {
          id: 'a-1',
          kind: 'assistant',
          pending: true,
          deliveryStatus: 'streaming',
          blocks: [{ id: 't-1', type: 'text', content: text }],
        },
      ],
    };
  }

  function setupScrollMetrics(scrollContainer: HTMLElement, initialScrollHeight = 1200) {
    let scrollHeightValue = initialScrollHeight;
    Object.defineProperty(scrollContainer, 'scrollHeight', {
      get: () => scrollHeightValue,
      configurable: true,
    });
    Object.defineProperty(scrollContainer, 'clientHeight', {
      value: 400,
      configurable: true,
    });
    return {
      setScrollHeight: (next: number) => {
        scrollHeightValue = next;
      },
    };
  }

  it('cancels pending rAF auto-scroll on upward wheel/scroll and does not snap back during streaming', () => {
    const raf = setupControlledRaf();
    try {
      const baseProps: ComponentProps<typeof Conversation> = {
        state: makeStreamingState('第1段'),
        error: null,
        onDismissError: () => undefined,
        onFocusWorkbench: () => undefined,
        prompt: '',
        submitting: true,
        serviceState: 'ready',
        composerMode: 'new-run',
        onPromptChange: () => undefined,
        onSubmit: () => undefined,
      };
      const { container, rerender } = render(<Conversation {...baseProps} />);
      const scrollContainer = container.querySelector('.conversation-scroll') as HTMLElement;
      const metrics = setupScrollMetrics(scrollContainer, 1200);

      // Initial render schedules auto-scroll to bottom
      raf.flushAll();
      expect(scrollContainer.scrollTop).toBe(1200);

      // Case A: streaming update schedules a rAF, user wheels up before rAF fires
      metrics.setScrollHeight(1300);
      rerender(<Conversation {...baseProps} state={makeStreamingState('第1段 第2段')} />);

      fireEvent.wheel(scrollContainer, { deltaY: -40 });
      scrollContainer.scrollTop = 750;
      fireEvent.scroll(scrollContainer);

      // Pending rAF must be cancelled / ignored and not pull scrollTop back to bottom
      raf.flushAll();
      expect(scrollContainer.scrollTop).toBe(750);

      // Case B: subsequent streaming updates must not pull scrollTop back to bottom
      metrics.setScrollHeight(1500);
      rerender(<Conversation {...baseProps} state={makeStreamingState('第1段 第2段 第3段')} />);
      raf.flushAll();
      expect(scrollContainer.scrollTop).toBe(750);

      // Also verify upward scroll past stickToBottomThresholdPx without wheel event disengages
      scrollContainer.scrollTop = 1100; // within threshold of 1500 - 400 = 1100
      fireEvent.scroll(scrollContainer); // scrolled down back into threshold
      metrics.setScrollHeight(1600);
      rerender(<Conversation {...baseProps} state={makeStreamingState('第1段 第2段 第3段 第4段')} />);
      scrollContainer.scrollTop = 900; // 1600 - 900 - 400 = 300 > 32
      fireEvent.scroll(scrollContainer);
      raf.flushAll();
      expect(scrollContainer.scrollTop).toBe(900);
    } finally {
      raf.restore();
    }
  });

  it('disengages stick-to-bottom on small 1px incremental upward scrolls during streaming', () => {
    const raf = setupControlledRaf();
    try {
      const baseProps: ComponentProps<typeof Conversation> = {
        state: makeStreamingState('流式输出'),
        error: null,
        onDismissError: () => undefined,
        onFocusWorkbench: () => undefined,
        prompt: '',
        submitting: true,
        serviceState: 'ready',
        composerMode: 'new-run',
        onPromptChange: () => undefined,
        onSubmit: () => undefined,
      };
      const { container, rerender } = render(<Conversation {...baseProps} />);
      const scrollContainer = container.querySelector('.conversation-scroll') as HTMLElement;
      const metrics = setupScrollMetrics(scrollContainer, 1200);

      raf.flushAll();
      // Browser clamps scrollTop to maxScrollTop = 1200 - 400 = 800
      scrollContainer.scrollTop = 800;
      fireEvent.scroll(scrollContainer);

      // Simulate slow trackpad upward scroll of 1px per event (still within 32px threshold)
      for (let i = 1; i <= 5; i += 1) {
        scrollContainer.scrollTop = 800 - i;
        fireEvent.scroll(scrollContainer);
      }
      expect(scrollContainer.scrollTop).toBe(795);

      // Subsequent streaming update must NOT snap back to bottom
      metrics.setScrollHeight(1400);
      rerender(<Conversation {...baseProps} state={makeStreamingState('流式输出 继续')} />);
      raf.flushAll();
      expect(scrollContainer.scrollTop).toBe(795);
    } finally {
      raf.restore();
    }
  });

  it('re-engages stick-to-bottom when user scrolls back down within threshold', () => {
    const raf = setupControlledRaf();
    try {
      const baseProps: ComponentProps<typeof Conversation> = {
        state: makeStreamingState('第一段'),
        error: null,
        onDismissError: () => undefined,
        onFocusWorkbench: () => undefined,
        prompt: '',
        submitting: true,
        serviceState: 'ready',
        composerMode: 'new-run',
        onPromptChange: () => undefined,
        onSubmit: () => undefined,
      };
      const { container, rerender } = render(<Conversation {...baseProps} />);
      const scrollContainer = container.querySelector('.conversation-scroll') as HTMLElement;
      const metrics = setupScrollMetrics(scrollContainer, 1200);

      raf.flushAll();
      scrollContainer.scrollTop = 800;
      fireEvent.scroll(scrollContainer);

      // Scroll up to disengage
      scrollContainer.scrollTop = 500;
      fireEvent.scroll(scrollContainer);
      metrics.setScrollHeight(1300);
      rerender(<Conversation {...baseProps} state={makeStreamingState('第一段 第二段')} />);
      raf.flushAll();
      expect(scrollContainer.scrollTop).toBe(500);

      // Scroll back down into stickToBottomThresholdPx (1300 - 400 = 900; 880 is 20px from bottom)
      scrollContainer.scrollTop = 880;
      fireEvent.scroll(scrollContainer);

      // Subsequent streaming update should follow the bottom again
      metrics.setScrollHeight(1500);
      rerender(<Conversation {...baseProps} state={makeStreamingState('第一段 第二段 第三段')} />);
      raf.flushAll();
      expect(scrollContainer.scrollTop).toBe(1500);
    } finally {
      raf.restore();
    }
  });

  it('does not stick to bottom when idle content grows (e.g. expanding chain-of-thought)', () => {
    const raf = setupControlledRaf();
    try {
      function makeCompletedState(text: string): ComponentProps<typeof Conversation>['state'] {
        return {
          label: 'test',
          subtitle: '',
          conversation: [
            { id: 'u-1', kind: 'user', content: '你好', createdAt: '2026-09-10T00:00:00.000Z' },
            {
              id: 'a-1',
              kind: 'assistant',
              deliveryStatus: 'completed',
              blocks: [{ id: 't-1', type: 'text', content: text }],
            },
          ],
        };
      }
      const baseProps: ComponentProps<typeof Conversation> = {
        state: makeCompletedState('短回复'),
        error: null,
        onDismissError: () => undefined,
        onFocusWorkbench: () => undefined,
        prompt: '',
        submitting: false,
        serviceState: 'ready',
        composerMode: 'new-run',
        onPromptChange: () => undefined,
        onSubmit: () => undefined,
      };
      const { container, rerender } = render(<Conversation {...baseProps} />);
      const scrollContainer = container.querySelector('.conversation-scroll') as HTMLElement;
      const metrics = setupScrollMetrics(scrollContainer, 1200);

      raf.flushAll();
      scrollContainer.scrollTop = 800;
      fireEvent.scroll(scrollContainer);

      metrics.setScrollHeight(1800);
      rerender(<Conversation {...baseProps} state={makeCompletedState('短回复\n展开后的思维链内容')} />);
      raf.flushAll();
      expect(scrollContainer.scrollTop).toBe(800);
    } finally {
      raf.restore();
    }
  });

  it('toggles PPT template gallery from starter button and selects a template', () => {
    const onTogglePptMode = vi.fn();
    const onSelectPptStyle = vi.fn();
    const { rerender } = renderConversation({
      state: { label: '新任务', subtitle: '', conversation: [] },
      pptMode: false,
      pptStyleId: 'freestyle',
      onTogglePptMode,
      onSelectPptStyle,
    });

    fireEvent.click(screen.getByRole('button', { name: 'PPT 演示' }));
    expect(onTogglePptMode).toHaveBeenCalledTimes(1);

    rerender(
      <Conversation
        state={{ label: '新任务', subtitle: '', conversation: [] }}
        error={null}
        onDismissError={() => undefined}
        onFocusWorkbench={() => undefined}
        prompt=""
        submitting={false}
        serviceState="ready"
        composerMode="new-run"
        onPromptChange={() => undefined}
        onSubmit={() => undefined}
        pptMode={true}
        pptStyleId="freestyle"
        onTogglePptMode={onTogglePptMode}
        onSelectPptStyle={onSelectPptStyle}
      />,
    );

    const gallery = screen.getByRole('region', { name: 'PPT 模板选择' });
    expect(gallery).toBeInTheDocument();
    expect(within(gallery).getByRole('button', { name: /自由风格/ })).toBeInTheDocument();
    expect(within(gallery).getAllByRole('button', { pressed: true })).toHaveLength(1);
    expect(within(gallery).getAllByRole('button', { pressed: false })).toHaveLength(3);
    fireEvent.click(within(gallery).getByRole('button', { name: /蓝印经营季报/ }));
    const dialog = screen.getByRole('dialog', { name: '蓝印经营季报' });
    expect(onSelectPptStyle).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole('button', { name: '预览第 3 页' }));
    expect(within(dialog).getByAltText('蓝印经营季报，第 3 页')).toBeInTheDocument();
    fireEvent.keyDown(dialog, { key: 'ArrowRight' });
    expect(within(dialog).getByAltText('蓝印经营季报，第 4 页')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));
    expect(onSelectPptStyle).not.toHaveBeenCalled();
    for (const [name, id] of [
      ['蓝印经营季报', 'quarterly-review'],
      ['松墨咨询研究', 'field-study'],
      ['原物产品发布', 'object-launch'],
    ] as const) {
      fireEvent.click(within(gallery).getByRole('button', { name: new RegExp(name) }));
      const preview = within(screen.getByRole('dialog', { name }));
      expect(preview.getByAltText(name + '，第 1 页')).toBeInTheDocument();
      fireEvent.click(preview.getByRole('button', { name: '使用此模板' }));
      expect(onSelectPptStyle).toHaveBeenLastCalledWith(id);
    }
  });

  it('formats PPT prompts with styleId for freestyle and preset themes', () => {
    expect(buildPptPrompt('2026 AI 行业复盘', 'freestyle')).toBe(
      '请制作一份演示文稿（PPT），使用自由风格（styleId: freestyle）。主题：2026 AI 行业复盘',
    );
    expect(buildPptPrompt('Q4 具身智能监测', 'quarterly-review')).toBe(
      '请制作一份演示文稿（PPT），使用模板「蓝印经营季报」（styleId: quarterly-review）。主题：Q4 具身智能监测',
    );
  });
});

describe('Conversation initial anchor positioning on session open', () => {
  function makeMultiTurnState(
    prefix: string,
  ): ComponentProps<typeof Conversation>['state'] {
    return {
      label: `session-${prefix}`,
      subtitle: '',
      conversation: [
        {
          id: `${prefix}-u1`,
          kind: 'user',
          content: '第一条提问',
          createdAt: '2026-12-24T00:00:00.000Z',
        },
        {
          id: `${prefix}-a1`,
          kind: 'assistant',
          blocks: [{ id: `${prefix}-t1`, type: 'text', content: '第一条回答' }],
        },
        {
          id: `${prefix}-u2`,
          kind: 'user',
          content: '最后一个提问',
          createdAt: '2026-12-24T00:01:00.000Z',
        },
        {
          id: `${prefix}-a2`,
          kind: 'assistant',
          blocks: [{ id: `${prefix}-t2`, type: 'text', content: '最后一条回答' }],
        },
      ],
    };
  }

  function mockAnchorRects(
    offsets: Record<string, number>,
    getScrollTop: () => number = () => 0,
  ) {
    return vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: HTMLElement,
    ) {
      const anchorId = this.getAttribute('data-user-message-anchor');
      const top = anchorId && anchorId in offsets ? offsets[anchorId]! - getScrollTop() : 0;
      return {
        x: 0,
        y: top,
        top,
        left: 0,
        right: 800,
        bottom: top + 40,
        width: 800,
        height: 40,
        toJSON: () => ({}),
      } as DOMRect;
    });
  }

  it('positions scrollTop at the last user-message anchor after an uncached session finishes loading', () => {
    let containerEl: HTMLElement | null = null;
    const rectSpy = mockAnchorRects(
      { 's1-u1': 40, 's1-u2': 560 },
      () => (containerEl?.querySelector('.conversation-scroll') as HTMLElement | null)?.scrollTop ?? 0,
    );
    const scrollIntoViewSpy = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoViewSpy;
    try {
      const baseProps: ComponentProps<typeof Conversation> = {
        scopeKey: 'session-1',
        sessionLoading: true,
        state: { label: 'session-1', subtitle: '', conversation: [] },
        error: null,
        onDismissError: () => undefined,
        onFocusWorkbench: () => undefined,
        prompt: '',
        submitting: false,
        serviceState: 'ready',
        composerMode: 'new-run',
        onPromptChange: () => undefined,
        onSubmit: () => undefined,
      };
      const { container, rerender } = render(<Conversation {...baseProps} />);
      containerEl = container;

      rerender(
        <Conversation
          {...baseProps}
          sessionLoading={false}
          state={makeMultiTurnState('s1')}
        />,
      );

      const scrollContainer = container.querySelector('.conversation-scroll') as HTMLElement;
      expect(scrollContainer.scrollTop).toBe(560);
      expect(scrollIntoViewSpy).not.toHaveBeenCalledWith(
        expect.objectContaining({ behavior: 'smooth' }),
      );
      expect(screen.getByRole('button', { name: '跳转到第 2 条提问' })).toHaveAttribute(
        'aria-current',
        'true',
      );
    } finally {
      rectSpy.mockRestore();
    }
  });

  it('jumps immediately to the last user-message anchor when switching to another cached session', () => {
    let scrollContainer: HTMLElement | null = null;
    const rectSpy = mockAnchorRects(
      {
        's1-u1': 40,
        's1-u2': 420,
        's2-u1': 30,
        's2-u2': 780,
      },
      () => scrollContainer?.scrollTop ?? 0,
    );
    try {
      const baseProps: ComponentProps<typeof Conversation> = {
        scopeKey: 'session-1',
        sessionLoading: false,
        state: makeMultiTurnState('s1'),
        error: null,
        onDismissError: () => undefined,
        onFocusWorkbench: () => undefined,
        prompt: '',
        submitting: false,
        serviceState: 'ready',
        composerMode: 'new-run',
        onPromptChange: () => undefined,
        onSubmit: () => undefined,
      };
      const { container, rerender } = render(<Conversation {...baseProps} />);
      scrollContainer = container.querySelector('.conversation-scroll') as HTMLElement;

      expect(scrollContainer.scrollTop).toBe(420);

      rerender(
        <Conversation
          {...baseProps}
          scopeKey="session-2"
          state={makeMultiTurnState('s2')}
        />,
      );

      expect(scrollContainer.scrollTop).toBe(780);
      expect(screen.getByRole('button', { name: '跳转到第 2 条提问' })).toHaveAttribute(
        'aria-current',
        'true',
      );
    } finally {
      rectSpy.mockRestore();
    }
  });
});
