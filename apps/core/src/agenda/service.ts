// Agendador de publicações (Task P13).
//
// Planejar (ao aprovar um pacote, manual ou automático): um item por canal LIGADO (flag canal_<nome>), no próximo
// horário livre do dia da agenda do canal (config/agenda.json). Regras, na ordem: o mesmo produto não repete no
// mesmo canal em N dias; teto diário do canal; teto compartilhado (Instagram); no máximo N produtos do mesmo
// vendedor por canal por dia; variedade de categoria (evita a mesma categoria em horários vizinhos). Sem horário
// livre no dia → `skipped` (nunca rola para o dia seguinte). Idempotente: um item por (pacote, canal).
//
// Despachar (relógio do Core): itens vencidos → pacote ainda aprovado e na versão atual → no prazo e fora do
// silêncio → preço conferido há ≤ 60 min (senão recheck na API) → preço igual ao do pacote aprovado → publicador
// do canal. Preço mudou → `changed` (o pacote todo), pedido de novo criativo e 1 aviso "preço mudou, reaprove".
// Nesta task todo publicador é dry-run: grava o que seria publicado e não chama rede social nenhuma.
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lte, ne, sql } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { agentCandidates, approvalPackages, captions, CHANNELS, creativeRequests, listings, media, products, publications, renderJobs, scheduleItems } from '../db/schema.js';
import { RuleError } from '../errors.js';
import { getFlags } from '../services/flags.js';
import { bahiaDay } from '../time.js';
import { bahiaHHMM, bahiaInstante, diaDaAgenda, emSilencio, slotsDoDia, type AgendaConfig, type Channel } from './config.js';

export type ItemRow = typeof scheduleItems.$inferSelect;
type PackageRow = typeof approvalPackages.$inferSelect;

/** O que sai (ou sairia) numa publicação. */
export interface PublishPayload {
  canal: Channel;
  rede: string;
  scheduleItemId: string;
  productId: string;
  vitrine: number;
  produto: string;
  texto: string;
  midia: { tipo: 'photo' | 'video'; caminho: string };
  link: string;
  precoCents: number;
}

/** Interface única por canal. P14/P15 trocam o dry-run pelo publicador real. */
export interface Publisher {
  readonly dryRun: boolean;
  publish(p: PublishPayload): Promise<{ externalId: string | null }>;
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
  /** Aviso no Telegram ("preço mudou, reaprove"). */
  notify?: ((text: string) => Promise<void>) | undefined;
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
const DIA_MS = 86_400_000;
const isUnique = (e: unknown): boolean => {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === '23505' || err?.cause?.code === '23505';
};
export const brl = (cents: number | null): string =>
  cents === null ? 's/ preço' : `R$ ${(cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const CANAL_NOME: Record<Channel, string> = { whatsapp: 'WhatsApp', instagram_reels: 'Reels', instagram_stories: 'Stories', tiktok: 'TikTok' };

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

  type Escolha = { status: 'scheduled'; day: string; at: Date } | { status: 'skipped'; day: string; reason: string };

  /** Aplica as regras do canal para o produto e escolhe o horário. `ocupadosExtra`: horários que deram conflito. */
  async function escolher(c: Channel, prod: { id: string; category: string }, shopId: string | undefined, now: Date, ocupadosExtra: Set<number>): Promise<Escolha> {
    const day = diaDaAgenda(cfg, c, now);
    const todos = slotsDoDia(cfg, c, day);
    const janela = new Date(bahiaInstante(day, '00:00').getTime() - cfg.repeticaoDias * DIA_MS);
    const [rep] = await db
      .select({ id: scheduleItems.id })
      .from(scheduleItems)
      .where(and(eq(scheduleItems.productId, prod.id), eq(scheduleItems.channel, c), inArray(scheduleItems.status, [...ATIVOS]), gt(scheduleItems.scheduledAt, janela)))
      .limit(1);
    if (rep) return { status: 'skipped', day, reason: `repeticao_${cfg.repeticaoDias}d` };

    const doDia = await db
      .select({ at: scheduleItems.scheduledAt, productId: scheduleItems.productId, category: products.category })
      .from(scheduleItems)
      .innerJoin(products, eq(products.id, scheduleItems.productId))
      .where(and(eq(scheduleItems.channel, c), eq(scheduleItems.day, day), inArray(scheduleItems.status, [...ATIVOS])));
    if (doDia.length >= cfg.canais[c].tetoDiario) return { status: 'skipped', day, reason: 'teto_diario' };
    for (const t of cfg.tetosCompartilhados.filter((x) => x.canais.includes(c))) {
      const [n] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(scheduleItems)
        .where(and(inArray(scheduleItems.channel, t.canais), eq(scheduleItems.day, day), inArray(scheduleItems.status, [...ATIVOS])));
      if (n!.n >= t.tetoDiario) return { status: 'skipped', day, reason: `teto_compartilhado:${t.nome}` };
    }
    if (shopId !== undefined) {
      const lojas = await vendedorDe(doDia.map((d) => d.productId!).filter(Boolean));
      if (doDia.filter((d) => lojas.get(d.productId!) === shopId).length >= cfg.maxPorVendedorPorCanalPorDia) return { status: 'skipped', day, reason: 'teto_vendedor' };
    }

    const catPorHora = new Map(doDia.map((d) => [d.at.getTime(), d.category]));
    const livres = todos
      .map((at, i) => ({ at, i }))
      .filter(({ at }) => at > now && !emSilencio(cfg, c, at) && !catPorHora.has(at.getTime()) && !ocupadosExtra.has(at.getTime()));
    if (livres.length === 0) return { status: 'skipped', day, reason: 'sem_horario' };
    // Variedade: o horário com menos vizinhos da mesma categoria; empate → o mais cedo.
    const iguais = (i: number) => [todos[i - 1], todos[i + 1]].filter((v) => v !== undefined && catPorHora.get(v.getTime()) === prod.category).length;
    const melhor = livres.reduce((a, b) => (iguais(b.i) < iguais(a.i) ? b : a));
    return { status: 'scheduled', day, at: melhor.at };
  }

  /** Gera os itens do pacote aprovado (um por canal ligado). Idempotente. Devolve os itens do pacote. */
  async function planejar(packageId: string): Promise<ItemRow[]> {
    const [pkg] = await db.select().from(approvalPackages).where(eq(approvalPackages.id, packageId));
    if (!pkg) throw new RuleError(404, 'package_not_found');
    if (pkg.status !== 'approved' || pkg.version < (await ultimaVersao(pkg.productId))) return [];
    const flags = await getFlags(db);
    const ligados = CHANNELS.filter((c) => flags[`canal_${c}`]);
    if (ligados.length === 0) return [];
    const [prod] = await db.select({ id: products.id, category: products.category }).from(products).where(eq(products.id, pkg.productId));
    const [listing] = await db.select({ platform: listings.platform }).from(listings).where(eq(listings.productId, pkg.productId)).orderBy(asc(listings.platform));
    const shopId = (await vendedorDe([pkg.productId])).get(pkg.productId);
    const now = deps.now();

    // Versão nova aprovada: o que a versão velha ainda não publicou sai da agenda.
    await db
      .update(scheduleItems)
      .set({ status: 'cancelled', reason: 'nova_versao', updatedAt: now })
      .where(and(eq(scheduleItems.productId, pkg.productId), ne(scheduleItems.packageId, pkg.id), eq(scheduleItems.status, 'scheduled')));

    for (const c of ligados) {
      const [existe] = await db.select({ id: scheduleItems.id }).from(scheduleItems).where(and(eq(scheduleItems.packageId, pkg.id), eq(scheduleItems.channel, c)));
      if (existe) continue;
      const base = { packageId: pkg.id, productId: pkg.productId, network: cfg.canais[c].rede, channel: c, platform: listing?.platform ?? null, mode: pkg.autoApproved ? ('auto' as const) : ('semi' as const) };
      const conflitos = new Set<number>();
      for (let tentativa = 0; tentativa < 5; tentativa++) {
        const e = await escolher(c, prod!, shopId, now, conflitos);
        try {
          await db.insert(scheduleItems).values(
            e.status === 'scheduled'
              ? { ...base, scheduledAt: e.at, day: e.day, status: 'scheduled' }
              : { ...base, scheduledAt: now, day: e.day, status: 'skipped', reason: e.reason },
          );
          deps.log({ type: 'agenda.planejado', packageId: pkg.id, canal: c, status: e.status, ...(e.status === 'scheduled' ? { at: e.at.toISOString() } : { reason: e.reason }) });
          break;
        } catch (err) {
          if (!isUnique(err)) throw err;
          // Outro pacote pegou o mesmo horário (ou o mesmo pacote foi planejado ao mesmo tempo): tenta de novo.
          const [ja] = await db.select({ id: scheduleItems.id }).from(scheduleItems).where(and(eq(scheduleItems.packageId, pkg.id), eq(scheduleItems.channel, c)));
          if (ja) break;
          if (e.status === 'scheduled') conflitos.add(e.at.getTime());
        }
      }
    }
    return db.select().from(scheduleItems).where(eq(scheduleItems.packageId, pkg.id)).orderBy(asc(scheduleItems.scheduledAt));
  }

  /** Tira da agenda o que o pacote ainda não publicou (reprovado depois). */
  async function cancelarPacote(packageId: string, reason: string): Promise<number> {
    const rows = await db
      .update(scheduleItems)
      .set({ status: 'cancelled', reason, updatedAt: deps.now() })
      .where(and(eq(scheduleItems.packageId, packageId), eq(scheduleItems.status, 'scheduled')))
      .returning({ id: scheduleItems.id });
    return rows.length;
  }

  async function encerrar(id: string, status: 'skipped' | 'cancelled' | 'failed' | 'published', o: { reason?: string; error?: string } = {}) {
    await db.update(scheduleItems).set({ status, reason: o.reason ?? null, error: o.error ?? null, updatedAt: deps.now() }).where(eq(scheduleItems.id, id));
  }

  async function montarPayload(item: ItemRow, pkg: PackageRow, listing: typeof listings.$inferSelect): Promise<PublishPayload | null> {
    const c = item.channel!;
    const [prod] = await db.select().from(products).where(eq(products.id, pkg.productId));
    const redesLegenda = c === 'whatsapp' ? ['whatsapp'] : c === 'tiktok' ? ['tiktok', 'instagram'] : ['instagram'];
    const caps = await db.select().from(captions).where(and(eq(captions.productId, pkg.productId), inArray(captions.network, redesLegenda as ('whatsapp' | 'tiktok' | 'instagram')[]))).orderBy(desc(captions.createdAt));
    const legenda = redesLegenda.map((r) => caps.find((x) => x.network === r)).find(Boolean);
    let midia: PublishPayload['midia'] | null = null;
    if (c === 'whatsapp' || c === 'instagram_stories') {
      const [foto] = await db.select({ path: media.path }).from(media).where(and(eq(media.productId, pkg.productId), eq(media.kind, 'photo'), isNull(media.deletedAt))).orderBy(asc(media.createdAt)).limit(1);
      if (foto) midia = { tipo: 'photo', caminho: foto.path };
    } else {
      const [video] = await db
        .select({ path: media.path })
        .from(renderJobs)
        .innerJoin(media, eq(media.id, renderJobs.mediaId))
        .where(and(eq(renderJobs.productId, pkg.productId), eq(renderJobs.status, 'done'), isNull(media.deletedAt)))
        .orderBy(desc(renderJobs.finishedAt))
        .limit(1);
      if (video) midia = { tipo: 'video', caminho: video.path };
    }
    if (!midia || !legenda || !prod) return null;
    return {
      canal: c, rede: item.network, scheduleItemId: item.id, productId: prod.id, vitrine: prod.vitrineNumber, produto: prod.title,
      texto: legenda.text, midia, link: listing.affiliateUrl, precoCents: listing.priceCents!,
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
    if (now.getTime() - item.scheduledAt.getTime() > cfg.toleranciaAtrasoMin * 60_000) {
      await encerrar(item.id, 'skipped', { reason: 'atrasado' });
      return 'skipped';
    }
    if (emSilencio(cfg, c, now)) {
      await encerrar(item.id, 'skipped', { reason: 'janela_silencio' });
      return 'skipped';
    }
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
    const payload = await montarPayload(item, pkg, listing);
    if (!payload) {
      await encerrar(item.id, 'skipped', { reason: 'sem_midia_ou_legenda' });
      return 'skipped';
    }
    const pub = deps.publishers[c];
    try {
      const r = await pub.publish(payload);
      await db.transaction(async (tx) => {
        await tx.insert(publications).values({ scheduleItemId: item.id, network: item.network, channel: c, dryRun: pub.dryRun, payload, externalId: r.externalId, publishedAt: now });
        await tx.update(scheduleItems).set({ status: 'published', updatedAt: now }).where(eq(scheduleItems.id, item.id));
      });
      deps.log({ type: pub.dryRun ? 'agenda.dry_run' : 'agenda.publicado', itemId: item.id, canal: c, vitrine: payload.vitrine });
      return 'published';
    } catch (e) {
      await encerrar(item.id, 'failed', { error: e instanceof Error ? e.message : String(e) });
      return 'failed';
    }
  }

  /** Preço mudou: o pacote todo sai da agenda (`changed`), pede novo criativo com o preço novo e avisa uma vez. */
  async function precoMudou(pkg: PackageRow, de: number | null, para: number | null) {
    const now = deps.now();
    await db
      .update(scheduleItems)
      .set({ status: 'changed', reason: 'preco_mudou', updatedAt: now })
      .where(and(eq(scheduleItems.packageId, pkg.id), inArray(scheduleItems.status, ['scheduled', 'publishing'])));
    const novo = await db.insert(creativeRequests).values({ productId: pkg.productId, sourcePackageId: pkg.id, createdAt: now }).onConflictDoNothing({ target: creativeRequests.sourcePackageId }).returning({ id: creativeRequests.id });
    deps.log({ type: 'agenda.preco_mudou', packageId: pkg.id, de, para });
    if (novo.length > 0 && deps.notify) {
      const [p] = await db.select({ n: products.vitrineNumber, t: products.title }).from(products).where(eq(products.id, pkg.productId));
      await deps
        .notify(`💸 Preço mudou, reaprove: #${p?.n} ${p?.t.slice(0, 70)}\nDe ${brl(de)} para ${brl(para)}. Os horários dele saíram da agenda; o vídeo novo, com o preço novo, chega aqui para aprovar.`)
        .catch((e) => deps.log({ type: 'agenda.aviso_falhou', err: e instanceof Error ? e.message : String(e) }));
    }
  }

  async function despachar(): Promise<DespachoResult> {
    const out: DespachoResult = { published: 0, skipped: 0, changed: 0, cancelled: 0, failed: 0 };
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
      try {
        out[await processar(claimed)]++;
      } catch (e) {
        await encerrar(claimed.id, 'failed', { error: e instanceof Error ? e.message : String(e) });
        out.failed++;
      }
    }
    return out;
  }

  async function agendaDoDia(day: string): Promise<{ dia: string; canais: Record<Channel, boolean>; itens: AgendaItemView[] }> {
    const flags = await getFlags(db);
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
    }
    const desligados = CHANNELS.filter((c) => !a.canais[c]).map((c) => CANAL_NOME[c]);
    if (ligados.length === 0) linhas.push('Nenhum canal ligado.');
    if (desligados.length > 0) linhas.push(`Canais desligados: ${desligados.join(', ')}.`);
    const pulados = a.itens.filter((i) => i.status === 'skipped').length;
    if (pulados > 0) linhas.push(`${pulados} item(ns) ficaram de fora (sem horário ou regra).`);
    return linhas.join('\n');
  }

  const hoje = () => bahiaDay(deps.now());

  return { planejar, cancelarPacote, despachar, agendaDoDia, textoAgenda, hoje };
}

export type AgendaService = ReturnType<typeof createAgendaService>;
