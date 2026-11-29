// Config dos agentes (P12): config/agentes.json na raiz do repo (vale para src/ e dist/).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const schema = z.object({
  fonte: z.string().optional(),
  produtosNovosPorDia: z.number().int().min(1),
  maxPorVendedorPorDia: z.number().int().min(1),
  maxRendersSimultaneos: z.number().int().min(1),
  maxPacotesPendentes: z.number().int().min(1),
  candidatosPorAba: z.number().int().min(1).max(250),
  maxDespertaresPorDia: z.number().int().min(1),
  requisicoesPorDespertar: z.number().int().min(1),
  /** 70% de 20: acima disso o Core não deixa agente acordar. */
  tetoLlmPorModelo: z.number().int().min(1),
  modeloAgentes: z.string().min(1),
  reserva: z.object({ provedor: z.literal('groq'), modelo: z.string().min(1) }),
  llmMaxRetries: z.number().int().min(0).max(2),
  recheckMaxMin: z.number().int().min(1),
  personalizado: z.array(z.string().min(1)),
  abasProibidas: z.array(z.string().min(1)),
  palavrasProibidas: z.array(z.string().min(1)),
});
export type AgentesConfig = Omit<z.infer<typeof schema>, 'fonte'>;

export const DEFAULT_AGENTES_PATH = fileURLToPath(new URL('../../../../config/agentes.json', import.meta.url));

export function loadAgentesConfig(path: string = DEFAULT_AGENTES_PATH): AgentesConfig {
  return schema.parse(JSON.parse(readFileSync(path, 'utf8')));
}
