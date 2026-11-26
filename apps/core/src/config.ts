import { z } from 'zod';
import { DEFAULT_CATEGORIAS_PATH } from './integrations/shopee/categorias.js';
import { DEFAULT_MEDIA_RULES_PATH } from './extract/media.js';
import { DEFAULT_LLM_MODELS_PATH } from './llm/models.js';
import { DEFAULT_LINK_RULES_PATH } from './rules.js';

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
  LINK_RULES_PATH: z.string().default(DEFAULT_LINK_RULES_PATH),
  LLM_MODELS_PATH: z.string().default(DEFAULT_LLM_MODELS_PATH),
  CATEGORIAS_PATH: z.string().default(DEFAULT_CATEGORIAS_PATH),
  /** Disco de mídia (no container: /midia) e regras de download (P07). */
  MEDIA_ROOT: z.string().min(1).default('/midia'),
  MEDIA_RULES_PATH: z.string().default(DEFAULT_MEDIA_RULES_PATH),
  /** Shopee Affiliate Open API (P05b/P06). Vazias = adaptador desligado (rotas /v1/shopee → 503). */
  SHOPEE_APP_ID: optionalSecret,
  SHOPEE_SECRET: optionalSecret,
  /** Limite de requisições de LLM por modelo e dia do Pacífico (medido na P01: 20). Bloqueia em 90%. */
  LLM_DAILY_REQUESTS: z.coerce.number().int().min(1).default(20),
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
