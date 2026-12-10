import { NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import type { Response } from 'express';

import { ImageMediaController } from '../../../src/image-search/image-media.controller';
import type { ImageMediaCacheService } from '../../../src/image-search/image-media-cache.service';

describe('ImageMediaController', () => {
  it('serves cached image with content-type and cache headers', async () => {
    const buffer = Buffer.from([1, 2, 3]);
    const cache = {
      readCached: vi.fn().mockResolvedValue({ buffer, contentType: 'image/png' }),
    } as unknown as ImageMediaCacheService;

    const headers: Record<string, string> = {};
    const res = {
      setHeader: vi.fn((k: string, v: string) => {
        headers[k] = v;
      }),
      send: vi.fn(),
    } as unknown as Response;

    const controller = new ImageMediaController(cache);
    await controller.getImage('pexels-123.png', res);

    expect(headers['Content-Type']).toBe('image/png');
    expect(headers['Cache-Control']).toContain('immutable');
    expect(headers['X-Content-Type-Options']).toBe('nosniff');
    expect(res.send).toHaveBeenCalledWith(buffer);
  });

  it('throws NotFoundException when file is missing or invalid', async () => {
    const cache = {
      readCached: vi.fn().mockResolvedValue(null),
    } as unknown as ImageMediaCacheService;

    const controller = new ImageMediaController(cache);
    await expect(
      controller.getImage('../bad.png', {} as unknown as Response),
    ).rejects.toThrow(NotFoundException);
  });
});
