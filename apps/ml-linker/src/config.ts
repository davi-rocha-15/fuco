import { readFileSync } from 'node:fs';
import { z } from 'zod';

export const linkerConfigSchema = z.object({
  fonte: z.string().optional(),
  portalUrl: z.url(),
  loginUrl: z.url(),
  seletores: z.object({ campo: z.string().min(1), botao: z.string().min(1) }),
  timeoutMs: z.number().int().min(1000),
  porHora: z.number().int().min(1).max(20),
  esperaMinMs: z.number().int().min(20_000),
  esperaMaxMs: z.number().int().max(90_000),
});
export type LinkerConfig = z.infer<typeof linkerConfigSchema>;

export function loadLinkerConfig(path = process.env.ML_LINKER_CONFIG ?? new URL('../../../config/ml-linker.json', import.meta.url).pathname): LinkerConfig {
  return linkerConfigSchema.parse(JSON.parse(readFileSync(path, 'utf8')));
}
