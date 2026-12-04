import { describe, expect, test } from 'vitest';
import { authHeader, buildSignedRequest, sign } from '../../src/integrations/shopee/sign.js';

// Mesmo vetor da P05b (spikes/shopee-schema/test/sign.test.mjs), calculado fora do código:
// printf '%s' 'APP123''1700000000''{"query":"{ __typename }"}''SECRETxyz' | sha256sum
const VEC = {
  appId: 'APP123',
  ts: 1700000000,
  payload: '{"query":"{ __typename }"}',
  secret: 'SECRETxyz',
  sig: '5ca2979d644a983033c59cdd73b17fa3b23c81b7245ad066dc18d6c208ca33a7',
};

describe('assinatura (docs/integrations/shopee-affiliate.md § Autenticação)', () => {
  test('sha256 hex de appId + timestamp + payload + secret, sem separador', () => {
    expect(sign(VEC.appId, VEC.ts, VEC.payload, VEC.secret)).toBe(VEC.sig);
  });

  test('cabeçalho SHA256 Credential/Timestamp/Signature', () => {
    expect(authHeader(VEC.appId, VEC.ts, VEC.sig)).toBe(`SHA256 Credential=APP123, Timestamp=1700000000, Signature=${VEC.sig}`);
  });

  test('assina exatamente o corpo enviado, com timestamp em segundos', () => {
    const r = buildSignedRequest({ appId: VEC.appId, secret: VEC.secret, query: '{ __typename }', nowMs: VEC.ts * 1000 + 999 });
    expect(r.body).toBe(VEC.payload);
    expect(r.headers).toEqual({ 'Content-Type': 'application/json', Authorization: authHeader(VEC.appId, VEC.ts, VEC.sig) });
  });

  test('variables entram no corpo assinado só quando existem', () => {
    expect(buildSignedRequest({ appId: 'a', secret: 's', query: 'q', variables: { x: 1 }, nowMs: 0 }).body).toBe(
      '{"query":"q","variables":{"x":1}}',
    );
    expect(buildSignedRequest({ appId: 'a', secret: 's', query: 'q', variables: {}, nowMs: 0 }).body).toBe('{"query":"q"}');
  });
});
