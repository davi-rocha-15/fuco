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
import { createApprovalBot } from './approval/bot.js';
import { createTelegramClient } from './approval/telegram.js';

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
  approvalTtlMs: config.APPROVAL_TTL_HOURS * 3_600_000,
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

// Aprovação pelo Telegram (P11): long polling, só saída. Sem token e chat, fica desligada.
let approvalBot: { stop(): Promise<void> } | undefined;
if (config.TELEGRAM_BOT_TOKEN && config.TELEGRAM_ADMIN_ID.length > 0) {
  const bot = createApprovalBot({
    db,
    approval: app.approval,
    tg: createTelegramClient({ token: config.TELEGRAM_BOT_TOKEN }),
    rules: { ...loadReviewRules(config.REVISOR_PATH), links: linkRules },
    allowedChatIds: config.TELEGRAM_ADMIN_ID,
    mediaRoot: config.MEDIA_ROOT,
    now: () => new Date(),
    log: (level, obj, msg) => app.log[level]({ approval: obj }, msg),
  });
  app.addHook('onReady', async () => {
    approvalBot = bot.start();
  });
  app.log.info({ chats: config.TELEGRAM_ADMIN_ID.length }, 'aprovação pelo Telegram ligada (long polling)');
} else {
  app.log.warn('TELEGRAM_BOT_TOKEN/TELEGRAM_ADMIN_ID vazias: aprovação pelo Telegram desligada');
}

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    app.log.info({ sig }, 'encerrando');
    void (approvalBot?.stop() ?? Promise.resolve())
      .then(() => app.close())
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
