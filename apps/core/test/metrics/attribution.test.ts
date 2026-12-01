// P20: atribuição por publicação (subId no generateShortLink) e validação do link.
import { describe, expect, test } from 'vitest';
import { createShopeeClient } from '../../src/integrations/shopee/client.js';
import { generateShortLink, ShopeeLinkError } from '../../src/integrations/shopee/links.js';
import { publicacaoDoUtm, subIdDaPublicacao, SUBID_VITRINE } from '../../src/metrics/attribution.js';
import { RULES } from '../support/app.js';
import { fakeFetch, fakeSleep, TEST_APP_ID, TEST_SECRET } from '../shopee/support.js';

const PUB = '0f3c2a9e-8b7d-4c1a-9e6f-5b4a3c2d1e0f';
const URL_PROD = 'https://shopee.com.br/product/383864148/26444674638';

function client(link = 'https://s.shopee.com.br/FICTsh01xx') {
  const f = fakeFetch([{ body: { data: { generateShortLink: { shortLink: link } } } }]);
  return { c: createShopeeClient({ appId: TEST_APP_ID, secret: TEST_SECRET, fetch: f.fetch, sleep: fakeSleep().sleep, minIntervalMs: 0 }), f };
}

describe('subId da publicação', () => {
  test('id da publicação → subId só com letras e números (o "-" separa subIds no utm_content)', () => {
    expect(subIdDaPublicacao(PUB)).toBe('p0f3c2a9e8b7d4c1a9e6f5b4a3c2d1e0f');
    expect(subIdDaPublicacao(PUB)).toMatch(/^[a-z0-9]+$/);
    expect(() => subIdDaPublicacao('x')).toThrow();
  });

  test('utm_content do relatório (subIds unidos por "-", 5 posições, visto numa chamada real) → id da publicação', () => {
    expect(publicacaoDoUtm('p0f3c2a9e8b7d4c1a9e6f5b4a3c2d1e0f----')).toBe(PUB);
    expect(publicacaoDoUtm('wa-p0f3c2a9e8b7d4c1a9e6f5b4a3c2d1e0f---')).toBe(PUB);
    expect(publicacaoDoUtm(`${SUBID_VITRINE}----`)).toBeNull();
    expect(publicacaoDoUtm('')).toBeNull();
    expect(publicacaoDoUtm(null)).toBeNull();
  });
});

describe('generateShortLink com subIds', () => {
  test('manda subIds no input e devolve o link validado', async () => {
    const { c, f } = client();
    expect(await generateShortLink(c, URL_PROD, RULES, [subIdDaPublicacao(PUB)])).toBe('https://s.shopee.com.br/FICTsh01xx');
    expect(f.sent[0]!.json.query).toContain('subIds: ["p0f3c2a9e8b7d4c1a9e6f5b4a3c2d1e0f"]');
    expect(f.sent[0]!.json.query).toContain(`originUrl: "${URL_PROD}"`);
  });

  test('sem subIds: a mesma mutation de antes (P06)', async () => {
    const { c, f } = client();
    await generateShortLink(c, URL_PROD, RULES);
    expect(f.sent[0]!.json.query).not.toContain('subIds');
  });

  test('subId com "-", vazio, longo demais ou mais de 5 → recusa antes de chamar a API', async () => {
    for (const bad of [['a-b'], [''], ['x'.repeat(51)], ['a', 'b', 'c', 'd', 'e', 'f'], ['a"]}']]) {
      const { c, f } = client();
      await expect(generateShortLink(c, URL_PROD, RULES, bad)).rejects.toMatchObject({ reason: 'invalid_sub_id' });
      expect(f.sent).toHaveLength(0);
    }
  });

  test('link gerado fora do padrão continua recusado pela validação', async () => {
    const { c } = client('https://evil.example/x');
    await expect(generateShortLink(c, URL_PROD, RULES, ['p1'])).rejects.toBeInstanceOf(ShopeeLinkError);
  });
});
