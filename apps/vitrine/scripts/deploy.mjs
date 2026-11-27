// Deploy da vitrine em workers.dev (P16b). Lê CLOUDFLARE_API_TOKEN e CLOUDFLARE_ACCOUNT_ID do .env da raiz do repo
// (ou do ambiente) e NUNCA imprime os valores. Passos: cria o D1 se wrangler.jsonc ainda tem o id de mentira,
// grava o database_id (não é segredo), aplica as migrações no remoto, builda com {{DATA}} = hoje e faz o deploy.
// Uso: node scripts/deploy.mjs [--import-exemplo]   (importa data/amostras.exemplo.json só se pedir; produção real vem da sincronização)
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const repo = join(root, '..', '..');
const PLACEHOLDER = '00000000-0000-0000-0000-000000000000';

function loadEnv() {
  const env = { ...process.env };
  for (const dir of [repo, join(repo, '..', '..', '..')]) {
    const f = join(dir, '.env');
    if (!existsSync(f)) continue;
    for (const line of readFileSync(f, 'utf8').split('\n')) {
      const m = /^(CLOUDFLARE_API_TOKEN|CLOUDFLARE_ACCOUNT_ID)=(.*)$/.exec(line.trim());
      if (m && !env[m[1]]) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  }
  return env;
}
const env = { ...loadEnv(), CI: 'true', WRANGLER_SEND_METRICS: 'false' };
for (const k of ['CLOUDFLARE_API_TOKEN', 'CLOUDFLARE_ACCOUNT_ID']) {
  if (!env[k]) { console.error(`falta ${k} no .env (fora do git). Ver docs/integrations/cloudflare.md.`); process.exit(2); }
}
const scrub = (s) => s.replaceAll(env.CLOUDFLARE_API_TOKEN, '***').replaceAll(env.CLOUDFLARE_ACCOUNT_ID, '***');
function wrangler(args, extraEnv = {}) {
  const r = spawnSync('pnpm', ['exec', 'wrangler', ...args], { cwd: root, env: { ...env, ...extraEnv }, encoding: 'utf8' });
  const out = scrub(`${r.stdout ?? ''}${r.stderr ?? ''}`);
  if (r.status !== 0) { console.error(`wrangler ${args.join(' ')} falhou:\n${out}`); process.exit(r.status ?? 1); }
  return out;
}

const cfgPath = join(root, 'wrangler.jsonc');
let cfg = readFileSync(cfgPath, 'utf8');
if (cfg.includes(PLACEHOLDER)) {
  console.log('criando o banco D1 fuco-vitrine…');
  let out = wrangler(['d1', 'create', 'fuco-vitrine']);
  let id = /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/.exec(out)?.[1];
  if (!id) { // o banco já existia?
    const list = JSON.parse(wrangler(['d1', 'list', '--json']));
    id = list.find((d) => d.name === 'fuco-vitrine')?.uuid;
  }
  if (!id) { console.error('não achei o database_id na saída do wrangler'); process.exit(1); }
  cfg = cfg.replace(PLACEHOLDER, id).replace(/\s*\/\/ Placeholder:[^\n]*\n/, '\n');
  writeFileSync(cfgPath, cfg);
  console.log(`database_id gravado em wrangler.jsonc (${id}). Não é segredo; vai no git.`);
}
console.log('aplicando migrações no D1 remoto…');
console.log(wrangler(['d1', 'migrations', 'apply', 'fuco-vitrine', '--remote']).trim().split('\n').slice(-6).join('\n'));
if (process.argv.includes('--import-exemplo')) {
  const r = spawnSync('node', ['scripts/import-products.mjs', 'data/amostras.exemplo.json', '--remote'], { cwd: root, env, encoding: 'utf8' });
  if (r.status !== 0) { console.error(scrub(r.stderr || r.stdout)); process.exit(1); }
  console.log('amostras importadas no remoto');
}
const date = new Date().toISOString();
console.log(`build com {{DATA}} = ${new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo' }).format(new Date(date))}`);
const b = spawnSync('node', ['scripts/build.mjs'], { cwd: root, env: { ...env, BUILD_DATE: date }, encoding: 'utf8' });
if (b.status !== 0) { console.error(scrub(b.stderr || b.stdout)); process.exit(1); }
const out = wrangler(['deploy']);
const url = /https:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.workers\.dev/i.exec(out)?.[0];
console.log(url ? `URL pública: ${url}` : out);
