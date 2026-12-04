// Clientes HTTP dos provedores de LLM (P12). Só montam a requisição e leem a resposta: cota, retry e reserva
// ficam no gateway.
//
// - Gemini: POST https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent, chave no
//   header x-goog-api-key (https://ai.google.dev/api/generate-content).
// - Groq: POST https://api.groq.com/openai/v1/chat/completions (compatível com OpenAI), Bearer. 429 traz
//   `retry-after` em segundos (https://console.groq.com/docs/rate-limits).
import type { Provider, ProviderReply } from './gateway.js';

type Fetch = typeof fetch;
const TIMEOUT_MS = 30_000;

async function post(f: Fetch, url: string, headers: Record<string, string>, body: unknown): Promise<Response | { status: number }> {
  try {
    return await f(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { status: 503 }; // rede/timeout: tratado como indisponível (também conta cota no Gemini)
  }
}

const retryAfterMs = (r: Response): number | undefined => {
  const s = Number(r.headers.get('retry-after'));
  return Number.isFinite(s) && s > 0 ? Math.min(Math.round(s * 1000), 60_000) : undefined;
};

export function geminiProvider(o: { apiKey: string; model: string; fetch?: Fetch }): Provider {
  const f = o.fetch ?? fetch;
  return {
    name: 'gemini',
    model: o.model,
    async call(prompt): Promise<ProviderReply> {
      const r = await post(f, `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(o.model)}:generateContent`, { 'x-goog-api-key': o.apiKey }, {
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.7, maxOutputTokens: 300 },
      });
      if (!(r instanceof Response)) return { ok: false, status: r.status };
      if (!r.ok) return { ok: false, status: r.status, ...(retryAfterMs(r) ? { retryAfterMs: retryAfterMs(r)! } : {}) };
      const j = (await r.json().catch(() => null)) as { candidates?: { content?: { parts?: { text?: string }[] } }[] } | null;
      const text = j?.candidates?.[0]?.content?.parts?.map((p) => p.text ?? '').join('').trim();
      return text ? { ok: true, text } : { ok: false, status: 502 };
    },
  };
}

export function groqProvider(o: { apiKey: string; model: string; fetch?: Fetch }): Provider {
  const f = o.fetch ?? fetch;
  return {
    name: 'groq',
    model: o.model,
    async call(prompt): Promise<ProviderReply> {
      const r = await post(f, 'https://api.groq.com/openai/v1/chat/completions', { authorization: `Bearer ${o.apiKey}` }, {
        model: o.model,
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 400,
        temperature: 0.7,
        reasoning_effort: 'low',
      });
      if (!(r instanceof Response)) return { ok: false, status: r.status };
      if (!r.ok) return { ok: false, status: r.status, ...(retryAfterMs(r) ? { retryAfterMs: retryAfterMs(r)! } : {}) };
      const j = (await r.json().catch(() => null)) as { choices?: { message?: { content?: string } }[] } | null;
      const text = j?.choices?.[0]?.message?.content?.trim();
      return text ? { ok: true, text } : { ok: false, status: 502 };
    },
  };
}
