// Uso: node call.mjs <rotulo> <arquivo .graphql | query inline> [variables.json]
// Lê SHOPEE_APP_ID/SHOPEE_SECRET do .env (ENV_FILE), nunca os imprime. Grava a resposta mascarada em OUT_DIR.
import { readFileSync, writeFileSync, existsSync, mkdirSync, appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { buildRequest } from './lib/sign.mjs';
import { maskDeep, maskSecrets } from './lib/mask.mjs';

const ENV_FILE = process.env.ENV_FILE ?? '/home/davi/fuco/.env';
const ENDPOINT = process.env.SHOPEE_ENDPOINT ?? 'https://open-api.affiliate.shopee.com.br/graphql';
const OUT_DIR = process.env.OUT_DIR ?? 'out';
import { SENSITIVE_KEYS } from './keys.mjs';

const env = Object.fromEntries(
  readFileSync(ENV_FILE, 'utf8').split('\n').filter((l) => /^SHOPEE_(APP_ID|SECRET)=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim().replace(/^["']|["']$/g, '')]),
);
const appId = env.SHOPEE_APP_ID, secret = env.SHOPEE_SECRET;
if (!appId || !secret) { console.error('faltam SHOPEE_APP_ID/SHOPEE_SECRET'); process.exit(3); }

const [label, q, varsFile] = process.argv.slice(2);
const query = existsSync(q) ? readFileSync(q, 'utf8') : q;
const variables = varsFile ? JSON.parse(readFileSync(varsFile, 'utf8')) : undefined;
const req = buildRequest({ appId, secret, query, variables });
const sigFromHeader = req.headers.Authorization.split('Signature=')[1];
const secrets = [appId, secret, sigFromHeader];

const t0 = Date.now();
const res = await fetch(ENDPOINT, { method: 'POST', headers: req.headers, body: req.body });
const ms = Date.now() - t0;
const text = await res.text();
let parsed; try { parsed = JSON.parse(text); } catch { parsed = { _raw: text.slice(0, 2000) }; }
const masked = maskDeep(parsed, { secrets, keys: SENSITIVE_KEYS });
const hdrs = Object.fromEntries([...res.headers].filter(([k]) => /rate|limit|retry|content-type|x-/.test(k)).map(([k, v]) => [k, maskSecrets(v, secrets)]));
mkdirSync(OUT_DIR, { recursive: true });
writeFileSync(join(OUT_DIR, `${label}.json`), JSON.stringify({ status: res.status, ms, headers: hdrs, body: masked }, null, 2));
appendFileSync(join(OUT_DIR, 'calls.log'), `${new Date().toISOString()} ${label} http=${res.status} ms=${ms} bytes=${text.length}\n`);
const errs = masked.errors?.map((e) => `${e.extensions?.code ?? ''} ${e.message}`).join(' | ');
console.log(`${label}: http=${res.status} ms=${ms} bytes=${text.length}${errs ? ' errors=' + errs.slice(0, 600) : ''}`);
