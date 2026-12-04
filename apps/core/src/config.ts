import { z } from 'zod';
import { DEFAULT_CATEGORIAS_PATH } from './integrations/shopee/categorias.js';
import { DEFAULT_MEDIA_RULES_PATH } from './extract/media.js';
import { DEFAULT_ABERTURAS_PATH } from './agentes/aberturas.js';
import { DEFAULT_AGENTES_PATH } from './agentes/config.js';
import { DEFAULT_AGENDA_PATH, DEFAULT_STORIES_PATH } from './agenda/config.js';
import { DEFAULT_WHATSAPP_PATH } from './channels/whatsapp.js';
import { DEFAULT_INSTAGRAM_PATH } from './channels/instagram.js';
import { DEFAULT_YOUTUBE_PATH } from './channels/youtube.js';
import { DEFAULT_TIKTOK_MANUAL_PATH } from './channels/tiktok-manual.js';
import { DEFAULT_METRICAS_PATH } from './metrics/config.js';
import { DEFAULT_TENDENCIAS_DIR } from './tendencias/read.js';
import { DEFAULT_LLM_MODELS_PATH } from './llm/models.js';
import { DEFAULT_LINK_RULES_PATH } from './rules.js';
import { DEFAULT_ML_PATH } from './integrations/ml/pagina.js';
import { parseEngineSpec } from './tts/index.js';
import { DEFAULT_PRONUNCIA_PATH } from './tts/normalize.js';
import { DEFAULT_ROTEIRO_PATH } from './tts/roteiro.js';
import { DEFAULT_REVISOR_PATH } from './review/rules.js';

const optionalSecret = z
  .string()
  .optional()
  .transform((v) => (v === undefined || v.trim() === '' ? undefined : v.trim()));

const env = z.object({
  DATABASE_URL: z.string().min(1, 'defina DATABASE_URL'),
  ADMIN_KEY: z
    .string()
    .optional()
    .transform((v) => (v === '' ? undefined : v))
    .refine((v) => v === undefined || v.length >= 32, 'ADMIN_KEY precisa de 32+ caracteres (openssl rand -hex 32)'),
  /** Chave do render-worker (P10b): só a fila de render e o TTS. Vazia = o worker não entra. */
  RENDER_WORKER_KEY: z
    .string()
    .optional()
    .transform((v) => (v === '' ? undefined : v))
    .refine((v) => v === undefined || v.length >= 32, 'RENDER_WORKER_KEY precisa de 32+ caracteres (openssl rand -hex 32)'),
  LINK_RULES_PATH: z.string().default(DEFAULT_LINK_RULES_PATH),
  LLM_MODELS_PATH: z.string().default(DEFAULT_LLM_MODELS_PATH),
  CATEGORIAS_PATH: z.string().default(DEFAULT_CATEGORIAS_PATH),
  /** P29: config/mercado-livre.json (entrada manual pelo Telegram, fonte da página pública). */
  ML_PATH: z.string().default(DEFAULT_ML_PATH),
  /** Disco de mídia (no container: /midia) e regras de download (P07). */
  MEDIA_ROOT: z.string().min(1).default('/midia'),
  MEDIA_RULES_PATH: z.string().default(DEFAULT_MEDIA_RULES_PATH),
  /** Shopee Affiliate Open API (P05b/P06). Vazias = adaptador desligado (rotas /v1/shopee → 503). */
  SHOPEE_APP_ID: optionalSecret,
  SHOPEE_SECRET: optionalSecret,
  /** P29: ml-linker (Playwright, rede interna). Qualquer um vazio = sem portal: pedidos esperam `fuco ml link`. */
  ML_LINKER_URL: z.string().optional().transform((v) => (v ? v : undefined)),
  ML_LINKER_KEY: optionalSecret,
  /**
   * Sincronização Core → vitrine (P16b), pela API HTTP do D1. Qualquer uma das três vazia = sincronização desligada.
   * Token só com D1 Edit na conta (não o do deploy do Worker, que fica fora do container).
   */
  CLOUDFLARE_ACCOUNT_ID: optionalSecret,
  VITRINE_D1_DATABASE_ID: optionalSecret,
  VITRINE_D1_API_TOKEN: optionalSecret,
  VITRINE_SYNC_MAX: z.coerce.number().int().min(1).max(100).default(50),
  VITRINE_SYNC_WINDOW_DAYS: z.coerce.number().int().min(1).max(30).default(7),
  VITRINE_SYNC_INTERVAL_MIN: z.coerce.number().int().min(10).default(60),
  /** Espera entre chamadas à Shopee no recheck (ms). */
  VITRINE_SYNC_PAUSE_MS: z.coerce.number().int().min(0).default(1500),
  /** Limite de requisições de LLM por modelo e dia do Pacífico (medido na P01: 20). Bloqueia em 90%. */
  LLM_DAILY_REQUESTS: z.coerce.number().int().min(1).default(20),
  /** Narração (P08). Serviço `tts` só na rede interna. Principal e reserva = "engine:voz"; reserva vazia = sem reserva. */
  TTS_URL: z.url().default('http://tts:8000'),
  TTS_PRIMARY: z.string().default('kokoro:pf_dora').transform((v, c) => {
    try {
      return parseEngineSpec(v);
    } catch (e) {
      c.addIssue({ code: 'custom', message: (e as Error).message });
      return z.NEVER;
    }
  }),
  TTS_FALLBACK: z
    .string()
    .default('piper:pt_BR-cadu-medium')
    .transform((v, c) => {
      if (v.trim() === '') return null;
      try {
        return parseEngineSpec(v);
      } catch (e) {
        c.addIssue({ code: 'custom', message: (e as Error).message });
        return z.NEVER;
      }
    }),
  TTS_TIMEOUT_MS: z.coerce.number().int().min(1000).default(60_000),
  /** Ritmo da voz (P10): 1 = padrão. Kokoro `speed`; Piper `length_scale` = 1/speed. */
  TTS_SPEED: z.coerce.number().min(0.7).max(1.4).default(1),
  TTS_PRONUNCIA_PATH: z.string().default(DEFAULT_PRONUNCIA_PATH),
  TTS_ROTEIRO_PATH: z.string().default(DEFAULT_ROTEIRO_PATH),
  REVISOR_PATH: z.string().default(DEFAULT_REVISOR_PATH),
  /** Agentes (P12): limites e regras, e o pool de aberturas do roteiro. */
  AGENTES_PATH: z.string().default(DEFAULT_AGENTES_PATH),
  /** P13: horários, tetos e silêncio por canal. */
  AGENDA_PATH: z.string().default(DEFAULT_AGENDA_PATH),
  /** P15b: horários dos stories e antecedência do render. */
  STORIES_PATH: z.string().default(DEFAULT_STORIES_PATH),
  /** WhatsApp (P14): Evolution só pela rede interna; travas da conta em config/whatsapp.json. */
  WHATSAPP_PATH: z.string().default(DEFAULT_WHATSAPP_PATH),
  EVOLUTION_URL: z.url().default('http://evolution:8080'),
  EVOLUTION_API_KEY: optionalSecret,
  EVOLUTION_INSTANCE: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).default('fuco'),
  /** JIDs dos grupos (…@g.us). Vazio = o canal não envia para esse alvo. */
  WHATSAPP_GRUPO_ID: optionalSecret,
  WHATSAPP_GRUPO_TESTE_ID: optionalSecret,
  /** Instagram Reels (P15): login unificado, token de usuário do sistema (não expira). Nunca vai para log. */
  INSTAGRAM_PATH: z.string().default(DEFAULT_INSTAGRAM_PATH),
  /** P20: config/metricas.json (coletas de insights e conversões). */
  METRICAS_PATH: z.string().default(DEFAULT_METRICAS_PATH),
  /** P21: pasta das tendências semanais (docs/tendencias, montada só leitura no container). */
  TENDENCIAS_DIR: z.string().default(DEFAULT_TENDENCIAS_DIR),
  META_IG_TOKEN: optionalSecret,
  META_IG_USER_ID: optionalSecret,
  META_APP_ID: optionalSecret,
  /**
   * YouTube Shorts (P24): cliente OAuth "App para computador" e o refresh token da conta do canal (só no .env, gerado
   * por scripts/youtube-auth.mjs). Qualquer um dos três vazio = canal em dry-run. YOUTUBE_CHANNEL_ID trava o canal.
   */
  YOUTUBE_CLIENT_ID: optionalSecret,
  YOUTUBE_CLIENT_SECRET: optionalSecret,
  YOUTUBE_REFRESH_TOKEN: optionalSecret,
  YOUTUBE_CHANNEL_ID: optionalSecret,
  YOUTUBE_PATH: z.string().default(DEFAULT_YOUTUBE_PATH),
  TIKTOK_MANUAL_PATH: z.string().default(DEFAULT_TIKTOK_MANUAL_PATH),
  /** P24: URL pública da vitrine (ex.: https://fuco-vitrine.<sub>.workers.dev). O Short leva o link da página do produto. */
  VITRINE_URL: optionalSecret.refine((v) => v === undefined || /^https:\/\/[^\s/]+$/.test(v.replace(/\/$/, '')), 'VITRINE_URL precisa ser https://dominio'),
  ABERTURAS_PATH: z.string().default(DEFAULT_ABERTURAS_PATH),
  /** Agentes (P12): Gemini principal (API direta, pelo contador) e Groq de reserva. Sem chave, o provedor fica desligado. */
  GEMINI_API_KEY: optionalSecret,
  GROQ_API_KEY: optionalSecret,
  /** Aprovação pelo Telegram (P11). Sem token ou sem chat, o bot fica desligado. Nunca vão para log. */
  TELEGRAM_BOT_TOKEN: optionalSecret,
  /** chat_id permitido (o do Davi); vários, separados por vírgula. */
  TELEGRAM_ADMIN_ID: z
    .string()
    .optional()
    .transform((v, c) => {
      const parts = (v ?? '').split(',').map((x) => x.trim()).filter(Boolean);
      const ids = parts.map(Number);
      if (ids.some((n) => !Number.isSafeInteger(n))) {
        c.addIssue({ code: 'custom', message: 'TELEGRAM_ADMIN_ID precisa ser número (ou lista separada por vírgula)' });
        return z.NEVER;
      }
      return ids;
    }),
  /** Prazo do pacote sem resposta, em horas (padrão 24; o plano não fixa o valor). */
  APPROVAL_TTL_HOURS: z
    .string()
    .optional()
    .transform((v) => (v === undefined || v.trim() === '' ? 24 : Number(v)))
    .refine((n) => Number.isFinite(n) && n >= 1 && n <= 168, 'APPROVAL_TTL_HOURS entre 1 e 168'),
  PORT: z.coerce.number().int().default(8080),
  HOST: z.string().default('0.0.0.0'),
  MIGRATE_ON_START: z.enum(['true', 'false']).default('true'),
});

export type Config = z.infer<typeof env>;

/** Lê o ambiente. A mensagem de erro cita só o nome da variável, nunca o valor. */
export function loadConfig(source: NodeJS.ProcessEnv = process.env): Config {
  const r = env.safeParse(source);
  if (!r.success) {
    throw new Error(`configuração inválida: ${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  }
  return r.data;
}
