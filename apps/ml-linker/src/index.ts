// P29: ml-linker. Container próprio com Playwright e a sessão do Davi num volume. Só a rede interna `fuco` fala com
// ele (chave ML_LINKER_KEY). `POST /link` gera o meli.la no Gerador de link; `POST /login/iniciar` abre o navegador
// visível num Xvfb exposto por VNC (porta publicada SÓ no IP da LAN, com senha aleatória por login) para o Davi
// entrar; `POST /login/fim` fecha e a sessão fica no volume. CAPTCHA nunca é resolvido.
import { spawn, type ChildProcess } from 'node:child_process';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { chromium, type BrowserContext, type Page } from 'playwright';
import { classificar } from './classificar.js';
import { loadLinkerConfig } from './config.js';
import { criarFila } from './fila.js';
import { criarLimite } from './limite.js';
import { gerarLink, type Pagina } from './portal.js';

const cfg = loadLinkerConfig();
const KEY = process.env.ML_LINKER_KEY ?? '';
if (KEY.length < 32) throw new Error('ML_LINKER_KEY ausente ou curta (mín. 32)');
const SESSAO = process.env.ML_SESSAO_DIR ?? '/sessao';
const PORT = Number(process.env.PORT ?? 8100);
const VNC_PORT = Number(process.env.VNC_PORT ?? 5900);
const log = (o: Record<string, unknown>) => console.log(JSON.stringify({ t: new Date().toISOString(), ...o }));

let ctx: BrowserContext | null = null;
let visivel: { ctx: BrowserContext; procs: ChildProcess[] } | null = null;

async function contexto(): Promise<BrowserContext> {
  if (!ctx) ctx = await chromium.launchPersistentContext(SESSAO, { headless: true, locale: 'pt-BR', timezoneId: 'America/Bahia' });
  return ctx;
}

function adaptar(page: Page): Pagina {
  return {
    goto: async (u) => void (await page.goto(u, { waitUntil: 'domcontentloaded', timeout: cfg.timeoutMs })),
    url: () => page.url(),
    content: () => page.content(),
    preencher: async (s, v) => {
      const el = page.locator(s).first();
      if ((await el.count()) === 0) return false;
      await el.fill(v);
      return true;
    },
    clicar: async (s) => {
      const el = page.locator(s).first();
      if ((await el.count()) === 0) return false;
      await el.click();
      return true;
    },
    esperarLink: async (ms) => void (await page.waitForFunction(() => /https:\/\/meli\.la\/[A-Za-z0-9]+/.test(document.documentElement.outerHTML), undefined, { timeout: ms }).catch(() => undefined)),
  };
}

const fila = criarFila({
  limite: criarLimite({ porHora: cfg.porHora, esperaMinMs: cfg.esperaMinMs, esperaMaxMs: cfg.esperaMaxMs }),
  agora: () => Date.now(),
  dormir: (ms) => sleep(ms).then(() => undefined),
  timeoutMs: cfg.timeoutMs * 3,
  gerar: async (productUrl) => {
    if (visivel) return { ok: false, reason: 'session_expired' }; // login em andamento
    const page = await (await contexto()).newPage();
    try {
      return await gerarLink(adaptar(page), productUrl, cfg);
    } finally {
      await page.close().catch(() => undefined);
    }
  },
});

async function iniciarLogin() {
  if (visivel) return { jaAberto: true, vncPorta: VNC_PORT };
  await ctx?.close().catch(() => undefined);
  ctx = null;
  const senha = randomBytes(6).toString('base64url');
  const xvfb = spawn('Xvfb', [':99', '-screen', '0', '1280x900x24', '-nolisten', 'tcp'], { stdio: 'ignore' });
  await sleep(800);
  const vnc = spawn('x11vnc', ['-display', ':99', '-rfbport', String(VNC_PORT), '-passwd', senha, '-forever', '-shared', '-quiet'], { stdio: 'ignore' });
  const c = await chromium.launchPersistentContext(SESSAO, { headless: false, locale: 'pt-BR', timezoneId: 'America/Bahia', env: { ...process.env, DISPLAY: ':99' } });
  const page = c.pages()[0] ?? (await c.newPage());
  await page.goto(cfg.loginUrl).catch(() => undefined);
  visivel = { ctx: c, procs: [vnc, xvfb] };
  log({ type: 'ml.login_iniciado' });
  return { jaAberto: false, vncPorta: VNC_PORT, senha };
}

async function terminarLogin() {
  if (visivel) {
    await visivel.ctx.close().catch(() => undefined);
    for (const p of visivel.procs) p.kill('SIGTERM');
    visivel = null;
  }
  // confere a sessão no portal (sem gerar link)
  const page = await (await contexto()).newPage();
  try {
    await page.goto(cfg.portalUrl, { waitUntil: 'domcontentloaded', timeout: cfg.timeoutMs });
    const r = classificar({ url: page.url(), html: await page.content() });
    const sessao = !r.ok && r.reason === 'session_expired' ? 'expirada' : !r.ok && r.reason === 'captcha' ? 'captcha' : 'ok';
    log({ type: 'ml.login_fim', sessao });
    return { sessao };
  } finally {
    await page.close().catch(() => undefined);
  }
}

function autorizado(req: IncomingMessage): boolean {
  const k = Buffer.from(String(req.headers['x-linker-key'] ?? ''));
  const e = Buffer.from(KEY);
  return k.length === e.length && timingSafeEqual(k, e);
}

async function corpo(req: IncomingMessage): Promise<unknown> {
  let s = '';
  for await (const ch of req) {
    s += ch;
    if (s.length > 10_000) throw new Error('corpo grande');
  }
  return s ? JSON.parse(s) : {};
}

const json = (res: ServerResponse, code: number, o: unknown) => res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(o));

createServer(async (req, res) => {
  try {
    if (req.method === 'GET' && req.url === '/saude') return json(res, 200, { ok: true, login: visivel !== null });
    if (!autorizado(req)) return json(res, 401, { reason: 'unauthorized' });
    if (req.method === 'POST' && req.url === '/link') {
      const b = (await corpo(req)) as { productUrl?: unknown };
      if (typeof b.productUrl !== 'string') return json(res, 400, { reason: 'invalid_body' });
      const r = await fila.pedir(b.productUrl);
      log({ type: 'ml.link', ok: r.ok, ...(r.ok ? {} : { reason: r.reason }) });
      return json(res, 200, r);
    }
    if (req.method === 'POST' && req.url === '/login/iniciar') return json(res, 200, await iniciarLogin());
    if (req.method === 'POST' && req.url === '/login/fim') return json(res, 200, await terminarLogin());
    return json(res, 404, { reason: 'not_found' });
  } catch (e) {
    log({ type: 'ml.erro', err: e instanceof Error ? e.message : String(e) });
    return json(res, 500, { reason: 'erro' });
  }
}).listen(PORT, '0.0.0.0', () => log({ type: 'ml.pronto', port: PORT }));
