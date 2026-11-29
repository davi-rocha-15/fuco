// QA local contra o `wrangler dev` (porta 8787 por padrão): screenshots, axe-core, peso, alvos de toque, CLS e requisições de terceiros.
// Uso: node scripts/qa.mjs [baseUrl] [pasta]   Saída: ~/fuco-local/amostras-vitrine/<pasta>/ (padrão p16; fora do git)
import { brotliCompressSync } from 'node:zlib';
import { mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { chromium } from 'playwright';

const base = process.argv[2] ?? 'http://localhost:8787';
const outDir = join(homedir(), 'fuco-local/amostras-vitrine', process.argv[3] ?? 'p16');
mkdirSync(outDir, { recursive: true });
const axeSrc = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const pages = [['home', '/'], ['sobre', '/sobre'], ['produto', '/p/borrifador-de-azeite'], ['encerrada', '/p/oferta-que-acabou'], ['privacidade', '/privacidade']];
const sizes = [['375', { width: 375, height: 812 }], ['1280', { width: 1280, height: 900 }]];
const allowedHosts = new Set([new URL(base).host, 'cf.shopee.com.br']);
let failures = 0;
const fail = (m) => { failures += 1; console.log(`  ✗ ${m}`); };

const browser = await chromium.launch();
for (const scheme of ['light', 'dark']) {
  for (const [sizeName, viewport] of sizes) {
    for (const [name, path] of pages) {
      const ctx = await browser.newContext({ viewport, colorScheme: scheme, deviceScaleFactor: 1, isMobile: sizeName === '375', hasTouch: sizeName === '375' });
      const page = await ctx.newPage();
      const reqs = [];
      const bytes = { html: 0, css: 0, font: 0, svg: 0, img: 0, other: 0 };
      page.on('request', (r) => reqs.push(new URL(r.url()).host));
      page.on('response', async (r) => {
        try {
          const type = r.headers()['content-type'] ?? '';
          const body = await r.body();
          const wire = /text|svg|json|xml/.test(type) ? brotliCompressSync(body).length : body.length; // o edge da Cloudflare comprime texto
          const k = type.includes('html') ? 'html' : type.includes('css') ? 'css' : type.includes('font') ? 'font' : type.includes('svg') ? 'svg' : type.startsWith('image/') ? 'img' : 'other';
          bytes[k] += wire;
        } catch { /* redirecionamentos sem corpo */ }
      });
      const consoleErrors = [];
      page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
      await page.addInitScript(() => {
        window.__cls = 0;
        new PerformanceObserver((l) => { for (const e of l.getEntries()) if (!e.hadRecentInput) window.__cls += e.value; }).observe({ type: 'layout-shift', buffered: true });
      });
      await page.goto(base + path, { waitUntil: 'networkidle' });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(300);
      const tag = `${name} ${sizeName}px ${scheme}`;
      console.log(`• ${tag}`);
      await page.screenshot({ path: join(outDir, `${name}-${sizeName}${scheme === 'dark' ? '-escuro' : ''}.png`), fullPage: true });

      // axe-core (WCAG 2.0/2.1 A e AA)
      await page.evaluate(axeSrc);
      const axe = await page.evaluate(() => window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] } }));
      for (const v of axe.violations) fail(`axe ${v.id} (${v.impact}): ${v.nodes.length} nó(s) — ${v.nodes[0]?.html.slice(0, 120)}`);

      // overflow horizontal, alvos de toque, CLS, terceiros
      const m = await page.evaluate(() => {
        const small = [];
        for (const el of document.querySelectorAll('a[href], button, input, select, summary')) {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0) continue;
          const cs = getComputedStyle(el);
          if (cs.position === 'absolute' && el.className === 'skip') continue;
          if (getComputedStyle(el, '::after').position === 'absolute') { // link esticado: a área de toque é o cartão inteiro
            const c = el.closest('.fc-card')?.getBoundingClientRect();
            if (c && c.width >= 44 && c.height >= 44) continue;
          }
          const own = (el.textContent ?? '').trim().length, around = (el.parentElement?.textContent ?? '').trim().length;
          if (cs.display === 'inline' && around > own + 5 && !el.closest('nav')) continue; // link no meio de frase (exceção da WCAG 2.5.8)
          if (r.height < 44 || r.width < 44) small.push(`${el.tagName.toLowerCase()} "${(el.textContent ?? '').trim().slice(0, 30)}" ${Math.round(r.width)}x${Math.round(r.height)}`);
        }
        return { overflow: document.documentElement.scrollWidth - window.innerWidth, small, cls: window.__cls, h1: document.querySelectorAll('h1').length };
      });
      if (m.overflow > 0) fail(`overflow horizontal de ${m.overflow}px`);
      for (const s of m.small) fail(`alvo de toque < 44px: ${s}`);
      if (m.cls > 0.01) fail(`CLS ${m.cls.toFixed(3)}`);
      if (m.h1 !== 1) fail(`${m.h1} <h1>`);
      for (const h of new Set(reqs)) if (!allowedHosts.has(h)) fail(`requisição a terceiro: ${h}`);
      for (const e of consoleErrors) if (!/cf\.shopee/.test(e)) fail(`console.error: ${e}`);
      const total = bytes.html + bytes.css + bytes.font + bytes.svg + bytes.other;
      console.log(`  peso sem imagem de produto: ${(total / 1024).toFixed(1)} KB (html ${(bytes.html / 1024).toFixed(1)}, css ${(bytes.css / 1024).toFixed(1)}, fontes ${(bytes.font / 1024).toFixed(1)}, svg ${(bytes.svg / 1024).toFixed(1)}) · CLS ${m.cls.toFixed(3)}`);
      if (name === 'home' && total > 100 * 1024) fail(`home pesa ${(total / 1024).toFixed(1)} KB (> 100 KB)`);
      await ctx.close();
    }
  }
}
await browser.close();
console.log(failures ? `\n${failures} problema(s)` : '\nQA ok');
process.exit(failures ? 1 : 0);
