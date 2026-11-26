// Sonda códigos de erro de auth com { __typename }. Não imprime chaves nem assinaturas.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { sign, authHeader } from './lib/sign.mjs';
import { maskDeep } from './lib/mask.mjs';
const env = Object.fromEntries(readFileSync(process.env.ENV_FILE ?? '/home/davi/fuco/.env', 'utf8').split('\n').filter((l) => /^SHOPEE_(APP_ID|SECRET)=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '')]));
const appId = env.SHOPEE_APP_ID, secret = env.SHOPEE_SECRET;
const ENDPOINT = 'https://open-api.affiliate.shopee.com.br/graphql';
const OUT = process.env.OUT_DIR ?? 'out'; mkdirSync(OUT, { recursive: true });
const body = JSON.stringify({ query: '{ __typename }' });
const now = Math.floor(Date.now() / 1000);
const cases = {
  'err-bad-signature': () => ({ Authorization: authHeader(appId, now, sign(appId, now, body, secret + 'x')) }),
  'err-unknown-appid': () => ({ Authorization: authHeader('1', now, sign('1', now, body, secret)) }),
  'err-ts-minus-10min': () => ({ Authorization: authHeader(appId, now - 600, sign(appId, now - 600, body, secret)) }),
  'err-ts-minus-6min': () => ({ Authorization: authHeader(appId, now - 360, sign(appId, now - 360, body, secret)) }),
  'err-ts-minus-4min': () => ({ Authorization: authHeader(appId, now - 240, sign(appId, now - 240, body, secret)) }),
  'err-ts-plus-10min': () => ({ Authorization: authHeader(appId, now + 600, sign(appId, now + 600, body, secret)) }),
  'err-ts-millis': () => ({ Authorization: authHeader(appId, now * 1000, sign(appId, now * 1000, body, secret)) }),
  'err-no-auth': () => ({}),
  'err-body-mismatch': () => ({ Authorization: authHeader(appId, now, sign(appId, now, body + ' ', secret)) }),
};
const only = process.argv.slice(2);
for (const [name, mk] of Object.entries(cases)) {
  if (only.length && !only.includes(name)) continue;
  const h = mk();
  const sigs = [appId, secret, h.Authorization?.split('Signature=')[1]];
  const res = await fetch(ENDPOINT, { method: 'POST', headers: { 'Content-Type': 'application/json', ...h }, body });
  const t = await res.text(); let j; try { j = JSON.parse(t); } catch { j = { _raw: t.slice(0, 500) }; }
  const m = maskDeep(j, { secrets: sigs });
  writeFileSync(join(OUT, `${name}.json`), JSON.stringify({ status: res.status, body: m }, null, 2));
  console.log(name, res.status, JSON.stringify(m).slice(0, 300));
  await new Promise((r) => setTimeout(r, 1500));
}
