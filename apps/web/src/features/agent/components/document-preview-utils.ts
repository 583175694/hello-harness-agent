export const NORMALIZED_DOCUMENT_FILE_KINDS = new Set(['docx', 'pdf', 'xlsx', 'pptx']);

const IMAGE_FILE_EXTENSIONS = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg']);
const HTML_FILE_EXTENSIONS = new Set(['html', 'htm']);

export function isHtmlFilePreview(
  fileKind?: string,
  mediaType?: string | null,
  fileName?: string,
): boolean {
  if (fileKind === 'html') return true;
  if (mediaType?.toLowerCase().split(';')[0]?.trim() === 'text/html') return true;
  if (!fileName) return false;
  const dot = fileName.lastIndexOf('.');
  if (dot <= 0) return false;
  return HTML_FILE_EXTENSIONS.has(fileName.slice(dot + 1).toLowerCase());
}

export function isArtifactImagePreview(
  fileKind: string,
  mediaType?: string | null,
  fileName?: string,
): boolean {
  if (fileKind === 'image') return true;
  if (mediaType?.startsWith('image/') && fileKind !== 'html') return true;
  if (!fileName) return false;
  const dot = fileName.lastIndexOf('.');
  if (dot <= 0) return false;
  return IMAGE_FILE_EXTENSIONS.has(fileName.slice(dot + 1).toLowerCase());
}

export function isNormalizedDocumentPreview(fileKind: string, fileName: string): boolean {
  if (NORMALIZED_DOCUMENT_FILE_KINDS.has(fileKind)) return true;
  const dot = fileName.lastIndexOf('.');
  if (dot <= 0) return false;
  return NORMALIZED_DOCUMENT_FILE_KINDS.has(fileName.slice(dot + 1).toLowerCase());
}

export type MarkdownHeadingItem = {
  index: number;
  level: 1 | 2 | 3;
  text: string;
};

/** 提取 Markdown 中的 H1–H3 标题用于交付物悬浮目录（跳过代码块）。 */
export function extractMarkdownHeadings(markdown: string): MarkdownHeadingItem[] {
  const headings: MarkdownHeadingItem[] = [];
  let inFence = false;
  for (const line of markdown.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = /^(#{1,3})\s+(.+?)\s*#*$/.exec(trimmed);
    if (!match) continue;
    const level = match[1]!.length as 1 | 2 | 3;
    const text = match[2]!
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/[`*_~]/g, '')
      .trim();
    if (!text) continue;
    headings.push({ index: headings.length, level, text });
  }
  return headings;
}
