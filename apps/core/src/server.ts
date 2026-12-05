import { getFlags } from './services/flags.js';
import type { LinkRules } from '@fuco/shared';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { ZodError } from 'zod';
import { registerAuth } from './auth.js';
import { loadAberturas, type Aberturas } from './agentes/aberturas.js';
import { loadAgentesConfig, type AgentesConfig } from './agentes/config.js';
import { passosReais } from './agentes/passos.js';
import { createAgentesService, type AgentesService, type PassosDePreparo } from './agentes/service.js';
import { createLlmGateway, type Provider } from './llm/gateway.js';
import { loadMediaRules } from './extract/media.js';
import { registerAgentesRoutes } from './routes/agentes.js';
import { createApprovalService, type ApprovalService } from './approval/service.js';
import { createBudgetController, type BudgetController, type CoreEvent } from './budget/guard.js';
import type { Db } from './db/client.js';
import { RuleError } from './errors.js';
import { loadCategorias, type Categorias } from './integrations/shopee/categorias.js';
import { ShopeeApiError, type ShopeeAdapter } from './integrations/shopee/index.js';
import { loadLlmModels, type LlmModels } from './llm/models.js';
import type { MediaDeps } from './extract/media.js';
import { registerBudgetRoutes } from './routes/budget.js';
import { registerPackageRoutes } from './routes/packages.js';
import { registerExtractRoutes } from './routes/extract.js';
import { registerRenderRoutes } from './routes/render.js';
import { registerReviewRoutes } from './routes/review.js';
import { loadReviewRules, type ReviewRules } from './review/rules.js';
import { registerShopeeRoutes } from './routes/shopee.js';
import { registerTtsRoutes } from './routes/tts.js';
import type { Tts } from './tts/index.js';
import { registerV1 } from './routes/v1.js';
import { loadAgendaConfig, loadStoriesConfig, proximoDia, type AgendaConfig, type Channel, type StoriesConfig } from './agenda/config.js';
import { createAgendaService, dryRunPublisher, type AgendaService, type Publisher } from './agenda/service.js';
import type { EvolutionClient } from './channels/evolution.js';
import { createWhatsappPublisher, loadWhatsappConfig, type WhatsappConfig, type WhatsappService } from './channels/whatsapp.js';
import { canaisCallback, createInstagramPrimeiro, createStoryPrimeiro, createYoutubePrimeiro, registerCanaisRoutes, type InstagramPrimeiro, type StoryPrimeiro, type YoutubePrimeiro } from './routes/canais.js';
import { enqueueStory } from './render/jobs.js';
import type { MetaIgClient } from './channels/meta-ig.js';
import { createInstagramPublisher, loadInstagramConfig, type InstagramConfig, type InstagramService } from './channels/instagram.js';
import { createYoutubePublisher, loadYoutubeConfig, type YoutubeConfig, type YoutubeService } from './channels/youtube.js';
import type { YoutubeClient } from './channels/youtube-api.js';
import { createTiktokManualPublisher, loadTiktokManualConfig, type TiktokManualConfig } from './channels/tiktok-manual.js';
import { and, eq, gt, sql as dsql } from 'drizzle-orm';
import { publications } from './db/schema.js';
import { registerAgendaRoutes } from './routes/agenda.js';
import { CHANNELS } from './db/schema.js';
import { registerMetricasRoutes } from './routes/metricas.js';
import { registerTendenciasRoutes } from './routes/tendencias.js';
import { createAlert } from './alerts.js';
import { linhaMetricas } from './metrics/report.js';
import { createAnimadosService, type AnimadosService } from './animados/service.js';
import { registerAnimadosRoutes } from './routes/animados.js';
import { createMlLinks, type MlLinksService } from './integrations/ml/fallback.js';
import type { MlLinker } from './integrations/ml/linker.js';
import { registerMlRoutes } from './routes/ml.js';
import { createEntradaMl, type EntradaMl } from './agentes/ml.js';
import { linksMlNoTexto, type LinkResolvido } from './integrations/ml/link.js';
import type { MlConfig, MlSource } from './integrations/ml/pagina.js';

declare module 'fastify' {
  interface FastifyInstance {
    budget: BudgetController;
    approval: ApprovalService;
    agentes: AgentesService;
    agenda: AgendaService;
    whatsapp: WhatsappService;
    /** Botões dos canais no Telegram (P14): devolve a resposta, ou null se o dado não é daqui. */
    canaisCallback: (data: string) => Promise<string | null>;
    /** P29: pedidos de link do ML (portal via ml-linker, fallback manual). */
    mlLinks: MlLinksService;
    instagram: InstagramService;
    /** P15: prévia e publicação do 1º Reel (aprovação no Telegram). */
    instagramPrimeiro: InstagramPrimeiro;
    /** P15b: prévia e publicação do 1º story (aprovação no Telegram). */
    storyPrimeiro: StoryPrimeiro;
    /** P24: publicador de Shorts e o 1º Short (aprovação no Telegram). */
    youtube: YoutubeService;
    youtubePrimeiro: YoutubePrimeiro;
    /** P27a: vídeos animados (importar, lote no Telegram). */
    animados: AnimadosService;
    /** P29: links do Mercado Livre colados no Telegram (/ml). */
    entradaMl: EntradaMl;
  }
}

export interface ServerDeps {
  db?: Db;
  adminKey?: string | undefined;
  /** RENDER_WORKER_KEY (P10b): só as rotas do render-worker. */
  renderWorkerKey?: string | undefined;
  linkRules?: LinkRules;
  /** P29: cliente do ml-linker. null/ausente = sem portal: todo pedido fica pendente até `fuco ml link`. */
  mlLinker?: MlLinker | null | undefined;
  logger?: FastifyServerOptions['logger'];
  llmModels?: LlmModels;
  /** LLM_DAILY_REQUESTS (padrão 20, medido na P01). */
  llmDailyRequests?: number;
  now?: () => Date;
  /** Recebe os eventos do Core (budget.cap_reached, llm.quota_reached); todos também vão para o log. */
  onEvent?: (e: CoreEvent) => void;
  /** Adaptador da Shopee. Sem ele (chaves fora do .env), as rotas /v1/shopee respondem 503. */
  shopee?: ShopeeAdapter | undefined;
  /** config/categorias.json (abas da vitrine → productCatId). */
  categorias?: Categorias;
  /** MEDIA_ROOT e config/media.json (P07). Sem isso, POST /v1/extract responde 503. */
  media?: MediaDeps | undefined;
  /** Narração (P08). Sem ela, POST /v1/tts responde 503. Aceita função para montar depois do servidor. */
  tts?: Tts | (() => Tts | undefined) | undefined;
  /** config/revisor.json (P10). Padrão: o arquivo do repositório. */
  reviewRules?: Omit<ReviewRules, 'links'>;
  /** Prazo do pacote de aprovação pendente (P11). Padrão 24 h. */
  approvalTtlMs?: number;
  /** Agentes (P12): provedores de LLM (Gemini principal, Groq de reserva), passos do preparo e aviso no Telegram. */
  /** `groq` é o principal; `gemini` só entra como reserva com a flag llm_gemini ligada (P12b). */
  llmProviders?: { groq?: Provider | undefined; gemini?: Provider | undefined } | undefined;
  agentesPassos?: PassosDePreparo | undefined;
  /** config/agentes.json e config/aberturas.json já lidos (o index lê pelos caminhos do ambiente). */
  agentesCfg?: AgentesConfig | undefined;
  aberturas?: Aberturas | undefined;
  agentesNotify?: (() => ((text: string, buttons?: { text: string; data: string }[][]) => Promise<void>) | undefined) | undefined;
  /** config/agenda.json já lido (P13). */
  agendaCfg?: AgendaConfig | undefined;
  /** P15b: config/stories.json (horários já entram pela agenda; aqui a antecedência do render). */
  storiesCfg?: StoriesConfig | undefined;
  /** Publicadores por canal (P13). Padrão: todos dry-run. P14/P15 trocam pelo real. */
  agendaPublishers?: Partial<Record<Channel, Publisher>> | undefined;
  /** WhatsApp (P14): cliente da Evolution e JIDs dos grupos. Sem cliente, o canal fica em dry-run. */
  evolution?: EvolutionClient | undefined;
  whatsappGrupos?: { teste: string | undefined; real: string | undefined } | undefined;
  whatsappCfg?: WhatsappConfig | undefined;
  /** Instagram Reels (P15): cliente Meta (login unificado) e a conta. Sem ele, o canal fica em dry-run. */
  instagram?: { meta: MetaIgClient; igUserId: string; cfg?: InstagramConfig; sleep?: (ms: number) => Promise<void> } | undefined;
  /** P20: alcance de hoje na conta do Instagram (linha do resumo das 20h). Sem ele, "alcance indisponível". */
  alcanceHoje?: (() => Promise<number | null>) | undefined;
  /** P20: link de afiliado com o subId da publicação (WhatsApp). Sem ele, sai o link do listing. */
  linkDaPublicacao?: ((sourceUrl: string, publicationId: string) => Promise<string>) | undefined;
  /** P21: pasta dos docs/tendencias/AAAA-SS.md (montada só leitura no container). */
  tendenciasDir?: string | undefined;
  /** P24: YouTube Shorts (cliente com o refresh token e o canal da Fuçô). Sem ele, o canal fica em dry-run. */
  youtube?: { client: YoutubeClient; channelId?: string | undefined; cfg?: YoutubeConfig } | undefined;
  /** P24: config/youtube.json e config/tiktok-manual.json já lidos (o index lê pelos caminhos do ambiente). */
  youtubeCfg?: YoutubeConfig | undefined;
  tiktokManualCfg?: TiktokManualConfig | undefined;
  /** P24: URL pública da vitrine (VITRINE_URL): o link da descrição do Short. */
  vitrineUrl?: string | undefined;
  /** P29: Mercado Livre (fonte dos dados do anúncio, resolvedor do link e config/mercado-livre.json). Sem ele, /ml responde que está desligado. */
  ml?: { source: MlSource; resolver: (link: string) => Promise<LinkResolvido>; cfg: MlConfig } | undefined;
  /** Vídeo para o chat do Davi (prévia do 1º Reel). */
  notifyVideo?: (() => ((path: string, caption: string) => Promise<void>) | undefined) | undefined;
}

/** Nada que possa ter chave ou senha vai para o log. */
const REDACT = ['req.headers.authorization', 'req.headers.cookie', 'headers.authorization'];

export function buildServer(deps: ServerDeps = {}): FastifyInstance {
  const logger =
    deps.logger === false
      ? false
      : { level: 'info', ...(typeof deps.logger === 'object' ? deps.logger : {}), redact: { paths: REDACT, censor: '[redigido]' } };
  // Logs em JSON (pino, embutido no Fastify).
  const app = Fastify({ logger });

  app.get('/health', async () => ({ status: 'ok' as const }));

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof RuleError) {
      return reply.code(err.status).send(err.detail ? { reason: err.reason, message: err.detail } : { reason: err.reason });
    }
    if (err instanceof ShopeeApiError) {
      // apiMessage já vem mascarada e cortada pelo cliente (AppId, Secret, assinatura, an_<id>, gads_t_sig).
      req.log.warn(
        { shopee: { op: err.op, kind: err.kind, code: err.code, attempts: err.attempts, apiMessage: err.apiMessage } },
        'falha na API da Shopee',
      );
      return reply.code(502).send({ reason: 'shopee_error', kind: err.kind, code: err.code });
    }
    if (err instanceof RangeError) {
      return reply.code(400).send({ reason: 'invalid_body', message: err.message });
    }
    if (err instanceof ZodError) {
      return reply.code(400).send({
        reason: 'invalid_body',
        issues: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      });
    }
    const e = err as { statusCode?: number; message?: string };
    if (typeof e.statusCode === 'number' && e.statusCode >= 400 && e.statusCode < 500) {
      return reply.code(e.statusCode).send({ reason: 'bad_request', message: e.message });
    }
    req.log.error({ err }, 'erro interno');
    return reply.code(500).send({ reason: 'internal_error' });
  });

  if (deps.db) {
    if (!deps.linkRules) throw new Error('linkRules é obrigatório junto com db');
    registerAuth(app, deps.db, deps.adminKey, deps.renderWorkerKey);
    registerV1(app, deps.db, deps.linkRules);
    const categorias = deps.categorias ?? loadCategorias();
    registerShopeeRoutes(app, deps.db, deps.linkRules, deps.shopee, categorias);
    registerExtractRoutes(app, deps.db, deps.shopee, categorias, deps.media);
    const tts = deps.tts;
    registerTtsRoutes(app, typeof tts === 'function' ? tts : () => tts);
    let storyPrevia: ((jobId: string) => Promise<void>) | undefined;
    registerRenderRoutes(app, deps.db, deps.media, () => storyPrevia, deps.now);
    const reviewRules = { ...(deps.reviewRules ?? loadReviewRules()), links: deps.linkRules };
    registerReviewRoutes(app, deps.db, reviewRules, deps.now ?? (() => new Date()));
    const now = deps.now ?? (() => new Date());
    const db = deps.db;
    const mediaDeps = deps.media ?? undefined;
    const passos =
      deps.agentesPassos ??
      (deps.shopee && mediaDeps
        ? passosReais({ db: deps.db, linkRules: deps.linkRules, shopee: deps.shopee, categorias, media: mediaDeps, now, ml: deps.ml ? { source: deps.ml.source, cfg: deps.ml.cfg } : undefined })
        : {
            prepararProduto: async () => {
              throw new RuleError(503, 'shopee_or_media_not_configured');
            },
            recheck: async () => {
              throw new RuleError(503, 'shopee_not_configured');
            },
            enfileirar: async () => {
              throw new RuleError(503, 'media_not_configured');
            },
          });
    // Agenda (P13): ao aprovar, itens por canal ligado; o relógio do index despacha (dry-run nesta fase).
    const notifyTg = async (text: string, buttons?: { text: string; data: string }[][]) => deps.agentesNotify?.()?.(text, buttons);
    // WhatsApp (P14): publicador real com as travas da conta; sem Evolution configurada, segue em dry-run.
    const whatsappGrupos = deps.whatsappGrupos ?? { teste: undefined, real: undefined };
    const whatsapp = createWhatsappPublisher({
      db,
      cfg: deps.whatsappCfg ?? loadWhatsappConfig(),
      evo: deps.evolution,
      grupos: whatsappGrupos,
      mediaRoot: deps.media?.root ?? '/midia',
      now,
      log: (o) => app.log.info({ whatsapp: o }, String(o.type)),
    });
    app.decorate('whatsapp', whatsapp);
    const agendaCfg = deps.agendaCfg ?? loadAgendaConfig();
    // Instagram (P15): publicador real de Reels; o teto da config é o compartilhado "instagram" (Reels + Stories).
    const igCfg = deps.instagram?.cfg ?? loadInstagramConfig();
    const instagram = createInstagramPublisher({
      cfg: igCfg,
      meta: deps.instagram?.meta,
      igUserId: deps.instagram?.igUserId,
      tetoDiario: agendaCfg.tetosCompartilhados.find((t) => t.nome === igCfg.tetoDiarioCompartilhado)?.tetoDiario ?? 50,
      mediaRoot: deps.media?.root ?? '/midia',
      now,
      ...(deps.instagram?.sleep ? { sleep: deps.instagram.sleep } : {}),
      log: (o) => app.log.info({ instagram: o }, String(o.type)),
    });
    app.decorate('instagram', instagram);
    // P24: Shorts pela YouTube Data API (cota em 24 h contada nas publicações reais do canal).
    const youtube = createYoutubePublisher({
      cfg: deps.youtube?.cfg ?? deps.youtubeCfg ?? loadYoutubeConfig(),
      client: deps.youtube?.client,
      channelId: deps.youtube?.channelId,
      vitrineUrl: deps.vitrineUrl,
      uploadsUltimas24h: async () => {
        const [r] = await db
          .select({ n: dsql<number>`count(*)::int` })
          .from(publications)
          .where(and(eq(publications.channel, 'youtube_shorts'), eq(publications.dryRun, false), gt(publications.publishedAt, new Date(now().getTime() - 86_400_000))));
        return r!.n;
      },
      mediaRoot: deps.media?.root ?? '/midia',
      log: (o) => app.log.info({ youtube: o }, String(o.type)),
    });
    app.decorate('youtube', youtube);
    // P24: TikTok assistido: vídeo + legenda no Telegram, com Postei / Pular. Sem Telegram, fica em dry-run.
    const tiktokManual = createTiktokManualPublisher({
      notifyVideo: () => deps.notifyVideo?.(),
      notify: () => deps.agentesNotify?.(),
      mediaRoot: deps.media?.root ?? '/midia',
      log: (o) => app.log.info({ tiktok: o }, String(o.type)),
    });
    const agenda = createAgendaService({
      db,
      cfg: agendaCfg,
      now,
      recheck: (productId) => passos.recheck(productId),
      publishers: {
        ...(Object.fromEntries(CHANNELS.map((c) => [c, dryRunPublisher()])) as Record<Channel, Publisher>),
        ...(deps.evolution ? { whatsapp: whatsapp.publisher } : {}),
        ...(deps.instagram ? { instagram_reels: instagram.publisher, instagram_stories: instagram.storiesPublisher } : {}),
        ...(deps.youtube ? { youtube_shorts: youtube.publisher } : {}),
        ...(deps.notifyVideo ? { tiktok_manual: tiktokManual.publisher } : {}),
        ...deps.agendaPublishers,
      },
      // P15b: o story é renderizado perto do horário (config/stories.json), com o preço conferido há ≤ 60 min.
      ...(mediaDeps ? { enqueueStory: (productId: string, scheduleItemId: string | null) => enqueueStory({ db, root: mediaDeps.root, rules: mediaDeps.rules, now }, { productId, scheduleItemId }) } : {}),
      storyRenderAntecedenciaMin: (deps.storiesCfg ?? loadStoriesConfig()).renderAntecedenciaMin,
      notify: notifyTg,
      linkDaPublicacao: deps.linkDaPublicacao,
      vitrineUrl: deps.vitrineUrl,
      tiktokManual: deps.tiktokManualCfg ?? loadTiktokManualConfig(),
      log: (o) => app.log.info({ agenda: o }, String(o.type)),
    });
    app.decorate('agenda', agenda);
    registerAgendaRoutes(app, agenda);
    registerMetricasRoutes(app, db, now);
    registerTendenciasRoutes(app, {
      dir: deps.tendenciasDir,
      now,
      alert: createAlert(db, async (t) => void (await notifyTg(t)), (o) => app.log.warn({ alerta: o }, String(o.type))),
    });
    const canais = {
      db,
      agenda,
      whatsapp,
      grupoRealConfigurado: Boolean(whatsappGrupos.real),
      notify: async (t: string, b?: { text: string; data: string }[][]) => void (await notifyTg(t, b)),
      instagram,
      youtube,
      now,
      notifyVideo: async (path: string, caption: string) => {
        const f = deps.notifyVideo?.();
        if (!f) throw new RuleError(503, 'telegram_nao_configurado');
        await f(path, caption);
      },
      mediaRoot: deps.media?.root ?? '/midia',
      log: (o: Record<string, unknown>) => app.log.info({ instagram: o }, String(o.type)),
    };
    const primeiro = createInstagramPrimeiro(canais);
    app.decorate('instagramPrimeiro', primeiro);
    const story = createStoryPrimeiro(canais);
    app.decorate('storyPrimeiro', story);
    storyPrevia = (jobId) => story.pronta(jobId);
    const ytPrimeiro = createYoutubePrimeiro(canais);
    app.decorate('youtubePrimeiro', ytPrimeiro);
    // P27a: vídeos animados. Aprovar no Telegram roda o planejador por canal na hora.
    const animados = createAnimadosService({
      db,
      rules: reviewRules,
      now,
      mediaRoot: deps.media?.root,
      notify: () => deps.agentesNotify?.(),
      notifyVideo: () => deps.notifyVideo?.(),
      onAprovado: () => agenda.planejarCanais(),
      log: (o) => app.log.info({ animados: o }, String(o.type)),
    });
    app.decorate('animados', animados);
    registerAnimadosRoutes(app, animados);
    const mlLinks = createMlLinks({
      db,
      rules: deps.linkRules,
      linker: deps.mlLinker ?? null,
      now,
      notify: (t) => deps.agentesNotify?.()?.(t) ?? Promise.resolve(),
      log: (o) => app.log.info({ ml: o }, String(o.type)),
    });
    app.decorate('mlLinks', mlLinks);
    registerMlRoutes(app, mlLinks, deps.mlLinker ?? null);
    const cbCanais = canaisCallback(canais, primeiro, story, ytPrimeiro);
    app.decorate('canaisCallback', async (data: string) => (await animados.callback(data)) ?? cbCanais(data));
    registerCanaisRoutes(app, canais, primeiro, story, ytPrimeiro);
    const approval = createApprovalService({
      db,
      rules: reviewRules,
      now,
      ...(deps.approvalTtlMs !== undefined ? { ttlMs: deps.approvalTtlMs } : {}),
      onApproved: async (pkg) => {
        try {
          await agenda.planejar(pkg.id);
        } catch (e) {
          app.log.warn({ agenda: { type: 'agenda.planejar_falhou', packageId: pkg.id, err: e instanceof Error ? e.message : String(e) } }, 'agenda.planejar_falhou');
        }
      },
      onRevoked: async (pkg) => void (await agenda.cancelarPacote(pkg.id, 'reprovado')),
    });
    app.decorate('approval', approval);
    registerPackageRoutes(app, approval);
    const budget = createBudgetController({
      db: deps.db,
      now: deps.now ?? (() => new Date()),
      llmModels: deps.llmModels ?? loadLlmModels(),
      llmDailyRequests: deps.llmDailyRequests ?? 20,
      onEvent: (e) => {
        app.log.warn({ event: e }, e.type);
        deps.onEvent?.(e);
      },
    });
    app.decorate('budget', budget);
    registerBudgetRoutes(app, deps.db, budget);

    // Agentes (P12)
    const agentesCfg = deps.agentesCfg ?? loadAgentesConfig();
    const { groq, gemini } = deps.llmProviders ?? {};
    const geminiLigado = async () => (await getFlags(db)).llm_gemini;
    const gateway = groq || gemini
      ? createLlmGateway({
          budget,
          primary: groq ?? gemini!,
          ...(groq && gemini ? { reserve: async () => ((await geminiLigado()) ? gemini : undefined) } : {}),
          gapMs: agentesCfg.llmEspacoMs,
          maxRetries: agentesCfg.llmMaxRetries,
          baseMs: 2000,
          sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
          random: Math.random,
          log: (o) => app.log.warn({ llm: o }, String(o.type)),
        })
      : undefined;
    const agentes = createAgentesService({
      db: deps.db,
      cfg: agentesCfg,
      aberturas: deps.aberturas ?? loadAberturas(),
      now,
      random: Math.random,
      approval,
      budget,
      rules: reviewRules,
      categorias,
      imageHosts: (mediaDeps?.rules ?? loadMediaRules()).allowedHosts,
      shopee: deps.shopee,
      passos,
      gateway,
      notify: async (text, buttons) => deps.agentesNotify?.()?.(text, buttons),
      agendaAmanha: () => agenda.textoAgenda(proximoDia(agenda.hoje())),
      linhaMetricas: () => linhaMetricas({ db, now, alcanceHoje: deps.alcanceHoje }),
      capacidadeCanais: () => agenda.capacidadeLigada(),
      log: (o) => app.log.info({ agentes: o }, String(o.type)),
    });
    app.decorate('agentes', agentes);
    registerAgentesRoutes(app, agentes, gateway);
    const ml = deps.ml;
    app.decorate(
      'entradaMl',
      ml
        ? createEntradaMl({
            db,
            cfg: agentesCfg,
            mlCfg: ml.cfg,
            linkRules: deps.linkRules,
            imageHosts: (mediaDeps?.rules ?? loadMediaRules()).allowedHosts,
            source: ml.source,
            resolver: ml.resolver,
            pendentes: { casar: (alvo, link) => mlLinks.casar(alvo, link) },
            now,
            log: (o) => app.log.info({ ml: o }, String(o.type)),
          })
        : { receber: async (t: string) => (/^\/ml\b/iu.test(t.trim()) || linksMlNoTexto(t).length > 0 ? 'Mercado Livre desligado no Core (sem config).' : null) },
    );
  }

  return app;
}
