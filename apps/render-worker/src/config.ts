import { z } from 'zod';

const bool = z.enum(['true', 'false']).transform((v) => v === 'true');

const env = z.object({
  FUCO_CORE_URL: z.url().default('http://core:8080'),
  /** Chave de admin do Core (claim/complete/fail e /v1/tts/unload). Vazia = worker parado. */
  FUCO_KEY: z.string().optional().transform((v) => (v?.trim() ? v.trim() : undefined)),
  MEDIA_ROOT: z.string().min(1).default('/midia'),
  RENDER_CONCURRENCY: z.coerce.number().int().min(1).max(8).default(2),
  RENDER_POLL_MS: z.coerce.number().int().min(500).default(5000),
  /** Prazo de um render (plano: 5 min); o Core devolve à fila o job preso por mais de 10 min. */
  RENDER_TIMEOUT_MS: z.coerce.number().int().min(10_000).default(300_000),
  /** Descarregar o Kokoro antes do render (medido na P09: render + Kokoro passam de 2 GiB). */
  RENDER_UNLOAD_TTS: bool.default(true),
  RENDER_X264_PRESET: z.enum(['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium']).default('veryfast'),
  /** Bundle do Remotion feito no build da imagem (render sem rede). */
  REMOTION_BUNDLE_DIR: z.string().optional(),
  VIDEO2_DIR: z.string().optional(),
  PORT: z.coerce.number().int().default(8000),
});

export type WorkerConfig = z.infer<typeof env>;

export function loadConfig(source: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const r = env.safeParse(source);
  if (!r.success) throw new Error(`configuração inválida: ${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return r.data;
}
