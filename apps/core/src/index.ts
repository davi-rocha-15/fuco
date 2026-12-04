import { loadConfig } from './config.js';
import { createDb } from './db/client.js';
import { runMigrations } from './db/migrate.js';
import { loadMediaRules } from './extract/media.js';
import { loadCategorias } from './integrations/shopee/categorias.js';
import { createShopeeAdapter, type ShopeeLogEvent } from './integrations/shopee/index.js';
import { loadLlmModels } from './llm/models.js';
import { loadLinkRules } from './rules.js';
import { buildServer } from './server.js';
import { importarCliques } from './vitrine/cliques.js';
import { resolverLink } from './integrations/ml/link.js';
import { createFontePagina, loadMlConfig } from './integrations/ml/pagina.js';
import { createTtsHttpClient } from './tts/client.js';
import { createTts, type Tts, type TtsLogEvent } from './tts/index.js';
import { loadPronuncia } from './tts/normalize.js';
import { loadRoteiroRules } from './tts/roteiro.js';
import { loadReviewRules } from './review/rules.js';
import { geminiProvider, groqProvider } from './llm/providers.js';
import { loadAberturas } from './agentes/aberturas.js';
import { loadAgentesConfig } from './agentes/config.js';
import { startAgentesTick } from './agentes/tick.js';
import { loadAgendaConfig, loadStoriesConfig } from './agenda/config.js';
import { startDespacho, startPlanejador } from './agenda/tick.js';
import { createD1Client } from './vitrine/d1.js';
import { startVitrineSync } from './vitrine/schedule.js';
import { runSync } from './vitrine/sync.js';
import { createApprovalBot } from './approval/bot.js';
import { createMlLinker } from './integrations/ml/linker.js';
import { createTelegramClient } from './approval/telegram.js';
import { createEvolutionClient } from './channels/evolution.js';
import { createMetaIgClient } from './channels/meta-ig.js';
import { loadInstagramConfig } from './channels/instagram.js';
import { loadYoutubeConfig } from './channels/youtube.js';
import { createYoutubeClient } from './channels/youtube-api.js';
import { loadTiktokManualConfig } from './channels/tiktok-manual.js';
import { loadWhatsappConfig } from './channels/whatsapp.js';
import { startWhatsappWatchdog } from './channels/watchdog.js';
import { getFlags } from './services/flags.js';
import { createAlert } from './alerts.js';
import { loadMetricasConfig } from './metrics/config.js';
import { createMetricsCollector, inicioDiaBahia } from './metrics/collector.js';
import { fetchAccountInsights, fetchMediaInsights } from './metrics/insights.js';
import { syncConversions } from './metrics/conversions.js';
import { startMetricasTick } from './metrics/tick.js';
import { subIdDaPublicacao } from './metrics/attribution.js';
import { bahiaDay } from './time.js';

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
// P29: Mercado Livre (entrada manual pelo Telegram). Sem token de app da API oficial: dados pela página pública.
const mlCfg = loadMlConfig(config.ML_PATH);
const mlSource = createFontePagina({ cfg: mlCfg });
const mlResolver = (link: string) => resolverLink(link, { fetch, userAgent: mlCfg.userAgent, timeoutMs: mlCfg.timeoutMs, maxRedirects: mlCfg.maxRedirects });
const agentesCfg = loadAgentesConfig(config.AGENTES_PATH);
const agendaCfg = loadAgendaConfig(config.AGENDA_PATH, config.STORIES_PATH);
const storiesCfg = loadStoriesConfig(config.STORIES_PATH);
let notifyTelegram: ((text: string, buttons?: { text: string; data: string }[][]) => Promise<void>) | undefined;
const llmModelsCfg = loadLlmModels(config.LLM_MODELS_PATH);
const whatsappCfg = loadWhatsappConfig(config.WHATSAPP_PATH);
// WhatsApp (P14): Evolution pela rede interna. Sem chave, o canal fica em dry-run.
const evolution = config.EVOLUTION_API_KEY
  ? createEvolutionClient({ baseUrl: config.EVOLUTION_URL, apiKey: config.EVOLUTION_API_KEY, instance: config.EVOLUTION_INSTANCE })
  : undefined;
// Instagram Reels (P15): login unificado (graph.facebook.com + rupload). Sem token ou conta, o canal fica em dry-run.
const instagramCfg = loadInstagramConfig(config.INSTAGRAM_PATH);
const metaIg =
  config.META_IG_TOKEN && config.META_IG_USER_ID
    ? createMetaIgClient({ token: config.META_IG_TOKEN, igUserId: config.META_IG_USER_ID, version: instagramCfg.graphVersion })
    : undefined;
// YouTube Shorts (P24): refresh token só no .env. Sem as três chaves, o canal fica em dry-run.
const youtubeCfg = loadYoutubeConfig(config.YOUTUBE_PATH);
const youtubeClient =
  config.YOUTUBE_CLIENT_ID && config.YOUTUBE_CLIENT_SECRET && config.YOUTUBE_REFRESH_TOKEN
    ? createYoutubeClient({ clientId: config.YOUTUBE_CLIENT_ID, clientSecret: config.YOUTUBE_CLIENT_SECRET, refreshToken: config.YOUTUBE_REFRESH_TOKEN })
    : undefined;
let notifyVideoTelegram: ((path: string, caption: string) => Promise<void>) | undefined;
// Métricas (P20): insights do Instagram (só leitura) e conversões da Shopee.
const metricasCfg = loadMetricasConfig(config.METRICAS_PATH);
const insights = metaIg
  ? {
      midia: (id: string, kind: 'reel' | 'story', ms: string[]) => fetchMediaInsights(metaIg, id, kind, ms),
      conta: (ms: string[], since: Date, until: Date) => fetchAccountInsights(metaIg, ms, since, until),
      uso: () => metaIg.uso(),
    }
  : undefined;
const app = buildServer({
  tendenciasDir: config.TENDENCIAS_DIR,
  ...(insights
    ? { alcanceHoje: async () => (await insights.conta(['reach'], inicioDiaBahia(bahiaDay(new Date())), new Date())).values.reach ?? null }
    : {}),
  ...(shopee ? { linkDaPublicacao: (url: string, id: string) => shopee.generateShortLink(url, [subIdDaPublicacao(id)]) } : {}),
  evolution,
  ...(metaIg ? { instagram: { meta: metaIg, igUserId: metaIg.igUserId, cfg: instagramCfg } } : {}),
  notifyVideo: () => notifyVideoTelegram,
  ...(youtubeClient ? { youtube: { client: youtubeClient, channelId: config.YOUTUBE_CHANNEL_ID, cfg: youtubeCfg } } : {}),
  vitrineUrl: config.VITRINE_URL?.replace(/\/$/, ''),
  youtubeCfg,
  tiktokManualCfg: loadTiktokManualConfig(config.TIKTOK_MANUAL_PATH),
  whatsappGrupos: { teste: config.WHATSAPP_GRUPO_TESTE_ID, real: config.WHATSAPP_GRUPO_ID },
  whatsappCfg,
  llmProviders: {
    ...(config.GROQ_API_KEY ? { groq: groqProvider({ apiKey: config.GROQ_API_KEY, model: agentesCfg.reserva.modelo }) } : {}),
    ...(config.GEMINI_API_KEY ? { gemini: geminiProvider({ apiKey: config.GEMINI_API_KEY, model: agentesCfg.modeloAgentes }) } : {}),
  },
  agentesNotify: () => notifyTelegram,
  agentesCfg,
  agendaCfg,
  storiesCfg,
  aberturas: loadAberturas(config.ABERTURAS_PATH),
  tts: () => tts,
  db,
  adminKey: config.ADMIN_KEY,
  renderWorkerKey: config.RENDER_WORKER_KEY,
  linkRules,
  mlLinker: config.ML_LINKER_URL && config.ML_LINKER_KEY ? createMlLinker({ url: config.ML_LINKER_URL, key: config.ML_LINKER_KEY, rules: linkRules }) : null,
  shopee,
  ml: { source: mlSource, resolver: mlResolver, cfg: mlCfg },
  categorias: loadCategorias(config.CATEGORIAS_PATH),
  media: { root: config.MEDIA_ROOT, rules: loadMediaRules(config.MEDIA_RULES_PATH) },
  reviewRules: loadReviewRules(config.REVISOR_PATH),
  llmModels: llmModelsCfg,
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
    run: async () => {
      const r = await runSync(
        { db, shopee, ml: mlSource, linkRules, categorias, imageHosts, windowDays: config.VITRINE_SYNC_WINDOW_DAYS, max: config.VITRINE_SYNC_MAX, pauseMs: config.VITRINE_SYNC_PAUSE_MS },
        { push: (s) => d1.batch(s) },
      );
      // P29: cliques da vitrine (/ir/) → tabela clicks. Falha aqui não derruba a sincronização (tenta na próxima).
      const c = await importarCliques(db, d1).catch((e) => {
        app.log.warn({ err: e instanceof Error ? e.message : String(e) }, 'vitrine.cliques_falhou');
        return null;
      });
      return { ...r, ...(c ? { cliques: c.importados } : {}) };
    },
  });
  app.log.info({ max: config.VITRINE_SYNC_MAX, windowDays: config.VITRINE_SYNC_WINDOW_DAYS, everyMin: config.VITRINE_SYNC_INTERVAL_MIN }, 'sincronização com a vitrine ligada');
} else {
  app.log.warn('CLOUDFLARE_ACCOUNT_ID / VITRINE_D1_DATABASE_ID / VITRINE_D1_API_TOKEN vazias: sincronização com a vitrine desligada');
}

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
    extraCallback: (data) => app.canaisCallback(data),
    textoLivre: (text) => app.entradaMl.receber(text),
  });
  notifyTelegram = (text, buttons) => bot.notify(text, buttons);
  notifyVideoTelegram = (path, caption) => bot.notifyVideo(path, caption);
  app.addHook('onReady', async () => {
    approvalBot = bot.start();
  });
  app.log.info({ chats: config.TELEGRAM_ADMIN_ID.length }, 'aprovação pelo Telegram ligada (long polling)');
} else {
  app.log.warn('TELEGRAM_BOT_TOKEN/TELEGRAM_ADMIN_ID vazias: aprovação pelo Telegram desligada');
}

// Agentes (P12): avança o preparo e os pedidos de "Pedir outro" e manda o resumo diário. Sem LLM, sem gasto.
const agentesTick = startAgentesTick({ svc: app.agentes, cfg: agentesCfg, now: () => new Date(), log: (e) => app.log.info({ agentes: e }, String(e.type)), warn: (e) => app.log.warn({ agentes: e }, String(e.type)) });
app.log.info({ everyMin: agentesCfg.tickMin, buscaAgendada: agentesCfg.buscaAgendada.ligada ? agentesCfg.buscaAgendada.horarios : 'desligada' }, 'agentes ligados (busca agendada, preparo e pedidos)');

// Agenda (P13): confere os itens vencidos (recheck ≤ 60 min, publicador do canal). Nesta fase todo publicador é dry-run.
const despacho = startDespacho({ svc: app.agenda, everyMs: agendaCfg.despachoMin * 60_000, log: (e) => app.log.info({ agenda: e }, String(e.type)), warn: (e) => app.log.warn({ agenda: e }, String(e.type)) });
app.log.info({ everyMin: agendaCfg.despachoMin, whatsapp: evolution ? 'real' : 'dry-run' }, 'agenda ligada');
// Planejador por canal (P13c): de hora em hora (e 1 min depois de subir), cada canal ligado completa a agenda com os aprovados vigentes.
// P27a: o mesmo relógio reenvia o lote de vídeos animados que não saiu (Telegram fora na hora da importação).
// P29: um lote de links do ML de 10 em 10 min (o ml-linker faz o ritmo de 20/h); sem linker, nada a fazer.
let mlRodando = false;
const mlTimer = config.ML_LINKER_URL && config.ML_LINKER_KEY
  ? setInterval(() => {
      if (mlRodando) return;
      mlRodando = true;
      void app.mlLinks.processar(20).catch((e) => app.log.warn({ ml: { err: e instanceof Error ? e.message : String(e) } }, 'ml.processar_falhou')).finally(() => { mlRodando = false; });
    }, 10 * 60_000)
  : null;
const planejador = startPlanejador({ svc: { planejarCanais: async () => { await app.animados.enviarPendentes().catch(() => 0); const r = await app.agenda.planejarCanais(); await app.agenda.avisarFilaVazia().catch(() => []); return r; } }, everyMs: agendaCfg.planejadorMin * 60_000, firstDelayMs: 60_000, log: (e) => app.log.info({ agenda: e }, String(e.type)), warn: (e) => app.log.warn({ agenda: e }, String(e.type)) });
app.log.info({ everyMin: agendaCfg.planejadorMin }, 'planejador por canal ligado');

// Métricas (P20): a cada cicloMin, os insights vencidos; 1 vez por dia, a conta de ontem e as conversões.
const alert = createAlert(db, async (t) => notifyTelegram?.(t), (o) => app.log.warn({ alerta: o }, String(o.type)));
const collector = insights
  ? createMetricsCollector({ db, cfg: metricasCfg, insights, now: () => new Date(), alert, log: (e) => app.log.info({ metricas: e }, String(e.type)) })
  : undefined;
const metricasTick = startMetricasTick({
  cfg: metricasCfg,
  now: () => new Date(),
  collectDue: collector ? () => collector.collectDue() : undefined,
  collectAccountDay: collector ? (d) => collector.collectAccountDay(d) : undefined,
  syncConversions: shopee
    ? () => syncConversions({ db, fetch: (r) => shopee.fetchConversions(r), now: () => new Date(), alert, diasJanela: metricasCfg.conversoes.diasJanela })
    : undefined,
  log: (e) => app.log.info({ metricas: e }, String(e.type)),
  warn: (e) => app.log.warn({ metricas: e }, String(e.type)),
});
app.log.info({ everyMin: metricasCfg.cicloMin, instagram: collector ? 'ligado' : 'sem token', conversoes: shopee ? 'ligado' : 'sem chave' }, 'métricas ligadas');

// Vigia do WhatsApp (P14): canal ligado e desconectado → pausa e avisa 1 vez.
const vigia = evolution
  ? startWhatsappWatchdog({
      everyMs: whatsappCfg.verificaConexaoMin * 60_000,
      ligado: async () => (await getFlags(db)).canal_whatsapp,
      conexao: () => evolution.connectionState(),
      pausar: (motivo) => app.agenda.pausarCanal('whatsapp', motivo),
      warn: (e) => app.log.warn({ whatsapp: e }, String(e.type)),
    })
  : undefined;
if (!evolution) app.log.warn('EVOLUTION_API_KEY vazia: canal do WhatsApp em dry-run');
app.log.info({ youtubeShorts: youtubeClient ? 'real' : 'dry-run', canalTravado: Boolean(config.YOUTUBE_CHANNEL_ID), vitrine: Boolean(config.VITRINE_URL), tiktokManual: config.TELEGRAM_BOT_TOKEN ? 'telegram' : 'dry-run' }, 'canais P24');
app.log.info({ instagramReels: metaIg ? 'real' : 'dry-run', instagramStories: metaIg ? 'real' : 'dry-run', graph: instagramCfg.graphVersion }, 'canais do Instagram');

for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    app.log.info({ sig }, 'encerrando');
    vitrineSync?.stop();
    agentesTick.stop();
    despacho.stop();
    planejador.stop();
    if (mlTimer) clearInterval(mlTimer);
    metricasTick.stop();
    vigia?.stop();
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
