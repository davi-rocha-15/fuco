import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sign, authHeader, buildRequest } from '../lib/sign.mjs';

// Vetor calculado fora do código: printf '%s' 'APP123''1700000000''{"query":"{ __typename }"}''SECRETxyz' | sha256sum
const VEC = {
  appId: 'APP123',
  ts: 1700000000,
  payload: '{"query":"{ __typename }"}',
  secret: 'SECRETxyz',
  sig: '5ca2979d644a983033c59cdd73b17fa3b23c81b7245ad066dc18d6c208ca33a7',
};

test('assinatura = sha256 hex de appId+timestamp+payload+secret', () => {
  assert.equal(sign(VEC.appId, VEC.ts, VEC.payload, VEC.secret), VEC.sig);
});

test('cabeçalho Authorization no formato SHA256 Credential/Timestamp/Signature', () => {
  assert.equal(
    authHeader(VEC.appId, VEC.ts, VEC.sig),
    `SHA256 Credential=APP123, Timestamp=1700000000, Signature=${VEC.sig}`,
  );
});

test('buildRequest assina exatamente o corpo enviado', () => {
  const r = buildRequest({ appId: VEC.appId, secret: VEC.secret, query: '{ __typename }', now: () => VEC.ts * 1000 });
  assert.equal(r.body, VEC.payload);
  assert.equal(r.headers['Content-Type'], 'application/json');
  assert.equal(r.headers.Authorization, authHeader(VEC.appId, VEC.ts, VEC.sig));
});

test('buildRequest inclui variables quando dadas', () => {
  const r = buildRequest({ appId: 'a', secret: 's', query: 'q', variables: { x: 1 }, now: () => 0 });
  assert.equal(r.body, '{"query":"q","variables":{"x":1}}');
});
