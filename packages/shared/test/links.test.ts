import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { LINK_REJECTION_MESSAGES, validateAffiliateLink, type LinkRules } from '../src/links.js';
import FIX from './fixtures/links.json' with { type: 'json' };

const rules: LinkRules = JSON.parse(
  readFileSync(new URL('../../../config/link-rules.json', import.meta.url), 'utf8'),
);

describe('validateAffiliateLink — casos do plano (P03)', () => {
  test('aceita link de afiliado shopee real', () =>
    expect(validateAffiliateLink('shopee', FIX.shopee[0]!, rules)).toEqual({ ok: true, url: FIX.shopee[0] }));
  test('aceita o 2º formato shopee real (código de 9 caracteres)', () =>
    expect(validateAffiliateLink('shopee', FIX.shopee[1]!, rules)).toEqual({ ok: true, url: FIX.shopee[1] }));
  test('aceita os 2 links ML reais', () => {
    for (const u of FIX.ml) expect(validateAffiliateLink('ml', u, rules)).toEqual({ ok: true, url: u });
  });
  test('recusa link do ML na esteira shopee', () =>
    expect(validateAffiliateLink('shopee', FIX.ml[0]!, rules)).toMatchObject({ ok: false, reason: 'wrong_platform' }));
  test('recusa link da Shopee na esteira ml', () =>
    expect(validateAffiliateLink('ml', FIX.shopee[0]!, rules)).toMatchObject({ ok: false, reason: 'wrong_platform' }));
  test('recusa URL do produto shopee na esteira ml como outra plataforma', () =>
    expect(validateAffiliateLink('ml', FIX.shopeeProduct, rules)).toMatchObject({ ok: false, reason: 'wrong_platform' }));
  test('recusa URL de produto (não afiliado), com a mensagem do Review Focus', () => {
    const r = validateAffiliateLink('shopee', FIX.shopeeProduct, rules);
    expect(r).toMatchObject({ ok: false, reason: 'product_url_not_affiliate' });
    expect(LINK_REJECTION_MESSAGES.product_url_not_affiliate).toBe(
      'isso é o link do produto, não o seu link de afiliado',
    );
  });
  test('limpa espaços e quebra de linha', () =>
    expect(validateAffiliateLink('ml', `  ${FIX.ml[0]}\n`, rules)).toEqual({ ok: true, url: FIX.ml[0] }));
  test('limpa tab e \\r\\n', () =>
    expect(validateAffiliateLink('shopee', `\t${FIX.shopee[0]}\r\n`, rules)).toEqual({ ok: true, url: FIX.shopee[0] }));
});

describe('validateAffiliateLink — entrada vazia ou não-URL', () => {
  test.each(['', '   ', '\n'])('vazio %j', (s) =>
    expect(validateAffiliateLink('shopee', s, rules)).toMatchObject({ ok: false, reason: 'empty' }));
  test.each(['s.shopee.com.br/FICT1c1oAb', 'não é link', 'https://'])('não-URL %j', (s) =>
    expect(validateAffiliateLink('shopee', s, rules)).toMatchObject({ ok: false, reason: 'not_url' }));
});

describe('validateAffiliateLink — segurança', () => {
  test.each([
    'http://s.shopee.com.br/FICT1c1oAb',
    'ftp://s.shopee.com.br/FICT1c1oAb',
    'javascript://s.shopee.com.br/%0Aalert(1)',
  ])('recusa esquema não https: %s', (u) =>
    expect(validateAffiliateLink('shopee', u, rules)).toMatchObject({ ok: false, reason: 'not_https' }));

  test.each([
    'https://user:pass@s.shopee.com.br/FICT1c1oAb',
    'https://user@s.shopee.com.br/FICT1c1oAb',
    'https://s.shopee.com.br@evil.com/FICT1c1oAb',
  ])('recusa URL com credenciais: %s', (u) =>
    expect(validateAffiliateLink('shopee', u, rules)).toMatchObject({ ok: false, reason: 'has_credentials' }));

  test.each([
    'https://bit.ly/FICT123',
    'https://tinyurl.com/FICT123',
    'https://t.co/FICT123',
    'https://cutt.ly/FICT123',
    'https://encurtador.com.br/FICT123',
  ])('recusa encurtador de terceiros: %s', (u) =>
    expect(validateAffiliateLink('shopee', u, rules)).toMatchObject({ ok: false, reason: 'third_party_shortener' }));

  test.each([
    'https://shopee.com.br.evil.com/FICT1c1oAb',
    'https://s.shopee.com.br.evil.com/FICT1c1oAb',
    'https://evil.s.shopee.com.br/FICT1c1oAb',
    'https://s-shopee.com.br/FICT1c1oAb',
    'https://s.shopee.com.br./FICT1c1oAb',
    'https://s.shopee.com.br:8443/FICT1c1oAb',
    'https://s.shopee.com/FICT1c1oAb',
    'https://s.shоpee.com.br/FICT1c1oAb', // "о" cirílico (homógrafo)
    'https://s.xn--shpee-kye.com.br/FICT1c1oAb', // mesmo homógrafo em punycode
    'https://meli.la.evil.com/1FICTaa',
    'https://me1i.la/1FICTaa',
  ])('recusa homógrafo / subdomínio enganoso: %s', (u) => {
    const platform = u.includes('meli') || u.includes('me1i') ? 'ml' : 'shopee';
    expect(validateAffiliateLink(platform, u, rules)).toMatchObject({ ok: false, reason: 'untrusted_host' });
  });

  test('host em maiúsculas é normalizado pelo parser e aceito', () =>
    expect(validateAffiliateLink('shopee', 'https://S.SHOPEE.COM.BR/FICT1c1oAb', rules)).toEqual({
      ok: true,
      url: FIX.shopee[0],
    }));
});

describe('validateAffiliateLink — formato do caminho e parâmetros', () => {
  test.each([
    'https://s.shopee.com.br/',
    'https://s.shopee.com.br',
    'https://s.shopee.com.br/FICT1c1oAb/extra',
    'https://s.shopee.com.br/FICT-1c1o',
  ])('recusa caminho fora do padrão dos links reais: %s', (u) =>
    expect(validateAffiliateLink('shopee', u, rules)).toMatchObject({ ok: false, reason: 'pattern_mismatch' }));

  test('parâmetros extras e fragmento: aceita e devolve o link sem alterar', () => {
    const u = `${FIX.shopee[0]}?utm_source=whats#x`;
    expect(validateAffiliateLink('shopee', u, rules)).toEqual({ ok: true, url: u });
  });

  // Parâmetro de afiliado: NÃO VERIFICADO. Nenhum doc em docs/integrations/ define um parâmetro
  // de afiliado para Shopee ou ML, e os links reais são curtos, sem query (o identificador está
  // no caminho). Por isso config/link-rules.json tem requiredParams = [] nas duas. Aqui só se
  // testa o mecanismo, com um nome de parâmetro fictício.
  test('não verificado: com requiredParams configurado, recusa link sem o parâmetro', () => {
    const r: LinkRules = structuredClone(rules);
    r.shopee.requiredParams = ['param_ficticio'];
    expect(validateAffiliateLink('shopee', FIX.shopee[0]!, r)).toMatchObject({
      ok: false,
      reason: 'missing_affiliate_param',
    });
    expect(validateAffiliateLink('shopee', `${FIX.shopee[0]}?param_ficticio=`, r)).toMatchObject({
      ok: false,
      reason: 'missing_affiliate_param',
    });
    expect(validateAffiliateLink('shopee', `${FIX.shopee[0]}?param_ficticio=X1`, r)).toMatchObject({ ok: true });
  });
  test('config real: shopee e ml sem parâmetro exigido (não verificado)', () => {
    expect(rules.shopee.requiredParams).toEqual([]);
    expect(rules.ml.requiredParams).toEqual([]);
  });

  test('tiktok: formato não verificado, recusa tudo', () =>
    expect(validateAffiliateLink('tiktok', FIX.shopee[0]!, rules)).toMatchObject({ ok: false }));
});

describe('P29: link longo do ML (regra alternativa)', () => {
  test('www/produto.mercadolivre.com.br com matt_tool vale como afiliado', () => {
    expect(validateAffiliateLink('ml', 'https://www.mercadolivre.com.br/social/fuco?matt_tool=38524122&matt_word=fuco', rules)).toMatchObject({ ok: true });
    expect(validateAffiliateLink('ml', 'https://produto.mercadolivre.com.br/MLB-4012345678-x-_JM?matt_tool=1', rules)).toMatchObject({ ok: true });
  });
  test('sem matt_tool é o link do produto (recusado); host parecido é desconhecido', () => {
    expect(validateAffiliateLink('ml', 'https://www.mercadolivre.com.br/p/MLB19615317?matt_word=x', rules)).toEqual({ ok: false, reason: 'product_url_not_affiliate' });
    expect(validateAffiliateLink('ml', 'https://mercadolivre.com.br.evil.com/x?matt_tool=1', rules)).toEqual({ ok: false, reason: 'untrusted_host' });
  });
});
