import { test } from 'node:test';
import assert from 'node:assert/strict';
import { maskSecrets, maskDeep } from '../lib/mask.mjs';

test('mascara appId, secret e assinatura em texto', () => {
  const s = maskSecrets('id=12345678901 sec=abcd sig=ffee', ['12345678901', 'abcd', 'ffee']);
  assert.equal(s, 'id=***APP_ID*** sec=***SECRET*** sig=***');
});

test('ignora segredos vazios', () => {
  assert.equal(maskSecrets('abc', ['', undefined]), 'abc');
});

test('maskDeep mascara chaves sensíveis e valores secretos em objetos', () => {
  const out = maskDeep(
    {
      data: {
        x: {
          shortLink: 'https://s.shopee.com.br/AbC123',
          affiliateId: 999,
          subIds: ['a'],
          utmContent: 'x-12345678901-y',
          nested: [{ checkoutId: 42, buyerId: 'b', title: 'ok' }],
        },
      },
    },
    { secrets: ['12345678901'], keys: ['affiliateId', 'checkoutId', 'buyerId'] },
  );
  assert.equal(out.data.x.affiliateId, '***');
  assert.equal(out.data.x.nested[0].checkoutId, '***');
  assert.equal(out.data.x.nested[0].buyerId, '***');
  assert.equal(out.data.x.nested[0].title, 'ok');
  assert.equal(out.data.x.utmContent, 'x-***APP_ID***-y');
  assert.equal(out.data.x.shortLink, 'https://s.shopee.com.br/AbC123');
});

test('maskUrlParams mascara token e id de afiliado na query, mantém o resto', async () => {
  const { maskUrlParams } = await import('../lib/mask.mjs');
  const u = 'https://shopee.com.br/universal-link/product/1/2?gads_t_sig=TOKENFAKE&utm_campaign=-&utm_content=a-b&utm_medium=affiliates&utm_source=an_18300000000';
  assert.equal(
    maskUrlParams(u),
    'https://shopee.com.br/universal-link/product/1/2?gads_t_sig=***&utm_campaign=-&utm_content=***&utm_medium=affiliates&utm_source=an_***',
  );
  assert.equal(maskUrlParams('texto sem url'), 'texto sem url');
});

test('maskDeep aplica maskUrlParams em strings', () => {
  const out = maskDeep({ l: 'https://x.com/p?utm_source=an_123&a=1' });
  assert.equal(out.l, 'https://x.com/p?utm_source=an_***&a=1');
});
