// `pnpm --filter @fuco/core db:migrate`: aplica as migrações versionadas em drizzle/.
import { loadConfig } from '../config.js';
import { createDb } from './client.js';
import { MIGRATIONS_FOLDER, runMigrations } from './migrate.js';

const { db, sql } = createDb(loadConfig().DATABASE_URL);
try {
  await runMigrations(db);
  console.log(JSON.stringify({ ok: true, migrations: MIGRATIONS_FOLDER }));
} finally {
  await sql.end();
}
