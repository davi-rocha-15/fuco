// Revisor (Task P10): regras determinísticas que o Core confere antes de aprovar vídeo e legenda.
// As legendas e roteiros são escritos pelos agentes; o Core só valida. Nada aqui chama LLM.
//
// Regras em config/revisor.json (promessas proibidas, limites por rede) e config/link-rules.json.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { LinkRules, Platform } from '@fuco/shared';
import { PLATFORMS, validateAffiliateLink } from '@fuco/shared';
import { z } from 'zod';
import { NETWORKS } from '../db/schema.js';

type Network = (typeof NETWORKS)[number];

const schema = z.object({
  fonte: z.string().optional(),
  precoMaxIdadeMin: z.number().int().min(1),
  rotuloIa: z.string().min(1),
  /** Redes onde vai o vídeo (com IA): a legenda precisa do rótulo. O WhatsApp vai só com a foto. */
  redesComVideo: z.array(z.enum(NETWORKS)),
  maxEmojis: z.number().int().min(0),
  limiteLegenda: z.partialRecord(z.enum(NETWORKS), z.number().int().min(1)),
  whatsapp: z.object({ links: z.number().int().min(1) }),
  promessasProibidas: z.array(z.object({ texto: z.string().min(1), motivo: z.string().min(1) })),
});
export type ReviewRules = Omit<z.infer<typeof schema>, 'fonte'> & { links: LinkRules };

export const DEFAULT_REVISOR_PATH = fileURLToPath(new URL('../../../../config/revisor.json', import.meta.url));

export function loadReviewRules(path: string = DEFAULT_REVISOR_PATH): Omit<ReviewRules, 'links'> {
  return schema.parse(JSON.parse(readFileSync(path, 'utf8')));
}

export const PROBLEM_CODES = [
  'missing_publi',
  'missing_ai_label',
  'price_stale',
  'price_mismatch',
  'invented_discount',
  'forbidden_promise',
  'too_many_emojis',
  'link_platform_mismatch',
  'missing_listing',
  'caption_too_long',
  'whatsapp_extra_content',
] as const;
export type ProblemCode = (typeof PROBLEM_CODES)[number];

export interface Problem {
  code: ProblemCode;
  /** Onde está: legenda de uma rede, texto do vídeo (gancho/benefícios/props), roteiro falado ou listing. */
  where: 'caption' | 'video' | 'script' | 'listing';
  network?: Network;
  platform?: Platform | null;
  /** O trecho que causou o problema (preço, %, promessa, link). */
  detail?: string;
  message: string;
}

export interface ReviewInput {
  listings: { platform: Platform; affiliateUrl: string; priceCents: number | null; originalPriceCents: number | null; priceCheckedAt: Date | null }[];
  /** A legenda mais recente de cada rede. */
  captions: { network: Network; text: string }[];
  /** Vídeos V2 prontos (props do render). platform null = um vídeo para todas. */
  videos: {
    platform: Platform | null;
    props: { hook: string; title: string; benefits: string[]; script: string; priceCents: number; originalPriceCents: number | null };
  }[];
}

export interface ReviewResult {
  ok: boolean;
  problems: Problem[];
}

// ---------------------------------------------------------------------------------------------

const fold = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLocaleLowerCase('pt-BR');

export const brl = (cents: number) => {
  const r = String(Math.floor(cents / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `R$ ${r},${String(cents % 100).padStart(2, '0')}`;
};

/** Mesma conta do selo (packages/video2/src/format.ts): % só a partir do DE e do POR. */
export function discountPercent(priceCents: number, originalPriceCents: number | null): number | null {
  if (originalPriceCents === null || originalPriceCents <= priceCents) return null;
  return Math.floor(((originalPriceCents - priceCents) * 100) / originalPriceCents);
}

/** "R$ 1.299,90", "R$49", "R$ 10,99" → centavos. */
const RE_PRICE = /R\$\s?((?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{2})?)(?!\d|,\d)/gu;
const cents = (raw: string) => {
  const [r, c = '00'] = raw.replace(/\./g, '').split(',');
  return Number(r) * 100 + Number(c);
};
/** "30% off", "-30%", "30% de desconto", "desconto de 30%". Não pega "100% algodão". */
const RE_PERCENT = /(?:-\s?(\d{1,2})\s?%|(\d{1,2})\s?%\s?(?:off|de desconto|desconto|mais barato)|desconto de (\d{1,2})\s?%)/giu;
const RE_URL = /https?:\/\/[^\s<>"']+/giu;
const RE_EMOJI = /\p{Extended_Pictographic}/gu;

interface Ctx {
  rules: ReviewRules;
  add: (p: Problem) => void;
  prices: Set<number>;
  /** DE confiável (da plataforma e maior que o POR) → % certo. */
  originals: Map<number, number>;
}

/** Preços e % citados num texto: só o preço do recheck, ou o DE confiável. */
function checkPrices(text: string, where: Problem['where'], ctx: Ctx, extra: Partial<Problem>) {
  for (const m of text.matchAll(RE_PRICE)) {
    const v = cents(m[1]!);
    if (ctx.prices.has(v) || ctx.originals.has(v)) continue;
    const before = text.slice(Math.max(0, m.index - 4), m.index);
    const after = text.slice(m.index + m[0].length, m.index + m[0].length + 5);
    const isDe = /\bde\s*$/iu.test(before) || /^\s*por\b/iu.test(after);
    ctx.add({
      code: isDe ? 'invented_discount' : 'price_mismatch',
      where,
      ...extra,
      detail: m[0],
      message: isDe ? `preço "DE" ${m[0]} não vem da plataforma` : `${m[0]} não é o preço do último recheck`,
    });
  }
  const valid = new Set(ctx.originals.values());
  for (const m of text.matchAll(RE_PERCENT)) {
    const pct = Number(m[1] ?? m[2] ?? m[3]);
    if (valid.has(pct)) continue;
    ctx.add({
      code: 'invented_discount',
      where,
      ...extra,
      detail: `${pct}%`,
      message: valid.size ? `desconto de ${pct}% não bate com o DE/POR (${[...valid].join(', ')}%)` : `desconto de ${pct}% sem preço cheio da plataforma`,
    });
  }
}

function checkPromises(text: string, where: Problem['where'], ctx: Ctx, extra: Partial<Problem>) {
  const t = fold(text);
  const hit: string[] = [];
  for (const p of ctx.rules.promessasProibidas) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${fold(p.texto).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'u');
    // "menor preço" já está dentro de "menor preço do brasil": avisa só a mais longa.
    if (re.test(t) && !hit.some((h) => fold(h).includes(fold(p.texto)))) {
      hit.push(p.texto);
      ctx.add({ code: 'forbidden_promise', where, ...extra, detail: p.texto, message: `"${p.texto}": ${p.motivo}` });
    }
  }
}

function checkLinks(text: string, network: Network, input: ReviewInput, ctx: Ctx) {
  const urls = [...text.matchAll(RE_URL)].map((m) => m[0].replace(/[.,;:!?)\]]+$/u, ''));
  for (const raw of urls) {
    // P29: a loja é a de quem VALIDA o link (inclui o link longo do ML com matt_tool, fora de affiliateHosts).
    const platform = PLATFORMS.find((p) => validateAffiliateLink(p, raw, ctx.rules.links).ok);
    const listing = platform && input.listings.find((l) => l.platform === platform);
    if (!listing || listing.affiliateUrl !== raw) {
      ctx.add({
        code: 'link_platform_mismatch',
        where: 'caption',
        network,
        detail: raw,
        message: !platform
          ? 'link que não é de afiliado de nenhuma plataforma'
          : !listing
            ? `link da ${platform}, mas o produto não tem listing lá`
            : 'link diferente do link de afiliado da listing',
      });
    }
  }
  if (network === 'whatsapp' && urls.length !== ctx.rules.whatsapp.links) {
    ctx.add({
      code: 'whatsapp_extra_content',
      where: 'caption',
      network,
      detail: `${urls.length} links`,
      message: `post do grupo leva 1 foto + legenda + ${ctx.rules.whatsapp.links} link (achei ${urls.length})`,
    });
  }
}

/** Confere o pacote de um produto. `now` = hora da revisão (o recheck vale por `precoMaxIdadeMin`). */
export function reviewPackageInput(input: ReviewInput, rules: ReviewRules, now: Date): ReviewResult {
  const problems: Problem[] = [];
  const ctx: Ctx = { rules, add: (p) => problems.push(p), prices: new Set(), originals: new Map() };
  const maxAgeMs = rules.precoMaxIdadeMin * 60_000;

  if (!input.listings.length) {
    ctx.add({ code: 'missing_listing', where: 'listing', message: 'produto sem listing (sem link de afiliado nem preço)' });
  }
  for (const l of input.listings) {
    if (l.priceCents === null || !l.priceCheckedAt || now.getTime() - l.priceCheckedAt.getTime() > maxAgeMs) {
      ctx.add({
        code: 'price_stale',
        where: 'listing',
        platform: l.platform,
        message: l.priceCheckedAt ? `preço conferido há mais de ${rules.precoMaxIdadeMin} min` : 'preço nunca conferido',
      });
    }
    if (l.priceCents !== null) {
      ctx.prices.add(l.priceCents);
      const pct = discountPercent(l.priceCents, l.originalPriceCents);
      if (pct !== null) ctx.originals.set(l.originalPriceCents!, pct);
    }
  }

  for (const v of input.videos) {
    const ls = v.platform === null ? input.listings : input.listings.filter((l) => l.platform === v.platform);
    if (v.platform !== null && !ls.length) {
      ctx.add({ code: 'missing_listing', where: 'video', platform: v.platform, message: `vídeo da ${v.platform}, mas o produto não tem listing lá` });
    }
    const p = v.props;
    const extra = { platform: v.platform };
    if (ls.some((l) => l.priceCents !== p.priceCents)) {
      ctx.add({ code: 'price_mismatch', where: 'video', ...extra, detail: brl(p.priceCents), message: `o vídeo mostra ${brl(p.priceCents)}, diferente do último recheck: re-render` });
    }
    if (p.originalPriceCents !== null && ls.some((l) => l.originalPriceCents !== p.originalPriceCents || discountPercent(p.priceCents, p.originalPriceCents) === null)) {
      ctx.add({ code: 'invented_discount', where: 'video', ...extra, detail: brl(p.originalPriceCents), message: `o selo mostra DE ${brl(p.originalPriceCents)}, que não é o preço cheio da plataforma` });
    }
    const shown = [p.hook, ...p.benefits].join(' \n ');
    checkPrices(shown, 'video', ctx, extra);
    checkPromises(shown, 'video', ctx, extra);
    checkPrices(p.script, 'script', ctx, extra);
    checkPromises(p.script, 'script', ctx, extra);
  }

  const hasAiVideo = input.videos.length > 0;
  for (const c of input.captions) {
    const extra = { network: c.network };
    if (!/(?<![\p{L}\p{N}])#publi(?![\p{L}\p{N}])/iu.test(c.text)) {
      ctx.add({ code: 'missing_publi', where: 'caption', ...extra, message: 'legenda sem #publi (link de afiliado)' });
    }
    if (hasAiVideo && rules.redesComVideo.includes(c.network) && !fold(c.text).includes(fold(rules.rotuloIa))) {
      ctx.add({ code: 'missing_ai_label', where: 'caption', ...extra, message: `vídeo feito com IA e legenda sem "${rules.rotuloIa}"` });
    }
    const limit = rules.limiteLegenda[c.network];
    if (limit !== undefined && [...c.text].length > limit) {
      ctx.add({ code: 'caption_too_long', where: 'caption', ...extra, detail: `${[...c.text].length}`, message: `legenda com ${[...c.text].length} caracteres (máx. ${limit})` });
    }
    const emojis = c.text.match(RE_EMOJI)?.length ?? 0;
    if (emojis > rules.maxEmojis) {
      ctx.add({ code: 'too_many_emojis', where: 'caption', ...extra, detail: `${emojis}`, message: `${emojis} emojis (máx. ${rules.maxEmojis} por legenda)` });
    }
    checkPrices(c.text, 'caption', ctx, extra);
    checkPromises(c.text, 'caption', ctx, extra);
    checkLinks(c.text, c.network, input, ctx);
  }

  return { ok: problems.length === 0, problems };
}
