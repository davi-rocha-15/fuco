import { defineConfig } from 'drizzle-kit';

// Só gera SQL a partir do schema (`pnpm db:generate`); não conecta em banco.
export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema.ts',
  out: './drizzle',
});
