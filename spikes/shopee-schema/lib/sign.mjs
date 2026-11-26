import { createHash } from 'node:crypto';

/** sha256 hex de appId + timestamp + payload + secret (concatenação direta). */
export function sign(appId, ts, payload, secret) {
  return createHash('sha256').update(`${appId}${ts}${payload}${secret}`).digest('hex');
}

export function authHeader(appId, ts, signature) {
  return `SHA256 Credential=${appId}, Timestamp=${ts}, Signature=${signature}`;
}

/** Monta corpo e cabeçalhos. O corpo devolvido é exatamente o que foi assinado. */
export function buildRequest({ appId, secret, query, variables, now = Date.now }) {
  const ts = Math.floor(now() / 1000);
  const body = JSON.stringify(variables === undefined ? { query } : { query, variables });
  return {
    body,
    headers: { 'Content-Type': 'application/json', Authorization: authHeader(appId, ts, sign(appId, ts, body, secret)) },
  };
}
