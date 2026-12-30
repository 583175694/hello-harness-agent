export function isHtmlPreview(name: string, kind: string, mime: string): boolean {
  return kind.toLowerCase() === 'html' || mime.toLowerCase().includes('html') || /\.html?$/i.test(name);
}

export function readerUrl(base: string, artifactId: string, fileId: string): string {
  const id = artifactId || fileId;
  if (!/^[a-zA-Z0-9_.-]+$/.test(id) || id === '.' || id === '..') return '';
  return base.replace(/\/+$/, '') + '/api/agent/' + (artifactId ? 'artifacts/' : 'files/') + id + '/preview';
}

export function allowPreviewNavigation(preview: string, url: string): boolean {
  return url === 'about:blank' || (preview.length > 0 && url.split('#')[0] === preview);
}
