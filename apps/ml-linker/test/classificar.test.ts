// P29: o que a página do portal mostra → ok (link meli.la) | session_expired | captcha | layout_changed.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { classificar } from '../src/classificar.js';

const fx = (n: string) => readFileSync(new URL(`./fixtures/${n}.html`, import.meta.url), 'utf8');
const PORTAL = 'https://www.mercadolivre.com.br/afiliados/linkbuilder';

test('sucesso: o link meli.la gerado', () => {
  expect(classificar({ url: PORTAL, html: fx('sucesso') })).toEqual({ ok: true, url: 'https://meli.la/2aBc9XY' });
});

test('sessão expirada: tela de login (pelo HTML ou pelo endereço)', () => {
  expect(classificar({ url: PORTAL, html: fx('sessao-expirada') })).toEqual({ ok: false, reason: 'session_expired' });
  expect(classificar({ url: 'https://www.mercadolivre.com.br/jms/mlb/lgz/login?go=x', html: '<html></html>' })).toEqual({ ok: false, reason: 'session_expired' });
});

test('CAPTCHA: nunca resolve; vence até um link na página', () => {
  expect(classificar({ url: PORTAL, html: fx('captcha') })).toEqual({ ok: false, reason: 'captcha' });
  expect(classificar({ url: PORTAL, html: fx('captcha') + fx('sucesso') })).toEqual({ ok: false, reason: 'captcha' });
});

test('nada reconhecível: layout_changed', () => {
  expect(classificar({ url: PORTAL, html: fx('layout-mudou') })).toEqual({ ok: false, reason: 'layout_changed' });
});

test('link de outro host ou meli.la sem código não vale', () => {
  expect(classificar({ url: PORTAL, html: '<input value="https://meli.la/">' })).toEqual({ ok: false, reason: 'layout_changed' });
  expect(classificar({ url: PORTAL, html: '<input value="https://bit.ly/abc">' })).toEqual({ ok: false, reason: 'layout_changed' });
});
