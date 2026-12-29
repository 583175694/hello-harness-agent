import { createHash } from 'node:crypto';
import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { ProjectMessage, ProjectText } from '@harness/agent-protocol';
import type { File, Prisma } from '@prisma/client';
import { MAX_FILE_BYTES, MAX_PARSED_CODE_POINTS } from '../files/file-processing.service';

export type MarkdownInput = ProjectText | ProjectMessage;
export const normalizeText = (text: string) => text.replace(/\r\n?/g, '\n');
export function requestDigest(input: MarkdownInput) {
  const source =
    'text' in input
      ? ['text', normalizeText(input.text)]
      : ['message', input.sessionId, input.messageId];
  return createHash('sha256')
    .update(JSON.stringify([input.title, ...source]))
    .digest('hex');
}
export function markdownUpload(title: string, text: string) {
  const content = normalizeText(text);
  const buffer = Buffer.from(content);
  if (
    !content.trim() ||
    content.includes('\0') ||
    buffer.length > Math.min(MAX_FILE_BYTES, 1048576) ||
    Array.from(content).length > MAX_PARSED_CODE_POINTS
  )
    throw new BadRequestException('正文不能为空、包含空字符或超过 1 MiB / 60,000 字符。');
  const name = title
    .normalize('NFC')
    .replace(/[\\/:*?"<>|\p{Cc}\p{Cf}]/gu, '_')
    .replace(/^\.+/, '')
    .replace(/(?:\.md)+$/i, '')
    .trim();
  return { buffer, mimetype: 'text/markdown', originalname: (name || '项目资料') + '.md' };
}

export async function readReply(
  tx: Prisma.TransactionClient,
  userId: string,
  projectId: string,
  sessionId: string,
  messageId: string,
) {
  const [session] = await tx.$queryRaw<
    { move_id: string | null; removing_at: Date | null }[]
  >`SELECT move_id, removing_at FROM sessions WHERE id=${sessionId} AND user_id=${userId} AND project_id=${projectId} FOR UPDATE`;
  if (!session) throw new NotFoundException();
  if (session.move_id || session.removing_at) throw new ConflictException('会话正在迁移或删除。');
  const message = await tx.message.findFirst({
    where: {
      id: messageId,
      userId,
      sessionId,
      role: 'assistant',
      kind: 'assistant_delivery',
      run: { sessionId, assistantMessageId: messageId, status: 'completed' },
      metadata: { path: ['deliveryStatus'], equals: 'completed' },
    },
    select: { content: true },
  });
  if (!message) throw new NotFoundException('未找到已完成的回复。');
  return message.content;
}

export function snapshot(file: File) {
  return file.sourceSnapshot as Record<string, unknown> | null;
}
export function sourceKind(file: File) {
  const source = snapshot(file);
  if (!source) return 'upload';
  if (source.kind === 'message' || source.kind === 'text') return source.kind;
  return source.artifactId ? 'artifact' : 'session_file';
}
