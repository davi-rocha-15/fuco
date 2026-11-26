import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: { '@fuco/shared': fileURLToPath(new URL('../../packages/shared/src/index.ts', import.meta.url)) },
  },
});
