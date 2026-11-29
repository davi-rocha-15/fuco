# P12, STEP 0: estimativa de requisições ao Gemini e alias 3.5

**Data:** 2026-11-29 · **Status:** ⛔ estimativa passa de 70% (14/dia) em pelo menos um modelo. Nenhum agente foi ligado. Aguardando decisão do Davi.

## Premissas (todas vindas de medição ou doc já registrada)
- Limite real: 20/dia por modelo Flash; bloqueio do Core em 18; 503 conta (P01).
- Cada turno do Gemini CLI/ACP é 1 requisição. Medido na P01: só carregar a skill custou 4 turnos e 7 chamadas de ferramenta (≥ 4 requisições) antes do 429.
- O `gemini_local` do Paperclip roda o Gemini CLI. Cada despertar (heartbeat) de agente = uma sessão = **≥ 4 requisições** (limite inferior medido). Não confirmado: se uma sessão ACP gasta menos.
- Meta de 8 produtos/dia; 1 requisição para variar a abertura do roteiro por produto; ~2 pedidos de "Pedir outro" por dia (1 requisição cada). Busca, seleção, link, recheck, Revisor, render: código determinístico, 0 requisições.
- 503: até 2 novas tentativas por chamada, e cada tentativa conta. Na P01, 17 de 20 tentativas do 3.6 foram 503/timeout; uso 30% de 503 como cenário moderado.

## Estimativa por desenho
| Desenho | Requisições/dia | Pior modelo | % de 20 |
|---|---|---|---|
| A. 2 agentes Paperclip `gemini_local` (busca, preparação), 1 despertar/dia cada, tudo em 1 modelo | 2×4 (agentes) + 10 (aberturas) = 18; com 503 a 30%: ~22; pior caso (todas com 2 retries): até 38 | o único usado | 90% a 190% |
| B. Mesmo desenho, dividido: agentes no 3.6, aberturas no 3.8 | 3.6: 8 · 3.8: 10 (13 com 503 a 30%; 30 no pior caso) | 3.8 | 50% a 65% típico, 150% no pior caso |
| C. Sem LLM nos agentes (Paperclip só aciona rotinas do Core), LLM só na abertura | 10 (13 com 503 a 30%) | o modelo das aberturas | 50% a 65% típico |

Resultado: **o desenho pedido (A) passa de 70% com folga.** B e C ficam no limite do corte de 14 quando o 503 aparece (e o 503 foi a regra, não a exceção, na P01). Não medi o limite de `gemini-3.5-flash-lite` (só 1 requisição registrada), então não conto com ele.

## Alias 3.5 → 3.6 (Core) vs 3.5 → 3.8 (CLI): decisão
- Evidência (medicoes-p01.md): no servidor, `gemini-3.5-flash` é servido como `gemini-3.6-flash` (`modelVersion`). O CLI 0.68.0 troca o modelo pedido `gemini-3.5-flash` por `gemini-3.8-flash` antes de enviar.
- Decisão: **nenhum agente pede `gemini-3.5-flash`**. Chamadas pelo CLI usam os nomes canônicos `gemini-3.8-flash` ou `gemini-3.6-flash`, que o CLI não promove (na P01 o 3.6 consumiu a cota do 3.6). Chamadas diretas à API (Core) podem manter o alias 3.5→3.6 do `config/llm-models.json`. Quem passar pelo CLI com 3.5 gasta cota do 3.8 sem o Core saber; por isso o nome fica proibido para agentes.

## Alternativas gratuitas (conferidas hoje na doc/fonte indicada; limites mudam, confirme no console)
| Opção | Limite gratuito | Prós | Contras |
|---|---|---|---|
| [Groq](https://console.groq.com/docs/rate-limits) | Doc oficial mede RPM/RPD/TPM/TPD por modelo; fontes de terceiros citam 250 RPD (compound) e 1.000 RPD (gpt-oss-120b), 30 RPM. Valor exato da conta: só no console | Cota 12x a 50x maior que a do Gemini; API compatível com OpenAI | Número exato não confirmado; modelos abertos, não Gemini; dados de prompts a avaliar |
| [OpenRouter, modelos `:free`](https://openrouter.ai/docs/limits) | 20 req/min; 50/dia se comprou < US$ 10 de crédito, 1.000/dia se comprou ≥ 10 (FAQ oficial) | Vários modelos, um endpoint | Sem comprar crédito são só 50/dia; tentativa que falha conta; modelo `:free` muda e some; rota gratuita pode registrar prompts |
| [Cloudflare Workers AI](https://developers.cloudflare.com/workers-ai/platform/pricing/) | 10.000 neurons/dia, compartilhado entre modelos; passou, dá erro, não cobra | Já uso Cloudflare (vitrine); sem cartão; não cobra ao estourar | Quantas chamadas cabem depende do modelo (terceiros falam em 400 a 600 neurons por resposta Llama 3, ~15 a 25 chamadas); modelos menores |
| Sem LLM na abertura | 0 requisições | Zero risco de cota; testável; determinístico | A abertura varia menos (pool de modelos escritos por mim/você); o "Pedir outro" usa a próxima do pool |

## Por que parar aqui
A regra da Fuçô é: acima de 70% da cota, trazer alternativas e o Davi escolher. Nada foi implementado além desta nota.
