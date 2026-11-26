import { loadConfig } from './config.js';
import { createDb } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { loadLlmModels } from './llm/models.js';
import { loadLinkRules } from './rules.js';
import { buildServer } from './server.js';

const config = loadConfig();
const { db, sql } = createDb(config.DATABASE_URL);
const app = buildServer({
  db,
  adminKey: config.ADMIN_KEY,
  linkRules: loadLinkRules(config.LINK_RULES_PATH),
  llmModels: loadLlmModels(config.LLM_MODELS_PATH),
  llmDailyRequests: config.LLM_DAILY_REQUESTS,
});

if (!config.ADMIN_KEY) app.log.warn('ADMIN_KEY vazia: nenhuma chave de admin aceita');

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    app.log.info({ sig }, 'encerrando');
    void app
      .close()
      .then(() => sql.end())
      .then(() => process.exit(0));
  });
}

try {
  if (config.MIGRATE_ON_START === 'true') {
    await runMigrations(db);
    app.log.info('migrações aplicadas');
  }
  // dentro do container; a porta do host fica em 127.0.0.1
  await app.listen({ port: config.PORT, host: config.HOST });
} catch (err) {
  app.log.error({ err: err instanceof Error ? err.message : String(err) }, 'falha ao subir');
  process.exit(1);
}
