/**
 * Links das redes e do grupo, vindos dos `vars` do Worker (wrangler.jsonc).
 * A flag `vitrine_grupo_whatsapp` vive aqui como VITRINE_GRUPO_WHATSAPP: a vitrine não lê o banco do Core.
 * Link fora do host esperado, sem https ou com credenciais é ignorado: sem link válido, o botão/ícone não aparece.
 */
export type SocialEnv = { VITRINE_GRUPO_WHATSAPP?: string; GRUPO_WHATSAPP_URL?: string; INSTAGRAM_URL?: string; TIKTOK_URL?: string };
export type Social = { grupo: string | null; instagram: string | null; tiktok: string | null };

const HOSTS = {
  grupo: ['chat.whatsapp.com'],
  instagram: ['www.instagram.com', 'instagram.com'],
  tiktok: ['www.tiktok.com', 'tiktok.com'],
} as const;

function valid(raw: string | undefined, hosts: readonly string[]): string | null {
  if (!raw) return null;
  let u: URL;
  try { u = new URL(raw); } catch { return null; }
  if (u.protocol !== 'https:' || u.username || u.password || u.port || !hosts.includes(u.hostname)) return null;
  return u.href;
}

export function readSocial(env: SocialEnv): Social {
  const flag = /^(1|true|on|sim)$/i.test(env.VITRINE_GRUPO_WHATSAPP ?? '');
  return {
    grupo: flag ? valid(env.GRUPO_WHATSAPP_URL, HOSTS.grupo) : null,
    instagram: valid(env.INSTAGRAM_URL, HOSTS.instagram),
    tiktok: valid(env.TIKTOK_URL, HOSTS.tiktok),
  };
}
