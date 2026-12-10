import { Module } from '@nestjs/common';

import { IMAGE_SEARCH_PROVIDERS_TOKEN } from './image-search.constants';
import { ImageMediaCacheService } from './image-media-cache.service';
import { ImageMediaController } from './image-media.controller';
import { ImageSearchService } from './image-search.service';
import type { ImageSearchProviderAdapter } from './image-search.types';
import { PexelsImageProvider } from './providers/pexels-image.provider';
import { PixabayImageProvider } from './providers/pixabay-image.provider';

@Module({
  controllers: [ImageMediaController],
  providers: [
    PexelsImageProvider,
    PixabayImageProvider,
    {
      provide: IMAGE_SEARCH_PROVIDERS_TOKEN,
      inject: [PexelsImageProvider, PixabayImageProvider],
      useFactory: (...providers: ImageSearchProviderAdapter[]) => providers,
    },
    ImageMediaCacheService,
    ImageSearchService,
  ],
  exports: [ImageSearchService, ImageMediaCacheService],
})
export class ImageSearchModule {}
