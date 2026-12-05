// P29: esteira do link do ML. Pedido → ml-linker (portal) → listing do ML com o link gerado. Qualquer falha vira
// pedido manual (`manual_pending`, com o motivo) e aparece no pacote de aprovação; o Davi faz no portal e manda com
// `fuco ml link`. Sessão expirada ou CAPTCHA param o lote: o resto do lote vira manual sem bater no portal, e sai UM
// aviso no Telegram por lote, não um por link. Depois de `fuco ml login` com sessão ok, os da sessão voltam à fila.
import { validateAffiliateLink, type LinkRules } from '@fuco/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { Db } from '../../db/client.js';
import { mlLinks, products } from '../../db/schema.js';
import { RuleError } from '../../errors.js';
import { createListing } from '../../services/listings.js';
import { getFlags } from '../../services/flags.js';
import { idDaUrl, type IdMl } from './link.js';
import type { MlFalha, MlLinker } from './linker.js';

export const ML_PRODUTO = /^https:\/\/([a-z0-9-]+\.)*mercadolivre\.com\.br\/\S+$/i;
const PARA_O_LOTE: readonly MlFalha[] = ['session_expired', 'captcha'];
const MOTIVO: Record<MlFalha, string> = {
  session_expired: 'sessão do portal expirada',
  captcha: 'o portal pediu CAPTCHA (não resolvo)',
  layout_changed: 'a página do portal mudou',
  timeout: 'o portal não respondeu a tempo',
};

export interface MlLinksDeps {
  db: Db;
  rules: LinkRules;
  linker: MlLinker | null;
  now: () => Date;
  notify?: ((text: string) => Promise<void>) | undefined;
  log: (o: Record<string, unknown>) => void;
}

export type MlLinkRow = typeof mlLinks.$inferSelect;

export function createMlLinks(deps: MlLinksDeps) {
  const { db } = deps;
  const ligado = async () => deps.linker !== null && (await getFlags(db)).ml_linker;

  async function pedir(productId: string, sourceUrl: string): Promise<MlLinkRow> {
    const url = sourceUrl.trim();
    if (!ML_PRODUTO.test(url)) throw new RuleError(422, 'not_ml_product_url', 'a URL precisa ser de um produto do mercadolivre.com.br');
    const [p] = await db.select({ id: products.id }).from(products).where(eq(products.id, productId));
    if (!p) throw new RuleError(404, 'product_not_found');
    // P29c: robô desligado → o pedido já nasce manual (o link vem pelo Telegram: /ml ou colado)
    const status = (await ligado()) ? ('pending' as const) : ('manual_pending' as const);
    const novo = await db.insert(mlLinks).values({ productId, sourceUrl: url, status, createdAt: deps.now(), updatedAt: deps.now() }).onConflictDoNothing().returning();
    if (novo[0]) return novo[0];
    const [aberto] = await db.select().from(mlLinks).where(and(eq(mlLinks.productId, productId), inArray(mlLinks.status, ['pending', 'manual_pending'])));
    return aberto!;
  }

  async function criarListing(r: MlLinkRow, url: string, linkSource: 'generated' | 'manual') {
    try {
      const l = await createListing(db, deps.rules, { productId: r.productId, platform: 'ml', sourceUrl: r.sourceUrl, affiliateUrl: url, linkSource });
      return l.id;
    } catch (e) {
      if (e instanceof RuleError && e.reason === 'listing_exists') return null; // já tinha link do ML
      throw e;
    }
  }

  /** Um lote: até `max` pedidos, um por vez (o ritmo de 20/h e 20–90 s fica no ml-linker). */
  async function processar(max = 20): Promise<{ gerados: number; manuais: number; motivo: MlFalha | null }> {
    const out = { gerados: 0, manuais: 0, motivo: null as MlFalha | null };
    // P29c: o Core só chama o ml-linker com a flag ml_linker ligada
    if (!deps.linker || !(await getFlags(db)).ml_linker) return out;
    const fila = await db.select().from(mlLinks).where(eq(mlLinks.status, 'pending')).orderBy(asc(mlLinks.createdAt), asc(mlLinks.id)).limit(max);
    const manuais: { r: MlLinkRow; reason: MlFalha }[] = [];
    for (const [i, r] of fila.entries()) {
      const res = await deps.linker.requestMlLink(r.sourceUrl);
      const agora = deps.now();
      if (res.ok) {
        const listingId = await criarListing(r, res.url, 'generated');
        await db.update(mlLinks).set({ status: 'generated', reason: null, listingId, attempts: r.attempts + 1, updatedAt: agora }).where(eq(mlLinks.id, r.id));
        deps.log({ type: 'ml.link_gerado', requestId: r.id, productId: r.productId });
        out.gerados++;
        continue;
      }
      await db.update(mlLinks).set({ status: 'manual_pending', reason: res.reason, attempts: r.attempts + 1, updatedAt: agora }).where(eq(mlLinks.id, r.id));
      manuais.push({ r, reason: res.reason });
      if (PARA_O_LOTE.includes(res.reason)) {
        // o resto do lote cairia igual: vira manual sem bater no portal
        const resto = fila.slice(i + 1);
        if (resto.length > 0) await db.update(mlLinks).set({ status: 'manual_pending', reason: res.reason, updatedAt: agora }).where(and(inArray(mlLinks.id, resto.map((x) => x.id)), eq(mlLinks.status, 'pending')));
        for (const x of resto) manuais.push({ r: x, reason: res.reason });
        out.motivo = res.reason;
        break;
      }
    }
    out.manuais = manuais.length;
    if (manuais.length > 0) {
      deps.log({ type: 'ml.lote_manual', n: manuais.length, motivo: out.motivo });
      const nomes = await db.select({ id: products.id, n: products.vitrineNumber, t: products.title }).from(products).where(inArray(products.id, manuais.map((m) => m.r.productId)));
      const de = new Map(nomes.map((p) => [p.id, p]));
      const linhas = manuais.slice(0, 10).map(({ r, reason }) => `• #${de.get(r.productId)?.n} ${de.get(r.productId)?.t.slice(0, 40) ?? ''} (${MOTIVO[reason]})\n  fuco ml link ${r.id.slice(0, 8)} <https://meli.la/...>`);
      const cab = out.motivo === 'session_expired' ? `🔗 ML: a sessão do portal expirou. Rode \`fuco ml login\` (VNC, só na LAN) ou faça à mão:` : `🔗 ML: ${manuais.length} link(s) para fazer à mão no Gerador de link:`;
      await deps.notify?.([cab, ...linhas, ...(manuais.length > 10 ? [`… e mais ${manuais.length - 10} (fuco ml links)`] : [])].join('\n')).catch((e) => deps.log({ type: 'ml.aviso_falhou', err: e instanceof Error ? e.message : String(e) }));
    }
    return out;
  }

  async function achar(idOuPrefixo: string): Promise<MlLinkRow> {
    const s = idOuPrefixo.trim().toLowerCase();
    if (!/^[0-9a-f-]{8,36}$/.test(s)) throw new RuleError(404, 'ml_link_not_found');
    const abertos = await db.select().from(mlLinks).where(inArray(mlLinks.status, ['pending', 'manual_pending']));
    const hits = abertos.filter((r) => r.id.startsWith(s));
    if (hits.length !== 1) throw new RuleError(hits.length === 0 ? 404 : 409, hits.length === 0 ? 'ml_link_not_found' : 'ml_link_ambiguous');
    return hits[0]!;
  }

  /** O link feito à mão no portal (meli.la). Valida igual ao gerado. */
  async function manual(idOuPrefixo: string, url: string): Promise<MlLinkRow> {
    const r = await achar(idOuPrefixo);
    const v = validateAffiliateLink('ml', url, deps.rules);
    if (!v.ok) throw new RuleError(422, v.reason);
    const listingId = await criarListing(r, v.url, 'manual');
    const [row] = await db.update(mlLinks).set({ status: 'manual', listingId, updatedAt: deps.now() }).where(eq(mlLinks.id, r.id)).returning();
    deps.log({ type: 'ml.link_manual', requestId: r.id, productId: r.productId });
    return row!;
  }

  /** Depois do login: se a sessão está ok, os pedidos que pararam por sessão voltam à fila. */
  async function depoisDoLogin(sessaoOk: boolean): Promise<number> {
    if (!sessaoOk) return 0;
    const r = await db.update(mlLinks).set({ status: 'pending', reason: null, updatedAt: deps.now() }).where(and(eq(mlLinks.status, 'manual_pending'), eq(mlLinks.reason, 'session_expired'))).returning({ id: mlLinks.id });
    return r.length;
  }

  /**
   * P29c: link do ML que chegou pelo Telegram (/ml ou colado) → pedido pendente. Casa pelo MLB (o do link, depois do
   * redirect, contra o da URL do pedido). Sem casar pelo MLB, vai para o único pendente só quando dá para errar o
   * MLB sem ser outro produto: o link não abriu, ou um dos dois é página de catálogo (/p/MLB…, id de outra série).
   * null = não é de pedido pendente (segue como produto novo).
   */
  async function casar(alvo: IdMl | null, link: string): Promise<string | null> {
    const abertos = await db.select().from(mlLinks).where(inArray(mlLinks.status, ['pending', 'manual_pending'])).orderBy(asc(mlLinks.createdAt));
    if (abertos.length === 0) return null;
    const idsDe = abertos.map((r) => ({ r, id: idDaUrl(r.sourceUrl) }));
    let hit = alvo ? idsDe.find((x) => x.id?.id === alvo.id)?.r : undefined;
    let como = 'pelo MLB';
    if (!hit && abertos.length === 1) {
      const so = idsDe[0]!;
      if (!alvo || alvo.catalogo || !so.id || so.id.catalogo) {
        hit = so.r;
        como = 'único pedido pendente';
      }
    }
    if (!hit) return null;
    const v = validateAffiliateLink('ml', link, deps.rules);
    if (!v.ok) return null;
    await manual(hit.id, v.url);
    const [p] = await db.select({ n: products.vitrineNumber, t: products.title }).from(products).where(eq(products.id, hit.productId));
    deps.log({ type: 'ml.link_telegram', requestId: hit.id, productId: hit.productId, como });
    return `🔗 #${p?.n} ${(p?.t ?? '').slice(0, 50)} – link do ML salvo (${como})`;
  }

  async function listar(status?: MlLinkRow['status']) {
    return db.select().from(mlLinks).where(status ? eq(mlLinks.status, status) : undefined).orderBy(asc(mlLinks.createdAt));
  }

  /** Pedido manual aberto do produto (para o pacote de aprovação). */
  async function pendenteDo(productId: string) {
    const [r] = await db.select().from(mlLinks).where(and(eq(mlLinks.productId, productId), eq(mlLinks.status, 'manual_pending')));
    return r ? { id: r.id, reason: r.reason } : null;
  }

  return { pedir, processar, manual, depoisDoLogin, listar, pendenteDo, ligado, casar };
}
export type MlLinksService = ReturnType<typeof createMlLinks>;
