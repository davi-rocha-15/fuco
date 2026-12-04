// Vídeos animados (Task P27a): os MP4 do ~/fuco-videos entram na agenda.
//
// Importar (`fuco animados importar` copia o MP4 para o MEDIA_ROOT e chama POST /v1/animados): idempotente pelo
// sha256; o vídeo segue a regra (9:16, ≤ 60 s, H.264 + AAC); todos os produtos aprovados e vigentes; a legenda
// sugerida passa pelo Revisor. Vira um criativo `animado` (modelo A/B/C/D) ligado aos produtos, em ordem.
// Aprovar: UM pacote no Telegram por lote ("Lote de N vídeos animados"): Aprovar todos / Ver um a um. Aprovado
// (`ready`) entra no planejador por canal (agenda/service.ts), que monta a legenda na hora de publicar.
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import { and, asc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import { MODELO_LETRAS, MODELOS_ANIMADO, MODELOS_COM_PRECO_NA_TELA, validarVideoAnimado, type ModeloAnimado, type ProbeAnimado } from '@fuco/shared';
import { z } from 'zod';
import type { Db } from '../db/client.js';
import { animadoLotes, approvalPackages, creativeProducts, creatives, listings, media, products } from '../db/schema.js';
import { RuleError } from '../errors.js';
import { reviewPackageInput, type ReviewRules } from '../review/rules.js';
import { getFlags } from '../services/flags.js';
import { nomeCurto } from '../agentes/aberturas.js';
import { bahiaDay } from '../time.js';
import { alerts } from '../db/schema.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const SHA = /^[0-9a-f]{64}$/;

export const importarSchema = z.object({
  /** Nome do arquivo de origem (só para o log e o resumo). */
  arquivo: z.string().min(1).max(300),
  sha256: z.string().regex(SHA),
  /** Relativo ao MEDIA_ROOT: produtos/<id do principal>/video/<sha256>.mp4. */
  caminho: z.string().min(1).max(300),
  tamanhoBytes: z.number().int().positive(),
  probe: z.object({
    width: z.number().int().min(0),
    height: z.number().int().min(0),
    durationMs: z.number().int().min(0),
    videoCodec: z.string().nullable(),
    audioCodec: z.string().nullable(),
  }),
  modelo: z.enum(MODELO_LETRAS as [ModeloAnimado, ...ModeloAnimado[]]),
  productIds: z.array(z.string().regex(UUID)).min(1).max(10),
  legenda: z.string().min(1).max(2200),
});
export type ImportarInput = z.infer<typeof importarSchema>;

type Notify = (text: string, buttons?: { text: string; data: string }[][]) => Promise<void>;

export interface AnimadosDeps {
  db: Db;
  rules: ReviewRules;
  now: () => Date;
  /** MEDIA_ROOT. Sem ele, importar responde 503. */
  mediaRoot: string | undefined;
  notify: () => Notify | undefined;
  notifyVideo: () => ((path: string, caption: string) => Promise<void>) | undefined;
  /** Aprovou algum: o planejador por canal roda já (sem esperar a hora cheia). */
  onAprovado?: (() => Promise<unknown>) | undefined;
  log: (o: Record<string, unknown>) => void;
}

/** Pacote aprovado e vigente (a versão mais nova do produto, aprovada). null = não vigente. */
export async function pacoteVigente(db: Db, productId: string): Promise<typeof approvalPackages.$inferSelect | null> {
  const [p] = await db
    .select({ pkg: approvalPackages, status: products.status })
    .from(approvalPackages)
    .innerJoin(products, eq(products.id, approvalPackages.productId))
    .where(eq(approvalPackages.productId, productId))
    .orderBy(sql`${approvalPackages.version} desc`)
    .limit(1);
  return p && p.pkg.status === 'approved' && p.status !== 'archived' ? p.pkg : null;
}

/** Produtos do criativo animado, em ordem (0 = principal). */
export async function produtosDoAnimado(db: Db, creativeId: string): Promise<string[]> {
  const rows = await db.select().from(creativeProducts).where(eq(creativeProducts.creativeId, creativeId)).orderBy(asc(creativeProducts.position));
  return rows.map((r) => r.productId);
}

const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase('pt-BR');

function sha256Arquivo(path: string): Promise<string> {
  return new Promise((ok, fail) => {
    const h = createHash('sha256');
    createReadStream(path).on('data', (c) => h.update(c)).on('error', fail).on('end', () => ok(h.digest('hex')));
  });
}

const isUnique = (e: unknown): boolean => {
  const err = e as { code?: string; cause?: { code?: string } };
  return err?.code === '23505' || err?.cause?.code === '23505';
};

export function createAnimadosService(deps: AnimadosDeps) {
  const { db, now } = deps;

  async function existente(sha: string): Promise<string | null> {
    const [c] = await db.select({ id: creatives.id }).from(creatives).where(eq(creatives.sha256, sha));
    return c?.id ?? null;
  }

  /** Revisor na legenda sugerida: promessa, preço inventado, link, emoji, #publi e "Feito com IA". */
  async function revisarLegenda(legenda: string, productIds: string[]): Promise<string[]> {
    const ls = await db.select().from(listings).where(inArray(listings.productId, productIds));
    const r = reviewPackageInput(
      {
        listings: ls.map((l) => ({ platform: l.platform, affiliateUrl: l.affiliateUrl, priceCents: l.priceCents, originalPriceCents: l.originalPriceCents, priceCheckedAt: l.priceCheckedAt })),
        captions: [{ network: 'instagram', text: legenda }],
        videos: [],
      },
      deps.rules,
      now(),
    );
    const msgs = r.problems.filter((p) => p.where === 'caption').map((p) => p.message);
    if (!fold(legenda).includes(fold(deps.rules.rotuloIa))) msgs.push(`vídeo feito com IA e legenda sem "${deps.rules.rotuloIa}"`);
    return msgs;
  }

  async function importar(input: ImportarInput): Promise<{ id: string; novo: boolean }> {
    const ja = await existente(input.sha256);
    if (ja) return { id: ja, novo: false };
    const problemas = validarVideoAnimado(input.probe as ProbeAnimado);
    if (problemas.length > 0) throw new RuleError(422, 'video_invalido', problemas.join(', '));
    if (new Set(input.productIds).size !== input.productIds.length) throw new RuleError(422, 'produto_repetido');
    for (const id of input.productIds) {
      if (!(await pacoteVigente(db, id))) throw new RuleError(422, 'produto_nao_vigente', id);
    }
    const principal = input.productIds[0]!;
    if (!deps.mediaRoot) throw new RuleError(503, 'media_not_configured');
    const esperado = `produtos/${principal}/video/${input.sha256}.mp4`;
    if (input.caminho !== esperado) throw new RuleError(422, 'caminho_invalido', `esperado ${esperado}`);
    const root = resolve(deps.mediaRoot);
    const abs = resolve(root, input.caminho);
    if (!abs.startsWith(root + sep)) throw new RuleError(422, 'caminho_invalido');
    let tamanho: number;
    try {
      tamanho = (await stat(abs)).size;
    } catch {
      throw new RuleError(422, 'arquivo_nao_encontrado', input.caminho);
    }
    if ((await sha256Arquivo(abs)) !== input.sha256) throw new RuleError(422, 'sha256_diferente');
    const legenda = input.legenda.trim();
    const rev = await revisarLegenda(legenda, input.productIds);
    if (rev.length > 0) throw new RuleError(422, 'review_failed', rev.join('; '));

    try {
      const id = await db.transaction(async (tx) => {
        const [m] = await tx
          .insert(media)
          .values({ productId: principal, kind: 'video', path: input.caminho, sha256: input.sha256, origin: 'animado', license: 'vídeo animado próprio (~/fuco-videos)', mimeType: 'video/mp4', sizeBytes: tamanho, durationMs: input.probe.durationMs })
          .returning({ id: media.id });
        const [c] = await tx
          .insert(creatives)
          .values({ productId: principal, kind: 'animado', mediaId: m!.id, modelo: input.modelo, sha256: input.sha256, legenda, status: 'pending' })
          .returning({ id: creatives.id });
        await tx.insert(creativeProducts).values(input.productIds.map((productId, position) => ({ creativeId: c!.id, productId, position })));
        return c!.id;
      });
      deps.log({ type: 'animados.importado', creativeId: id, arquivo: input.arquivo, modelo: input.modelo, produtos: input.productIds.length });
      return { id, novo: true };
    } catch (e) {
      // Duas importações do mesmo arquivo ao mesmo tempo: a segunda devolve a primeira.
      if (isUnique(e)) {
        const id = await existente(input.sha256);
        if (id) return { id, novo: false };
      }
      throw e;
    }
  }

  async function resumoDe(creativeId: string): Promise<string> {
    const [c] = await db.select().from(creatives).where(eq(creatives.id, creativeId));
    const rows = await db
      .select({ n: products.vitrineNumber, t: products.title })
      .from(creativeProducts)
      .innerJoin(products, eq(products.id, creativeProducts.productId))
      .where(eq(creativeProducts.creativeId, creativeId))
      .orderBy(asc(creativeProducts.position));
    return `Modelo ${c?.modelo} · ${rows.map((r) => `#${r.n} ${r.t.slice(0, 40)}`).join(' + ')}`;
  }

  /** Envia o pacote do lote ao Telegram. Falhou: fica `pending` e volta no próximo `enviarPendentes`. */
  async function enviarLote(loteId: string): Promise<boolean> {
    // P27c: com a auto-aprovação ligada, o lote entra direto (e o aviso diz isso, sem botões).
    if ((await getFlags(db)).aprovacao_automatica) return autoAprovarLote(loteId);
    const notify = deps.notify();
    const cs = await db.select({ id: creatives.id }).from(creatives).where(eq(creatives.loteId, loteId)).orderBy(asc(creatives.createdAt), asc(creatives.id));
    if (!notify || cs.length === 0) return false;
    const linhas = [`🎬 Lote de ${cs.length} vídeos animados`, ''];
    for (const [i, c] of cs.entries()) linhas.push(`${i + 1}. ${await resumoDe(c.id)}`);
    linhas.push('', 'Sem preço no vídeo: a legenda sai na hora de publicar, com o preço conferido.');
    try {
      await notify(linhas.join('\n').slice(0, 4000), [[{ text: '✅ Aprovar todos', data: `al:${loteId}:a` }, { text: '👀 Ver um a um', data: `al:${loteId}:v` }]]);
      await db.update(animadoLotes).set({ status: 'sent', sentAt: now(), sendError: null, sendAttempts: sql`${animadoLotes.sendAttempts} + 1` }).where(eq(animadoLotes.id, loteId));
      return true;
    } catch (e) {
      await db.update(animadoLotes).set({ sendError: e instanceof Error ? e.message.slice(0, 300) : String(e), sendAttempts: sql`${animadoLotes.sendAttempts} + 1` }).where(eq(animadoLotes.id, loteId));
      deps.log({ type: 'animados.lote_envio_falhou', loteId, err: e instanceof Error ? e.message : String(e) });
      return false;
    }
  }

  async function autoAprovarLote(loteId: string): Promise<boolean> {
    const n = await aprovarLote(loteId);
    deps.log({ type: 'animados.lote_auto', loteId, aprovados: n });
    const notify = deps.notify();
    let ok = true;
    if (notify && n > 0) {
      const cs = await db.select({ id: creatives.id }).from(creatives).where(eq(creatives.loteId, loteId)).orderBy(asc(creatives.createdAt), asc(creatives.id));
      const linhas = [`🎬 Lote de ${cs.length} vídeos animados aprovado automaticamente (auto-aprovação ligada): entram na agenda.`, ''];
      for (const [i, c] of cs.entries()) linhas.push(`${i + 1}. ${await resumoDe(c.id)}`);
      ok = await notify(linhas.join('\n').slice(0, 4000)).then(() => true, (e) => (deps.log({ type: 'animados.lote_envio_falhou', loteId, err: e instanceof Error ? e.message : String(e) }), false));
    }
    await db.update(animadoLotes).set({ status: 'sent', sentAt: now(), sendAttempts: sql`${animadoLotes.sendAttempts} + 1`, ...(ok ? { sendError: null } : { sendError: 'aviso_falhou' }) }).where(eq(animadoLotes.id, loteId));
    return true;
  }

  /**
   * P27c: insumos da fábrica (~/fuco-videos/insumos): produtos aprovados e vigentes com foto. `novo` = ainda sem
   * vídeo animado. Benefício: a 1ª frase da descrição do anúncio (a fábrica só tira selo do que está escrito).
   */
  async function insumos() {
    const vig = await db
      .select({ id: products.id, title: products.title, category: products.category })
      .from(approvalPackages)
      .innerJoin(products, eq(products.id, approvalPackages.productId))
      .where(and(eq(approvalPackages.status, 'approved'), sql`${products.status} <> 'archived'`, sql`${approvalPackages.version} = (select max(p2.version) from approval_packages p2 where p2.product_id = ${approvalPackages.productId})`))
      .orderBy(asc(products.vitrineNumber));
    if (vig.length === 0) return { produtos: [], refazer: [] };
    const ids = vig.map((v) => v.id);
    const fotos = await db.select({ p: media.productId, path: media.path }).from(media).where(and(inArray(media.productId, ids), eq(media.kind, 'photo'), isNull(media.deletedAt), eq(media.mimeType, 'image/jpeg'))).orderBy(asc(media.createdAt));
    const fotoDe = new Map<string, string>();
    for (const f of fotos) if (!fotoDe.has(f.p)) fotoDe.set(f.p, f.path);
    const ls = await db.select({ p: listings.productId, d: listings.description }).from(listings).where(inArray(listings.productId, ids)).orderBy(asc(listings.platform));
    const descDe = new Map<string, string>();
    for (const l of ls) if (l.d && !descDe.has(l.p)) descDe.set(l.p, l.d);
    const com = new Set((await db.select({ p: creativeProducts.productId }).from(creativeProducts).innerJoin(creatives, eq(creatives.id, creativeProducts.creativeId)).where(and(inArray(creativeProducts.productId, ids), sql`${creatives.status} <> 'discarded'`))).map((r) => r.p));
    const frase = (d: string | undefined, t: string) => {
      const x = (d ?? '').replace(/\s+/g, ' ').trim().split(/(?<=[.!?])\s/)[0] ?? '';
      return (x.length >= 15 ? x : t).slice(0, 160);
    };
    // P27e: animados com preço na tela descartados porque o preço mudou → refazer, se todos os produtos seguem
    // aprovados e vigentes (com foto) e ainda não saiu um vídeo novo do mesmo modelo para eles.
    const descartados = await db
      .select({ id: creatives.id, modelo: creatives.modelo, createdAt: creatives.createdAt })
      .from(creatives)
      .where(and(eq(creatives.status, 'discarded'), eq(creatives.descarteMotivo, 'preco_mudou'), inArray(creatives.modelo, [...MODELOS_COM_PRECO_NA_TELA])));
    const refazer: { creativeId: string; modelo: ModeloAnimado; nome: string; productIds: string[] }[] = [];
    const vistos = new Set<string>();
    for (const d of descartados) {
      const pids = (await db.select({ p: creativeProducts.productId }).from(creativeProducts).where(eq(creativeProducts.creativeId, d.id)).orderBy(asc(creativeProducts.position))).map((r) => r.p);
      if (pids.length === 0 || !pids.every((p) => ids.includes(p) && fotoDe.has(p))) continue;
      const chave = `${d.modelo}:${pids.join(',')}`;
      if (vistos.has(chave)) continue;
      const [novo] = await db
        .select({ id: creatives.id })
        .from(creatives)
        .innerJoin(creativeProducts, and(eq(creativeProducts.creativeId, creatives.id), eq(creativeProducts.position, 0)))
        .where(and(eq(creatives.modelo, d.modelo!), eq(creativeProducts.productId, pids[0]!), sql`${creatives.status} <> 'discarded'`, gt(creatives.createdAt, d.createdAt)))
        .limit(1);
      if (novo) continue;
      vistos.add(chave);
      refazer.push({ creativeId: d.id, modelo: d.modelo!, nome: MODELOS_ANIMADO[d.modelo!], productIds: pids });
    }
    return {
      refazer,
      produtos: vig
        .filter((v) => fotoDe.has(v.id))
        .map((v) => {
          const n = nomeCurto(v.title) || v.title.slice(0, 40);
          return { id: v.id, nome: n.charAt(0).toLocaleUpperCase('pt-BR') + n.slice(1), categoria: v.category, beneficio: frase(descDe.get(v.id), v.title), foto: fotoDe.get(v.id)!, novo: !com.has(v.id) };
        }),
    };
  }

  /** P27c: aviso da fábrica (render falhou, 0 vídeos com produto novo). 1 por motivo por dia. */
  async function alertaFabrica(motivo: 'render_falhou' | 'zero_videos' | 'importar_falhou', detalhe: string): Promise<boolean> {
    const msg = { render_falhou: '🏭 Fábrica de animados: o render falhou.', zero_videos: '🏭 Fábrica de animados: 0 vídeos novos, mas há produto aprovado sem vídeo.', importar_falhou: '🏭 Fábrica de animados: a importação falhou.' }[motivo];
    const texto = `${msg}\n${detalhe.slice(0, 600)}`;
    const novo = await db.insert(alerts).values({ dedupeKey: `fabrica:${motivo}:${bahiaDay(now())}`, kind: 'fabrica_animados', message: texto.slice(0, 1000) }).onConflictDoNothing().returning({ k: alerts.dedupeKey });
    if (novo.length === 0) return false;
    deps.log({ type: 'animados.alerta', motivo });
    await deps.notify()?.(texto).catch((e) => deps.log({ type: 'animados.alerta_falhou', err: e instanceof Error ? e.message : String(e) }));
    return true;
  }

  /** Junta os importados que ainda não têm lote num lote só e manda UM pacote ao Telegram. */
  async function criarLote(): Promise<{ id: string | null; total: number; enviado: boolean }> {
    return db
      .transaction(async (tx) => {
        const soltos = await tx
          .select({ id: creatives.id })
          .from(creatives)
          .where(and(eq(creatives.kind, 'animado'), eq(creatives.status, 'pending'), isNull(creatives.loteId)))
          .for('update', { skipLocked: true });
        if (soltos.length === 0) return { id: null, total: 0 };
        const [l] = await tx.insert(animadoLotes).values({}).returning({ id: animadoLotes.id });
        await tx.update(creatives).set({ loteId: l!.id }).where(inArray(creatives.id, soltos.map((s) => s.id)));
        return { id: l!.id, total: soltos.length };
      })
      .then(async (r) => {
        if (!r.id) return { ...r, enviado: false };
        deps.log({ type: 'animados.lote', loteId: r.id, total: r.total });
        return { ...r, enviado: await enviarLote(r.id) };
      });
  }

  /** Lotes que ainda não saíram (Telegram fora na hora): tenta de novo. */
  async function enviarPendentes(): Promise<number> {
    const ls = await db.select({ id: animadoLotes.id }).from(animadoLotes).where(and(eq(animadoLotes.status, 'pending'), sql`${animadoLotes.sendAttempts} < 5`));
    let n = 0;
    for (const l of ls) if (await enviarLote(l.id)) n++;
    return n;
  }

  /** Decide um vídeo (só se ainda pendente). Devolve se mudou. */
  async function decidir(creativeId: string, aprovar: boolean): Promise<boolean> {
    const r = await db
      .update(creatives)
      .set({ status: aprovar ? 'ready' : 'discarded', decidedAt: now() })
      .where(and(eq(creatives.id, creativeId), eq(creatives.kind, 'animado'), eq(creatives.status, 'pending')))
      .returning({ id: creatives.id });
    if (r.length > 0) deps.log({ type: aprovar ? 'animados.aprovado' : 'animados.reprovado', creativeId });
    return r.length > 0;
  }

  async function planejar(): Promise<void> {
    try {
      await deps.onAprovado?.();
    } catch (e) {
      deps.log({ type: 'animados.planejar_falhou', err: e instanceof Error ? e.message : String(e) });
    }
  }

  async function aprovarLote(loteId: string): Promise<number> {
    const cs = await db.select({ id: creatives.id }).from(creatives).where(and(eq(creatives.loteId, loteId), eq(creatives.status, 'pending')));
    let n = 0;
    for (const c of cs) if (await decidir(c.id, true)) n++;
    if (n > 0) await planejar();
    return n;
  }

  /** Manda cada vídeo pendente do lote, com Aprovar / Reprovar. */
  async function verUmAUm(loteId: string): Promise<number> {
    const notify = deps.notify();
    const video = deps.notifyVideo();
    if (!notify || !video || !deps.mediaRoot) throw new RuleError(503, 'telegram_nao_configurado');
    const cs = await db
      .select({ id: creatives.id, legenda: creatives.legenda, path: media.path })
      .from(creatives)
      .innerJoin(media, eq(media.id, creatives.mediaId))
      .where(and(eq(creatives.loteId, loteId), eq(creatives.status, 'pending')))
      .orderBy(asc(creatives.createdAt), asc(creatives.id));
    for (const [i, c] of cs.entries()) {
      await video(join(deps.mediaRoot, c.path), `${i + 1}/${cs.length} · ${await resumoDe(c.id)}`.slice(0, 1024));
      await notify(`${i + 1}/${cs.length} · legenda sugerida:\n\n${c.legenda ?? ''}`.slice(0, 4000), [[{ text: '✅ Aprovar', data: `an:${c.id}:a` }, { text: '❌ Reprovar', data: `an:${c.id}:r` }]]);
    }
    return cs.length;
  }

  const CB_LOTE = /^al:([0-9a-f-]{36}):([av])$/;
  const CB_UM = /^an:([0-9a-f-]{36}):([ar])$/;

  /** Botões do Telegram. Devolve a resposta, ou null se o dado não é daqui. */
  async function callback(data: string): Promise<string | null> {
    const l = CB_LOTE.exec(data);
    if (l && UUID.test(l[1]!)) {
      if (l[2] === 'a') {
        const n = await aprovarLote(l[1]!);
        return n > 0 ? `${n} aprovado(s) ✅ — entram na agenda` : 'Já decidido: nada pendente no lote';
      }
      const n = await verUmAUm(l[1]!);
      return n > 0 ? `Mandei ${n} vídeo(s) para decidir um a um` : 'Já decidido: nada pendente no lote';
    }
    const u = CB_UM.exec(data);
    if (u && UUID.test(u[1]!)) {
      const aprovar = u[2] === 'a';
      if (!(await decidir(u[1]!, aprovar))) return 'Já decidido';
      if (aprovar) await planejar();
      return aprovar ? 'Aprovado ✅ — entra na agenda' : 'Reprovado ❌';
    }
    return null;
  }

  async function listar() {
    const cs = await db.select().from(creatives).where(eq(creatives.kind, 'animado')).orderBy(asc(creatives.createdAt));
    const ps = cs.length === 0 ? [] : await db.select().from(creativeProducts).where(inArray(creativeProducts.creativeId, cs.map((c) => c.id)));
    return cs.map((c) => ({
      id: c.id, modelo: c.modelo, status: c.status, loteId: c.loteId, sha256: c.sha256, criadoEm: c.createdAt.toISOString(),
      produtos: ps.filter((p) => p.creativeId === c.id).sort((a, b) => a.position - b.position).map((p) => p.productId),
    }));
  }

  return { importar, insumos, alertaFabrica, criarLote, enviarPendentes, aprovarLote, verUmAUm, decidir, callback, listar };
}

export type AnimadosService = ReturnType<typeof createAnimadosService>;
