# P12: agentes do Paperclip (Pesquisador e Preparador)

**Data:** 2026-11-29 · **Status:** Core pronto e testado; **Paperclip ainda não foi "claimado"** (passo manual no navegador, `bootstrapStatus: bootstrap_pending`), então os agentes não foram importados.

## Desenho
O Core faz tudo que é determinístico; o agente (Gemini) só escolhe e revisa. Cada despertar é poucas chamadas de ferramenta.

| Papel | Onde roda | LLM |
|---|---|---|
| Pesquisador | Paperclip `gemini_local`, rotina 08h | sim (confirma propostas) |
| Preparador | Paperclip `gemini_local`, rotina 12h | sim (dispara e confere) |
| Preparo contínuo, "Pedir outro", resumo diário | Core, relógio de 2 min | **não** |
| Reserva (propostas esquecidas > 180 min) | Core, gateway (Gemini pelo contador; Groq; senão a regra) | só se preciso |

Fluxo: `buscar` (Shopee, abas com id) → regras (`config/agentes.json`) → `proposed` → agente `selecionar` → `selected` → Core: produto + link de afiliado validado + preço conferido + foto → roteiro (abertura do pool + preço do recheck + fecho) + legendas → render (1 por vez) → recheck → Revisor → pacote no Telegram (máx. 3 pendentes).

## Rotas (admin ou chave de esteira da Shopee; o agente recebe a da esteira)
`GET /v1/agentes/status|propostas` · `POST /v1/agentes/buscar|selecionar|despertar|encerrar|preparar|reserva|resumo` · `POST /v1/llm/complete`. CLI: `fuco agentes ...`.

## Regras (config/agentes.json)
8 produtos novos/dia · 2 por vendedor/dia · 1 render por vez · 3 pacotes pendentes · 2 despertares/dia/agente · teto de 14 requisições/dia por modelo para despertar · recheck ≤ 60 min · produto personalizado, aba/palavra proibida e host de imagem fora de `config/media.json` são pulados.

## Aprovação automática (flag `aprovacao_automatica`, desligada por padrão)
Só aprova se: Revisor ok, recheck ≤ 60 min, vendedor **e** categoria já aprovados por mim (aprovação automática anterior não conta) e nenhuma palavra de produto personalizado. O resto vai ao Telegram. Todo automático entra no resumo das 20h (America/Bahia) com botão **Reprovar**, que vira `rejected` e tira da vitrine pela regra da P11b.

## Divergências do plano (registradas)
1. **Alias 3.5**: agentes nunca pedem `gemini-3.5-flash` (ver `gemini-p12-estimativa.md`).
2. **MARCA.md não lista categorias proibidas.** Usei o que ela proíbe na voz (promessa de saúde, urgência, superlativo): aba `saude` e palavras de promessa de saúde/medicamento em `config/agentes.json` (`abasProibidas`, `palavrasProibidas`). **O Davi confirma ou ajusta a lista.**
3. **O 3º papel ("Pedir outro") não é agente do Paperclip:** um terceiro `gemini_local` passaria o orçamento de 14/dia. Roda no Core, sem LLM.
4. **Revisão pelo agente é só conferência e relato.** Quem barra é o Revisor determinístico (P10) e quem aprova é o Davi.
5. **Paperclip não claimado:** `paperclip/agentes/agentes.json` e os `AGENTS.md` estão prontos. Falta o claim (navegador), criar a empresa e importar os dois agentes (`docs/integrations/paperclip.md`). O custo que o `gemini_local` reporta ao orçamento do Paperclip continua **não confirmado** (testar ao importar; o orçamento simbólico é de US$ 1/agente/mês).
6. Cada tentativa de LLM, inclusive nova tentativa depois de 503, passa por `canCallLlm` (cota por modelo, 18 de 20).
