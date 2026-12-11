import type { ImageSearchOrientation } from '@harness/agent-protocol';

export type ImageSearchQuery = {
  query: string;
  orientation?: ImageSearchOrientation;
  color?: string;
  count: number;
};

export type ImageExt = 'jpg' | 'jpeg' | 'png' | 'webp';

export type RawImageSearchCandidate = {
  externalId: string;
  provider: string;
  downloadUrl: string;
  sourceUrl?: string;
  width: number;
  height: number;
  avgColor?: string;
  alt?: string;
  photographer?: string;
  photographerUrl?: string;
  preferredExt?: ImageExt;
  referer?: string;
  fallbackDownloadUrl?: string;
  requestedOrientation?: ImageSearchOrientation;
};

export type DownloadedImageBinary = {
  buffer: Buffer;
  contentType: string;
  width?: number;
  height?: number;
};

export interface ImageSearchProviderAdapter {
  readonly name: string;
  isConfigured(): boolean;
  search(query: ImageSearchQuery, signal?: AbortSignal): Promise<RawImageSearchCandidate[]>;
  downloadImage(
    candidate: RawImageSearchCandidate,
    signal?: AbortSignal,
  ): Promise<DownloadedImageBinary>;
}
