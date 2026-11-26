# Gemini API e Gemini CLI

**Verificado em:** 2026-11-26 · **Status:** ⚠️ confirmado, com divergências importantes

> As URLs `ai.google.dev/gemini-api/docs/*` agora redirecionam (301) para `aistudio.google.com/docs/*`.
> Os nomes de modelo abaixo foram copiados das páginas como estavam em 2026-11-26. Os preços mudam em 01/12/2026. Confira de novo antes de usar.

## Fontes
- https://aistudio.google.com/docs/rate-limits
- https://aistudio.google.com/docs/pricing (parte final lida como resumo)
- https://aistudio.google.com/docs/billing
- https://aistudio.google.com/docs/terms
- https://aistudio.google.com/docs/models
- https://aistudio.google.com/docs/api-errors
- https://github.com/google-gemini/gemini-cli
- https://www.geminicli.com/docs/get-started/authentication
- https://www.geminicli.com/docs/cli/headless
- https://www.geminicli.com/docs/resources/quota-and-pricing

## Plano gratuito
- Têm free tier: Gemini 3.8 Flash, 3.6 Flash, 3.5 Flash-Lite, 3 Flash Preview, 4 Hydrogen, 2.5 Flash / Flash-Lite (estes vão ser redirecionados em 01/12/2026).
- **Sem free tier:** Gemini 4 Carbon, 4 Argon, 4 Neon e 3.1 Pro Preview. **Não existe modelo "Pro"/topo gratuito.**
- RPM/TPM/RPD por modelo: **não publicados na página**. Ficam num painel dinâmico (https://aistudio.google.com/rate-limit), que só dá para ver logado. Limites por **projeto**, não por chave. RPD reseta à meia-noite do Pacífico.
- **Dados:** no plano gratuito, o Google usa prompts e respostas para melhorar produtos, e revisores humanos podem ler. No pago, não.

## Cobrança
- Novas contas: **pré-pago**. Compra mínima **US$ 5** (máx. US$ 5.000). Créditos expiram em 12 meses e não têm reembolso.
- Saldo zerado → **HTTP 402**, e as chaves param (não voltam sozinhas ao free tier).
- O uso pode passar do saldo por ~10 min de latência; o saldo negativo é descontado na próxima recarga.
- **Recarga automática** é opcional e dá para deixar desligada. Existe "Monthly auto-charge limit".
- Pós-pago existe para contas elegíveis ou migradas. Pós → pré é possível; pré → pós não.
- Tetos: mensal por tier (Tier 1 = US$ 250) e um teto **por projeto** experimental em https://aistudio.google.com/spend. Também há limite por gasto: Tier 1 = US$ 10 a cada 10 min (dá 429).

## Preços (USD por 1M tokens, Standard)
| Modelo | Entrada | Saída | Free tier |
|---|---|---|---|
| Gemini 3.5 Flash-Lite | 0,30 | 2,50 | sim |
| Gemini 3.8 Flash | 0,75 (1,50 a partir de 01/01/2027) | 3,75 (7,50) | sim |
| Gemini 4 Hydrogen | 1,50 | 7,50 | sim |
| Gemini 4 Carbon (mais capaz) | 2,00 (4,00 a partir de 01/12/2026) | 10,00 (20,00) | **não** |

## Medido na P01 (2026-11-26), com a chave do `.env`
- **Limite real do plano gratuito: 20 requisições/dia por modelo** (`generate_content_free_tier_requests, limit: 20`), em `gemini-3.8-flash` e `gemini-3.6-flash`. **Tentativas com 503 contam.** Detalhes em [`medicoes-p01.md`](medicoes-p01.md).
- O Gemini CLI 0.68.0 promove `-m gemini-3.5-flash` para `gemini-3.8-flash`. `gemini-3.7-flash` e `gemini-flash-latest` contam na cota do 3.8. `gemini-2.5-flash` dá 404 ("no longer available to new users").

## Gemini CLI
- ⚠️ **Mudança:** o README diz que, em **18/06/2026**, o acesso gratuito individual (login Google) e os planos AI Pro/Ultra **passaram para o Antigravity CLI**. O Gemini CLI segue para Code Assist Standard/Enterprise e para **chaves de API** ("legacy paid API / Vertex keys").
- Página de cota do CLI: com **chave de API do plano gratuito**, são **250 requisições/dia, só modelos Flash**. ⚠️ **Desmentido na P01:** a chave da Fuçô bateu em 20/dia por modelo. Vale o número medido (P05: `LLM_DAILY_REQUESTS=20` por modelo). Com chave paga, cobra por token.
- Auth: `export GEMINI_API_KEY=...`.
- Headless: `gemini -p "..." --output-format json|stream-json`. Eventos do stream: `init`, `message`, `tool_use`, `tool_result`, `error`, `result`. Exit codes: `0` ok, `1` erro geral/API, `42` entrada inválida, `53` limite de turnos.

## Erros
- `429`: `rate_limit_exceeded` / `too_many_requests` (backoff exponencial), `quota_exceeded` (cota diária; esperar o reset), e `RESOURCE_EXHAUSTED` no limite por gasto.
- `402 payment_required`: saldo zerado. **Não tentar de novo.**
- `503`: backoff.
- **Nenhuma página documenta `Retry-After`.** Usar backoff exponencial próprio.

## O que NÃO existe
- Modelo topo no plano gratuito.
- Tabela pública e fixa de RPM/RPD.
- Cabeçalho de retry documentado.
- Créditos de boas-vindas do Google Cloud para a Gemini API (encerrados em 02/03/2026).
