import { AFFILIATE_RULES, IMAGE_HOSTS as GEN_IMAGE_HOSTS } from './generated/rules.ts';

export type Platform = 'shopee' | 'ml';
export const IMAGE_HOSTS: readonly string[] = GEN_IMAGE_HOSTS;

/** Link de afiliado só entra no botão se for https, sem credenciais, do host e do formato validados pelo Core. */
export function isAffiliateUrl(raw: string, platform: Platform): boolean {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  const rule = AFFILIATE_RULES[platform];
  if (u.protocol !== 'https:' || u.username || u.password || u.port || u.hash) return false;
  // P29: link longo do ML (com matt_tool): host e caminho da regra alternativa e TODOS os parâmetros obrigatórios.
  for (const a of rule.alternates ?? []) {
    if (a.requiredParams.length > 0 && a.hosts.includes(u.hostname) && new RegExp(a.pathRegex).test(u.pathname) && a.requiredParams.every((p) => u.searchParams.get(p))) return true;
  }
  if (u.search) return false;
  if (!rule.hosts.includes(u.hostname)) return false;
  return new RegExp(rule.pathRegex).test(u.pathname);
}

/** Imagem só de host permitido, em https. */
export function safeImage(raw: string | null | undefined): string | null {
  if (!raw) return null;
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port) return null;
  return IMAGE_HOSTS.includes(u.hostname) ? u.href : null;
}

export function csp(): string {
  const img = ["'self'", ...IMAGE_HOSTS.map((h) => `https://${h}`)].join(' ');
  return [
    "default-src 'self'",
    `img-src ${img}`,
    "script-src 'none'",
    "style-src 'self'",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

export function securityHeaders(): Record<string, string> {
  return {
    'Content-Security-Policy': csp(),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), accelerometer=(), gyroscope=(), magnetometer=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Strict-Transport-Security': 'max-age=31536000',
  };
}
