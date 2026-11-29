// Lighthouse local (mobile, config padrão) contra o `wrangler dev`. Falha se / ou /sobre tiver nota < 100,
// ou se outra página tiver nota < 95. /p/* é noindex de propósito (ofertas expiram em horas): lá o SEO não conta.
// Uso: node scripts/lighthouse.mjs [baseUrl]
import { createRequire } from 'node:module';
import { chromium } from 'playwright';
import * as chromeLauncher from 'chrome-launcher';

const base = process.argv[2] ?? 'http://localhost:8787';
const lighthouse = (await import('lighthouse')).default;
let bad = 0;
const MIN = { '/': 100, '/sobre': 100 };
for (const path of ['/', '/sobre', '/p/borrifador-de-azeite', '/p/oferta-que-acabou', '/privacidade']) {
  const chrome = await chromeLauncher.launch({ chromePath: chromium.executablePath(), chromeFlags: ['--headless=new', '--no-sandbox'] }); // Chrome novo por página: sem cache nem ruído
  const r = (await lighthouse(base + path, { port: chrome.port, output: 'json', logLevel: 'error', onlyCategories: ['performance', 'accessibility', 'best-practices', 'seo'] })).lhr;
  const notas = Object.entries(r.categories).map(([k, v]) => [k, Math.round(v.score * 100)]);
  console.log(path.padEnd(26), notas.map(([k, v]) => `${k} ${v}`).join(' · '), `· LCP ${r.audits['largest-contentful-paint'].displayValue} · CLS ${r.audits['cumulative-layout-shift'].displayValue}`);
  const conta = notas.filter(([k]) => !(path.startsWith('/p/') && k === 'seo'));
  if (conta.some(([, v]) => v < (MIN[path] ?? 95))) bad += 1;
  await chrome.kill();
}
process.exit(bad ? 1 : 0);
