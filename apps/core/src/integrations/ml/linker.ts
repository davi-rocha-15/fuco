// P29: cliente do ml-linker (container com Playwright). `requestMlLink` nunca lança: rede fora, resposta estranha ou
// link que não passa em validateAffiliateLink('ml') viram falha, e o pedido cai no fallback manual.
import { validateAffiliateLink, type LinkRules } from '@fuco/shared';

export type MlFalha = 'session_expired' | 'captcha' | 'layout_changed' | 'timeout';
export type MlLinkResult = { ok: true; url: string } | { ok: false; reason: MlFalha };
const FALHAS: readonly string[] = ['session_expired', 'captcha', 'layout_changed', 'timeout'];

export interface MlLinker {
  requestMlLink(productUrl: string): Promise<MlLinkResult>;
  loginIniciar(): Promise<unknown>;
  loginFim(): Promise<unknown>;
}

export function createMlLinker(o: { url: string; key: string; rules: LinkRules; fetch?: typeof fetch; timeoutMs?: number }): MlLinker {
  const f = o.fetch ?? fetch;
  const post = async (path: string, body: unknown, timeoutMs: number) => {
    const r = await f(`${o.url.replace(/\/$/, '')}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-linker-key': o.key },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) throw new Error(`ml-linker ${path}: HTTP ${r.status}`);
    return r.json() as Promise<unknown>;
  };
  return {
    async requestMlLink(productUrl) {
      let r: unknown;
      try {
        // a fila do linker pode esperar até ~90 s pelo ritmo + o tempo do portal
        r = await post('/link', { productUrl }, o.timeoutMs ?? 5 * 60_000);
      } catch {
        return { ok: false, reason: 'timeout' };
      }
      const x = r as { ok?: unknown; url?: unknown; reason?: unknown };
      if (x.ok === true && typeof x.url === 'string') {
        const v = validateAffiliateLink('ml', x.url, o.rules);
        return v.ok ? { ok: true, url: v.url } : { ok: false, reason: 'layout_changed' };
      }
      return { ok: false, reason: typeof x.reason === 'string' && FALHAS.includes(x.reason) ? (x.reason as MlFalha) : 'layout_changed' };
    },
    loginIniciar: () => post('/login/iniciar', {}, 60_000),
    loginFim: () => post('/login/fim', {}, 60_000),
  };
}
