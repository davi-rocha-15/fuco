// Importa produtos de um JSON para o D1 da vitrine (upsert idempotente).
// Uso:  node scripts/import-products.mjs <arquivo.json> [--local | --remote] [--sql-only]
//   --local   (padrão) aplica no D1 local do wrangler dev (.wrangler/state)
//   --remote  aplica no D1 da Cloudflare (precisa de `wrangler login` ou CLOUDFLARE_API_TOKEN no ambiente)
//   --sql-only só imprime o SQL
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSql, parseImport } from '../src/import.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const file = args.find((a) => !a.startsWith('--'));
if (!file) { console.error('uso: node scripts/import-products.mjs <arquivo.json> [--local|--remote] [--sql-only]'); process.exit(2); }

let sql;
try { sql = buildSql(parseImport(JSON.parse(readFileSync(resolve(file), 'utf8')), new Date())); }
catch (e) { console.error(e instanceof Error ? e.message : e); process.exit(1); }

if (args.includes('--sql-only')) { process.stdout.write(sql); process.exit(0); }
const dir = mkdtempSync(join(tmpdir(), 'fuco-import-'));
const sqlFile = join(dir, 'import.sql');
writeFileSync(sqlFile, sql);
const where = args.includes('--remote') ? '--remote' : '--local';
const r = spawnSync('npx', ['wrangler', 'd1', 'execute', 'fuco-vitrine', where, `--file=${sqlFile}`], { cwd: root, stdio: 'inherit' });
process.exit(r.status ?? 1);
