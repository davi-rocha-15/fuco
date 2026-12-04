// P29: o passo a passo no Gerador de link. A página é uma interface mínima (Playwright em produção, fixtures nos
// testes). Antes e depois de pedir o link, a página é classificada: login ou CAPTCHA param na hora.
import { classificar, type Resultado } from './classificar.js';
import type { LinkerConfig } from './config.js';

export interface Pagina {
  goto(url: string): Promise<void>;
  url(): string;
  content(): Promise<string>;
  /** false = o seletor não existe (layout mudou). */
  preencher(seletor: string, valor: string): Promise<boolean>;
  clicar(seletor: string): Promise<boolean>;
  /** Espera um link meli.la aparecer (ou o tempo acabar, sem erro). */
  esperarLink(timeoutMs: number): Promise<void>;
}

const MLB = /^https:\/\/([a-z0-9-]+\.)*mercadoli(vre|bre)\.com(\.br)?\//i;

export async function gerarLink(p: Pagina, productUrl: string, cfg: LinkerConfig): Promise<Resultado> {
  if (!MLB.test(productUrl)) return { ok: false, reason: 'layout_changed' };
  await p.goto(cfg.portalUrl);
  const antes = classificar({ url: p.url(), html: await p.content() });
  if (!antes.ok && antes.reason !== 'layout_changed') return antes;
  if (!(await p.preencher(cfg.seletores.campo, productUrl))) return { ok: false, reason: 'layout_changed' };
  if (!(await p.clicar(cfg.seletores.botao))) return { ok: false, reason: 'layout_changed' };
  await p.esperarLink(cfg.timeoutMs);
  return classificar({ url: p.url(), html: await p.content() });
}
