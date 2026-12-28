import { cachedPptImageSchema } from '@harness/agent-protocol';
import { readFile } from 'node:fs/promises';
import { extname, join } from 'node:path';

export function isCachedImageUrl(value: unknown): value is string {
  return cachedPptImageSchema.safeParse(value).success;
}
const LOCAL_MEDIA_URL_RE = /\/api\/media\/images\/([a-zA-Z0-9._-]+)/g;

const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

export type InlineLocalMediaOptions = {
  mediaCacheDir?: string;
  imageSourcesOnly?: boolean;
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
  const pattern = options.imageSourcesOnly
    ? /(?<=<img src=")\/api\/media\/images\/([a-zA-Z0-9._-]+)(?=")/g
    : LOCAL_MEDIA_URL_RE;
  const matches = [...html.matchAll(pattern)];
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
    if (!isCachedImageUrl(`/api/media/images/${fileName}`) || !options.mediaCacheDir) {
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

  const updatedHtml = html.replace(pattern, (full, fileName: string) => {
    return dataUriByFile.get(fileName) ?? full;
  });

  return {
    html: updatedHtml,
    inlinedCount: dataUriByFile.size,
    missingFiles,
  };
}
