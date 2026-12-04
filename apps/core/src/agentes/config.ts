// Config dos agentes (P12): config/agentes.json na raiz do repo (vale para src/ e dist/).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

const schema = z.object({
  fonte: z.string().optional(),
  produtosNovosPorDia: z.number().int().min(1),
  /** P27b: a meta do dia nunca fica abaixo disso por causa da capacidade dos canais. */
  metaMinimaPorDia: z.number().int().min(0).default(0),
  /** P14: a meta do dia vira no máximo a capacidade somada dos canais ligados (config/agenda.json). Sem canal ligado vale a de cima. */
  metaPelaCapacidadeDosCanais: z.boolean().default(false),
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
  /** Intervalo mínimo entre chamadas ao mesmo provedor (Groq: 8K tokens/min). */
  llmEspacoMs: z.number().int().min(0).default(0),
  /** Pausa entre as consultas de cada aba na busca (a Shopee devolve "System Error" 10000 em rajada). */
  pausaEntreAbasMs: z.number().int().min(0).default(0),
  llmMaxRetries: z.number().int().min(0).max(2),
  /** Propostas sem confirmação do agente por mais que isso: o Core decide (gateway; Groq de reserva; senão a regra). */
  reservaAposMin: z.number().int().min(1),
  /** P13c: um pedido de novo criativo que falha (revisão) tantas vezes vira `failed`, para e avisa 1 vez. */
  maxTentativasPedido: z.number().int().min(1).default(3),
  /** P13c: busca de produtos agendada pelo próprio Core (sem Paperclip), nos horários America/Bahia. */
  buscaAgendada: z
    .object({
      ligada: z.boolean(),
      horarios: z.array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)).min(1),
      /** Não busca se a cota do dia do modelo de reserva (Groq) tiver menos que isto sobrando. */
      cotaMinimaGroq: z.number().int().min(0),
    })
    .default({ ligada: false, horarios: ['07:00'], cotaMinimaGroq: 20 }),
  /** De quantos em quantos minutos o Core avança o preparo e os pedidos. */
  tickMin: z.number().int().min(1),
  /** Hora (America/Bahia) do resumo diário dos aprovados automáticos. */
  resumoHora: z.number().int().min(0).max(23),
  recheckMaxMin: z.number().int().min(1),
  personalizado: z.array(z.string().min(1)),
  /** Abas inteiras fora (config/categorias.json). */
  abasProibidas: z.array(z.string().min(1)),
  /** Categorias proibidas (docs/marca/MARCA.md, "Categorias proibidas"): palavras/expressões e padrões do título. */
  proibidas: z.array(z.object({ id: z.string().min(1), rotulo: z.string(), palavras: z.array(z.string().min(1)), padroes: z.array(z.string().min(1)).default([]) })),
  /** Itens que exigem registro (Anvisa/Inmetro): só passam se o título mostrar um dos marcadores. */
  registro: z.object({ rotulo: z.string(), exigem: z.array(z.string().min(1)), marcadores: z.array(z.string().min(1)) }),
});
export type AgentesConfig = Omit<z.infer<typeof schema>, 'fonte'>;

export const DEFAULT_AGENTES_PATH = fileURLToPath(new URL('../../../../config/agentes.json', import.meta.url));

export function loadAgentesConfig(path: string = DEFAULT_AGENTES_PATH): AgentesConfig {
  return schema.parse(JSON.parse(readFileSync(path, 'utf8')));
}
