// Gateway de LLM dos agentes (P12). TODA chamada passa pelo contador do Core (canCallLlm, que já conta 1
// requisição) antes de sair; cada tentativa, inclusive a nova tentativa depois de 503, pede outra autorização.
//
// - Gemini é o principal. No máximo `maxRetries` (2) novas tentativas por 503/429, com espera exponencial e
//   jitter; `retry-after` do provedor, quando vem, manda. Depois disso desiste e registra (llm.gave_up).
// - Reserva (Groq, endpoint compatível com OpenAI): usada quando o principal está bloqueado pela cota ou
//   falhou depois das tentativas. Conta no próprio modelo, no mesmo contador, com as mesmas regras.
// - Sem reserva, ou reserva também falhando: { ok: false } e o chamador segue sem LLM (a abertura sai do pool).
import type { BudgetController } from '../budget/guard.js';

export type ProviderReply = { ok: true; text: string } | { ok: false; status: number; retryAfterMs?: number };

export interface Provider {
  model: string;
  call(prompt: string): Promise<ProviderReply>;
}

export type LlmResult =
  | { ok: true; text: string; provider: 'gemini' | 'groq'; model: string; attempts: number }
  | { ok: false; reason: 'daily_requests' | 'zero_mode_flash_only' | 'llm_unavailable' };

export interface GatewayDeps {
  budget: Pick<BudgetController, 'canCallLlm'>;
  primary: Provider;
  reserve?: Provider;
  maxRetries: number;
  baseMs: number;
  sleep: (ms: number) => Promise<void>;
  random: () => number;
  log: (o: Record<string, unknown>) => void;
}

const RETRYABLE = new Set([503, 429]);

export function createLlmGateway(deps: GatewayDeps) {
  async function run(name: 'gemini' | 'groq', p: Provider, agent: string, prompt: string): Promise<LlmResult> {
    let attempts = 0;
    let last: LlmResult = { ok: false, reason: 'llm_unavailable' };
    for (let retry = 0; retry <= deps.maxRetries; retry++) {
      const auth = await deps.budget.canCallLlm(agent, p.model);
      if (!auth.allowed) {
        deps.log({ type: 'llm.blocked', provider: name, model: p.model, reason: auth.reason, agent });
        return attempts === 0 ? { ok: false, reason: auth.reason! } : last;
      }
      attempts++;
      const r = await p.call(prompt);
      if (r.ok) return { ok: true, text: r.text, provider: name, model: p.model, attempts };
      deps.log({ type: 'llm.error', provider: name, model: p.model, status: r.status, attempt: attempts, agent });
      if (!RETRYABLE.has(r.status)) return { ok: false, reason: 'llm_unavailable' };
      last = { ok: false, reason: 'llm_unavailable' };
      if (retry < deps.maxRetries) {
        await deps.sleep(r.retryAfterMs ?? Math.round(deps.baseMs * 2 ** retry * (1 + deps.random())));
      } else {
        deps.log({ type: 'llm.gave_up', provider: name, model: p.model, attempts, agent });
      }
    }
    return last;
  }

  return {
    async complete(input: { agent: string; prompt: string }): Promise<LlmResult> {
      const first = await run('gemini', deps.primary, input.agent, input.prompt);
      if (first.ok || !deps.reserve) return first;
      deps.log({ type: 'llm.fallback', from: deps.primary.model, to: deps.reserve.model, reason: first.reason, agent: input.agent });
      const second = await run('groq', deps.reserve, input.agent, input.prompt);
      return second;
    },
  };
}
export type LlmGateway = ReturnType<typeof createLlmGateway>;
