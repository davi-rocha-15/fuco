# Groq (reserva de LLM da P12)

**Verificado em:** 2026-11-29 · **Status:** ✅ endpoint, modelo e limite confirmados por chamada real

## Fontes
- https://console.groq.com/docs/rate-limits (tabela de limites e headers)
- Chamada real à API com a `GROQ_API_KEY` do `.env`.

## Endpoint e autenticação
- `POST https://api.groq.com/openai/v1/chat/completions`, compatível com OpenAI. Header `Authorization: Bearer $GROQ_API_KEY`.
- `GET https://api.groq.com/openai/v1/models` lista os modelos da conta. Em 2026-11-29: `openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `qwen/qwen3.8-27b`, `openai/gpt-oss-safeguard-20b`, `allam-2-7b`, `whisper-large-v3(-turbo)`, orpheus e prompt-guard. **Os `llama-3.x` que aparecem em guias antigos não estão mais na conta.**

## Modelo escolhido: `openai/gpt-oss-120b`
- Limite da conta (tabela oficial e **headers da chamada real**): **30 RPM, 1.000 RPD, 8.000 TPM, 200 mil TPD**. Headers medidos: `x-ratelimit-limit-requests: 1000` (sempre por dia) e `x-ratelimit-limit-tokens: 8000` (sempre por minuto).
- É modelo de raciocínio: mandar `reasoning_effort: "low"` e `max_tokens` ≥ 200, senão o raciocínio come a resposta.

## Erros e espera
- 429 traz `retry-after` em **segundos** (só no 429). O gateway usa esse valor (limite de 60 s) e faz no máximo 2 novas tentativas; sem `retry-after`, espera exponencial com jitter.
- Contagem: o Core conta cada tentativa no modelo `openai/gpt-oss-120b` (`config/llm-models.json`, `dailyRequests: 1000`, bloqueio em 900), no mesmo contador do Gemini.

## Cuidados
- Plano gratuito: sem cartão; estourar dá 429, não cobra.
- Dados de produto público apenas (nunca chave, link de afiliado ou dado de cliente no prompt). Política de retenção do plano gratuito não lida: tratar como "pode ser guardado".
