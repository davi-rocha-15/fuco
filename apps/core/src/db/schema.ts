// Modelo de dados da Fuçô (§4 do planejamento), Task P04.
// Regras: dinheiro em centavos inteiros (BRL), datas em timestamptz, valores fechados checados no banco.
import { sql, type SQL } from 'drizzle-orm';
import {
  bigint,
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

export const PLATFORMS = ['shopee', 'ml', 'tiktok'] as const;
export const NETWORKS = ['instagram', 'youtube', 'tiktok', 'whatsapp'] as const;
/** Canais da agenda (P13): cada um com horários, teto e silêncio em config/agenda.json, ligado pela flag canal_<nome>. */
/** P24: estado de um post manual (TikTok assistido). */
export const MANUAL_STATUSES = ['enviado', 'postado', 'pulado'] as const;
export const CHANNELS = ['whatsapp', 'instagram_reels', 'instagram_stories', 'tiktok', 'youtube_shorts', 'tiktok_manual'] as const;
/** Origem do link de afiliado: gerado pela esteira (API/automação) ou colado à mão (Painel, fallback). */
export const LINK_SOURCES = ['generated', 'manual'] as const;
export const PRODUCT_STATUSES = ['researched', 'linked', 'extracted', 'creatives', 'approval', 'scheduled', 'published', 'archived'] as const;
export const MEDIA_KINDS = ['photo', 'audio', 'video', 'thumbnail', 'preview'] as const;
/** De onde veio o arquivo de mídia (P07). `shopee_api` = imageUrl devolvida pela API de afiliados. `tts` = narração (P08). `render` = vídeo do Remotion (P09). */
/** P27a: `animado` = vídeo animado importado do ~/fuco-videos (`fuco animados importar`). */
/** P29: `ml_pagina` = foto do anúncio do Mercado Livre (JSON-LD da página pública, host do CDN do ML). */
export const MEDIA_ORIGINS = ['shopee_api', 'generated', 'tts', 'render', 'animado', 'ml_pagina'] as const;
/** Fotos de anúncio que servem ao vídeo, ao story e à vitrine (vieram da plataforma, de host liberado). */
export const ORIGENS_FOTO_ANUNCIO = ['shopee_api', 'ml_pagina'] as const;
/** Fila de render (P09). Um job `running` por vez (índice único parcial). */
/** P15b: `story` = Story de oferta (StoryOferta, sem voz), renderizado perto do horário do story. */
export const RENDER_JOB_KINDS = ['v2', 'story'] as const;
export const RENDER_JOB_STATUSES = ['queued', 'running', 'done', 'failed'] as const;
/** P27a: `animado` = vídeo animado (modelo A/B/C/D) de 1 ou mais produtos, sem preço no vídeo. */
export const CREATIVE_KINDS = ['photo', 'v1', 'v2', 'v3', 'story', 'animado'] as const;
export const ANIMADO_MODELOS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'I', 'J'] as const;
/** P27a: lote de vídeos animados no Telegram: pendente → enviado (o pacote saiu). */
export const ANIMADO_LOTE_STATUSES = ['pending', 'sent'] as const;
export const CREATIVE_STATUSES = ['pending', 'rendering', 'ready', 'failed', 'discarded'] as const;
/** P11: pending → approved | rejected | expired | regenerate ("Pedir outro"). Estado final não muda mais. */
export const APPROVAL_STATUSES = ['pending', 'approved', 'rejected', 'expired', 'regenerate'] as const;
export const SCHEDULE_MODES = ['auto', 'semi'] as const;
/** P11b: pedido de novo criativo ("Pedir outro"). open → done | cancelled; quem consome (P12/P13) fecha. P13c: `failed` = falhou N vezes (revisão), parou. */
export const CREATIVE_REQUEST_STATUSES = ['open', 'done', 'cancelled', 'failed'] as const;
/** Candidato dos agentes (P12): proposed (regras escolheram) → selected (agente confirmou) → preparing → packaged; skipped/failed saem. */
export const AGENT_CANDIDATE_STATUSES = ['proposed', 'selected', 'preparing', 'packaged', 'skipped', 'failed'] as const;
/**
 * P13: `skipped` = não publicou por regra (recheck falhou, atrasado, expirado…); `changed` = preço mudou, reaprove.
 * P14: `queued` = aprovado, esperando horário livre no canal (FIFO, até `filaDias`); `paused` = canal pausou sozinho.
 */
export const SCHEDULE_STATUSES = ['queued', 'scheduled', 'paused', 'publishing', 'published', 'failed', 'cancelled', 'skipped', 'changed'] as const;
export const REVENUE_STATUSES = ['pending', 'confirmed', 'reversed'] as const;
export const REVENUE_SOURCES = ['api', 'manual'] as const;
/** Flags da Fase 1 (P05). Padrão: zero_mode ligado, o resto desligado. */
export const FLAG_KEYS = [
  'zero_mode', 'v1', 'v3', 'openseo', 'tiktok_shop', 'esteira_ml', 'aprovacao_automatica', 'llm_gemini',
  /** Canais da agenda (P13): todos desligados até P14/P15 trocarem o dry-run pelo publicador real. */
  'canal_whatsapp', 'canal_instagram_reels', 'canal_instagram_stories', 'canal_tiktok',
  /** P14: o WhatsApp envia ao grupo REAL (WHATSAPP_GRUPO_ID). Desligada = grupo de teste. Só liga pelo botão no Telegram. */
  'whatsapp_grupo_real',
  /** P15: o 1º Reel foi aprovado no Telegram e publicado. Antes disso, canal_instagram_reels não liga. Só liga pelo botão. */
  'instagram_1o_reel',
  /** P15b: o 1º story foi aprovado no Telegram (prévia em vídeo) e publicado. Antes disso, canal_instagram_stories não liga. */
  'instagram_1o_story',
  /** P24: canais YouTube Shorts (API) e TikTok assistido (o bot manda o vídeo e a legenda ao Telegram; eu posto). */
  'canal_youtube_shorts', 'canal_tiktok_manual',
  /** P24: o 1º Short foi aprovado no Telegram (prévia) e publicado. Antes disso, canal_youtube_shorts não liga. */
  'youtube_1o_short',
  /** P29c: robô do portal do ML (ml-linker, Playwright). Desligado: pedido de link do ML nasce direto no manual. */
  'ml_linker',
] as const;
/** O que pode gastar reais (P05). `llm_paid` = LLM fora do plano gratuito. */
export const SPEND_FEATURES = ['v1', 'v3', 'openseo', 'llm_paid'] as const;

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });
const createdAt = () => ts('created_at').notNull().defaultNow();
const id = () => uuid('id').primaryKey().defaultRandom();
const cents = (name: string) => bigint(name, { mode: 'number' });

/** `col in ('a','b')` para uma lista fechada de valores. */
function oneOf(col: AnyPgColumn, values: readonly string[]): SQL {
  // Constantes do código (nunca entrada do usuário); DDL não aceita parâmetros.
  const list = values.map((v) => `'${v.replace(/'/g, "''")}'`).join(', ');
  return sql`${col} in (${sql.raw(list)})`;
}

export const products = pgTable(
  'products',
  {
    id: id(),
    vitrineNumber: integer('vitrine_number').notNull().generatedAlwaysAsIdentity(),
    title: text('title').notNull(),
    /** normalizeTitle(title): chave para achar produto repetido. */
    normalizedTitle: text('normalized_title').notNull(),
    category: text('category').notNull(),
    researchReason: text('research_reason').notNull(),
    status: text('status', { enum: PRODUCT_STATUSES }).notNull().default('researched'),
    lastWorkedAt: ts('last_worked_at').notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('products_vitrine_number_uq').on(t.vitrineNumber),
    index('products_normalized_title_idx').on(t.normalizedTitle, t.lastWorkedAt),
    check('products_status_ck', oneOf(t.status, PRODUCT_STATUSES)),
    check('products_title_ck', sql`${t.normalizedTitle} <> ''`),
  ],
);

export const listings = pgTable(
  'listings',
  {
    id: id(),
    productId: uuid('product_id').notNull().references(() => products.id, { onDelete: 'restrict' }),
    platform: text('platform', { enum: PLATFORMS }).notNull(),
    sourceUrl: text('source_url'),
    affiliateUrl: text('affiliate_url').notNull(),
    linkSource: text('link_source', { enum: LINK_SOURCES }).notNull(),
    priceCents: cents('price_cents'),
    originalPriceCents: cents('original_price_cents'),
    priceCheckedAt: ts('price_checked_at'),
    /** Dados do anúncio gravados pelo Extrator (P07). Só o que a API devolve; o resto fica null. */
    title: text('title'),
    normalizedTitle: text('normalized_title'),
    description: text('description'),
    /** Nota média do anúncio (0 a 5), como a API devolve. */
    rating: numeric('rating', { precision: 3, scale: 2, mode: 'number' }),
    salesCount: integer('sales_count'),
    /** Aba da vitrine (config/categorias.json) achada pelos ids de categoria da API. */
    fucoCategory: text('fuco_category'),
    extractedAt: ts('extracted_at'),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('listings_product_platform_uq').on(t.productId, t.platform),
    index('listings_platform_idx').on(t.platform),
    check('listings_platform_ck', oneOf(t.platform, PLATFORMS)),
    check('listings_link_source_ck', oneOf(t.linkSource, LINK_SOURCES)),
    check('listings_affiliate_https_ck', sql`${t.affiliateUrl} like 'https://%'`),
    check('listings_price_ck', sql`${t.priceCents} is null or ${t.priceCents} >= 0`),
    check('listings_rating_ck', sql`${t.rating} is null or (${t.rating} >= 0 and ${t.rating} <= 5)`),
    check('listings_sales_ck', sql`${t.salesCount} is null or ${t.salesCount} >= 0`),
    check(
      'listings_original_price_ck',
      sql`${t.originalPriceCents} is null or (${t.priceCents} is not null and ${t.originalPriceCents} >= ${t.priceCents})`,
    ),
  ],
);

export const priceChecks = pgTable(
  'price_checks',
  {
    id: id(),
    listingId: uuid('listing_id').notNull().references(() => listings.id, { onDelete: 'cascade' }),
    priceCents: cents('price_cents').notNull(),
    originalPriceCents: cents('original_price_cents'),
    checkedAt: ts('checked_at').notNull().defaultNow(),
  },
  (t) => [
    index('price_checks_listing_idx').on(t.listingId, t.checkedAt),
    check('price_checks_price_ck', sql`${t.priceCents} >= 0`),
  ],
);

export const media = pgTable(
  'media',
  {
    id: id(),
    productId: uuid('product_id').notNull().references(() => products.id, { onDelete: 'restrict' }),
    kind: text('kind', { enum: MEDIA_KINDS }).notNull(),
    path: text('path').notNull(),
    sha256: text('sha256').notNull(),
    sourceUrl: text('source_url'),
    /** Origem e licença/uso (P07): ex. shopee_api + "imagem do anúncio, uso afiliado". */
    origin: text('origin', { enum: MEDIA_ORIGINS }),
    license: text('license'),
    mimeType: text('mime_type'),
    sizeBytes: integer('size_bytes'),
    /** Narração (P08): engine e voz que de fato falaram (a reserva, se a principal falhou) e a duração. */
    ttsEngine: text('tts_engine'),
    ttsVoice: text('tts_voice'),
    /** Parâmetros da síntese (P10), ex. {"speed": 1}. */
    ttsParams: jsonb('tts_params').$type<{ speed: number }>(),
    /**
     * Tempo por palavra da narração (P10): legenda com destaque da palavra atual. `words` = texto escrito
     * ("R$ 10,99", P10b); `spoken` = as palavras faladas que o TTS devolveu.
     */
    wordTimings: jsonb('word_timings').$type<{
      source: 'tts' | 'estimated';
      words: { text: string; startMs: number; endMs: number }[];
      spoken?: { text: string; startMs: number; endMs: number }[];
    }>(),
    durationMs: integer('duration_ms'),
    createdAt: createdAt(),
    deletedAt: ts('deleted_at'),
  },
  (t) => [
    index('media_product_idx').on(t.productId),
    /** Mesmo arquivo (sha256) não entra duas vezes no mesmo produto. */
    uniqueIndex('media_product_sha_uq').on(t.productId, t.sha256).where(sql`${t.deletedAt} is null`),
    check('media_kind_ck', oneOf(t.kind, MEDIA_KINDS)),
    check('media_origin_ck', sql`${t.origin} is null or ${oneOf(t.origin, MEDIA_ORIGINS)}`),
    check('media_size_ck', sql`${t.sizeBytes} is null or ${t.sizeBytes} > 0`),
    check('media_sha256_ck', sql`${t.sha256} ~ '^[0-9a-f]{64}$'`),
    check('media_duration_ck', sql`${t.durationMs} is null or ${t.durationMs} > 0`),
    check('media_tts_ck', sql`${t.origin} is distinct from 'tts' or (${t.ttsEngine} is not null and ${t.ttsVoice} is not null and ${t.durationMs} is not null)`),
    check('media_render_ck', sql`${t.origin} is distinct from 'render' or (${t.kind} in ('video', 'preview') and ${t.durationMs} is not null)`),
    check('media_animado_ck', sql`${t.origin} is distinct from 'animado' or (${t.kind} = 'video' and ${t.durationMs} is not null)`),
  ],
);

/** P27a: lote de vídeos animados importados juntos: UM pacote no Telegram ("Aprovar todos" / "Ver um a um"). */
export const animadoLotes = pgTable(
  'animado_lotes',
  {
    id: id(),
    status: text('status', { enum: ANIMADO_LOTE_STATUSES }).notNull().default('pending'),
    sentAt: ts('sent_at'),
    sendAttempts: integer('send_attempts').notNull().default(0),
    sendError: text('send_error'),
    createdAt: createdAt(),
  },
  (t) => [check('animado_lotes_status_ck', oneOf(t.status, ANIMADO_LOTE_STATUSES))],
);

export const creatives = pgTable(
  'creatives',
  {
    id: id(),
    productId: uuid('product_id').notNull().references(() => products.id, { onDelete: 'restrict' }),
    kind: text('kind', { enum: CREATIVE_KINDS }).notNull(),
    /** Só no v2, quando o preço difere entre plataformas. */
    platform: text('platform', { enum: PLATFORMS }),
    mediaId: uuid('media_id').references(() => media.id),
    priceSnapshotCents: cents('price_snapshot_cents'),
    /**
     * P27a (animado): pending = esperando aprovação no Telegram → ready (aprovado) | discarded (reprovado).
     * Demais tipos: o ciclo do render.
     */
    status: text('status', { enum: CREATIVE_STATUSES }).notNull().default('pending'),
    /** P27a: modelo do vídeo animado (A/B/C/D), sha256 do MP4 (importar de novo não duplica) e legenda sugerida (já revisada). */
    modelo: text('modelo', { enum: ANIMADO_MODELOS }),
    sha256: text('sha256'),
    legenda: text('legenda'),
    loteId: uuid('lote_id').references(() => animadoLotes.id, { onDelete: 'set null' }),
    decidedAt: ts('decided_at'),
    /** P27e: por que o animado foi descartado depois de pronto (preco_mudou = refazer se o produto seguir aprovado). */
    descarteMotivo: text('descarte_motivo'),
    createdAt: createdAt(),
  },
  (t) => [
    index('creatives_product_idx').on(t.productId),
    uniqueIndex('creatives_sha256_uq').on(t.sha256).where(sql`${t.sha256} is not null`),
    index('creatives_lote_idx').on(t.loteId),
    check('creatives_animado_ck', sql`${t.kind} <> 'animado' or (${t.modelo} is not null and ${t.sha256} is not null and ${t.mediaId} is not null and ${t.legenda} is not null)`),
    check('creatives_modelo_ck', sql`${t.modelo} is null or ${oneOf(t.modelo, ANIMADO_MODELOS)}`),
    check('creatives_kind_ck', oneOf(t.kind, CREATIVE_KINDS)),
    check('creatives_status_ck', oneOf(t.status, CREATIVE_STATUSES)),
    check('creatives_platform_ck', sql`${t.platform} is null or (${t.kind} = 'v2' and ${oneOf(t.platform, PLATFORMS)})`),
  ],
);

/** P27a: produtos de um criativo animado, em ordem. Posição 0 = o principal (o link do WhatsApp). */
export const creativeProducts = pgTable(
  'creative_products',
  {
    creativeId: uuid('creative_id').notNull().references(() => creatives.id, { onDelete: 'cascade' }),
    productId: uuid('product_id').notNull().references(() => products.id, { onDelete: 'restrict' }),
    position: integer('position').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.creativeId, t.productId] }),
    uniqueIndex('creative_products_position_uq').on(t.creativeId, t.position),
    index('creative_products_product_idx').on(t.productId),
    check('creative_products_position_ck', sql`${t.position} >= 0`),
  ],
);

export const renderJobs = pgTable(
  'render_jobs',
  {
    id: id(),
    productId: uuid('product_id').notNull().references(() => products.id, { onDelete: 'restrict' }),
    kind: text('kind', { enum: RENDER_JOB_KINDS }).notNull().default('v2'),
    /** null = um vídeo para todas as plataformas (mesmo preço). */
    platform: text('platform', { enum: PLATFORMS }),
    status: text('status', { enum: RENDER_JOB_STATUSES }).notNull().default('queued'),
    /** Entrada do job (título, preço em centavos, hora do recheck, roteiro, caminho da foto). */
    props: jsonb('props').notNull(),
    attempts: integer('attempts').notNull().default(0),
    error: text('error'),
    mediaId: uuid('media_id').references(() => media.id),
    /** Prévia 720p (< 50 MB) do mesmo render, para o Telegram (P11). */
    previewMediaId: uuid('preview_media_id').references(() => media.id),
    creativeId: uuid('creative_id').references(() => creatives.id),
    renderMs: integer('render_ms'),
    createdAt: createdAt(),
    startedAt: ts('started_at'),
    finishedAt: ts('finished_at'),
  },
  (t) => [
    index('render_jobs_queue_idx').on(t.status, t.createdAt),
    index('render_jobs_product_idx').on(t.productId),
    /** Fila de 1: no máximo um job rodando, no banco todo. */
    uniqueIndex('render_jobs_one_running_uq').on(sql`(true)`).where(sql`${t.status} = 'running'`),
    check('render_jobs_kind_ck', oneOf(t.kind, RENDER_JOB_KINDS)),
    check('render_jobs_status_ck', oneOf(t.status, RENDER_JOB_STATUSES)),
    check('render_jobs_platform_ck', sql`${t.platform} is null or ${oneOf(t.platform, PLATFORMS)}`),
    check('render_jobs_attempts_ck', sql`${t.attempts} >= 0`),
  ],
);

export const captions = pgTable(
  'captions',
  {
    id: id(),
    productId: uuid('product_id').notNull().references(() => products.id, { onDelete: 'restrict' }),
    network: text('network', { enum: NETWORKS }).notNull(),
    text: text('text').notNull(),
    hashtags: text('hashtags').array().notNull().default(sql`'{}'::text[]`),
    hasPubli: boolean('has_publi').notNull().default(false),
    aiLabel: boolean('ai_label').notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [index('captions_product_idx').on(t.productId), check('captions_network_ck', oneOf(t.network, NETWORKS))],
);

export const approvalPackages = pgTable(
  'approval_packages',
  {
    id: id(),
    productId: uuid('product_id').notNull().references(() => products.id, { onDelete: 'restrict' }),
    version: integer('version').notNull(),
    status: text('status', { enum: APPROVAL_STATUSES }).notNull().default('pending'),
    comment: text('comment'),
    decidedAt: ts('decided_at'),
    /** Quem decidiu: 'telegram' ou 'api' (Painel). */
    decidedVia: text('decided_via'),
    /** Pendente que passa daqui vira `expired` (P11). */
    expiresAt: ts('expires_at'),
    /** Prévia 720p (< 50 MB) que vai no Telegram. */
    previewMediaId: uuid('preview_media_id').references(() => media.id),
    /** Preços (centavos) e hora do recheck vistos quando o pacote abriu: preço diferente na hora de aprovar → "reaprove". */
    snapshot: jsonb('snapshot'),
    /** Envio ao Telegram: guardado no banco, repetido com limite; nunca se perde. */
    sentAt: ts('sent_at'),
    sendAttempts: integer('send_attempts').notNull().default(0),
    nextSendAt: ts('next_send_at'),
    sendError: text('send_error'),
    /** Aprovado pela aprovação automática (P12): aparece no resumo diário, com botão para reprovar depois. */
    autoApproved: boolean('auto_approved').notNull().default(false),
    autoNotifiedAt: ts('auto_notified_at'),
    tgChatId: bigint('tg_chat_id', { mode: 'number' }),
    tgVideoMessageId: integer('tg_video_message_id'),
    tgControlMessageId: integer('tg_control_message_id'),
    createdAt: createdAt(),
  },
  (t) => [
    index('approval_packages_pending_idx').on(t.status, t.expiresAt),
    uniqueIndex('approval_packages_product_version_uq').on(t.productId, t.version),
    check('approval_packages_status_ck', oneOf(t.status, APPROVAL_STATUSES)),
    check('approval_packages_version_ck', sql`${t.version} >= 1`),
  ],
);

/** Pedido de novo criativo gerado por "Pedir outro" (P11b). Um por pacote de origem: clique repetido não duplica. Não renderiza nada. */
export const creativeRequests = pgTable(
  'creative_requests',
  {
    id: id(),
    productId: uuid('product_id').notNull().references(() => products.id, { onDelete: 'restrict' }),
    sourcePackageId: uuid('source_package_id').notNull().references(() => approvalPackages.id, { onDelete: 'restrict' }),
    status: text('status', { enum: CREATIVE_REQUEST_STATUSES }).notNull().default('open'),
    /** P13c: tentativas de embalar que falharam (revisão, recheck). No limite vira `failed` e sai 1 aviso. */
    attempts: integer('attempts').notNull().default(0),
    lastError: text('last_error'),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex('creative_requests_source_package_uq').on(t.sourcePackageId),
    index('creative_requests_status_idx').on(t.status, t.createdAt),
    check('creative_requests_status_ck', oneOf(t.status, CREATIVE_REQUEST_STATUSES)),
  ],
);

/** Produtos que os agentes acharam na Shopee (P12). `day` = dia de São Paulo; `item_id` único: o mesmo anúncio não volta. */
export const agentCandidates = pgTable(
  'agent_candidates',
  {
    id: id(),
    day: text('day').notNull(),
    itemId: text('item_id').notNull(),
    shopId: text('shop_id').notNull(),
    title: text('title').notNull(),
    aba: text('aba').notNull(),
    /** P29: `ml` = link do Mercado Livre colado no Telegram (entra já `selected`). */
    platform: text('platform', { enum: PLATFORMS }).notNull().default('shopee'),
    /** P29: link de afiliado ORIGINAL colado pelo Davi (nunca reescrito) e a URL do anúncio a que ele leva. */
    affiliateUrl: text('affiliate_url'),
    sourceUrl: text('source_url'),
    sales: integer('sales'),
    priceCents: integer('price_cents'),
    status: text('status', { enum: AGENT_CANDIDATE_STATUSES }).notNull().default('proposed'),
    skipReason: text('skip_reason'),
    productId: uuid('product_id').references(() => products.id, { onDelete: 'restrict' }),
    /** Abertura sorteada do pool (config/aberturas.json), sem repetir no mesmo dia. */
    opening: text('opening'),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('agent_candidates_item_uq').on(t.itemId),
    index('agent_candidates_day_idx').on(t.day, t.status),
    check('agent_candidates_status_ck', oneOf(t.status, AGENT_CANDIDATE_STATUSES)),
    check('agent_candidates_platform_ck', oneOf(t.platform, PLATFORMS)),
  ],
);

/** Aberturas já usadas (P12): sorteio sem repetir no dia; "Pedir outro" usa abertura diferente da anterior do produto. */
export const agentOpenings = pgTable(
  'agent_openings',
  {
    id: id(),
    day: text('day').notNull(),
    productId: uuid('product_id').notNull().references(() => products.id, { onDelete: 'restrict' }),
    text: text('text').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('agent_openings_day_idx').on(t.day), index('agent_openings_product_idx').on(t.productId)],
);

/** Despertares dos agentes do Paperclip (P12): no máximo N por dia por agente; reserva cota do Gemini. */
export const agentWakes = pgTable(
  'agent_wakes',
  {
    id: id(),
    day: text('day').notNull(),
    agent: text('agent').notNull(),
    model: text('model').notNull(),
    /** Requisições reservadas (estimativa) e, ao encerrar, as que o agente de fato fez. */
    requests: integer('requests').notNull(),
    createdAt: createdAt(),
  },
  (t) => [index('agent_wakes_day_idx').on(t.day, t.agent)],
);

export const approvalItems = pgTable(
  'approval_items',
  {
    id: id(),
    packageId: uuid('package_id').notNull().references(() => approvalPackages.id, { onDelete: 'cascade' }),
    creativeId: uuid('creative_id').references(() => creatives.id),
    captionId: uuid('caption_id').references(() => captions.id),
    listingId: uuid('listing_id').references(() => listings.id),
    status: text('status', { enum: APPROVAL_STATUSES }).notNull().default('pending'),
    comment: text('comment'),
  },
  (t) => [
    index('approval_items_package_idx').on(t.packageId),
    check('approval_items_status_ck', oneOf(t.status, APPROVAL_STATUSES)),
  ],
);

export const scheduleItems = pgTable(
  'schedule_items',
  {
    id: id(),
    packageId: uuid('package_id').notNull().references(() => approvalPackages.id, { onDelete: 'restrict' }),
    /** P13: produto do pacote (repetição em 7 dias, vendedor e categoria sem join). null só em itens antigos. */
    productId: uuid('product_id').references(() => products.id, { onDelete: 'restrict' }),
    network: text('network', { enum: NETWORKS }).notNull(),
    /** P13: canal da agenda. null só em itens antigos. */
    channel: text('channel', { enum: CHANNELS }),
    platform: text('platform', { enum: PLATFORMS }),
    /**
     * P27a: vídeo animado deste item (null = o vídeo V2 / foto do pacote). Com ele, `packageId` e `productId` são do
     * produto principal (o pacote aprovado e vigente na hora de entrar na fila).
     */
    creativeId: uuid('creative_id').references(() => creatives.id, { onDelete: 'restrict' }),
    /** Horário do item. Em `queued`: a hora em que entrou na fila (o horário de verdade sai ao preencher). */
    scheduledAt: ts('scheduled_at').notNull(),
    /** P13: dia da agenda em America/Bahia (YYYY-MM-DD). null enquanto `queued`. */
    day: text('day'),
    mode: text('mode', { enum: SCHEDULE_MODES }).notNull(),
    status: text('status', { enum: SCHEDULE_STATUSES }).notNull().default('scheduled'),
    /** P13: motivo de skipped/changed/cancelled (sem_horario, recheck_falhou, preco_mudou…). */
    reason: text('reason'),
    error: text('error'),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    index('schedule_items_due_idx').on(t.status, t.scheduledAt),
    index('schedule_items_product_channel_idx').on(t.productId, t.channel, t.scheduledAt),
    index('schedule_items_day_idx').on(t.day, t.channel),
    /** Um item por canal por pacote: aprovar de novo (clique duplo, automático + manual) não duplica. */
    uniqueIndex('schedule_items_package_channel_uq').on(t.packageId, t.channel).where(sql`${t.channel} is not null and ${t.creativeId} is null`),
    /** P27a: o mesmo vídeo animado não repete no mesmo canal (pulado/cancelado pode voltar à fila depois). */
    uniqueIndex('schedule_items_creative_channel_uq')
      .on(t.creativeId, t.channel)
      .where(sql`${t.creativeId} is not null and ${t.status} in ('queued', 'scheduled', 'paused', 'publishing', 'published')`),
    /** Um horário ocupado por canal: duas aprovações ao mesmo tempo não pegam o mesmo horário. */
    uniqueIndex('schedule_items_channel_slot_uq').on(t.channel, t.scheduledAt).where(sql`${t.channel} is not null and ${t.status} in ('scheduled', 'publishing', 'published')`),
    check('schedule_items_network_ck', oneOf(t.network, NETWORKS)),
    check('schedule_items_channel_ck', sql`${t.channel} is null or ${oneOf(t.channel, CHANNELS)}`),
    check('schedule_items_platform_ck', sql`${t.platform} is null or ${oneOf(t.platform, PLATFORMS)}`),
    check('schedule_items_mode_ck', oneOf(t.mode, SCHEDULE_MODES)),
    check('schedule_items_status_ck', oneOf(t.status, SCHEDULE_STATUSES)),
  ],
);

export const publications = pgTable(
  'publications',
  {
    id: id(),
    scheduleItemId: uuid('schedule_item_id').notNull().references(() => scheduleItems.id, { onDelete: 'restrict' }),
    network: text('network', { enum: NETWORKS }).notNull(),
    /** P13: canal e se foi só dry-run (nada saiu para rede social nenhuma). */
    channel: text('channel', { enum: CHANNELS }),
    dryRun: boolean('dry_run').notNull().default(false),
    /** P13: o que foi (ou seria) publicado: texto, mídia e link. */
    payload: jsonb('payload'),
    externalId: text('external_id'),
    publishedAt: ts('published_at').notNull().defaultNow(),
    /** P24: post manual (TikTok assistido): enviado ao Telegram → postado (botão "Postei") ou pulado. null = automático. */
    manualStatus: text('manual_status', { enum: MANUAL_STATUSES }),
    manualAt: ts('manual_at'),
  },
  (t) => [
    uniqueIndex('publications_schedule_item_uq').on(t.scheduleItemId),
    check('publications_manual_status_ck', sql`${t.manualStatus} is null or ${oneOf(t.manualStatus, MANUAL_STATUSES)}`),
    check('publications_network_ck', oneOf(t.network, NETWORKS)),
    check('publications_channel_ck', sql`${t.channel} is null or ${oneOf(t.channel, CHANNELS)}`),
  ],
);

export const clicks = pgTable(
  'clicks',
  {
    id: id(),
    listingId: uuid('listing_id').notNull().references(() => listings.id, { onDelete: 'restrict' }),
    clickedAt: ts('clicked_at').notNull(),
    /** Id do clique no D1, para importar sem duplicar. */
    externalId: text('external_id'),
  },
  (t) => [index('clicks_listing_idx').on(t.listingId, t.clickedAt), uniqueIndex('clicks_external_uq').on(t.externalId)],
);

/** P20: tipo de publicação medida e de onde veio a métrica. */
export const METRIC_KINDS = ['reel', 'story', 'carrossel', 'short'] as const;
export const METRIC_SOURCES = ['instagram', 'youtube', 'tiktok'] as const;
/** P20: `perdida` = a janela passou sem coleta (story depois de 24 h): nenhuma chamada foi feita. */
export const METRIC_STATUSES = ['ok', 'perdida', 'erro'] as const;

export const metrics = pgTable(
  'metrics',
  {
    id: id(),
    publicationId: uuid('publication_id').notNull().references(() => publications.id, { onDelete: 'cascade' }),
    collectedAt: ts('collected_at').notNull().defaultNow(),
    views: bigint('views', { mode: 'number' }),
    likes: bigint('likes', { mode: 'number' }),
    comments: bigint('comments', { mode: 'number' }),
    raw: jsonb('raw'),
    /** P20 */
    kind: text('kind', { enum: METRIC_KINDS }),
    source: text('source', { enum: METRIC_SOURCES }).notNull().default('instagram'),
    status: text('status', { enum: METRIC_STATUSES }).notNull().default('ok'),
    /** Horas depois de publicar da coleta planejada que esta linha cobre (config/metricas.json). */
    slotH: real('slot_h'),
    /** Métrica → valor (null = a API não deu: poucos espectadores, dado inexistente). */
    values: jsonb('values'),
  },
  (t) => [
    index('metrics_publication_idx').on(t.publicationId, t.collectedAt),
    check('metrics_kind_ck', sql`${t.kind} is null or ${oneOf(t.kind, METRIC_KINDS)}`),
    check('metrics_source_ck', oneOf(t.source, METRIC_SOURCES)),
    check('metrics_status_ck', oneOf(t.status, METRIC_STATUSES)),
  ],
);

/** P20: insights da conta por dia (America/Bahia). Uma linha por rede e dia. */
export const accountMetrics = pgTable(
  'account_metrics',
  {
    id: id(),
    source: text('source', { enum: METRIC_SOURCES }).notNull(),
    day: date('day', { mode: 'string' }).notNull(),
    values: jsonb('values').notNull(),
    raw: jsonb('raw'),
    collectedAt: ts('collected_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('account_metrics_source_day_uq').on(t.source, t.day), check('account_metrics_source_ck', oneOf(t.source, METRIC_SOURCES))],
);

/** P20: status de uma conversão no relatório da plataforma (o pedido, não a receita). */
export const CONVERSION_STATUSES = ['pending', 'confirmed', 'cancelled'] as const;

/**
 * P20: conversões do relatório da Shopee (conversionReport), coletadas por dia. A receita do teto sai daqui:
 * `confirmed` vira revenue_entries `confirmed` (comissão líquida); queda depois de confirmada vira `reversed` (estorno).
 */
export const conversions = pgTable(
  'conversions',
  {
    id: id(),
    platform: text('platform', { enum: PLATFORMS }).notNull(),
    externalId: text('external_id').notNull(),
    status: text('status', { enum: CONVERSION_STATUSES }).notNull(),
    purchasedAt: ts('purchased_at').notNull(),
    completedAt: ts('completed_at'),
    /** Comissão líquida (netCommission) agora, em centavos. */
    netCents: cents('net_cents').notNull(),
    /** Quanto já foi lançado como receita confirmada e quanto já foi estornado. */
    confirmedCents: cents('confirmed_cents').notNull().default(0),
    reversedCents: cents('reversed_cents').notNull().default(0),
    utmContent: text('utm_content'),
    itemIds: text('item_ids').array().notNull().default(sql`'{}'::text[]`),
    /** Atribuição: a publicação do subId; senão o listing do itemId (veio pela vitrine); senão nenhuma. */
    publicationId: uuid('publication_id').references(() => publications.id, { onDelete: 'set null' }),
    listingId: uuid('listing_id').references(() => listings.id, { onDelete: 'set null' }),
    raw: jsonb('raw'),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('conversions_external_uq').on(t.platform, t.externalId),
    index('conversions_purchased_idx').on(t.purchasedAt),
    index('conversions_publication_idx').on(t.publicationId),
    check('conversions_platform_ck', oneOf(t.platform, PLATFORMS)),
    check('conversions_status_ck', oneOf(t.status, CONVERSION_STATUSES)),
    check('conversions_cents_ck', sql`${t.netCents} >= 0 and ${t.confirmedCents} >= 0 and ${t.reversedCents} >= 0`),
  ],
);

/** P20 (o `alert()` da P18 ainda não existe): um aviso por chave. A chave já enviada não manda de novo. */
export const alerts = pgTable('alerts', {
  dedupeKey: text('dedupe_key').primaryKey(),
  kind: text('kind').notNull(),
  message: text('message').notNull(),
  sentAt: ts('sent_at').notNull().defaultNow(),
});

export const budgetMonths = pgTable(
  'budget_months',
  {
    /** Primeiro dia do mês (America/Bahia). */
    month: date('month', { mode: 'string' }).primaryKey(),
    capCents: cents('cap_cents').notNull().default(0),
  },
  (t) => [
    check('budget_months_first_day_ck', sql`extract(day from ${t.month}) = 1`),
    check('budget_months_cap_ck', sql`${t.capCents} >= 0`),
  ],
);

export const revenueEntries = pgTable(
  'revenue_entries',
  {
    id: id(),
    platform: text('platform', { enum: PLATFORMS }).notNull(),
    month: date('month', { mode: 'string' }).notNull().references(() => budgetMonths.month),
    amountCents: cents('amount_cents').notNull(),
    status: text('status', { enum: REVENUE_STATUSES }).notNull(),
    source: text('source', { enum: REVENUE_SOURCES }).notNull(),
    externalId: text('external_id'),
    createdAt: createdAt(),
  },
  (t) => [
    index('revenue_entries_month_idx').on(t.month),
    uniqueIndex('revenue_entries_external_uq').on(t.platform, t.externalId),
    check('revenue_entries_platform_ck', oneOf(t.platform, PLATFORMS)),
    check('revenue_entries_status_ck', oneOf(t.status, REVENUE_STATUSES)),
    check('revenue_entries_source_ck', oneOf(t.source, REVENUE_SOURCES)),
    check('revenue_entries_amount_ck', sql`${t.amountCents} >= 0`),
  ],
);

export const spendLedger = pgTable(
  'spend_ledger',
  {
    id: id(),
    month: date('month', { mode: 'string' }).notNull().references(() => budgetMonths.month),
    provider: text('provider').notNull(),
    feature: text('feature', { enum: SPEND_FEATURES }).notNull(),
    amountCents: cents('amount_cents').notNull(),
    /** Referência livre do gasto (job, pedido). */
    ref: text('ref'),
    createdAt: createdAt(),
  },
  (t) => [
    index('spend_ledger_month_idx').on(t.month),
    check('spend_ledger_amount_ck', sql`${t.amountCents} >= 0`),
    check('spend_ledger_feature_ck', oneOf(t.feature, SPEND_FEATURES)),
  ],
);

export const featureFlags = pgTable(
  'feature_flags',
  {
    key: text('key', { enum: FLAG_KEYS }).primaryKey(),
    enabled: boolean('enabled').notNull().default(false),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [check('feature_flags_key_ck', oneOf(t.key, FLAG_KEYS))],
);

/** Contador de requisições de LLM por dia do Pacífico e modelo que consome a cota (P05). */
export const llmUsage = pgTable(
  'llm_usage',
  {
    /** Dia em America/Los_Angeles (a cota do Gemini zera à meia-noite de lá). */
    day: date('day', { mode: 'string' }).notNull(),
    quotaModel: text('quota_model').notNull(),
    used: integer('used').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.day, t.quotaModel] }), check('llm_usage_used_ck', sql`${t.used} >= 0`)],
);

/** Auditoria de cada tentativa (autorizada pelo Core ou registrada depois, inclusive 503). */
export const llmRequests = pgTable(
  'llm_requests',
  {
    id: id(),
    day: date('day', { mode: 'string' }).notNull(),
    agent: text('agent').notNull(),
    requestedModel: text('requested_model').notNull(),
    quotaModel: text('quota_model').notNull(),
    count: integer('count').notNull(),
    kind: text('kind', { enum: ['authorized', 'recorded'] }).notNull(),
    httpStatus: integer('http_status'),
    createdAt: createdAt(),
  },
  (t) => [
    index('llm_requests_day_idx').on(t.day, t.quotaModel),
    check('llm_requests_count_ck', sql`${t.count} >= 1`),
    check('llm_requests_kind_ck', sql`${t.kind} in ('authorized', 'recorded')`),
  ],
);

export const conversations = pgTable(
  'conversations',
  {
    id: id(),
    network: text('network', { enum: NETWORKS }).notNull(),
    externalUser: text('external_user').notNull(),
    inbound: text('inbound').notNull(),
    outbound: text('outbound'),
    intent: text('intent'),
    linksSent: text('links_sent').array().notNull().default(sql`'{}'::text[]`),
    productId: uuid('product_id').references(() => products.id),
    createdAt: createdAt(),
  },
  (t) => [
    index('conversations_user_idx').on(t.network, t.externalUser, t.createdAt),
    check('conversations_network_ck', oneOf(t.network, NETWORKS)),
  ],
);

/** Chave de API por esteira, presa a UMA plataforma. Só o sha256 da chave fica no banco. */
export const esteiraKeys = pgTable(
  'esteira_keys',
  {
    id: id(),
    platform: text('platform', { enum: PLATFORMS }).notNull(),
    name: text('name').notNull(),
    keyHash: text('key_hash').notNull(),
    createdAt: createdAt(),
    revokedAt: ts('revoked_at'),
  },
  (t) => [
    uniqueIndex('esteira_keys_hash_uq').on(t.keyHash),
    check('esteira_keys_platform_ck', oneOf(t.platform, PLATFORMS)),
    check('esteira_keys_hash_ck', sql`${t.keyHash} ~ '^[0-9a-f]{64}$'`),
  ],
);

/**
 * P14: cada tentativa de envio real ao WhatsApp (Evolution). As travas da conta (30 min entre mensagens, 6 por dia)
 * contam daqui, inclusive o envio de teste, que não passa pela agenda.
 */
export const whatsappEnvios = pgTable(
  'whatsapp_envios',
  {
    id: id(),
    at: ts('at').notNull(),
    /** JID do grupo (sempre `...@g.us`). */
    groupJid: text('group_jid').notNull(),
    /** `teste` (WHATSAPP_GRUPO_TESTE_ID) ou `real` (WHATSAPP_GRUPO_ID). */
    alvo: text('alvo', { enum: ['teste', 'real'] }).notNull(),
    scheduleItemId: uuid('schedule_item_id').references(() => scheduleItems.id, { onDelete: 'restrict' }),
    ok: boolean('ok').notNull(),
    externalId: text('external_id'),
    error: text('error'),
  },
  (t) => [index('whatsapp_envios_at_idx').on(t.at), check('whatsapp_envios_alvo_ck', oneOf(t.alvo, ['teste', 'real']))],
);

/**
 * P29: pedido de link de afiliado do ML. O ml-linker tenta no Gerador de link do portal; qualquer falha (sessão,
 * CAPTCHA, layout, tempo) vira `manual_pending` e o link é feito à mão (`fuco ml link`), dentro do pacote de
 * aprovação. O listing do ML só nasce com o link na mão: `listings.affiliate_url` é obrigatório e validado.
 */
export const ML_LINK_STATUSES = ['pending', 'generated', 'manual_pending', 'manual', 'cancelled'] as const;
export const ML_LINK_FALHAS = ['session_expired', 'captcha', 'layout_changed', 'timeout'] as const;
export const mlLinks = pgTable(
  'ml_links',
  {
    id: id(),
    productId: uuid('product_id').notNull().references(() => products.id, { onDelete: 'restrict' }),
    sourceUrl: text('source_url').notNull(),
    status: text('status', { enum: ML_LINK_STATUSES }).notNull().default('pending'),
    reason: text('reason', { enum: ML_LINK_FALHAS }),
    listingId: uuid('listing_id').references(() => listings.id, { onDelete: 'set null' }),
    attempts: integer('attempts').notNull().default(0),
    createdAt: createdAt(),
    updatedAt: ts('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('ml_links_product_open_uq').on(t.productId).where(sql`${t.status} in ('pending', 'manual_pending')`),
    index('ml_links_status_idx').on(t.status, t.createdAt),
    check('ml_links_status_ck', oneOf(t.status, ML_LINK_STATUSES)),
    check('ml_links_reason_ck', sql`${t.reason} is null or ${oneOf(t.reason, ML_LINK_FALHAS)}`),
    check('ml_links_source_https_ck', sql`${t.sourceUrl} like 'https://%'`),
  ],
);
