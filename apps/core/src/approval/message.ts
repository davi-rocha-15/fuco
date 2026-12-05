// Texto do pacote no Telegram (P11): curto, em português. Funções puras; o bot só monta e envia.
import { brl, type Problem } from '../review/rules.js';

export interface PackageView {
  id: string;
  version: number;
  title: string;
  expiresAt: Date | null;
  listings: { platform: string; priceCents: number | null; priceCheckedAt: Date | null; affiliateUrl: string }[];
  captions: { network: string; text: string }[];
  review: { ok: boolean; problems: Problem[] };
  /** P29: link do ML que o portal não gerou: o Davi faz à mão. */
  mlPendente?: { id: string; reason: string | null } | null | undefined;
}

const PLATFORM: Record<string, string> = { shopee: 'Shopee', ml: 'Mercado Livre', tiktok: 'TikTok Shop' };
const NETWORK: Record<string, string> = { instagram: 'Instagram', whatsapp: 'WhatsApp', youtube: 'YouTube', tiktok: 'TikTok' };

const fmt = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
export const when = (d: Date) => fmt.format(d).replace(',', '');

const clip = (s: string, n: number) => (s.length <= n ? s : `${s.slice(0, n - 1).trimEnd()}…`);

export const MAX_TEXT = 4096;
export const MAX_CAPTION = 1024;

export function videoCaption(v: Pick<PackageView, 'version' | 'title'>): string {
  return clip(`Prévia 720p · v${v.version} · ${v.title}`, MAX_CAPTION);
}

export function controlText(v: PackageView, now: Date, banner?: string): string {
  const lines: string[] = [];
  if (banner) lines.push(banner, '');
  lines.push(`📦 Pacote v${v.version}: ${clip(v.title, 120)}`);
  for (const l of v.listings) {
    const preco = l.priceCents === null ? 'sem preço' : brl(l.priceCents);
    const recheck = l.priceCheckedAt ? `recheck ${when(l.priceCheckedAt)} (há ${Math.max(0, Math.round((now.getTime() - l.priceCheckedAt.getTime()) / 60_000))} min)` : 'sem recheck';
    lines.push(`${PLATFORM[l.platform] ?? l.platform}: ${preco} · ${recheck}`, `🔗 ${l.affiliateUrl} (validado)`);
  }
  if (v.mlPendente) {
    const motivo = { session_expired: 'sessão do portal expirada', captcha: 'o portal pediu CAPTCHA', layout_changed: 'a página do portal mudou', timeout: 'o portal não respondeu' }[v.mlPendente.reason ?? ''] ?? 'robô do portal desligado';
    lines.push(`Mercado Livre: 🔗 link pendente (${motivo}). Gere na barra de afiliado da página do produto e mande aqui: /ml https://meli.la/...`, `(ou fuco ml link ${v.mlPendente.id.slice(0, 8)} https://meli.la/...)`);
  }
  lines.push(
    v.review.ok
      ? 'Revisor: ✅ sem problemas'
      : `Revisor: ⚠️ ${v.review.problems.length} problema(s)\n${v.review.problems.slice(0, 5).map((p) => `• ${clip(p.message, 100)}`).join('\n')}`,
  );
  for (const c of v.captions) lines.push('', `${NETWORK[c.network] ?? c.network}:`, clip(c.text, 500));
  if (v.expiresAt) lines.push('', `⏳ Vale até ${when(v.expiresAt)}`);
  return clip(lines.join('\n'), MAX_TEXT);
}
