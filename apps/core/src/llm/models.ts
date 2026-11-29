import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const schema = z.object({
  models: z.record(z.string().min(1), z.object({ flash: z.boolean(), dailyRequests: z.number().int().min(1).optional() })),
  aliases: z.record(z.string().min(1), z.string().min(1)),
});

export type LlmModels = z.infer<typeof schema>;

/** config/llm-models.json na raiz do repo (vale para src/ e dist/). */
export const DEFAULT_LLM_MODELS_PATH = fileURLToPath(new URL('../../../../config/llm-models.json', import.meta.url));

export function loadLlmModels(path: string = DEFAULT_LLM_MODELS_PATH, raw?: unknown): LlmModels {
  const cfg = schema.parse(raw ?? JSON.parse(readFileSync(path, 'utf8')));
  for (const [alias, target] of Object.entries(cfg.aliases)) {
    if (!cfg.models[target]) throw new Error(`alias ${alias} aponta para modelo desconhecido: ${target}`);
    if (cfg.models[alias]) throw new Error(`alias ${alias} também está em models`);
  }
  return cfg;
}

/** O modelo que consome a cota (o servidor conta aliases no modelo servido) e se é Flash. Desconhecido = não Flash. */
export function resolveModel(cfg: LlmModels, requested: string): { quotaModel: string; flash: boolean } {
  const quotaModel = cfg.aliases[requested] ?? requested;
  return { quotaModel, flash: cfg.models[quotaModel]?.flash ?? false };
}

/** Limite diário do modelo: o próprio (`dailyRequests`, ex. Groq medido em 1000) ou o padrão do Core (20 do Gemini). */
export function dailyLimitFor(cfg: LlmModels, requested: string, fallback: number): number {
  const { quotaModel } = resolveModel(cfg, requested);
  return cfg.models[quotaModel]?.dailyRequests ?? fallback;
}

/** Bloqueia com 10% de folga: 20 → 18. */
export const blockAtFor = (dailyLimit: number): number => Math.floor((dailyLimit * 9) / 10);
