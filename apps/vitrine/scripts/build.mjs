// Build da vitrine: tokens → CSS, fontes/SVG com hash, políticas .md → HTML, regras do Core → TS.
// Saída: dist/public/ (Static Assets) e src/generated/ (importado pelo Worker). Sem rede.
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { marked } from 'marked';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repo = resolve(root, '../..');
const out = join(root, 'dist/public');
const gen = join(root, 'src/generated');
const read = (p) => readFileSync(p, 'utf8');
const hash = (buf) => createHash('sha256').update(buf).digest('hex').slice(0, 8);

rmSync(join(root, 'dist'), { recursive: true, force: true });
mkdirSync(join(out, 'a'), { recursive: true });
mkdirSync(gen, { recursive: true });

// 1) Regras do Core (link-rules.json e media.json) viram TS: a vitrine só aceita o que o Core valida.
const rules = JSON.parse(read(join(repo, 'config/link-rules.json')));
const media = JSON.parse(read(join(repo, 'config/media.json')));
const aff = (p) => ({ hosts: rules[p].affiliateHosts, pathRegex: rules[p].affiliatePathRegex, alternates: rules[p].alternates ?? [] });
writeFileSync(
  join(gen, 'rules.ts'),
  `// GERADO por scripts/build.mjs a partir de config/link-rules.json e config/media.json. Não editar.
export const AFFILIATE_RULES: Record<'shopee' | 'ml', { hosts: string[]; pathRegex: string; alternates: { hosts: string[]; pathRegex: string; requiredParams: string[] }[] }> = ${JSON.stringify({ shopee: aff('shopee'), ml: aff('ml') })};
// Imagens: os CDNs liberados em config/media.json (Shopee e, desde a P29, o do Mercado Livre).
export const IMAGE_HOSTS: string[] = ${JSON.stringify(media.allowedHosts)};
`,
);

// 2) Ativos com hash no nome (cache imutável).
const assets = {};
function addAsset(key, srcFile, base, ext) {
  const buf = readFileSync(srcFile);
  const name = `${base}.${hash(buf)}.${ext}`;
  writeFileSync(join(out, 'a', name), buf);
  assets[key] = `/a/${name}`;
}
const fonts = [
  ['anton-400', 'Anton', 400, 'display'],
  ['barlow-condensed-600', 'Barlow Condensed', 600],
  ['barlow-condensed-700', 'Barlow Condensed', 700],
  ['barlow-condensed-800', 'Barlow Condensed', 800],
  ['barlow-400', 'Barlow', 400],
  ['barlow-600', 'Barlow', 600],
];
for (const [file] of fonts) addAsset(file, join(root, 'fonts', `${file}.woff2`), file, 'woff2');
addAsset('quati', join(repo, 'docs/marca/quati-mark.svg'), 'quati', 'svg');
addAsset('quatiAmarelo', join(repo, 'docs/marca/quati-mark-amarelo.svg'), 'quati-amarelo', 'svg');
const ogFile = join(root, 'assets/og-fuco.png');
if (!existsSync(ogFile)) throw new Error('falta assets/og-fuco.png (rode scripts/make-og.mjs)');
addAsset('og', ogFile, 'og-fuco', 'png');

// 3) CSS: tokens + componentes.css da marca (sem o @import do Google Fonts) + CSS da vitrine.
const tokens = JSON.parse(read(join(repo, 'docs/marca/tokens.json')));
const ref = (v) => v.replace(/\{([^}]+)\}/g, 'var(--$1)');
const light = [];
const dark = [];
for (const t of tokens.color.tokens) {
  if (typeof t.value === 'string') light.push(`--${t.name}:${ref(t.value)}`);
  else { light.push(`--${t.name}:${ref(t.value.claro)}`); dark.push(`--${t.name}:${ref(t.value.escuro)}`); }
}
const inkMutedClaro = tokens.color.tokens.find((t) => t.name === 'ink-muted').value.claro;
light.push(`--ink-muted-claro:${inkMutedClaro}`);
// Fallbacks com métrica ajustada (size-adjust/ascent/descent medidos contra o Arial/Arimo sobre o texto das políticas)
// para o swap das fontes não mexer no layout. Só acrescentam um nome à pilha do manual.
// Duas reservas por fonte: sobre Arial/Arimo/Liberation (desktop, iOS) e sobre Roboto (Android). Cada uma com a sua métrica.
const FALLBACK = { Anton: 'Anton', 'Barlow Condensed': 'Barlow Condensed', Barlow: 'Barlow' };
const withFallback = (stack) => stack.replace(/^("?)(Anton|Barlow Condensed|Barlow)\1,/, (m, q, fam) => `${m} "${FALLBACK[fam]} Fallback", "${FALLBACK[fam]} Fallback Roboto",`);
for (const [k, v] of Object.entries(tokens.type.families)) light.push(`--font-${k}:${withFallback(v)}`);
for (const g of tokens.type.groups) for (const s of g.styles) {
  light.push(`--fs-${s.name}:${s.fontSize}`, `--lh-${s.name}:${s.lineHeight}`);
}
for (const s of tokens.spacing.tokens) light.push(`--${s.name}:${s.value}`);
for (const r of tokens.radius.tokens) light.push(`--${r.name}:${r.value}`);
for (const s of tokens.shadow.tokens) { light.push(`--${s.name}:${s.value.claro}`); dark.push(`--${s.name}:${s.value.escuro}`); }
// Constantes de layout da vitrine (não vêm do manual): largura máxima e alvo de toque mínimo (WCAG 2.5.5).
light.push('--page-max:1200px', '--tap:44px');

const faces = fonts.map(([file, fam, w]) =>
  `@font-face{font-family:"${fam}";font-style:normal;font-weight:${w};font-display:swap;src:url(${assets[file]}) format("woff2")}`).join('\n');
const fb = (name, src, sizeAdjust, asc, desc, weight) =>
  `@font-face{font-family:"${name}";font-weight:${weight};src:${src};size-adjust:${sizeAdjust}%;ascent-override:${asc}%;descent-override:${desc}%;line-gap-override:0%}`;
const ARIAL = 'local("Arial"),local("Arimo Regular"),local("Liberation Sans")';
const ARIAL_B = 'local("Arial Bold"),local("Arimo Bold"),local("Liberation Sans Bold")';
const ROBOTO = 'local("Roboto"),local("Roboto Regular")';
const ROBOTO_B = 'local("Roboto Bold"),local("Roboto-Bold")';
const fallbackFaces = [
  fb('Anton Fallback', ARIAL_B, 84.2, 139.8, 39.1, 400),
  fb('Barlow Condensed Fallback', ARIAL_B, 76.5, 130.5, 26.1, '600 800'),
  fb('Barlow Fallback', ARIAL, 95, 104.5, 20.9, 400),
  fb('Barlow Fallback', ARIAL_B, 95, 104.5, 20.9, 600),
  // Sobre Roboto: números de scripts/fallback-metrics.py (largura média ponderada pelo texto das políticas).
  fb('Anton Fallback Roboto', ROBOTO_B, 88.8, 132.5, 37.1, 400),
  fb('Barlow Condensed Fallback Roboto', ROBOTO_B, 80.3, 124.6, 25, '600 800'),
  fb('Barlow Fallback Roboto', ROBOTO, 97.5, 102.5, 20.5, 400),
  fb('Barlow Fallback Roboto', ROBOTO_B, 98.2, 101.8, 20.4, 600),
].join('\n');
const componentes = read(join(repo, 'docs/marca/componentes.css')).replace(/^@import url\([^)]*\);?\s*$/m, '');
if (componentes.includes('googleapis')) throw new Error('componentes.css ainda aponta para terceiros');
const css = [
  faces,
  fallbackFaces,
  `:root{${light.join(';')}}`,
  `@media (prefers-color-scheme:dark){:root{${dark.join(';')}}}`,
  componentes,
  read(join(root, 'src/styles/vitrine.css')),
].join('\n');
const min = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').replace(/\s*([{};])\s*/g, '$1').replace(/;}/g, '}').trim();
const cssName = `fuco.${hash(min)}.css`;
writeFileSync(join(out, 'a', cssName), min);
assets.css = `/a/${cssName}`;

// 4) Políticas: o .md de docs/politicas/ renderizado sem reescrever; {{DATA}} = data do build.
const buildDate = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', year: 'numeric' })
  .format(process.env.BUILD_DATE ? new Date(process.env.BUILD_DATE) : new Date());
function policy(file) {
  const md = read(join(repo, 'docs/politicas', file)).replaceAll('{{DATA}}', buildDate);
  const title = /^#\s+(.+)$/m.exec(md)?.[1] ?? file;
  const html = marked.parse(md, { async: false, gfm: true });
  return { title, html };
}
const policies = { privacidade: policy('politica-de-privacidade.md'), termos: policy('termos-de-uso.md') };
writeFileSync(join(gen, 'policies.ts'), `// GERADO por scripts/build.mjs a partir de docs/politicas/*.md. Não editar.
export const BUILD_DATE = ${JSON.stringify(buildDate)};
export const POLICIES: Record<'privacidade' | 'termos', { title: string; html: string }> = ${JSON.stringify(policies)};
`);

assets.themeColor = tokens.color.tokens.find((t) => t.name === 'amarelo').value;
writeFileSync(join(gen, 'assets.ts'), `// GERADO por scripts/build.mjs. Não editar.
export const ASSET = ${JSON.stringify(assets, null, 2)} as const;
`);

// 5) _headers dos arquivos estáticos (a CF não aplica _headers a respostas do Worker; o Worker usa os mesmos valores).
const { securityHeaders } = await import('../src/security.ts');
const hdr = Object.entries(securityHeaders()).map(([k, v]) => `  ${k}: ${v}`).join('\n');
writeFileSync(join(out, '_headers'), `/a/*\n  Cache-Control: public, max-age=31536000, immutable\n${hdr}\n`);
console.log(`vitrine build ok: ${Object.keys(assets).length} ativos, css ${min.length} B, política em ${buildDate}`);
