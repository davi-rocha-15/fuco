// P29: o que a página do portal de afiliados do ML mostra depois de pedir o link. Puro (testado com fixtures HTML).
// CAPTCHA nunca é resolvido: é só reconhecido, e o pedido cai no fallback manual.

export type Falha = 'session_expired' | 'captcha' | 'layout_changed' | 'timeout';
export type Resultado = { ok: true; url: string } | { ok: false; reason: Falha };

const CAPTCHA = /g-recaptcha|recaptcha\/api|hcaptcha|class="[^"]*captcha|não (é|sou) um robô/i;
const LOGIN_URL = /\/jms\/[^?#]*\/login|\/login(\?|$|\/)|auth\.mercado(livre|libre)\./i;
const LOGIN_HTML = /name="user_id"|\/jms\/[^"']*\/login/i;
const LINK = /https:\/\/meli\.la\/[A-Za-z0-9]+(?![A-Za-z0-9/])/;

export function classificar(p: { url: string; html: string }): Resultado {
  if (CAPTCHA.test(p.html) || /captcha/i.test(p.url)) return { ok: false, reason: 'captcha' };
  if (LOGIN_URL.test(p.url) || LOGIN_HTML.test(p.html)) return { ok: false, reason: 'session_expired' };
  const m = LINK.exec(p.html);
  if (m) return { ok: true, url: m[0] };
  return { ok: false, reason: 'layout_changed' };
}
