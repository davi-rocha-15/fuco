import { z } from 'zod';
import { DEFAULT_LINK_RULES_PATH } from './rules.js';

const env = z.object({
  DATABASE_URL: z.string().min(1, 'defina DATABASE_URL'),
  ADMIN_KEY: z
    .string()
    .optional()
    .transform((v) => (v === '' ? undefined : v))
    .refine((v) => v === undefined || v.length >= 32, 'ADMIN_KEY precisa de 32+ caracteres (openssl rand -hex 32)'),
  LINK_RULES_PATH: z.string().default(DEFAULT_LINK_RULES_PATH),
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
