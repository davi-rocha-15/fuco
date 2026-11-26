import { createHash } from 'node:crypto';

/** sha256 hex de appId + timestamp + payload + secret, concatenação direta (verificado na P05b). */
export function sign(appId: string, ts: number, payload: string, secret: string): string {
  return createHash('sha256').update(`${appId}${ts}${payload}${secret}`).digest('hex');
}

export function authHeader(appId: string, ts: number, signature: string): string {
  return `SHA256 Credential=${appId}, Timestamp=${ts}, Signature=${signature}`;
}

export interface SignInput {
  appId: string;
  secret: string;
  query: string;
  variables?: Record<string, unknown>;
  nowMs: number;
}

/** Corpo e cabeçalhos. O corpo devolvido é exatamente o que foi assinado. Timestamp em segundos. */
export function buildSignedRequest(i: SignInput): { body: string; headers: Record<string, string>; signature: string } {
  const ts = Math.floor(i.nowMs / 1000);
  const hasVars = i.variables !== undefined && Object.keys(i.variables).length > 0;
  const body = JSON.stringify(hasVars ? { query: i.query, variables: i.variables } : { query: i.query });
  const signature = sign(i.appId, ts, body, i.secret);
  return {
    body,
    signature,
    headers: { 'Content-Type': 'application/json', Authorization: authHeader(i.appId, ts, signature) },
  };
}
