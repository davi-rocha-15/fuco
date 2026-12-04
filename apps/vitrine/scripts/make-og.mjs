// Gera assets/og-fuco.png (1200x630, imagem de compartilhamento). Roda à mão; o PNG vai no git.
// Uso: node scripts/make-og.mjs   (precisa do Chromium do Playwright; sem rede)
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const repo = resolve(root, '../..');
const font = readFileSync(join(root, 'fonts/anton-400.woff2')).toString('base64');
const quati = readFileSync(join(repo, 'docs/marca/quati-mark.svg')).toString('base64');
const html = `<!doctype html><meta charset="utf-8"><style>
@font-face{font-family:Anton;src:url(data:font/woff2;base64,${font}) format("woff2")}
html,body{margin:0}
body{width:1200px;height:630px;background:#FFD400;color:#111;font-family:Anton,Impact,sans-serif;display:flex;align-items:center;gap:56px;padding:0 96px;box-sizing:border-box;position:relative;overflow:hidden}
img{width:300px;height:300px}
h1{margin:0;font-weight:400;font-size:190px;line-height:.9;text-transform:uppercase}
p{margin:24px 0 0;font-size:64px;line-height:1;text-transform:uppercase}
.l{position:absolute;right:0;top:0;bottom:0;width:32px;background:repeating-linear-gradient(180deg,#111 0 10px,transparent 10px 32px)}
</style><img src="data:image/svg+xml;base64,${quati}" alt=""><div><h1>Fuçô</h1><p>Link na bio.</p></div><span class="l"></span>`;
const b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1200, height: 630 } });
await p.setContent(html);
await p.evaluate(() => document.fonts.ready);
writeFileSync(join(root, 'assets/og-fuco.png'), await p.screenshot({ type: 'png' }));
await b.close();
