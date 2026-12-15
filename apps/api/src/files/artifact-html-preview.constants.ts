import type { Response } from 'express';

/**
 * C5-B CSP for agent-generated HTML artifact preview (docs/37-c5 §15.4).
 * Allows **inline** scripts so scroll/reveal landing pages match download; external
 * script URLs remain blocked (`default-src 'none'`); `connect-src 'none'` blocks fetch/XHR.
 */
export const ARTIFACT_HTML_PREVIEW_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-inline'",
  "style-src 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'self'",
  'upgrade-insecure-requests',
].join('; ');

/** Workbench iframe sandbox tokens aligned with {@link ARTIFACT_HTML_PREVIEW_CSP}. */
export const ARTIFACT_HTML_PREVIEW_IFRAME_SANDBOX = 'allow-scripts allow-same-origin allow-popups';

export const ARTIFACT_HTML_PREVIEW_REFERRER_POLICY = 'no-referrer';

export function applyArtifactHtmlPreviewHeaders(response: Response, fileName?: string): void {
  response.setHeader('Content-Security-Policy', ARTIFACT_HTML_PREVIEW_CSP);
  response.setHeader('Referrer-Policy', ARTIFACT_HTML_PREVIEW_REFERRER_POLICY);
  response.setHeader('Cache-Control', 'private, no-store');
  if (fileName) {
    response.setHeader(
      'Content-Disposition',
      `inline; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    );
  } else {
    response.setHeader('Content-Disposition', 'inline');
  }
}

/**
 * Public HTML share CSP: enforces an opaque origin (`sandbox allow-scripts allow-popups`,
 * explicitly omitting `allow-same-origin`) and allows `img-src`/`font-src` from the host
 * origin so cached `/api/media/images/...` assets load inside the sandboxed frame.
 */
export function buildPublicArtifactHtmlShareCsp(origins: string | string[]): string {
  const originList = Array.from(
    new Set((Array.isArray(origins) ? origins : [origins]).filter(Boolean)),
  );
  const sources = originList.join(' ');
  const directives = [
    'sandbox allow-scripts allow-popups',
    "default-src 'none'",
    "script-src 'unsafe-inline'",
    "style-src 'unsafe-inline'",
    `img-src ${sources} data:`,
    `font-src ${sources} data:`,
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "frame-ancestors 'self'",
  ];
  if (originList.length > 0 && originList.every((origin) => origin.startsWith('https://'))) {
    directives.push('upgrade-insecure-requests');
  }
  return directives.join('; ');
}

export function applyPublicArtifactHtmlShareHeaders(
  response: Response,
  origins: string | string[],
  fileName?: string,
): void {
  response.setHeader('Content-Security-Policy', buildPublicArtifactHtmlShareCsp(origins));
  response.setHeader('Referrer-Policy', ARTIFACT_HTML_PREVIEW_REFERRER_POLICY);
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('X-Robots-Tag', 'noindex, nofollow');
  response.setHeader('Cache-Control', 'private, no-store');
  if (fileName) {
    response.setHeader(
      'Content-Disposition',
      `inline; filename*=UTF-8''${encodeURIComponent(fileName)}`,
    );
  } else {
    response.setHeader('Content-Disposition', 'inline');
  }
}
