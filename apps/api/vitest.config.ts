import ts from 'typescript';
import { defineConfig } from 'vitest/config';

const integration = process.argv.some((arg) => arg.includes('test/integration'));

export default defineConfig({
  // Nest uses constructor metadata when assembling the real application in integration tests.
  plugins: [
    integration && {
      name: 'nest-test-metadata',
      enforce: 'pre',
      transform(code, id) {
        if (!id.includes('/src/') || !id.endsWith('.ts') || !code.includes('@')) return;
        return ts.transpileModule(code, {
          compilerOptions: {
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
            experimentalDecorators: true,
            emitDecoratorMetadata: true,
          },
        }).outputText;
      },
    },
  ],
  test: {
    environment: 'node',
    globals: true,
    // CE compaction cases are CPU-heavy; single thread avoids fork RPC onTaskUpdate timeouts.
    pool: 'threads',
    poolOptions: {
      threads: {
        singleThread: !integration,
      },
    },
    fileParallelism: false,
    // CE compaction cases can exceed 60s wall time; keep above Vitest worker RPC window.
    testTimeout: 120_000,
    hookTimeout: 120_000,
    teardownTimeout: 30_000,
  },
});
