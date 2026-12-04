// Agendador de publicações (Task P13).
//
// Planejar (ao aprovar um pacote, manual ou automático): um item por canal LIGADO (flag canal_<nome>). O mesmo
// produto não repete no mesmo canal em N dias (→ `skipped`); senão o item entra na FILA do canal (`queued`).
// Preencher (ao planejar e a cada despacho, P14): cada canal ocupa os horários livres do dia da agenda com os itens
// da fila, do mais antigo para o mais novo (FIFO). Regras por dia: teto diário do canal; teto compartilhado
// (Instagram); no máximo N produtos do mesmo vendedor por canal por dia (esse fica na fila e o próximo passa);
// variedade de categoria (evita a mesma categoria em horários vizinhos). Um item só pega horário antes de completar
// `filaDias` na fila; depois disso vira `skipped` (`expirado`). Idempotente: um item por (pacote, canal).
//
// Despachar (relógio do Core): itens vencidos → pacote ainda aprovado e na versão atual → no prazo e fora do
// silêncio → preço conferido há ≤ 60 min (senão recheck na API) → preço igual ao do pacote aprovado → publicador
// do canal. Preço mudou → `changed` (o pacote todo), pedido de novo criativo e 1 aviso "preço mudou, reaprove".
// Nesta task todo publicador é dry-run: grava o que seria publicado e não chama rede social nenhuma.
import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lte, ne, or, sql } from 'drizzle-orm';
import { MODELOS_PALPITE } from '@fuco/shared';
import type { Db } from '../db/client.js';
import { agentCandidates, alerts, approvalPackages, captions, CHANNELS, creativeProducts, creativeRequests, creatives, listings, media, products, publications, renderJobs, scheduleItems } from '../db/schema.js';
import { pacoteVigente, produtosDoAnimado } from '../animados/service.js';
import { RuleError } from '../errors.js';
import { getFlags, setFlag } from '../services/flags.js';
import { CanalIndisponivel, EnvioRecusado } from '../channels/erros.js';
import { brl, textoAnimado, textoComConferido, textoWhatsapp, type CanalAnimado } from '../channels/texto.js';
import { textoReels } from '../channels/instagram.js';
import { textoShorts } from '../channels/youtube.js';
import { hashtagsDe, loadTiktokManualConfig, textoTiktok, type TiktokManualConfig } from '../channels/tiktok-manual.js';
import { slugFor } from '../vitrine/sql.js';
import { bahiaDay } from '../time.js';
import { bahiaHHMM, bahiaInstante, capacidadeDiaria, capacidadeDoCanal, diaDaAgenda, emSilencio, slotsDoDia, type AgendaConfig, type Channel } from './config.js';

export type ItemRow = typeof scheduleItems.$inferSelect;
type PackageRow = typeof approvalPackages.$inferSelect;

/** O que sai (ou sairia) numa publicação. */
export interface PublishPayload {
  canal: Channel;
  rede: string;
  /** null = envio de teste, fora da agenda (P14). */
  scheduleItemId: string | null;
  productId: string;
  vitrine: number;
  produto: string;
  texto: string;
  /** P24: título (Shorts). */
  titulo?: string | undefined;
  /** P24: `duracaoMs` do vídeo (Shorts: até 60 s). */
  midia: { tipo: 'photo' | 'video'; caminho: string; duracaoMs?: number | undefined };
  link: string;
  precoCents: number;
  /** P14: preço DE (só quando existe e é maior que o POR). */
  deCents: number | null;
  /** P14: hora do último recheck (vai no texto: "Conferido hoje às HH:MM"). */
  conferidoEm: string;
  /** P24: id da publicação que vai ser gravada (TikTok assistido: botões "Postei" / "Pular"). */
  publicationId?: string | undefined;
  /** P24: categoria do produto (hashtags do TikTok assistido). */
  categoria?: string | undefined;
  /** P27a: vídeo animado: o criativo e o preço de cada produto (o principal é o 1º e o do link). */
  animado?: { creativeId: string; modelo: string | null; produtos: { productId: string; vitrine: number; precoCents: number }[] } | undefined;
}

/** Interface única por canal. P14/P15 trocam o dry-run pelo publicador real. */
export interface Publisher {
  readonly dryRun: boolean;
  /** `manual`: o post é feito por mim (TikTok assistido); a publicação nasce `manual_status = enviado`. */
  publish(p: PublishPayload): Promise<{ externalId: string | null; manual?: boolean }>;
}

/** Não chama rede nenhuma: o despachante grava o payload em `publications` com `dry_run = true`. */
export function dryRunPublisher(log?: (p: PublishPayload) => void): Publisher {
  return {
    dryRun: true,
    async publish(p) {
      log?.(p);
      return { externalId: null };
    },
  };
}

export interface AgendaDeps {
  db: Db;
  cfg: AgendaConfig;
  now: () => Date;
  /** Nova conferência do preço na API (atualiza o listing e a hora). Falha → item `skipped`. */
  recheck: (productId: string) => Promise<void>;
  publishers: Record<Channel, Publisher>;
  /**
   * P15b: enfileira o render do Story de oferta de um item (preço conferido há ≤ 60 min). Sem ele (sem mídia
   * configurada), o canal de stories só roda em dry-run.
   */
  enqueueStory?: ((productId: string, scheduleItemId: string | null) => Promise<{ id: string }>) | undefined;
  /** P15b: o story é renderizado até isto antes do horário (config/stories.json). */
  storyRenderAntecedenciaMin?: number | undefined;
  /** Aviso no Telegram ("preço mudou, reaprove", "canal pausado"), com botões opcionais. */
  notify?: ((text: string, buttons?: { text: string; data: string }[][]) => Promise<void>) | undefined;
  /**
   * P20: link de afiliado próprio da publicação (subId = id da publicação), para a atribuição no relatório de
   * conversões. Só no WhatsApp (o único canal com link clicável no post: Reel diz "link na bio" e story não tem
   * figurinha de link pela API). Falha → sai com o link do listing.
   */
  linkDaPublicacao?: ((sourceUrl: string, publicationId: string) => Promise<string>) | undefined;
  /** P24: URL pública da vitrine (VITRINE_URL). O Short leva o link da página do produto nela. */
  vitrineUrl?: string | undefined;
  /** P24: hashtags do TikTok assistido (config/tiktok-manual.json). */
  tiktokManual?: TiktokManualConfig | undefined;
  log: (o: Record<string, unknown>) => void;
}

export interface AgendaItemView {
  id: string;
  canal: Channel | null;
  hora: string;
  status: ItemRow['status'];
  motivo: string | null;
  produto: string;
  vitrine: number;
  categoria: string;
  pacote: string;
  versao: number;
}

export interface DespachoResult {
  published: number;
  skipped: number;
  changed: number;
  cancelled: number;
  failed: number;
}

const ATIVOS = ['scheduled', 'publishing', 'published'] as const;
/** Ainda não saiu: fila, horário marcado ou canal pausado. */
const PENDENTES = ['queued', 'scheduled', 'paused'] as const;
const DIA_MS = 86_400_000;
const isUnique = (e: unknown): boolean => {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === '23505' || err?.cause?.code === '23505';
};
export { brl };
const CANAL_NOME: Record<Channel, string> = { whatsapp: 'WhatsApp', instagram_reels: 'Reels', instagram_stories: 'Stories', tiktok: 'TikTok', youtube_shorts: 'Shorts', tiktok_manual: 'TikTok (manual)' };

export function createAgendaService(deps: AgendaDeps) {
  const { db, cfg } = deps;

  async function vendedorDe(productIds: string[]): Promise<Map<string, string>> {
    if (productIds.length === 0) return new Map();
    const rows = await db.select({ p: agentCandidates.productId, s: agentCandidates.shopId }).from(agentCandidates).where(inArray(agentCandidates.productId, productIds));
    return new Map(rows.map((r) => [r.p!, r.s]));
  }

  async function ultimaVersao(productId: string): Promise<number> {
    const [r] = await db.select({ v: sql<number>`coalesce(max(${approvalPackages.version}), 0)::int` }).from(approvalPackages).where(eq(approvalPackages.productId, productId));
    return r!.v;
  }

  const repetido = async (c: Channel, productId: string, day: string): Promise<boolean> => {
    const janela = new Date(bahiaInstante(day, '00:00').getTime() - cfg.repeticaoDias * DIA_MS);
    const [rep] = await db
      .select({ id: scheduleItems.id })
      .from(scheduleItems)
      .where(and(eq(scheduleItems.productId, productId), eq(scheduleItems.channel, c), isNull(scheduleItems.creativeId), inArray(scheduleItems.status, [...ATIVOS]), gt(scheduleItems.scheduledAt, janela)))
      .limit(1);
    return rep !== undefined;
  };

  /** Ocupação do dia no canal: horário → categoria, lojas, e se o dia já bateu um teto. */
  async function ocupacao(c: Channel, day: string) {
    const doDia = await db
      .select({ at: scheduleItems.scheduledAt, productId: scheduleItems.productId, category: products.category, creativeId: scheduleItems.creativeId })
      .from(scheduleItems)
      .innerJoin(products, eq(products.id, scheduleItems.productId))
      .where(and(eq(scheduleItems.channel, c), eq(scheduleItems.day, day), inArray(scheduleItems.status, [...ATIVOS])));
    let cheio = doDia.length >= cfg.canais[c].tetoDiario;
    for (const t of cfg.tetosCompartilhados.filter((x) => x.canais.includes(c))) {
      const [n] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(scheduleItems)
        .where(and(inArray(scheduleItems.channel, t.canais), eq(scheduleItems.day, day), inArray(scheduleItems.status, [...ATIVOS])));
      if (n!.n >= t.tetoDiario) cheio = true;
    }
    const lojas = await vendedorDe(doDia.map((d) => d.productId!).filter(Boolean));
    const porLoja = new Map<string, number>();
    for (const d of doDia) {
      const l = lojas.get(d.productId!);
      if (l !== undefined) porLoja.set(l, (porLoja.get(l) ?? 0) + 1);
    }
    const animados = doDia.filter((d) => d.creativeId !== null).length;
    return { cheio, catPorHora: new Map(doDia.map((d) => [d.at.getTime(), d.category])), porLoja, animados, v2: doDia.length - animados };
  }

  /** Melhor horário livre do dia para a categoria, antes de `limite` (variedade: menos vizinhos iguais; empate → mais cedo). */
  function horario(c: Channel, day: string, category: string, catPorHora: Map<number, string>, now: Date, limite: Date, conflitos: Set<number>): Date | null {
    const todos = slotsDoDia(cfg, c, day);
    const livres = todos
      .map((at, i) => ({ at, i }))
      .filter(({ at }) => at > now && at < limite && !emSilencio(cfg, c, at) && !catPorHora.has(at.getTime()) && !conflitos.has(at.getTime()));
    if (livres.length === 0) return null;
    const iguais = (i: number) => [todos[i - 1], todos[i + 1]].filter((v) => v !== undefined && catPorHora.get(v.getTime()) === category).length;
    return livres.reduce((a, b) => (iguais(b.i) < iguais(a.i) ? b : a)).at;
  }

  /**
   * Fila do canal (P14): expira o que passou de `filaDias`; depois ocupa os horários livres do dia da agenda com os
   * itens da fila, do mais antigo para o mais novo. Devolve quantos ganharam horário.
   */
  async function preencherCanal(c: Channel): Promise<number> {
    const now = deps.now();
    const prazo = cfg.filaDias * DIA_MS;
    await db
      .update(scheduleItems)
      .set({ status: 'skipped', reason: 'expirado', updatedAt: now })
      .where(and(eq(scheduleItems.channel, c), eq(scheduleItems.status, 'queued'), lte(scheduleItems.scheduledAt, new Date(now.getTime() - prazo))));
    const fila = await db
      .select({ i: scheduleItems, category: products.category })
      .from(scheduleItems)
      .innerJoin(products, eq(products.id, scheduleItems.productId))
      .where(and(eq(scheduleItems.channel, c), eq(scheduleItems.status, 'queued')))
      .orderBy(asc(scheduleItems.scheduledAt), asc(scheduleItems.createdAt), asc(scheduleItems.id));
    if (fila.length === 0) return 0;
    const day = diaDaAgenda(cfg, c, now);
    const lojas = await vendedorDe(fila.map((f) => f.i.productId!).filter(Boolean));
    // P27a: mix do dia. Enquanto houver dos dois tipos na fila, cada um fica na sua cota (animados: porDia).
    const cotaAnim = cfg.animados.canais.includes(c) ? Math.min(cfg.animados.porDia[c] ?? 0, capacidadeDoCanal(cfg, c)) : 0;
    const naFila = { animado: fila.filter((f) => f.i.creativeId !== null).length, v2: fila.filter((f) => f.i.creativeId === null).length };
    let n = 0;
    for (const { i, category } of fila) {
      const animado = i.creativeId !== null;
      const tipo = animado ? 'animado' : 'v2';
      if (!animado && (await repetido(c, i.productId!, day))) {
        await db.update(scheduleItems).set({ status: 'skipped', reason: `repeticao_${cfg.repeticaoDias}d`, updatedAt: now }).where(and(eq(scheduleItems.id, i.id), eq(scheduleItems.status, 'queued')));
        naFila[tipo]--;
        continue;
      }
      const conflitos = new Set<number>();
      for (let tentativa = 0; tentativa < 5; tentativa++) {
        const oc = await ocupacao(c, day);
        if (oc.cheio) return n;
        const loja = lojas.get(i.productId!);
        if (loja !== undefined && (oc.porLoja.get(loja) ?? 0) >= cfg.maxPorVendedorPorCanalPorDia) break; // fica na fila; o próximo passa
        if (cotaAnim > 0) {
          const outroNaFila = naFila[animado ? 'v2' : 'animado'] > 0;
          const usados = animado ? oc.animados : oc.v2;
          const cota = animado ? cotaAnim : capacidadeDoCanal(cfg, c) - cotaAnim;
          if (usados >= cota && outroNaFila) break; // fica na fila: o horário é do outro tipo
        }
        const at = horario(c, day, category, oc.catPorHora, now, new Date(i.scheduledAt.getTime() + prazo), conflitos);
        if (!at) break;
        try {
          const r = await db
            .update(scheduleItems)
            .set({ status: 'scheduled', scheduledAt: at, day, updatedAt: now })
            .where(and(eq(scheduleItems.id, i.id), eq(scheduleItems.status, 'queued')))
            .returning({ id: scheduleItems.id });
          if (r.length > 0) {
            n++;
            naFila[tipo]--;
            deps.log({ type: 'agenda.planejado', packageId: i.packageId, ...(animado ? { creativeId: i.creativeId } : {}), canal: c, status: 'scheduled', at: at.toISOString() });
          }
          break;
        } catch (err) {
          if (!isUnique(err)) throw err;
          conflitos.add(at.getTime()); // outro despacho pegou o mesmo horário
        }
      }
    }
    return n;
  }

  /** Preenche a fila de todos os canais ligados. */
  async function preencher(): Promise<number> {
    const flags = await getFlags(db);
    let n = 0;
    for (const c of CHANNELS) if (flags[`canal_${c}`]) n += await preencherCanal(c);
    return n;
  }

  /** Gera os itens do pacote aprovado (um por canal ligado). Idempotente. Devolve os itens do pacote. */
  async function planejar(packageId: string): Promise<ItemRow[]> {
    const [pkg] = await db.select().from(approvalPackages).where(eq(approvalPackages.id, packageId));
    if (!pkg) throw new RuleError(404, 'package_not_found');
    if (pkg.status !== 'approved' || pkg.version < (await ultimaVersao(pkg.productId))) return [];
    const flags = await getFlags(db);
    const ligados = CHANNELS.filter((c) => flags[`canal_${c}`]);
    if (ligados.length === 0) return [];
    const [listing] = await db.select({ platform: listings.platform }).from(listings).where(eq(listings.productId, pkg.productId)).orderBy(asc(listings.platform));
    const now = deps.now();

    // Versão nova aprovada: o que a versão velha ainda não publicou sai da agenda.
    await db
      .update(scheduleItems)
      .set({ status: 'cancelled', reason: 'nova_versao', updatedAt: now })
      .where(and(eq(scheduleItems.productId, pkg.productId), ne(scheduleItems.packageId, pkg.id), inArray(scheduleItems.status, [...PENDENTES])));

    await devolverPosicoes(pkg, ligados);
    for (const c of ligados) {
      const st = await naFila(pkg, c, listing?.platform ?? null, now);
      if (st === 'queued') await preencherCanal(c);
    }
    return db.select().from(scheduleItems).where(eq(scheduleItems.packageId, pkg.id)).orderBy(asc(scheduleItems.scheduledAt));
  }

  /**
   * P27e: versão nova aprovada depois de "preço mudou": os itens barrados (`changed`/preco_mudou) do produto voltam à
   * fila NO MESMO LUGAR (mesmo item, mesma hora de entrada; o que já tinha horário volta na frente da fila), agora no
   * pacote novo. Animado sem preço na tela também volta (o recheck confere o preço de novo na hora de publicar).
   */
  async function devolverPosicoes(pkg: PackageRow, ligados: Channel[]): Promise<number> {
    const now = deps.now();
    const doAnimado = db.select({ id: creativeProducts.creativeId }).from(creativeProducts).where(eq(creativeProducts.productId, pkg.productId));
    const velhos = await db
      .select({ i: scheduleItems, modelo: creatives.modelo, crStatus: creatives.status })
      .from(scheduleItems)
      .leftJoin(creatives, eq(creatives.id, scheduleItems.creativeId))
      .where(
        and(
          eq(scheduleItems.status, 'changed'),
          eq(scheduleItems.reason, 'preco_mudou'),
          inArray(scheduleItems.channel, ligados),
          or(and(isNull(scheduleItems.creativeId), eq(scheduleItems.productId, pkg.productId), ne(scheduleItems.packageId, pkg.id)), inArray(scheduleItems.creativeId, doAnimado)),
        ),
      )
      .orderBy(asc(scheduleItems.scheduledAt));
    let n = 0;
    for (const { i, modelo, crStatus } of velhos) {
      if (i.creativeId !== null && (crStatus !== 'ready' || (modelo !== null && cfg.animados.precoNaTela.includes(modelo)))) continue;
      // só volta com um pacote aprovado DEPOIS do preço mudar (o vigente de antes ainda tem o preço velho)
      if (!pkg.decidedAt || pkg.decidedAt.getTime() < i.updatedAt.getTime()) continue;
      try {
        const r = await db
          .update(scheduleItems)
          .set({ status: 'queued', reason: null, day: null, updatedAt: now, ...(i.productId === pkg.productId ? { packageId: pkg.id } : {}) })
          .where(and(eq(scheduleItems.id, i.id), eq(scheduleItems.status, 'changed')))
          .returning({ id: scheduleItems.id });
        if (r.length === 0) continue;
        n++;
        deps.log({ type: 'agenda.devolvido', itemId: i.id, packageId: pkg.id, canal: i.channel, entrada: i.scheduledAt.toISOString() });
      } catch (e) {
        if (!isUnique(e)) throw e; // já há item do pacote novo no canal: fica o que existe
        await db.update(scheduleItems).set({ reason: 'preco_mudou:substituido', updatedAt: now }).where(eq(scheduleItems.id, i.id));
      }
    }
    return n;
  }

  /**
   * Põe o pacote na fila do canal (`queued`), ou `skipped` se o produto saiu no canal nos últimos N dias. `entrada` =
   * hora em que entrou na fila (ordem FIFO e prazo `filaDias`). Idempotente: o índice único (pacote, canal) segura
   * clique duplo, automático + manual e o planejador. Devolve o status gravado, ou null se o item já existia.
   */
  async function naFila(pkg: PackageRow, c: Channel, platform: ItemRow['platform'], entrada: Date): Promise<'queued' | 'skipped' | null> {
    const base = { packageId: pkg.id, productId: pkg.productId, network: cfg.canais[c].rede, channel: c, platform, mode: pkg.autoApproved ? ('auto' as const) : ('semi' as const) };
    const day = diaDaAgenda(cfg, c, deps.now());
    const valores = (await repetido(c, pkg.productId, day))
      ? { ...base, scheduledAt: entrada, day, status: 'skipped' as const, reason: `repeticao_${cfg.repeticaoDias}d` }
      : { ...base, scheduledAt: entrada, day: null, status: 'queued' as const };
    const novo = await db.insert(scheduleItems).values(valores).onConflictDoNothing().returning({ id: scheduleItems.id });
    if (novo.length === 0) return null;
    deps.log({ type: 'agenda.na_fila', packageId: pkg.id, canal: c, status: valores.status });
    return valores.status;
  }

  /**
   * P13c: planejador por canal (de hora em hora). Cada canal ligado completa a fila com os pacotes aprovados e
   * vigentes (versão atual do produto) que ainda não têm item nele, do aprovado há mais tempo para o mais novo; depois
   * preenche os horários com as regras de sempre (repetição, vendedor, tetos, silêncio). Um canal ligado depois pega
   * os aprovados antigos. Idempotente pelo índice (pacote, canal).
   */
  async function planejarCanais(): Promise<{ enfileirados: number; pulados: number; agendados: number }> {
    const flags = await getFlags(db);
    const ligados = CHANNELS.filter((c) => flags[`canal_${c}`]);
    const out = { enfileirados: 0, pulados: 0, agendados: 0 };
    if (ligados.length === 0) return out;
    const aprovados = await db
      .select()
      .from(approvalPackages)
      .where(and(eq(approvalPackages.status, 'approved'), sql`${approvalPackages.version} = (select max(p2.version) from approval_packages p2 where p2.product_id = ${approvalPackages.productId})`))
      .orderBy(asc(approvalPackages.decidedAt), asc(approvalPackages.createdAt), asc(approvalPackages.id));
    if (aprovados.length > 0) {
      // P27e: produto com item barrado por preço e pacote novo aprovado depois → os itens voltam no mesmo lugar.
      const barrados = await db
        .select({ p: scheduleItems.productId, cp: creativeProducts.productId })
        .from(scheduleItems)
        .leftJoin(creativeProducts, eq(creativeProducts.creativeId, scheduleItems.creativeId))
        .where(and(eq(scheduleItems.status, 'changed'), eq(scheduleItems.reason, 'preco_mudou')));
      const comBarrado = new Set(barrados.flatMap((b) => [b.p, b.cp]).filter((x): x is string => x !== null));
      for (const pkg of aprovados) if (comBarrado.has(pkg.productId)) await devolverPosicoes(pkg, ligados);
      const ja = await db.select({ p: scheduleItems.packageId, c: scheduleItems.channel }).from(scheduleItems).where(inArray(scheduleItems.packageId, aprovados.map((a) => a.id)));
      const tem = new Set(ja.map((r) => `${r.p} ${r.c}`));
      const plataformas = await db.select({ p: listings.productId, platform: listings.platform }).from(listings).where(inArray(listings.productId, aprovados.map((a) => a.productId))).orderBy(asc(listings.platform));
      const plataforma = new Map<string, ItemRow['platform']>();
      for (const l of plataformas) if (!plataforma.has(l.p)) plataforma.set(l.p, l.platform);
      const base = deps.now().getTime();
      for (const c of ligados) {
        let ordem = 0;
        for (const pkg of aprovados) {
          if (tem.has(`${pkg.id} ${c}`)) continue;
          // entrada na fila em ordem de aprovação (1 ms entre um e outro): FIFO pelo aprovado mais antigo
          const st = await naFila(pkg, c, plataforma.get(pkg.productId) ?? null, new Date(base + ordem++));
          if (st === 'queued') out.enfileirados++;
          else if (st === 'skipped') out.pulados++;
        }
      }
    }
    out.enfileirados += await planejarAnimados(ligados.filter((c) => cfg.animados.canais.includes(c)));
    for (const c of ligados) out.agendados += await preencherCanal(c);
    if (out.enfileirados + out.pulados + out.agendados > 0) deps.log({ type: 'agenda.planejador', ...out });
    return out;
  }

  /**
   * P27a: vídeos animados aprovados entram na fila de cada canal de vídeo ligado em que ainda não estão (nem saíram):
   * o mesmo vídeo não repete no canal. Só com TODOS os produtos aprovados e vigentes; o item fica no pacote vigente do
   * principal. Pulado/cancelado/preço mudou pode voltar (índice parcial por criativo e canal).
   */
  async function planejarAnimados(canais: Channel[]): Promise<number> {
    if (canais.length === 0) return 0;
    const prontos = await db
      .select({ id: creatives.id })
      .from(creatives)
      .where(and(eq(creatives.kind, 'animado'), eq(creatives.status, 'ready')))
      .orderBy(asc(creatives.decidedAt), asc(creatives.createdAt), asc(creatives.id));
    if (prontos.length === 0) return 0;
    const ja = await db
      .select({ cr: scheduleItems.creativeId, c: scheduleItems.channel })
      .from(scheduleItems)
      .where(
        and(
          inArray(scheduleItems.creativeId, prontos.map((p) => p.id)),
          // P27e: barrado por preço espera o pacote novo e volta no mesmo item (devolverPosicoes), não entra de novo no fim
          or(inArray(scheduleItems.status, ['queued', 'scheduled', 'paused', 'publishing', 'published']), and(eq(scheduleItems.status, 'changed'), eq(scheduleItems.reason, 'preco_mudou'))),
        ),
      );
    const tem = new Set(ja.map((r) => `${r.cr} ${r.c}`));
    const base = deps.now().getTime();
    let ordem = 0;
    let n = 0;
    for (const cr of prontos) {
      const faltam = canais.filter((c) => !tem.has(`${cr.id} ${c}`));
      if (faltam.length === 0) continue;
      const ids = await produtosDoAnimado(db, cr.id);
      const vig = await Promise.all(ids.map((id) => pacoteVigente(db, id)));
      if (ids.length === 0 || vig.some((v) => v === null)) continue;
      const principal = vig[0]!;
      const [l] = await db.select({ platform: listings.platform }).from(listings).where(eq(listings.productId, principal.productId)).orderBy(asc(listings.platform)).limit(1);
      for (const c of faltam) {
        const novo = await db
          .insert(scheduleItems)
          .values({
            packageId: principal.id, productId: principal.productId, creativeId: cr.id, network: cfg.canais[c].rede, channel: c, platform: l?.platform ?? null,
            mode: 'semi', scheduledAt: new Date(base + ordem++), day: null, status: 'queued',
          })
          .onConflictDoNothing()
          .returning({ id: scheduleItems.id });
        if (novo.length > 0) {
          n++;
          deps.log({ type: 'agenda.na_fila', creativeId: cr.id, packageId: principal.id, canal: c, status: 'queued' });
        }
      }
    }
    return n;
  }

  /** Tira da agenda o que o pacote ainda não publicou (reprovado depois). */
  async function cancelarPacote(packageId: string, reason: string): Promise<number> {
    const rows = await db
      .update(scheduleItems)
      .set({ status: 'cancelled', reason, updatedAt: deps.now() })
      .where(and(eq(scheduleItems.packageId, packageId), inArray(scheduleItems.status, [...PENDENTES])))
      .returning({ id: scheduleItems.id });
    return rows.length;
  }

  async function encerrar(id: string, status: 'skipped' | 'cancelled' | 'failed' | 'published', o: { reason?: string; error?: string } = {}) {
    await db.update(scheduleItems).set({ status, reason: o.reason ?? null, error: o.error ?? null, updatedAt: deps.now() }).where(eq(scheduleItems.id, id));
  }

  /** DE que vale (só maior que o POR). */
  const deDe = (l: typeof listings.$inferSelect): number | null => (l.originalPriceCents !== null && l.priceCents !== null && l.originalPriceCents > l.priceCents ? l.originalPriceCents : null);

  /**
   * P15b: o vídeo do story pronto para um item da agenda (ou um job de prévia), só se o preço do vídeo (POR e DE)
   * for o mesmo do listing agora (que acabou de ser conferido há ≤ 60 min). Senão devolve o motivo.
   */
  async function storyPronto(
    productId: string,
    alvo: { scheduleItemId: string } | { jobId: string },
    listing: typeof listings.$inferSelect,
  ): Promise<{ ok: true; caminho: string; jobId: string } | { ok: false; motivo: 'story_sem_render' | 'story_preco_diferente' }> {
    const filtro = 'jobId' in alvo ? eq(renderJobs.id, alvo.jobId) : sql`${renderJobs.props}->>'scheduleItemId' = ${alvo.scheduleItemId}`;
    const [j] = await db
      .select({ id: renderJobs.id, props: renderJobs.props, path: media.path })
      .from(renderJobs)
      .innerJoin(media, eq(media.id, renderJobs.mediaId))
      .where(and(eq(renderJobs.productId, productId), eq(renderJobs.kind, 'story'), eq(renderJobs.status, 'done'), filtro, isNull(media.deletedAt)))
      .orderBy(desc(renderJobs.finishedAt))
      .limit(1);
    if (!j) return { ok: false, motivo: 'story_sem_render' };
    const pr = j.props as { priceCents: number; originalPriceCents: number | null };
    if (pr.priceCents !== listing.priceCents || pr.originalPriceCents !== deDe(listing)) return { ok: false, motivo: 'story_preco_diferente' };
    return { ok: true, caminho: j.path, jobId: j.id };
  }

  async function montarPayload(item: { channel: Channel; network: ItemRow['network']; id: string | null }, pkg: PackageRow, listing: typeof listings.$inferSelect, storyVideo?: string, linkProprio?: string): Promise<PublishPayload | null> {
    const c = item.channel;
    const [prod] = await db.select().from(products).where(eq(products.id, pkg.productId));
    // P24: o Short leva o link da página do produto na vitrine (o link de afiliado fica lá).
    const vitrine = c === 'youtube_shorts' && deps.vitrineUrl && prod ? `${deps.vitrineUrl.replace(/\/$/, '')}/p/${slugFor(prod.title, prod.vitrineNumber)}` : undefined;
    const link = vitrine ?? linkProprio ?? listing.affiliateUrl;
    const redesLegenda = c === 'whatsapp' ? ['whatsapp'] : c === 'tiktok' ? ['tiktok', 'instagram'] : ['instagram'];
    const caps = await db.select().from(captions).where(and(eq(captions.productId, pkg.productId), inArray(captions.network, redesLegenda as ('whatsapp' | 'tiktok' | 'instagram')[]))).orderBy(desc(captions.createdAt));
    const legenda = redesLegenda.map((r) => caps.find((x) => x.network === r)).find(Boolean);
    let midia: PublishPayload['midia'] | null = null;
    if (c === 'instagram_stories' && storyVideo) {
      midia = { tipo: 'video', caminho: storyVideo };
    } else if (c === 'whatsapp' || c === 'instagram_stories') {
      const [foto] = await db.select({ path: media.path }).from(media).where(and(eq(media.productId, pkg.productId), eq(media.kind, 'photo'), isNull(media.deletedAt))).orderBy(asc(media.createdAt)).limit(1);
      if (foto) midia = { tipo: 'photo', caminho: foto.path };
    } else {
      const [video] = await db
        .select({ path: media.path, durationMs: media.durationMs })
        .from(renderJobs)
        .innerJoin(media, eq(media.id, renderJobs.mediaId))
        .where(and(eq(renderJobs.productId, pkg.productId), eq(renderJobs.kind, 'v2'), eq(renderJobs.status, 'done'), isNull(media.deletedAt)))
        .orderBy(desc(renderJobs.finishedAt))
        .limit(1);
      if (video) midia = { tipo: 'video', caminho: video.path, ...(video.durationMs !== null ? { duracaoMs: video.durationMs } : {}) };
    }
    if (!midia || !prod || listing.priceCheckedAt === null) return null;
    const precoCents = listing.priceCents!;
    const deCents = listing.originalPriceCents !== null && listing.originalPriceCents > precoCents ? listing.originalPriceCents : null;
    // P14: o texto sai agora, com a hora do recheck (a data não está no vídeo). WhatsApp: texto curto próprio.
    let texto: string;
    let titulo: string | undefined;
    if (c === 'youtube_shorts') {
      // P24: título e descrição do Short, com a hora do recheck e o link da vitrine.
      if (!/^https:\/\/\S+$/.test(link)) return null;
      const t = textoShorts({ produto: prod.title, porCents: precoCents, deCents, conferidoEm: listing.priceCheckedAt, link });
      texto = t.descricao;
      titulo = t.titulo;
    } else if (c === 'tiktok_manual') {
      // P24: legenda pronta do TikTok assistido (nome, preço, conferido, "Link na bio", #publi, IA e hashtags).
      const tk = deps.tiktokManual ?? loadTiktokManualConfig();
      texto = textoTiktok({ produto: prod.title, porCents: precoCents, deCents, conferidoEm: listing.priceCheckedAt, hashtags: hashtagsDe(tk, prod.category, listing.platform) });
    } else if (c === 'whatsapp') texto = textoWhatsapp({ produto: prod.title, porCents: precoCents, deCents, link, conferidoEm: listing.priceCheckedAt });
    // P15: o Reel também sai com texto próprio (sem link: "Link na bio"), #publi e "Feito com IA".
    else if (c === 'instagram_reels') texto = textoReels({ produto: prod.title, porCents: precoCents, deCents, conferidoEm: listing.priceCheckedAt });
    // P15b: story não tem legenda (a API não lista caption para story); #publi e "Feito com IA" estão no vídeo.
    else if (c === 'instagram_stories' && storyVideo) texto = '';
    else if (legenda) texto = textoComConferido(legenda.text, listing.priceCheckedAt);
    else return null;
    return {
      canal: c, rede: item.network, scheduleItemId: item.id, productId: prod.id, vitrine: prod.vitrineNumber, produto: prod.title,
      texto, ...(titulo !== undefined ? { titulo } : {}), midia, link, precoCents, deCents, conferidoEm: listing.priceCheckedAt.toISOString(), categoria: prod.category,
    };
  }

  /** Um item vencido, já marcado `publishing`. Devolve o desfecho. */
  async function processar(item: ItemRow): Promise<keyof DespachoResult> {
    const now = deps.now();
    const c = item.channel!;
    const [pkg] = await db.select().from(approvalPackages).where(eq(approvalPackages.id, item.packageId));
    if (!pkg || pkg.status !== 'approved' || pkg.version < (await ultimaVersao(pkg.productId))) {
      await encerrar(item.id, 'cancelled', { reason: 'pacote_desatualizado' });
      return 'cancelled';
    }
    if (!(await getFlags(db))[`canal_${c}`]) {
      await encerrar(item.id, 'skipped', { reason: 'canal_desligado' });
      return 'skipped';
    }
    if (now.getTime() - item.scheduledAt.getTime() > cfg.toleranciaAtrasoMin * 60_000) {
      await encerrar(item.id, 'skipped', { reason: 'atrasado' });
      return 'skipped';
    }
    if (emSilencio(cfg, c, now)) {
      await encerrar(item.id, 'skipped', { reason: 'janela_silencio' });
      return 'skipped';
    }
    if (item.creativeId !== null) return processarAnimado(item);
    const listingDe = async () =>
      (await db.select().from(listings).where(and(eq(listings.productId, pkg.productId), item.platform ? eq(listings.platform, item.platform) : undefined)).orderBy(asc(listings.platform)).limit(1))[0];
    let listing = await listingDe();
    if (!listing) {
      await encerrar(item.id, 'skipped', { reason: 'sem_listing' });
      return 'skipped';
    }
    const fresco = (l: typeof listings.$inferSelect) => l.priceCheckedAt !== null && now.getTime() - l.priceCheckedAt.getTime() <= cfg.recheckMaxMin * 60_000;
    if (!fresco(listing)) {
      try {
        await deps.recheck(pkg.productId);
      } catch (e) {
        const motivo = e instanceof RuleError ? e.reason : 'erro';
        deps.log({ type: 'agenda.recheck_falhou', itemId: item.id, motivo, err: e instanceof Error ? e.message : String(e) });
        await encerrar(item.id, 'skipped', { reason: `recheck_falhou:${motivo}` });
        return 'skipped';
      }
      listing = (await listingDe())!;
      if (!fresco(listing)) {
        await encerrar(item.id, 'skipped', { reason: 'recheck_falhou:sem_conferencia' });
        return 'skipped';
      }
    }
    const snap = ((pkg.snapshot ?? { listings: [] }) as { listings: { id: string; priceCents: number | null }[] }).listings.find((s) => s.id === listing!.id);
    if (!snap || snap.priceCents !== listing.priceCents || listing.priceCents === null) {
      await precoMudou(pkg, snap?.priceCents ?? null, listing.priceCents);
      return 'changed';
    }
    const pub = deps.publishers[c];
    // P15b: o story real sai do vídeo StoryOferta deste item, com o mesmo preço conferido agora.
    let storyVideo: string | undefined;
    if (c === 'instagram_stories' && !pub.dryRun) {
      const st = await storyPronto(pkg.productId, { scheduleItemId: item.id }, listing);
      if (!st.ok) {
        await encerrar(item.id, 'skipped', { reason: st.motivo });
        return 'skipped';
      }
      storyVideo = st.caminho;
    }
    // P20: o id da publicação nasce aqui para ir no subId do link (atribuição por publicação).
    const publicationId = randomUUID();
    let linkProprio: string | undefined;
    if (c === 'whatsapp' && !pub.dryRun && listing.platform === 'shopee' && listing.sourceUrl && deps.linkDaPublicacao) {
      try {
        linkProprio = await deps.linkDaPublicacao(listing.sourceUrl, publicationId);
      } catch (e) {
        deps.log({ type: 'agenda.link_publicacao_falhou', itemId: item.id, err: e instanceof Error ? e.message.slice(0, 200) : String(e) });
      }
    }
    const payload = await montarPayload({ channel: c, network: item.network, id: item.id }, pkg, listing, storyVideo, linkProprio);
    if (!payload) {
      await encerrar(item.id, 'skipped', { reason: 'sem_midia_ou_legenda' });
      return 'skipped';
    }
    payload.publicationId = publicationId;
    return publicar(item, pub, payload, publicationId, now);
  }

  /** Publica (ou dry-run) e grava a publicação; recusa vira `skipped`, canal fora pausa o canal. */
  async function publicar(item: ItemRow, pub: Publisher, payload: PublishPayload, publicationId: string, now: Date): Promise<keyof DespachoResult> {
    const c = item.channel!;
    try {
      const r = await pub.publish(payload);
      await db.transaction(async (tx) => {
        await tx.insert(publications).values({
          id: publicationId, scheduleItemId: item.id, network: item.network, channel: c, dryRun: pub.dryRun, payload, externalId: r.externalId, publishedAt: now,
          ...(r.manual && !pub.dryRun ? { manualStatus: 'enviado' as const } : {}),
        });
        await tx.update(scheduleItems).set({ status: 'published', updatedAt: now }).where(eq(scheduleItems.id, item.id));
      });
      deps.log({ type: pub.dryRun ? 'agenda.dry_run' : 'agenda.publicado', itemId: item.id, canal: c, vitrine: payload.vitrine, ...(item.creativeId ? { creativeId: item.creativeId } : {}) });
      return 'published';
    } catch (e) {
      if (e instanceof EnvioRecusado) {
        deps.log({ type: 'agenda.envio_recusado', itemId: item.id, canal: c, motivo: e.motivo });
        await encerrar(item.id, 'skipped', { reason: e.motivo });
        return 'skipped';
      }
      await encerrar(item.id, 'failed', { error: e instanceof Error ? e.message : String(e) });
      if (e instanceof CanalIndisponivel) await pausarCanal(c, e.motivo);
      return 'failed';
    }
  }

  /** P27a: aviso de vídeo animado que não saiu. 1 por vídeo, canal, motivo e dia (a fila tenta de novo de hora em hora). */
  async function avisarAnimado(item: ItemRow, motivo: string, texto: string): Promise<void> {
    if (!deps.notify) return;
    const key = `animado:${item.creativeId}:${item.channel}:${motivo}:${bahiaDay(deps.now())}`;
    const novo = await db.insert(alerts).values({ dedupeKey: key, kind: 'animado_nao_saiu', message: texto.slice(0, 1000) }).onConflictDoNothing().returning({ k: alerts.dedupeKey });
    if (novo.length === 0) return;
    await deps.notify(texto).catch((e) => deps.log({ type: 'agenda.aviso_falhou', err: e instanceof Error ? e.message : String(e) }));
  }

  /**
   * P27a: item de vídeo animado já `publishing`, pacote do principal ok, no prazo e fora do silêncio. Todos os
   * produtos aprovados e vigentes → recheck de TODOS (≤ 60 min) → preço de cada um igual ao do pacote vigente dele
   * → legenda montada agora, com o preço de agora. Algum falhou ou mudou: não publica e avisa.
   */
  async function processarAnimado(item: ItemRow): Promise<keyof DespachoResult> {
    const now = deps.now();
    const c = item.channel!;
    const [cr] = await db
      .select({ id: creatives.id, status: creatives.status, modelo: creatives.modelo, legenda: creatives.legenda, path: media.path, durationMs: media.durationMs, deletedAt: media.deletedAt })
      .from(creatives)
      .innerJoin(media, eq(media.id, creatives.mediaId))
      .where(eq(creatives.id, item.creativeId!));
    if (!cr || cr.status !== 'ready') {
      await encerrar(item.id, 'cancelled', { reason: 'animado_nao_aprovado' });
      return 'cancelled';
    }
    if (cr.deletedAt !== null) {
      await encerrar(item.id, 'skipped', { reason: 'midia_sumiu' });
      return 'skipped';
    }
    if (!cfg.animados.canais.includes(c)) {
      await encerrar(item.id, 'skipped', { reason: 'canal_sem_animado' });
      return 'skipped';
    }
    const ids = await produtosDoAnimado(db, cr.id);
    const pkgs: PackageRow[] = [];
    for (const id of ids) {
      const v = await pacoteVigente(db, id);
      if (!v) {
        await encerrar(item.id, 'cancelled', { reason: 'produto_nao_vigente' });
        return 'cancelled';
      }
      pkgs.push(v);
    }
    const prods = await db.select().from(products).where(inArray(products.id, ids));
    const prodDe = new Map(prods.map((p) => [p.id, p]));
    const nomes = ids.map((id) => `#${prodDe.get(id)?.vitrineNumber} ${prodDe.get(id)?.title.slice(0, 40) ?? ''}`).join(' + ');
    const fresco = (l: typeof listings.$inferSelect) => l.priceCheckedAt !== null && now.getTime() - l.priceCheckedAt.getTime() <= cfg.recheckMaxMin * 60_000;
    const listingDe = async (productId: string) => (await db.select().from(listings).where(eq(listings.productId, productId)).orderBy(asc(listings.platform)).limit(1))[0];
    // 1) recheck de todos
    const ls: (typeof listings.$inferSelect)[] = [];
    for (const id of ids) {
      let l = await listingDe(id);
      if (!l) {
        await encerrar(item.id, 'skipped', { reason: 'sem_listing' });
        return 'skipped';
      }
      if (!fresco(l)) {
        let motivo = 'sem_conferencia';
        try {
          await deps.recheck(id);
          l = (await listingDe(id))!;
        } catch (e) {
          motivo = e instanceof RuleError ? e.reason : 'erro';
          deps.log({ type: 'agenda.recheck_falhou', itemId: item.id, productId: id, motivo, err: e instanceof Error ? e.message : String(e) });
        }
        if (!fresco(l)) {
          await encerrar(item.id, 'skipped', { reason: `recheck_falhou:${motivo}` });
          await avisarAnimado(item, 'recheck', `🎬 Vídeo animado não saiu (${CANAL_NOME[c]}): o recheck do preço falhou em #${prodDe.get(id)?.vitrineNumber} ${prodDe.get(id)?.title.slice(0, 50) ?? ''}.\nVídeo: ${nomes}. Tento de novo no próximo horário.`);
          return 'skipped';
        }
      }
      ls.push(l);
    }
    // 2) preço de cada um igual ao do pacote vigente dele
    for (const [k, l] of ls.entries()) {
      const pkg = pkgs[k]!;
      const snap = ((pkg.snapshot ?? { listings: [] }) as { listings: { id: string; priceCents: number | null }[] }).listings.find((s) => s.id === l.id);
      if (!snap || snap.priceCents !== l.priceCents || l.priceCents === null) {
        await precoMudou(pkg, snap?.priceCents ?? null, l.priceCents);
        await db.update(scheduleItems).set({ status: 'changed', reason: 'preco_mudou', updatedAt: now }).where(eq(scheduleItems.id, item.id));
        const p = prodDe.get(l.productId);
        if (cr.modelo !== null && cfg.animados.precoNaTela.includes(cr.modelo)) {
          // P27e: preço velho NA TELA: o vídeo não serve mais em canal nenhum. A fábrica refaz (03h) se todos os
          // produtos seguirem aprovados; senão fica descartado.
          await db.update(creatives).set({ status: 'discarded', descarteMotivo: 'preco_mudou' }).where(eq(creatives.id, cr.id));
          await db.update(scheduleItems).set({ status: 'cancelled', reason: 'preco_na_tela', updatedAt: now }).where(and(eq(scheduleItems.creativeId, cr.id), inArray(scheduleItems.status, [...PENDENTES])));
          deps.log({ type: 'agenda.animado_descartado', creativeId: cr.id, motivo: 'preco_mudou' });
          await avisarAnimado(item, 'preco', `🎬 Vídeo com preço na tela descartado (${CANAL_NOME[c]}): preço mudou em #${p?.vitrineNumber} ${p?.title.slice(0, 50) ?? ''} (de ${brl(snap?.priceCents ?? null)} para ${brl(l.priceCents)}).\nVídeo: ${nomes}. A fábrica refaz com o preço novo se o produto continuar aprovado.`);
          return 'changed';
        }
        await avisarAnimado(item, 'preco', `🎬 Vídeo animado não saiu (${CANAL_NOME[c]}): preço mudou em #${p?.vitrineNumber} ${p?.title.slice(0, 50) ?? ''} (de ${brl(snap?.priceCents ?? null)} para ${brl(l.priceCents)}).\nVídeo: ${nomes}. Reaprove o produto: o vídeo volta sozinho para a agenda.`);
        return 'changed';
      }
    }
    // 3) legenda de agora
    const pub = deps.publishers[c];
    const publicationId = randomUUID();
    const principal = prodDe.get(ids[0]!)!;
    const lp = ls[0]!;
    let link: string | undefined;
    if (c === 'whatsapp') {
      link = lp.affiliateUrl;
      if (!pub.dryRun && lp.platform === 'shopee' && lp.sourceUrl && deps.linkDaPublicacao) {
        try {
          link = await deps.linkDaPublicacao(lp.sourceUrl, publicationId);
        } catch (e) {
          deps.log({ type: 'agenda.link_publicacao_falhou', itemId: item.id, err: e instanceof Error ? e.message.slice(0, 200) : String(e) });
        }
      }
    } else if (c === 'youtube_shorts') {
      link = deps.vitrineUrl ? `${deps.vitrineUrl.replace(/\/$/, '')}/p/${slugFor(principal.title, principal.vitrineNumber)}` : undefined;
      if (!link) {
        await encerrar(item.id, 'skipped', { reason: 'sem_vitrine' });
        return 'skipped';
      }
    }
    const deDe = (l: typeof listings.$inferSelect) => (l.originalPriceCents !== null && l.priceCents !== null && l.originalPriceCents > l.priceCents ? l.originalPriceCents : null);
    const conferidoEm = new Date(Math.min(...ls.map((l) => l.priceCheckedAt!.getTime())));
    const tk = deps.tiktokManual ?? loadTiktokManualConfig();
    const t = textoAnimado({
      canal: c as CanalAnimado,
      titulo: (cr.legenda ?? '').split('\n')[0]!.trim() || 'Achadinhos',
      produtos: ls.map((l) => ({ nome: prodDe.get(l.productId)!.title, porCents: l.priceCents!, deCents: deDe(l) })),
      conferidoEm,
      link,
      palpite: cr.modelo !== null && MODELOS_PALPITE.includes(cr.modelo),
      ...(c === 'tiktok_manual' || c === 'tiktok' ? { hashtags: hashtagsDe(tk, principal.category, lp.platform) } : {}),
    });
    const payload: PublishPayload = {
      canal: c, rede: item.network, scheduleItemId: item.id, productId: principal.id, vitrine: principal.vitrineNumber, produto: principal.title,
      texto: t.texto, ...(t.titulo !== undefined ? { titulo: t.titulo } : {}),
      midia: { tipo: 'video', caminho: cr.path, ...(cr.durationMs !== null ? { duracaoMs: cr.durationMs } : {}) },
      link: link ?? lp.affiliateUrl, precoCents: lp.priceCents!, deCents: deDe(lp), conferidoEm: conferidoEm.toISOString(), categoria: principal.category,
      publicationId,
      animado: { creativeId: cr.id, modelo: cr.modelo, produtos: ls.map((l) => ({ productId: l.productId, vitrine: prodDe.get(l.productId)!.vitrineNumber, precoCents: l.priceCents! })) },
    };
    return publicar(item, pub, payload, publicationId, now);
  }

  /**
   * P14: o canal pausa sozinho (desconexão, erro de envio): flag desligada, itens com horário viram `paused` e sai
   * 1 aviso no Telegram (só na transição: com o canal já pausado, não repete). Devolve se pausou agora.
   */
  async function pausarCanal(c: Channel, motivo: string): Promise<boolean> {
    const now = deps.now();
    const estava = (await getFlags(db))[`canal_${c}`];
    await setFlag(db, `canal_${c}`, false);
    const n = await db
      .update(scheduleItems)
      .set({ status: 'paused', reason: `canal_pausado:${motivo}`.slice(0, 200), updatedAt: now })
      .where(and(eq(scheduleItems.channel, c), eq(scheduleItems.status, 'scheduled')))
      .returning({ id: scheduleItems.id });
    if (!estava) return false;
    deps.log({ type: 'agenda.canal_pausado', canal: c, motivo, itens: n.length });
    await deps
      .notify?.(
        `⚠️ ${CANAL_NOME[c]} pausado sozinho: ${motivo}.\nNada mais sai nesse canal até você retomar. ${n.length} item(ns) com horário ficaram em pausa.`,
        [[{ text: `▶️ Retomar ${CANAL_NOME[c]}`, data: `canal:${c}:retomar` }]],
      )
      .catch((e) => deps.log({ type: 'agenda.aviso_falhou', err: e instanceof Error ? e.message : String(e) }));
    return true;
  }

  /** Retoma o canal: flag ligada e os itens em pausa voltam à agenda (o que já passou do horário vira `atrasado` no despacho). */
  async function retomarCanal(c: Channel): Promise<number> {
    const now = deps.now();
    await setFlag(db, `canal_${c}`, true);
    const n = await db
      .update(scheduleItems)
      .set({ status: 'scheduled', reason: null, updatedAt: now })
      .where(and(eq(scheduleItems.channel, c), eq(scheduleItems.status, 'paused')))
      .returning({ id: scheduleItems.id });
    deps.log({ type: 'agenda.canal_retomado', canal: c, itens: n.length });
    return n.length;
  }

  /**
   * P14: o post do WhatsApp de um produto aprovado, para o envio de teste (fora da agenda). Confere o preço antes se
   * a última conferência passou de `recheckMaxMin` (o texto diz "Conferido hoje às HH:MM").
   */
  async function payloadDeTeste(productId: string, canal: 'whatsapp' | 'instagram_reels' | 'youtube_shorts' = 'whatsapp'): Promise<PublishPayload> {
    const [pkg] = await db.select().from(approvalPackages).where(and(eq(approvalPackages.productId, productId), eq(approvalPackages.status, 'approved'))).orderBy(desc(approvalPackages.version)).limit(1);
    if (!pkg) throw new RuleError(404, 'sem_pacote_aprovado');
    const listingDe = async () => (await db.select().from(listings).where(eq(listings.productId, productId)).orderBy(asc(listings.platform)).limit(1))[0];
    let listing = await listingDe();
    if (!listing) throw new RuleError(404, 'sem_listing');
    const now = deps.now();
    if (listing.priceCheckedAt === null || now.getTime() - listing.priceCheckedAt.getTime() > cfg.recheckMaxMin * 60_000) {
      await deps.recheck(productId);
      listing = (await listingDe())!;
    }
    const p = await montarPayload({ channel: canal, network: canal === 'whatsapp' ? 'whatsapp' : canal === 'youtube_shorts' ? 'youtube' : 'instagram', id: null }, pkg, listing);
    if (!p) throw new RuleError(409, canal === 'whatsapp' ? 'sem_foto' : 'sem_video');
    return p;
  }

  /**
   * P15b: o 1º story (prévia aprovada no Telegram): payload do vídeo do job `jobId`, com o preço conferido de novo se
   * passou de 60 min, e só se o vídeo mostrar o preço de agora e o produto ainda tiver pacote aprovado.
   */
  async function payloadStoryDeTeste(productId: string, jobId: string): Promise<PublishPayload> {
    const [pkg] = await db.select().from(approvalPackages).where(and(eq(approvalPackages.productId, productId), eq(approvalPackages.status, 'approved'))).orderBy(desc(approvalPackages.version)).limit(1);
    if (!pkg || pkg.version < (await ultimaVersao(productId))) throw new RuleError(404, 'sem_pacote_aprovado');
    const listingDe = async () => (await db.select().from(listings).where(eq(listings.productId, productId)).orderBy(asc(listings.platform)).limit(1))[0];
    let listing = await listingDe();
    if (!listing) throw new RuleError(404, 'sem_listing');
    const now = deps.now();
    if (listing.priceCheckedAt === null || now.getTime() - listing.priceCheckedAt.getTime() > cfg.recheckMaxMin * 60_000) {
      await deps.recheck(productId);
      listing = (await listingDe())!;
      if (listing.priceCheckedAt === null || now.getTime() - listing.priceCheckedAt.getTime() > cfg.recheckMaxMin * 60_000) throw new RuleError(409, 'recheck_falhou');
    }
    const st = await storyPronto(productId, { jobId }, listing);
    if (!st.ok) throw new RuleError(409, st.motivo);
    const p = await montarPayload({ channel: 'instagram_stories', network: 'instagram', id: null }, pkg, listing, st.caminho);
    if (!p) throw new RuleError(409, 'sem_midia');
    return p;
  }

  /**
   * P15b: prévia do 1º story: produto com pacote aprovado na versão atual, preço conferido há ≤ 60 min (recheck
   * antes, se preciso) e igual ao aprovado → enfileira o render (sem item da agenda). Devolve o job.
   */
  async function previaStory(productId: string): Promise<{ id: string }> {
    if (!deps.enqueueStory) throw new RuleError(503, 'media_not_configured');
    const [pkg] = await db.select().from(approvalPackages).where(and(eq(approvalPackages.productId, productId), eq(approvalPackages.status, 'approved'))).orderBy(desc(approvalPackages.version)).limit(1);
    if (!pkg || pkg.version < (await ultimaVersao(productId))) throw new RuleError(404, 'sem_pacote_aprovado');
    const listingDe = async () => (await db.select().from(listings).where(eq(listings.productId, productId)).orderBy(asc(listings.platform)).limit(1))[0];
    let l = await listingDe();
    if (!l) throw new RuleError(404, 'sem_listing');
    const now = deps.now();
    if (l.priceCheckedAt === null || now.getTime() - l.priceCheckedAt.getTime() > cfg.recheckMaxMin * 60_000) {
      await deps.recheck(productId);
      l = (await listingDe())!;
    }
    const snap = ((pkg.snapshot ?? { listings: [] }) as { listings: { id: string; priceCents: number | null }[] }).listings.find((x) => x.id === l!.id);
    if (!snap || snap.priceCents !== l.priceCents) throw new RuleError(409, 'preco_mudou');
    return deps.enqueueStory(productId, null);
  }

  /** Preço mudou: o pacote todo sai da agenda (`changed`), pede novo criativo com o preço novo e avisa uma vez. */
  async function precoMudou(pkg: PackageRow, de: number | null, para: number | null) {
    const now = deps.now();
    await db
      .update(scheduleItems)
      .set({ status: 'changed', reason: 'preco_mudou', updatedAt: now })
      .where(and(eq(scheduleItems.packageId, pkg.id), inArray(scheduleItems.status, ['queued', 'scheduled', 'publishing', 'paused'])));
    const novo = await db.insert(creativeRequests).values({ productId: pkg.productId, sourcePackageId: pkg.id, createdAt: now }).onConflictDoNothing({ target: creativeRequests.sourcePackageId }).returning({ id: creativeRequests.id });
    deps.log({ type: 'agenda.preco_mudou', packageId: pkg.id, de, para });
    if (novo.length > 0 && deps.notify) {
      const [p] = await db.select({ n: products.vitrineNumber, t: products.title }).from(products).where(eq(products.id, pkg.productId));
      await deps
        .notify(`💸 Preço mudou: #${p?.n} ${p?.t.slice(0, 70)}\nDe ${brl(de)} para ${brl(para)}. Refaço o vídeo com o preço novo (sem LLM): passando no Revisor, volta sozinho à fila no mesmo lugar; senão, chega aqui para aprovar.`)
        .catch((e) => deps.log({ type: 'agenda.aviso_falhou', err: e instanceof Error ? e.message : String(e) }));
    }
  }

  /**
   * P15b: pede o render do story dos itens que saem nos próximos `storyRenderAntecedenciaMin`. Antes, confere o
   * preço (recheck se passou de 60 min) e só enfileira se ele ainda for o do pacote aprovado: o vídeo nasce com um
   * preço conferido há ≤ 60 min. Falha aqui não decide nada: o despacho, no horário, pula o item com o motivo.
   */
  async function prepararStories(): Promise<number> {
    const enqueue = deps.enqueueStory;
    if (!enqueue || deps.publishers.instagram_stories.dryRun) return 0;
    if (!(await getFlags(db)).canal_instagram_stories) return 0;
    const now = deps.now();
    const ate = new Date(now.getTime() + (deps.storyRenderAntecedenciaMin ?? 40) * 60_000);
    const itens = await db
      .select()
      .from(scheduleItems)
      .where(and(eq(scheduleItems.channel, 'instagram_stories'), eq(scheduleItems.status, 'scheduled'), gt(scheduleItems.scheduledAt, now), lte(scheduleItems.scheduledAt, ate)));
    let n = 0;
    for (const it of itens) {
      const [ja] = await db
        .select({ id: renderJobs.id })
        .from(renderJobs)
        .where(and(eq(renderJobs.kind, 'story'), sql`${renderJobs.props}->>'scheduleItemId' = ${it.id}`, inArray(renderJobs.status, ['queued', 'running', 'done'])))
        .limit(1);
      if (ja) continue;
      try {
        const [pkg] = await db.select().from(approvalPackages).where(eq(approvalPackages.id, it.packageId));
        if (!pkg || pkg.status !== 'approved' || pkg.version < (await ultimaVersao(pkg.productId))) continue;
        const listingDe = async () => (await db.select().from(listings).where(eq(listings.productId, pkg.productId)).orderBy(asc(listings.platform)).limit(1))[0];
        let l = await listingDe();
        if (!l) continue;
        if (l.priceCheckedAt === null || now.getTime() - l.priceCheckedAt.getTime() > cfg.recheckMaxMin * 60_000) {
          await deps.recheck(pkg.productId);
          l = (await listingDe())!;
        }
        const snap = ((pkg.snapshot ?? { listings: [] }) as { listings: { id: string; priceCents: number | null }[] }).listings.find((x) => x.id === l!.id);
        if (!snap || snap.priceCents !== l.priceCents) continue; // o despacho marca `changed` no horário
        const j = await enqueue(pkg.productId, it.id);
        n++;
        deps.log({ type: 'agenda.story_render', itemId: it.id, jobId: j.id, at: it.scheduledAt.toISOString() });
      } catch (e) {
        deps.log({ type: 'agenda.story_render_falhou', itemId: it.id, err: e instanceof Error ? e.message : String(e) });
      }
    }
    return n;
  }

  async function despachar(): Promise<DespachoResult> {
    const out: DespachoResult = { published: 0, skipped: 0, changed: 0, cancelled: 0, failed: 0 };
    await preencher();
    await prepararStories();
    const due = await db
      .select()
      .from(scheduleItems)
      .where(and(eq(scheduleItems.status, 'scheduled'), isNotNull(scheduleItems.channel), lte(scheduleItems.scheduledAt, deps.now())))
      .orderBy(asc(scheduleItems.scheduledAt), asc(scheduleItems.id));
    for (const it of due) {
      // Um despacho por item: quem marcar `publishing` primeiro fica com ele.
      const [claimed] = await db
        .update(scheduleItems)
        .set({ status: 'publishing', updatedAt: deps.now() })
        .where(and(eq(scheduleItems.id, it.id), eq(scheduleItems.status, 'scheduled')))
        .returning();
      if (!claimed) continue;
      const r = await tentar(claimed);
      out[r]++;
      // stories: o vídeo é renderizado para o item do horário; outro item não teria vídeo pronto
      if (r !== 'published' && claimed.channel !== 'instagram_stories') await salvarSlot(claimed, out);
    }
    return out;
  }

  async function tentar(item: ItemRow): Promise<keyof DespachoResult> {
    try {
      return await processar(item);
    } catch (e) {
      await encerrar(item.id, 'failed', { error: e instanceof Error ? e.message : String(e) });
      return 'failed';
    }
  }

  /** Motivo gravado no item (reason ou erro), para o aviso. */
  async function motivoDe(id: string): Promise<string> {
    const [r] = await db.select({ reason: scheduleItems.reason, error: scheduleItems.error, status: scheduleItems.status }).from(scheduleItems).where(eq(scheduleItems.id, id));
    return (r?.reason ?? r?.error ?? r?.status ?? '?').slice(0, 160);
  }

  /**
   * Motivos que valem para o slot inteiro (outro item cairia igual): não adianta tentar o próximo. São regras de
   * propósito (canal desligado, silêncio, intervalo mínimo), então não avisa; canal pausado já avisa ao pausar.
   */
  const MOTIVOS_DO_SLOT = new Set(['canal_desligado', 'atrasado', 'janela_silencio', 'intervalo_minimo']);

  /**
   * P27d: o item do slot falhou ou foi barrado → o próximo da fila do canal tenta o MESMO horário (até
   * `retentativasSlot` vezes), em vez de perder o slot. Cada falha vai ao Telegram com o motivo.
   */
  async function salvarSlot(primeiro: ItemRow, out: DespachoResult): Promise<void> {
    const c = primeiro.channel!;
    const slot = primeiro.scheduledAt;
    const hora = bahiaHHMM(slot);
    const avisar = (t: string) => deps.notify?.(t).catch((e) => deps.log({ type: 'agenda.aviso_falhou', err: e instanceof Error ? e.message : String(e) }));
    let motivo = await motivoDe(primeiro.id);
    const nomeDe = async (productId: string | null) => {
      const [p] = productId ? await db.select({ n: products.vitrineNumber, t: products.title }).from(products).where(eq(products.id, productId)) : [];
      return p ? `#${p.n} ${p.t.slice(0, 40)}` : '?';
    };
    const max = cfg.retentativasSlot;
    let falhou = { id: primeiro.id, productId: primeiro.productId };
    for (let tentativa = 1; ; tentativa++) {
      const doSlot = MOTIVOS_DO_SLOT.has(motivo) || motivo.startsWith('canal_pausado') || !(await getFlags(db))[`canal_${c}`];
      if (doSlot) return;
      if (tentativa > max) {
        await avisar(`⚠️ ${CANAL_NOME[c]} ${hora}: ${await nomeDe(falhou.productId)} não saiu (${motivo}). Tentei ${max} da fila: slot perdido.`);
        return;
      }
      // o próximo da fila (FIFO); V2 repetido no canal sai como sempre e não conta tentativa
      let prox: ItemRow | undefined;
      for (;;) {
        [prox] = await db.select().from(scheduleItems).where(and(eq(scheduleItems.channel, c), eq(scheduleItems.status, 'queued'))).orderBy(asc(scheduleItems.scheduledAt), asc(scheduleItems.id)).limit(1);
        if (!prox || prox.creativeId !== null || !(await repetido(c, prox.productId!, bahiaDay(slot)))) break;
        await db.update(scheduleItems).set({ status: 'skipped', reason: `repeticao_${cfg.repeticaoDias}d`, updatedAt: deps.now() }).where(eq(scheduleItems.id, prox.id));
      }
      if (!prox) {
        await avisar(`⚠️ ${CANAL_NOME[c]} ${hora}: ${await nomeDe(falhou.productId)} não saiu (${motivo}). Fila vazia: slot perdido.`);
        return;
      }
      await avisar(`⚠️ ${CANAL_NOME[c]} ${hora}: ${await nomeDe(falhou.productId)} não saiu (${motivo}). Tentando o próximo da fila (${tentativa}/${max}): ${await nomeDe(prox.productId)}.`);
      let claimed: ItemRow | undefined;
      try {
        [claimed] = await db
          .update(scheduleItems)
          .set({ status: 'publishing', scheduledAt: slot, day: bahiaDay(slot), updatedAt: deps.now() })
          .where(and(eq(scheduleItems.id, prox.id), eq(scheduleItems.status, 'queued')))
          .returning();
      } catch (e) {
        if (!isUnique(e)) throw e;
        return; // outro despacho ocupou o horário
      }
      if (!claimed) continue;
      deps.log({ type: 'agenda.slot_retentativa', canal: c, slot: slot.toISOString(), tentativa, itemId: claimed.id, anterior: falhou.id, motivo });
      const r = await tentar(claimed);
      out[r]++;
      if (r === 'published') {
        await avisar(`✅ ${CANAL_NOME[c]} ${hora}: saiu ${await nomeDe(claimed.productId)} no lugar (tentativa ${tentativa}/${max}).`);
        return;
      }
      motivo = await motivoDe(claimed.id);
      falhou = { id: claimed.id, productId: claimed.productId };
    }
  }

  /**
   * P27b: publica AGORA o próximo item do canal (o de horário mais cedo; sem horário marcado, o mais antigo da fila,
   * se o dia ainda cabe no teto). Mesmo caminho do despacho: recheck ≤ 60 min, preço igual ao aprovado, silêncio.
   */
  async function publicarAgora(c: Channel): Promise<{ itemId: string | null; desfecho: keyof DespachoResult | 'nada' }> {
    const now = deps.now();
    if (!(await getFlags(db))[`canal_${c}`]) throw new RuleError(409, 'canal_desligado');
    if (emSilencio(cfg, c, now)) throw new RuleError(409, 'janela_silencio');
    const [marcado] = await db
      .select()
      .from(scheduleItems)
      .where(and(eq(scheduleItems.channel, c), eq(scheduleItems.status, 'scheduled')))
      .orderBy(asc(scheduleItems.scheduledAt))
      .limit(1);
    let alvo = marcado;
    if (!alvo) {
      const hoje = bahiaDay(now);
      if ((await ocupacao(c, hoje)).cheio) throw new RuleError(409, 'teto_do_dia');
      [alvo] = await db.select().from(scheduleItems).where(and(eq(scheduleItems.channel, c), eq(scheduleItems.status, 'queued'))).orderBy(asc(scheduleItems.scheduledAt), asc(scheduleItems.id)).limit(1);
    }
    if (!alvo) return { itemId: null, desfecho: 'nada' };
    const [claimed] = await db
      .update(scheduleItems)
      .set({ status: 'publishing', scheduledAt: now, day: bahiaDay(now), updatedAt: now })
      .where(and(eq(scheduleItems.id, alvo.id), eq(scheduleItems.status, alvo.status)))
      .returning();
    if (!claimed) return { itemId: alvo.id, desfecho: 'nada' };
    deps.log({ type: 'agenda.publicar_agora', itemId: claimed.id, canal: c });
    try {
      return { itemId: claimed.id, desfecho: await processar(claimed) };
    } catch (e) {
      await encerrar(claimed.id, 'failed', { error: e instanceof Error ? e.message : String(e) });
      return { itemId: claimed.id, desfecho: 'failed' };
    }
  }

  /**
   * P27b: canal ligado sem nada para amanhã (fila vazia e nenhum horário marcado) → 1 aviso por canal por dia no
   * Telegram, a partir de `filaVaziaAviso`. Devolve os canais avisados agora.
   */
  async function avisarFilaVazia(): Promise<Channel[]> {
    const now = deps.now();
    if (!deps.notify || bahiaHHMM(now) < cfg.filaVaziaAviso) return [];
    const hoje = bahiaDay(now);
    const amanha = bahiaDay(new Date(now.getTime() + DIA_MS));
    const flags = await getFlags(db);
    const out: Channel[] = [];
    for (const c of CHANNELS.filter((x) => flags[`canal_${x}`])) {
      const [r] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(scheduleItems)
        .where(and(eq(scheduleItems.channel, c), sql`(${scheduleItems.status} = 'queued' or (${scheduleItems.status} = 'scheduled' and ${scheduleItems.day} = ${amanha}))`));
      if (r!.n > 0) continue;
      const msg = `📭 Fila do ${CANAL_NOME[c]} vazia amanhã: nada aprovado esperando horário nesse canal.`;
      const novo = await db.insert(alerts).values({ dedupeKey: `fila_vazia:${c}:${hoje}`, kind: 'fila_vazia', message: msg }).onConflictDoNothing().returning({ k: alerts.dedupeKey });
      if (novo.length === 0) continue;
      out.push(c);
      await deps.notify(msg).catch((e) => deps.log({ type: 'agenda.aviso_falhou', err: e instanceof Error ? e.message : String(e) }));
    }
    if (out.length > 0) deps.log({ type: 'agenda.fila_vazia', canais: out });
    return out;
  }

  async function agendaDoDia(day: string): Promise<{ dia: string; canais: Record<Channel, boolean>; fila: Record<Channel, number>; itens: AgendaItemView[] }> {
    const flags = await getFlags(db);
    const naFila = await db.select({ c: scheduleItems.channel, n: sql<number>`count(*)::int` }).from(scheduleItems).where(eq(scheduleItems.status, 'queued')).groupBy(scheduleItems.channel);
    const rows = await db
      .select({ i: scheduleItems, title: products.title, n: products.vitrineNumber, cat: products.category, v: approvalPackages.version })
      .from(scheduleItems)
      .innerJoin(approvalPackages, eq(approvalPackages.id, scheduleItems.packageId))
      .innerJoin(products, eq(products.id, approvalPackages.productId))
      .where(eq(scheduleItems.day, day))
      .orderBy(asc(scheduleItems.scheduledAt), asc(scheduleItems.channel));
    return {
      dia: day,
      canais: Object.fromEntries(CHANNELS.map((c) => [c, flags[`canal_${c}`]])) as Record<Channel, boolean>,
      fila: Object.fromEntries(CHANNELS.map((c) => [c, naFila.find((r) => r.c === c)?.n ?? 0])) as Record<Channel, number>,
      itens: rows.map((r) => ({
        id: r.i.id, canal: r.i.channel, hora: r.i.status === 'skipped' ? '--:--' : bahiaHHMM(r.i.scheduledAt), status: r.i.status, motivo: r.i.reason,
        produto: r.title, vitrine: r.n, categoria: r.cat, pacote: r.i.packageId, versao: r.v,
      })),
    };
  }

  /** Agenda do dia em texto curto para o Telegram (resumo das 20h). */
  async function textoAgenda(day: string): Promise<string> {
    const a = await agendaDoDia(day);
    const [, m, d] = day.split('-');
    const linhas = [`🗓️ Agenda de ${d}/${m}:`];
    const ligados = CHANNELS.filter((c) => a.canais[c]);
    for (const c of ligados) {
      const its = a.itens.filter((i) => i.canal === c && i.status === 'scheduled');
      linhas.push(`${CANAL_NOME[c]} (${its.length}/${cfg.canais[c].tetoDiario}):${its.length === 0 ? ' nada agendado' : ''}`);
      for (const i of its) linhas.push(`  ${i.hora} #${i.vitrine} ${i.produto.slice(0, 50)} (${i.categoria})`);
      if (a.fila[c] > 0) linhas.push(`  Na fila: ${a.fila[c]} (sai pelo mais antigo; expira em ${cfg.filaDias} dias)`);
    }
    const desligados = CHANNELS.filter((c) => !a.canais[c]).map((c) => CANAL_NOME[c]);
    if (ligados.length === 0) linhas.push('Nenhum canal ligado.');
    if (desligados.length > 0) linhas.push(`Canais desligados: ${desligados.join(', ')}.`);
    const pulados = a.itens.filter((i) => i.status === 'skipped').length;
    if (pulados > 0) linhas.push(`${pulados} item(ns) ficaram de fora (sem horário ou regra).`);
    return linhas.join('\n');
  }

  const hoje = () => bahiaDay(deps.now());

  /** P14: capacidade diária somada dos canais ligados; null quando nenhum está ligado. */
  async function capacidadeLigada(): Promise<number | null> {
    const flags = await getFlags(db);
    const ligados = CHANNELS.filter((c) => flags[`canal_${c}`]);
    return ligados.length === 0 ? null : capacidadeDiaria(cfg, ligados);
  }

  return { planejar, planejarCanais, publicarAgora, avisarFilaVazia, preencher, prepararStories, capacidadeLigada, pausarCanal, retomarCanal, payloadDeTeste, payloadStoryDeTeste, previaStory, cancelarPacote, despachar, agendaDoDia, textoAgenda, hoje };
}

export type AgendaService = ReturnType<typeof createAgendaService>;
