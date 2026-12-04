// Revisor (P10): regras puras, um teste por código de problema + pacote completo → ok.
import { describe, expect, test } from 'vitest';
import { loadReviewRules, reviewPackageInput, type ReviewInput } from '../src/review/rules.js';
import { RULES } from './support/app.js';

const R = { ...loadReviewRules(), links: RULES };
const NOW = new Date('2026-11-26T22:00:00.000Z');
const CHECKED = new Date('2026-11-26T21:30:00.000Z'); // 30 min antes
const LINK = 'https://s.shopee.com.br/AbC123xYz';

/** Pacote do borrifador (P09), certinho. */
function base(): ReviewInput {
  return {
    listings: [{ platform: 'shopee', affiliateUrl: LINK, priceCents: 1099, originalPriceCents: null, priceCheckedAt: CHECKED }],
    captions: [
      {
        network: 'instagram',
        text: 'Borrifador de vidro para azeite ou vinagre. Tá por R$ 10,99, conferido hoje às 18h30. Fuçô? Link na bio. #publi #achadinho Feito com IA',
      },
      { network: 'whatsapp', text: `Borrifador de vidro de 100 ml para azeite. Tá por R$ 10,99 (conferido 18h30). ${LINK} #publi` },
    ],
    videos: [
      {
        platform: null,
        props: {
          hook: 'TÁ BARATO, HEIN?',
          title: 'Spray Borrifador Azeite Vinagre Vidro 100ml',
          benefits: ['Vidro 100 ml', 'Azeite ou vinagre', 'Névoa fina'],
          script: 'Fucei e achei. Borrifador de vidro de 100ml. Tá por R$ 10,99 na Shopee. Fuçô? Link na bio.',
          priceCents: 1099,
          originalPriceCents: null,
        },
      },
    ],
  };
}
const review = (i: ReviewInput) => reviewPackageInput(i, R, NOW);
const codes = (i: ReviewInput) => review(i).problems.map((p) => p.code);

describe('reviewPackageInput', () => {
  test('pacote completo → ok, sem problemas', () => {
    expect(review(base())).toEqual({ ok: true, problems: [] });
  });

  test('missing_publi', () => {
    const i = base();
    i.captions[0]!.text = i.captions[0]!.text.replace('#publi ', '');
    expect(review(i)).toEqual({ ok: false, problems: [expect.objectContaining({ code: 'missing_publi', network: 'instagram' })] });
  });

  test('missing_ai_label: vídeo com IA e legenda sem "Feito com IA" (WhatsApp vai só com a foto: não precisa)', () => {
    const i = base();
    i.captions[0]!.text = i.captions[0]!.text.replace(' Feito com IA', '');
    expect(codes(i)).toEqual(['missing_ai_label']);
    i.videos = [];
    expect(codes(i)).toEqual([]);
  });

  test('price_stale: recheck com mais de 60 min (ou nunca)', () => {
    const i = base();
    i.listings[0]!.priceCheckedAt = new Date(NOW.getTime() - 61 * 60_000);
    expect(codes(i)).toEqual(['price_stale']);
    i.listings[0]!.priceCheckedAt = null;
    expect(codes(i)).toEqual(['price_stale']);
    i.listings[0]!.priceCheckedAt = new Date(NOW.getTime() - 60 * 60_000);
    expect(codes(i)).toEqual([]);
  });

  test('price_mismatch: legenda, roteiro ou vídeo com preço diferente do último recheck', () => {
    const i = base();
    i.captions[0]!.text = i.captions[0]!.text.replace('R$ 10,99', 'R$ 9,99');
    expect(review(i).problems).toEqual([expect.objectContaining({ code: 'price_mismatch', network: 'instagram', detail: 'R$ 9,99' })]);
    const v = base();
    v.videos[0]!.props.priceCents = 999;
    expect(review(v).problems).toEqual([expect.objectContaining({ code: 'price_mismatch', where: 'video' })]);
    const s = base();
    s.videos[0]!.props.script = s.videos[0]!.props.script.replace('R$ 10,99', 'R$ 12');
    expect(review(s).problems).toEqual([expect.objectContaining({ code: 'price_mismatch', where: 'script', detail: 'R$ 12' })]);
  });

  test('invented_discount: % ou DE sem preço cheio da plataforma', () => {
    const i = base();
    i.captions[0]!.text += ' 30% OFF';
    expect(codes(i)).toEqual(['invented_discount']);
    const d = base();
    d.captions[0]!.text = d.captions[0]!.text.replace('Tá por R$ 10,99', 'De R$ 19,90 por R$ 10,99');
    expect(codes(d)).toEqual(['invented_discount']);
    const v = base();
    v.videos[0]!.props.originalPriceCents = 1990;
    expect(review(v).problems).toEqual([expect.objectContaining({ code: 'invented_discount', where: 'video' })]);
  });

  test('desconto real: DE da plataforma e % calculado pelo Core passam; % errado não', () => {
    const i = base();
    i.listings[0]!.originalPriceCents = 1990;
    i.videos[0]!.props.originalPriceCents = 1990;
    // floor((1990-1099)*100/1990) = 44
    i.captions[0]!.text = i.captions[0]!.text.replace('Tá por R$ 10,99', 'De R$ 19,90 por R$ 10,99 (44% off)');
    expect(codes(i)).toEqual([]);
    i.captions[0]!.text = i.captions[0]!.text.replace('44%', '50%');
    expect(review(i).problems).toEqual([expect.objectContaining({ code: 'invented_discount', detail: '50%' })]);
  });

  test('"100% algodão" não é desconto; preço seguido de vírgula é lido certo', () => {
    const i = base();
    i.captions[0]!.text += ' Tecido 100% algodão.';
    expect(codes(i)).toEqual([]);
    i.captions[0]!.text = i.captions[0]!.text.replace('R$ 10,99,', 'R$ 10,98,');
    expect(review(i).problems).toEqual([expect.objectContaining({ code: 'price_mismatch', detail: 'R$ 10,98' })]);
  });

  test('forbidden_promise: superlativo sem prova e urgência falsa (MARCA.md), sem caixa e acento', () => {
    const i = base();
    i.captions[0]!.text += ' O MENOR PRECO DO BRASIL!';
    expect(review(i).problems).toEqual([expect.objectContaining({ code: 'forbidden_promise', network: 'instagram', detail: 'menor preço do brasil' })]);
    const v = base();
    v.videos[0]!.props.hook = 'ÚLTIMAS UNIDADES';
    expect(review(v).problems).toEqual([expect.objectContaining({ code: 'forbidden_promise', where: 'video', detail: 'últimas unidades' })]);
  });

  test('too_many_emojis: mais de 1 emoji por legenda', () => {
    const i = base();
    i.captions[0]!.text += ' 🔥';
    expect(codes(i)).toEqual([]);
    i.captions[0]!.text += ' 😱';
    expect(codes(i)).toEqual(['too_many_emojis']);
  });

  test('link_platform_mismatch: link de outra plataforma ou que não é o da listing', () => {
    const i = base();
    i.captions[1]!.text = i.captions[1]!.text.replace(LINK, 'https://meli.la/AbC1234');
    expect(codes(i)).toEqual(['link_platform_mismatch']);
    const p = base();
    p.captions[1]!.text = p.captions[1]!.text.replace(LINK, 'https://shopee.com.br/produto-i.1.2');
    expect(codes(p)).toEqual(['link_platform_mismatch']);
  });

  test('P29: link longo do ML (matt_tool) da listing do ML passa; o mesmo sem listing do ML é barrado', () => {
    const ML = 'https://www.mercadolivre.com.br/social/fuco?matt_tool=38524122&matt_word=fuco';
    const i = base();
    i.listings = [{ ...i.listings[0]!, platform: 'ml', affiliateUrl: ML }];
    i.captions[1]!.text = i.captions[1]!.text.replace(LINK, ML);
    expect(codes(i)).toEqual([]);
    const s = base();
    s.captions[1]!.text = s.captions[1]!.text.replace(LINK, ML);
    expect(codes(s)).toEqual(['link_platform_mismatch']);
  });

  test('missing_listing: sem listing nenhuma, ou vídeo de plataforma sem listing', () => {
    const i = base();
    i.listings = [];
    expect(codes(i)).toContain('missing_listing');
    const v = base();
    v.videos[0]!.platform = 'ml';
    expect(review(v).problems).toEqual([expect.objectContaining({ code: 'missing_listing', platform: 'ml' })]);
  });

  test('caption_too_long: limite por rede (Instagram 2.200, docs/integrations/instagram.md)', () => {
    const i = base();
    i.captions[0]!.text += ` ${'a'.repeat(2200)}`;
    expect(review(i).problems).toEqual([expect.objectContaining({ code: 'caption_too_long', network: 'instagram' })]);
  });

  test('whatsapp_extra_content: mais de 1 link, ou nenhum', () => {
    const i = base();
    i.captions[1]!.text += ` ${LINK}`;
    expect(codes(i)).toEqual(['whatsapp_extra_content']);
    const z = base();
    z.captions[1]!.text = z.captions[1]!.text.replace(LINK, '');
    expect(codes(z)).toEqual(['whatsapp_extra_content']);
  });

  test('vários problemas de uma vez: todos com motivo', () => {
    const i = base();
    i.captions[0]!.text = 'Só hoje! De R$ 99 por R$ 5.';
    const r = review(i);
    expect(r.ok).toBe(false);
    expect(r.problems.map((p) => p.code).sort()).toEqual(['forbidden_promise', 'invented_discount', 'missing_ai_label', 'missing_publi', 'price_mismatch']);
    expect(r.problems.every((p) => p.message.length > 0)).toBe(true);
  });
});
