import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';

const SAFE_MEDIA_FILENAME_RE = /^[a-z0-9-]+-[a-zA-Z0-9_-]{1,80}\.(?:jpg|jpeg|png|webp)$/;
const LOCAL_MEDIA_URL_RE = /\/api\/media\/images\/([a-zA-Z0-9._-]+)/g;

const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

export type InlineLocalMediaOptions = {
  mediaCacheDir?: string;
};

export type InlineLocalMediaResult = {
  html: string;
  inlinedCount: number;
  missingFiles: string[];
};

/**
 * Resolves same-origin `/api/media/images/<fileName>` references in presentation HTML
 * into self-contained `data:<mime>;base64,...` URIs before headless Chromium visual
 * audit and `dom-to-pptx` export run against a local `file://` or `setContent` page.
 */
export async function inlineLocalMediaImages(
  html: string,
  options: InlineLocalMediaOptions = {},
): Promise<InlineLocalMediaResult> {
  const matches = [...html.matchAll(LOCAL_MEDIA_URL_RE)];
  if (matches.length === 0) {
    return { html, inlinedCount: 0, missingFiles: [] };
  }

  const uniqueFiles = new Set<string>();
  for (const match of matches) {
    const fileName = match[1];
    if (fileName) uniqueFiles.add(fileName);
  }

  const dataUriByFile = new Map<string, string>();
  const missingFiles: string[] = [];

  for (const fileName of uniqueFiles) {
    if (!SAFE_MEDIA_FILENAME_RE.test(fileName) || !options.mediaCacheDir) {
      missingFiles.push(fileName);
      continue;
    }

    try {
      const buffer = await readFile(join(options.mediaCacheDir, fileName));
      const mime = MIME_BY_EXT[extname(fileName).toLowerCase()] ?? 'image/jpeg';
      dataUriByFile.set(fileName, `data:${mime};base64,${buffer.toString('base64')}`);
    } catch {
      missingFiles.push(fileName);
    }
  }

  if (dataUriByFile.size === 0) {
    return { html, inlinedCount: 0, missingFiles };
  }

  const updatedHtml = html.replace(LOCAL_MEDIA_URL_RE, (full, fileName: string) => {
    return dataUriByFile.get(fileName) ?? full;
  });

  return {
    html: updatedHtml,
    inlinedCount: dataUriByFile.size,
    missingFiles,
  };
}
