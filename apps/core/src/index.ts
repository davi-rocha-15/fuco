import { loadConfig } from './config.js';
import { createDb } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { loadMediaRules } from './extract/media.js';
import { loadCategorias } from './integrations/shopee/categorias.js';
import { createShopeeAdapter, type ShopeeLogEvent } from './integrations/shopee/index.js';
import { loadLlmModels } from './llm/models.js';
import { loadLinkRules } from './rules.js';
import { buildServer } from './server.js';
import { createTtsHttpClient } from './tts/client.js';
import { createTts, type Tts, type TtsLogEvent } from './tts/index.js';
import { loadPronuncia } from './tts/normalize.js';
import { loadRoteiroRules } from './tts/roteiro.js';
import { loadReviewRules } from './review/rules.js';
import { createD1Client } from './vitrine/d1.js';
import { startVitrineSync } from './vitrine/schedule.js';
import { runSync } from './vitrine/sync.js';

const config = loadConfig();
const { db, sql } = createDb(config.DATABASE_URL);
const linkRules = loadLinkRules(config.LINK_RULES_PATH);
// O log do adaptador só recebe eventos com campos fechados (op, tentativa, tipo, código, espera).
let shopeeLog: (e: ShopeeLogEvent) => void = () => {};
const shopee =
  config.SHOPEE_APP_ID && config.SHOPEE_SECRET
    ? createShopeeAdapter({ appId: config.SHOPEE_APP_ID, secret: config.SHOPEE_SECRET, linkRules, log: (e) => shopeeLog(e) })
    : undefined;
let tts: Tts | undefined;
const app = buildServer({
  tts: () => tts,
  db,
  adminKey: config.ADMIN_KEY,
  renderWorkerKey: config.RENDER_WORKER_KEY,
  linkRules,
  shopee,
  categorias: loadCategorias(config.CATEGORIAS_PATH),
  media: { root: config.MEDIA_ROOT, rules: loadMediaRules(config.MEDIA_RULES_PATH) },
  reviewRules: loadReviewRules(config.REVISOR_PATH),
  llmModels: loadLlmModels(config.LLM_MODELS_PATH),
  llmDailyRequests: config.LLM_DAILY_REQUESTS,
});

const ttsLog = (e: TtsLogEvent) => (e.type === 'tts.synthesized' ? app.log.info({ tts: e }, e.type) : app.log.warn({ tts: e }, e.type));
tts = createTts({
  db,
  root: config.MEDIA_ROOT,
  client: createTtsHttpClient({ baseUrl: config.TTS_URL }),
  primary: config.TTS_PRIMARY,
  fallback: config.TTS_FALLBACK,
  timeoutMs: config.TTS_TIMEOUT_MS,
  speed: config.TTS_SPEED,
  pronuncia: loadPronuncia(config.TTS_PRONUNCIA_PATH),
  roteiro: loadRoteiroRules(config.TTS_ROTEIRO_PATH),
  log: ttsLog,
});
app.log.info({ primary: config.TTS_PRIMARY, fallback: config.TTS_FALLBACK, speed: config.TTS_SPEED }, 'tts configurado');

shopeeLog = (e) => (e.type === 'shopee.retry' ? app.log.warn({ shopee: e }, e.type) : app.log.debug({ shopee: e }, e.type));
if (!shopee) app.log.warn('SHOPEE_APP_ID/SHOPEE_SECRET vazias: adaptador da Shopee desligado');
if (!config.ADMIN_KEY) app.log.warn('ADMIN_KEY vazia: nenhuma chave de admin aceita');

// Sincronização com a vitrine (P16b): de hora em hora, em segundo plano; falha nunca derruba o Core.
let vitrineSync: { stop(): void } | undefined;
if (config.CLOUDFLARE_ACCOUNT_ID && config.VITRINE_D1_DATABASE_ID && config.VITRINE_D1_API_TOKEN) {
  const d1 = createD1Client({ accountId: config.CLOUDFLARE_ACCOUNT_ID, databaseId: config.VITRINE_D1_DATABASE_ID, apiToken: config.VITRINE_D1_API_TOKEN });
  const categorias = loadCategorias(config.CATEGORIAS_PATH);
  const imageHosts = loadMediaRules(config.MEDIA_RULES_PATH).allowedHosts;
  vitrineSync = startVitrineSync({
    intervalMs: config.VITRINE_SYNC_INTERVAL_MIN * 60_000,
    firstDelayMs: 60_000,
    log: (e) => (e.type === 'vitrine.sync.ok' ? app.log.info({ vitrine: e }, e.type) : app.log.warn({ vitrine: e }, e.type)),
    run: () =>
      runSync(
        { db, shopee, linkRules, categorias, imageHosts, windowDays: config.VITRINE_SYNC_WINDOW_DAYS, max: config.VITRINE_SYNC_MAX, pauseMs: config.VITRINE_SYNC_PAUSE_MS },
        { push: (s) => d1.batch(s) },
      ),
  });
  app.log.info({ max: config.VITRINE_SYNC_MAX, windowDays: config.VITRINE_SYNC_WINDOW_DAYS, everyMin: config.VITRINE_SYNC_INTERVAL_MIN }, 'sincronização com a vitrine ligada');
} else {
  app.log.warn('CLOUDFLARE_ACCOUNT_ID / VITRINE_D1_DATABASE_ID / VITRINE_D1_API_TOKEN vazias: sincronização com a vitrine desligada');
}

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    app.log.info({ sig }, 'encerrando');
    vitrineSync?.stop();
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
