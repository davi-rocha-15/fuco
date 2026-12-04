// P20: config/metricas.json (quando coletar e quais métricas). Só nomes da doc oficial (fase2-verificacao §1),
// conferidos numa chamada real na v27.0 (docs/integrations/instagram.md, seção P20).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const asc = (xs: number[]) => xs.every((x, i) => i === 0 || x > xs[i - 1]!);
const nomes = z.array(z.string().regex(/^[a-z_]+$/)).min(1);
const schema = z.object({
  fonte: z.string().optional(),
  cicloMin: z.number().int().min(5).max(120),
  maxChamadasPorCiclo: z.number().int().min(1).max(500),
  /** Para o ciclo quando o uso do app (X-Business-Use-Case-Usage, tipo instagram) passa disto (%). */
  usoMaxPct: z.number().int().min(1).max(100),
  /** Espera mínima depois de um erro de limite de taxa. */
  esperaLimiteMin: z.number().int().min(1).max(1440),
  reels: z.object({ coletasHoras: z.array(z.number().positive()).min(1).refine(asc, 'em ordem crescente'), metricas: nomes }),
  stories: z.object({
    coletasHoras: z.array(z.number().positive()).min(1).refine(asc, 'em ordem crescente').refine((xs) => xs.every((x) => x < 24), 'story: toda coleta antes de 24 h'),
    metricas: nomes,
  }),
  conta: z.object({ hora: z.number().int().min(0).max(23), metricas: nomes }),
  conversoes: z.object({ hora: z.number().int().min(0).max(23), diasJanela: z.number().int().min(1).max(89) }),
});
export type MetricasConfig = Omit<z.infer<typeof schema>, 'fonte'>;

export const DEFAULT_METRICAS_PATH = fileURLToPath(new URL('../../../../config/metricas.json', import.meta.url));

/** Lê e valida. `raw` (testes) troca o conteúdo do arquivo. */
export function loadMetricasConfig(path: string = DEFAULT_METRICAS_PATH, raw?: unknown): MetricasConfig {
  const r = schema.safeParse(raw ?? JSON.parse(readFileSync(path, 'utf8')));
  if (!r.success) throw new Error(`config/metricas.json inválido: ${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  const { fonte: _f, ...cfg } = r.data;
  return cfg;
}
