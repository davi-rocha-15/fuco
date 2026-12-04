// P29: o fluxo no portal com páginas de mentira (as fixtures HTML).
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { loadLinkerConfig } from '../src/config.js';
import { gerarLink, type Pagina } from '../src/portal.js';

const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}.html`, import.meta.url), 'utf8');
const cfg = loadLinkerConfig();
const PRODUTO = 'https://www.mercadolivre.com.br/garrafa-termica/p/MLB123';

/** Página falsa: `antes` ao abrir; `depois` depois do clique. */
function pagina(antes: string, depois: string, o: { semCampo?: boolean } = {}): Pagina & { preenchido: string[] } {
  let html = antes;
  const preenchido: string[] = [];
  return {
    preenchido,
    goto: async () => {},
    url: () => cfg.portalUrl,
    content: async () => html,
    preencher: async (_s, v) => { if (o.semCampo) return false; preenchido.push(v); return true; },
    clicar: async () => { html = depois; return true; },
    esperarLink: async () => {},
  };
}

test('sucesso: preenche a URL do produto e devolve o meli.la', async () => {
  const p = pagina(fx('layout-mudou'), fx('sucesso'));
  expect(await gerarLink(p, PRODUTO, cfg)).toEqual({ ok: true, url: 'https://meli.la/2aBc9XY' });
  expect(p.preenchido).toEqual([PRODUTO]);
});

test('sessão expirada ao abrir: nem preenche', async () => {
  const p = pagina(fx('sessao-expirada'), fx('sucesso'));
  expect(await gerarLink(p, PRODUTO, cfg)).toEqual({ ok: false, reason: 'session_expired' });
  expect(p.preenchido).toEqual([]);
});

test('CAPTCHA depois do clique: captcha (não tenta resolver)', async () => {
  expect(await gerarLink(pagina(fx('layout-mudou'), fx('captcha')), PRODUTO, cfg)).toEqual({ ok: false, reason: 'captcha' });
});

test('campo sumiu: layout_changed; URL que não é do ML: recusa sem abrir', async () => {
  expect(await gerarLink(pagina(fx('layout-mudou'), fx('sucesso'), { semCampo: true }), PRODUTO, cfg)).toEqual({ ok: false, reason: 'layout_changed' });
  const p = pagina(fx('sucesso'), fx('sucesso'));
  expect(await gerarLink(p, 'https://shopee.com.br/x', cfg)).toEqual({ ok: false, reason: 'layout_changed' });
});
