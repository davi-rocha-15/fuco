import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: { '@fuco/video2': fileURLToPath(new URL('../../packages/video2/src/index.ts', import.meta.url)) },
  },
  test: { testTimeout: 30_000, hookTimeout: 240_000, fileParallelism: false },
});
