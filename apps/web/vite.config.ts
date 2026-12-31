import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { configDefaults, defineConfig } from 'vitest/config';
import { apiProxyGuardPlugin } from './vite-api-proxy-guard';

const apiTarget = `http://127.0.0.1:${process.env.API_PORT ?? '4318'}`;
const webDir = dirname(fileURLToPath(import.meta.url));
const infiniteCanvasDir = resolve(webDir, '../../packages/infinite-canvas');
const workbenchSrcDir = resolve(infiniteCanvasDir, 'workbench/src');
const canvasVersion = readFileSync(resolve(infiniteCanvasDir, 'VERSION'), 'utf8').trim() || 'dev';
const canvasChangelog = readFileSync(resolve(infiniteCanvasDir, 'CHANGELOG.md'), 'utf8');

function parseChangelog(content: string) {
  return content
    .split(/^## /m)
    .slice(1)
    .map((block) => {
      const [title = '', ...lines] = block.trim().split('\n');
      const [, version = title.trim(), date = ''] = title.match(/^(.+?)(?:\s+-\s+(.+))?$/) || [];
      return {
        version: version.trim(),
        date: date.trim(),
        items: lines
          .map((line) => line.trim().match(/^\+\s+\[(.+?)\]\s+(.+)$/))
          .filter((match): match is RegExpMatchArray => Boolean(match))
          .map((match) => ({ type: match[1], content: match[2] })),
      };
    })
    .filter((release) => release.items.length);
}

const require = createRequire(import.meta.url);
const workbenchRequire = createRequire(resolve(infiniteCanvasDir, 'workbench/package.json'));

export default defineConfig({
  define: {
    'import.meta.env.DEV': JSON.stringify(process.env.NODE_ENV !== 'production'),
    'import.meta.env.VITEST': 'true',
    __APP_VERSION__: JSON.stringify(canvasVersion),
    __APP_RELEASES__: JSON.stringify(parseChangelog(canvasChangelog)),
  },
  plugins: [apiProxyGuardPlugin(), react(), tailwindcss()],
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: {
      '@workbench': workbenchSrcDir,
      'radix-ui': dirname(workbenchRequire.resolve('radix-ui/package.json')),
    },
  },
  server: {
    host: '127.0.0.1',
    port: 4317,
    strictPort: true,
    proxy: {
      '/api/storage/events': { target: apiTarget, ws: true, xfwd: true },
      '/api': { target: apiTarget, xfwd: true },
      '/canvas/state': { target: apiTarget, xfwd: true },
      '/canvas/activate': { target: apiTarget, xfwd: true },
      '/canvas/result': { target: apiTarget, xfwd: true },
      '/events': { target: apiTarget, ws: true, xfwd: true },
      '/healthz': apiTarget,
      '/readyz': apiTarget,
    },
  },
  preview: {
    host: '127.0.0.1',
    port: 4317,
    strictPort: true,
    proxy: {
      '/api/storage/events': { target: apiTarget, ws: true, xfwd: true },
      '/api': { target: apiTarget, xfwd: true },
      '/canvas/state': { target: apiTarget, xfwd: true },
      '/canvas/activate': { target: apiTarget, xfwd: true },
      '/canvas/result': { target: apiTarget, xfwd: true },
      '/events': { target: apiTarget, ws: true, xfwd: true },
      '/healthz': apiTarget,
      '/readyz': apiTarget,
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: './src/test/setup.ts',
    css: true,
    exclude: [...configDefaults.exclude],
    // R1 shell cases in app.test.tsx often exceed 5s under full pnpm check load
    testTimeout: 10_000,
  },
});

void require;
