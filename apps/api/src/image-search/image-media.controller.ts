import { Controller, Get, NotFoundException, Param, Res } from '@nestjs/common';
import type { Response } from 'express';

import { Public } from '../auth/public.decorator';
import { ImageMediaCacheService } from './image-media-cache.service';

@Controller('api/media/images')
export class ImageMediaController {
  constructor(private readonly mediaCache: ImageMediaCacheService) {}

  @Public()
  @Get(':fileName')
  async getImage(
    @Param('fileName') fileName: string,
    @Res() response: Response,
  ): Promise<void> {
    const cached = await this.mediaCache.readCached(fileName);
    if (!cached) {
      throw new NotFoundException('IMAGE_NOT_FOUND');
    }

    response.setHeader('Content-Type', cached.contentType);
    response.setHeader('Cache-Control', 'public, max-age=86400, immutable');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.send(cached.buffer);
  }
}
