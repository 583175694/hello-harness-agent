import { Controller, Get, Inject, Param, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { Public } from '../auth/public.decorator';
import { applyPublicArtifactHtmlShareHeaders } from '../files/artifact-html-preview.constants';
import { ArtifactsService } from './artifacts.service';

@Public()
@Controller('api/public/shares')
export class PublicArtifactSharesController {
  constructor(@Inject(ArtifactsService) private readonly artifacts: ArtifactsService) {}

  @Get(':token')
  getMeta(@Param('token') token: string) {
    return this.artifacts.getPublicShareMeta(token);
  }

  @Get(':token/content')
  async getContent(
    @Param('token') token: string,
    @Req() request: Request,
    @Res() response: Response,
  ) {
    const result = await this.artifacts.getPublicShareHtmlContent(token);
    const origins = resolveRequestOrigins(request);
    applyPublicArtifactHtmlShareHeaders(response, origins, result.fileName);
    response.type(result.contentType);
    return response.send(result.content);
  }
}

function resolveRequestOrigins(request: Request): string[] {
  const origins: string[] = [];
  const forwardedProto = firstHeaderValue(request.headers['x-forwarded-proto']);
  const protocol = forwardedProto || request.protocol || 'https';
  const forwardedHost = firstHeaderValue(request.headers['x-forwarded-host']);
  const host = forwardedHost || request.get('host') || 'localhost';
  origins.push(`${protocol}://${host}`);

  const referer = firstHeaderValue(request.headers.referer);
  if (referer) {
    try {
      const url = new URL(referer);
      if ((url.protocol === 'http:' || url.protocol === 'https:') && url.pathname.startsWith('/s/')) {
        origins.push(url.origin);
      }
    } catch {
      // Ignore malformed referer headers.
    }
  }

  return Array.from(new Set(origins));
}

function firstHeaderValue(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw ? (raw.split(',')[0] ?? '').trim() : '';
}
