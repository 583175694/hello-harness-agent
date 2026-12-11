import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { access, mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import sharp from 'sharp';

import { ENV_DEFAULTS } from '../bootstrap/env.constants';
import { IMAGE_MEDIA_ROUTE_PREFIX } from './image-search.constants';
import type {
  DownloadedImageBinary,
  ImageExt,
  RawImageSearchCandidate,
} from './image-search.types';

const SAFE_MEDIA_FILENAME_RE = /^[a-z0-9-]+-[a-zA-Z0-9_-]{1,80}\.(?:jpg|jpeg|png|webp)$/;

const CONTENT_TYPE_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
};

function sanitizeSegment(raw: string, fallback: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  return cleaned || fallback;
}

function resolveExtFromBinary(
  preferredExt: ImageExt | undefined,
  contentType: string,
): ImageExt {
  const lower = contentType.toLowerCase();
  if (lower.includes('image/png')) return 'png';
  if (lower.includes('image/webp')) return 'webp';
  if (lower.includes('image/jpeg') || lower.includes('image/jpg')) {
    return preferredExt === 'jpeg' ? 'jpeg' : 'jpg';
  }
  return preferredExt ?? 'jpg';
}

export type CachedImageAsset = {
  fileName: string;
  publicUrl: string;
  filePath: string;
  width?: number;
  height?: number;
};

@Injectable()
export class ImageMediaCacheService {
  private readonly cacheDir: string;
  private readonly inflightDownloads = new Map<string, Promise<CachedImageAsset>>();

  constructor(private readonly config: ConfigService) {
    const artifactRoot = resolve(
      process.cwd(),
      this.config.get<string>('ARTIFACT_ROOT') ?? ENV_DEFAULTS.artifactRoot,
    );
    this.cacheDir = join(artifactRoot, 'media-cache', 'images');
  }

  buildSafeFileName(provider: string, externalId: string, ext: ImageExt = 'jpg'): string {
    const safeProvider = sanitizeSegment(provider.toLowerCase(), 'stock').replace(/_/g, '-');
    const safeId = sanitizeSegment(externalId, 'item');
    return `${safeProvider}-${safeId}.${ext}`;
  }

  isValidFileName(fileName: string): boolean {
    return SAFE_MEDIA_FILENAME_RE.test(fileName);
  }

  resolveCachePath(fileName: string): string | null {
    if (!this.isValidFileName(fileName)) return null;
    return join(this.cacheDir, fileName);
  }

  async ensureCached(
    candidate: RawImageSearchCandidate,
    downloadFn: (
      candidate: RawImageSearchCandidate,
      signal?: AbortSignal,
    ) => Promise<DownloadedImageBinary>,
    signal?: AbortSignal,
  ): Promise<CachedImageAsset> {
    const initialExt = candidate.preferredExt ?? 'jpg';
    const initialFileName = this.buildSafeFileName(
      candidate.provider,
      candidate.externalId,
      initialExt,
    );
    const initialPath = join(this.cacheDir, initialFileName);

    if (await this.fileExists(initialPath)) {
      let width = candidate.width > 0 ? candidate.width : undefined;
      let height = candidate.height > 0 ? candidate.height : undefined;
      if (!width || !height) {
        try {
          const meta = await sharp(initialPath).metadata();
          if (meta.width && meta.height) {
            width = meta.width;
            height = meta.height;
          }
        } catch {
          // Ignore metadata read failure; caller validates dimensions.
        }
      }
      return {
        fileName: initialFileName,
        publicUrl: `${IMAGE_MEDIA_ROUTE_PREFIX}/${initialFileName}`,
        filePath: initialPath,
        ...(width ? { width } : {}),
        ...(height ? { height } : {}),
      };
    }

    const dedupKey = `${candidate.provider}:${candidate.externalId}`;
    const existing = this.inflightDownloads.get(dedupKey);
    if (existing) {
      return existing;
    }

    const task = this.downloadAndStore(candidate, downloadFn, signal).finally(() => {
      this.inflightDownloads.delete(dedupKey);
    });
    this.inflightDownloads.set(dedupKey, task);
    return task;
  }

  async readCached(fileName: string): Promise<{ buffer: Buffer; contentType: string } | null> {
    const filePath = this.resolveCachePath(fileName);
    if (!filePath) return null;

    try {
      const buffer = await readFile(filePath);
      const ext = extname(fileName).toLowerCase();
      return {
        buffer,
        contentType: CONTENT_TYPE_BY_EXT[ext] ?? 'image/jpeg',
      };
    } catch {
      return null;
    }
  }

  private async downloadAndStore(
    candidate: RawImageSearchCandidate,
    downloadFn: (
      candidate: RawImageSearchCandidate,
      signal?: AbortSignal,
    ) => Promise<DownloadedImageBinary>,
    signal?: AbortSignal,
  ): Promise<CachedImageAsset> {
    const binary = await downloadFn(candidate, signal);
    const ext = resolveExtFromBinary(candidate.preferredExt, binary.contentType);
    const fileName = this.buildSafeFileName(candidate.provider, candidate.externalId, ext);
    const targetPath = join(this.cacheDir, fileName);

    await mkdir(this.cacheDir, { recursive: true });
    const tempPath = join(this.cacheDir, `.tmp-${fileName}-${randomUUID()}`);
    try {
      await writeFile(tempPath, binary.buffer);
      await rename(tempPath, targetPath);
    } catch (error) {
      await unlink(tempPath).catch(() => undefined);
      throw error;
    }

    return {
      fileName,
      publicUrl: `${IMAGE_MEDIA_ROUTE_PREFIX}/${fileName}`,
      filePath: targetPath,
      ...(binary.width ? { width: binary.width } : {}),
      ...(binary.height ? { height: binary.height } : {}),
    };
  }

  private async fileExists(filePath: string): Promise<boolean> {
    try {
      await access(filePath, constants.R_OK);
      return true;
    } catch {
      return false;
    }
  }
}
