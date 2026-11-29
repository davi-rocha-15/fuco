# P12: requisições ao Gemini dos agentes (estimativa v2) e alias 3.5

**Data:** 2026-11-29 · **Status:** ✅ abaixo de 14/dia (70%) no desenho decidido pelo Davi. A v1 desta nota (desenho com 2 agentes + 8 aberturas por LLM, 90% a 190%) ficou superada.

## Decisão do Davi (2026-11-29)
1. **Aberturas sem LLM:** pool em `config/aberturas.json`, sorteio sem repetir no mesmo dia.
2. **Agentes no `gemini-3.8-flash` via `gemini_local`, no máximo 2 despertares por dia por agente.** O Core busca e filtra de forma determinística; o agente só escolhe e revisa.
3. **Groq como reserva** quando o Gemini bloquear ou falhar, pelo mesmo contador do Core, com no máximo 2 novas tentativas, espera com jitter e respeitando `retry-after`.

## Premissas
- Limite real: 20/dia por modelo Flash; bloqueio do Core em 18; 503 conta (P01).
- Cada passo do Gemini CLI é 1 requisição. P01: só carregar a skill custou ≥ 4. As instruções (`paperclip/agentes/*/AGENTS.md`) limitam cada despertar a 3 chamadas de ferramenta; reservo **4 requisições por despertar** (limite inferior medido, não confirmado que o ACP gasta menos).
- Busca, filtros, link, recheck, roteiro, Revisor, render, "Pedir outro": código, **0 requisições**.

## Estimativa por dia, no `gemini-3.8-flash` (único modelo dos agentes)
| Cenário | Conta | Requisições | % de 20 |
|---|---|---|---|
| Rotina (1 despertar de cada agente por dia: 08h e 12h) | 2 × 4 | **8** | 40% |
| Com 503 em 30% (nova tentativa conta cota) | 8 × 1,3 | **~10,4** | 52% |
| Teto configurado: 2 despertares por agente | 4 × 4 | 16 | 80% |
| Teto aplicado pelo Core | `despertar` recusa se usado + 4 > 14 | **12 + estouro de retry** | 60% + retry |
| Aberturas, "Pedir outro" | pool e código | 0 | 0% |
| Reserva do Core (agente não confirmou em 180 min → gateway) | 1 por rodada, só se preciso | 0 a 1 | ≤ 5% |

**Conclusão: o desenho fica abaixo de 14/dia (8, ~10,4 com 503). O teto de 16 do papel nunca chega:** o Core recusa o despertar que passaria de 14 (`llm_soft_cap`), então no máximo 3 despertares por dia (12). O que escapa é o retry interno do CLI dentro de um despertar, que o agente informa em `encerrar` e entra no contador.

**Groq** (reserva) tem contador próprio, `openai/gpt-oss-120b`: **1.000 req/dia, 30 req/min, 8.000 tokens/min**, medidos pelos headers `x-ratelimit-*` de uma chamada real (2026-11-29). Não consome cota do Gemini.

## Alias 3.5 → 3.6 (Core) vs 3.5 → 3.8 (CLI): decisão
- Evidência (medicoes-p01.md): no servidor, `gemini-3.5-flash` é servido como `gemini-3.6-flash`. O CLI 0.68.0 troca o pedido `gemini-3.5-flash` por `gemini-3.8-flash` antes de enviar.
- Decisão: **nenhum agente pede `gemini-3.5-flash`** (`adapterConfig.model` = `gemini-3.8-flash`). O alias 3.5→3.6 fica só para chamadas diretas do Core (API REST), e o `config/llm-models.json` documenta isso.

## O que não medi
- Se o ACP (`engine: auto`) gasta menos de 4 requisições por despertar. A rodada real mede o gasto do despertar pelo Gemini CLI (resultado na seção "Rodada real" de `docs/integrations/paperclip-agentes.md`).
- O limite de `gemini-3.5-flash-lite` (1 requisição registrada); não conto com ele.
