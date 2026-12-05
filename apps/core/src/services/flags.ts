import { sql } from 'drizzle-orm';
import type { Db, Exec } from '../db/client.js';
import { FLAG_KEYS, featureFlags } from '../db/schema.js';

export type FlagKey = (typeof FLAG_KEYS)[number];
export type Flags = Record<FlagKey, boolean>;

export const DEFAULT_FLAGS: Readonly<Flags> = Object.freeze({
  zero_mode: true,
  v1: false,
  v3: false,
  openseo: false,
  tiktok_shop: false,
  esteira_ml: false,
  /** Aprovação automática dos agentes (P12): desligada por padrão; ligada, aprova só quem cumpre todos os critérios. */
  aprovacao_automatica: false,
  /** Gemini como reserva do Groq nos agentes (P12b): desligado por padrão. */
  llm_gemini: false,
  /** Canais da agenda (P13): desligados até cada publicador real existir (P14/P15). */
  canal_whatsapp: false,
  canal_instagram_reels: false,
  canal_instagram_stories: false,
  canal_tiktok: false,
  /** P14: WhatsApp no grupo real. Desligada = grupo de teste. Liga só pelo botão de aprovação no Telegram. */
  whatsapp_grupo_real: false,
  instagram_1o_reel: false,
  instagram_1o_story: false,
  /** P24: YouTube Shorts e TikTok assistido começam desligados. */
  canal_youtube_shorts: false,
  canal_tiktok_manual: false,
  youtube_1o_short: false,
  /** P29c: robô do portal do ML desligado; os links do ML vêm à mão pelo Telegram (/ml ou colados). */
  ml_linker: false,
});

export const isFlagKey = (k: string): k is FlagKey => (FLAG_KEYS as readonly string[]).includes(k);

/** Padrões sobrepostos pelo banco: sem linha, vale o padrão (modo zero ligado = falha segura). */
export async function getFlags(db: Exec): Promise<Flags> {
  const rows = await db.select().from(featureFlags);
  const flags: Flags = { ...DEFAULT_FLAGS };
  for (const r of rows) flags[r.key] = r.enabled;
  return flags;
}

export async function setFlag(db: Db, key: FlagKey, enabled: boolean): Promise<{ key: FlagKey; enabled: boolean }> {
  await db
    .insert(featureFlags)
    .values({ key, enabled })
    .onConflictDoUpdate({ target: featureFlags.key, set: { enabled, updatedAt: sql`now()` } });
  return { key, enabled };
}

/** Recria as linhas padrão que faltarem (a migração 0001 já grava; usado depois de truncar nos testes). */
export async function ensureDefaultFlags(db: Db): Promise<void> {
  await db
    .insert(featureFlags)
    .values(FLAG_KEYS.map((key) => ({ key, enabled: DEFAULT_FLAGS[key] })))
    .onConflictDoNothing();
}
