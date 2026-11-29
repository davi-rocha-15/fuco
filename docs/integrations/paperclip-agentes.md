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
2. **Categorias proibidas (P12b):** a lista do Davi está em `docs/marca/MARCA.md` (seção "Categorias proibidas") e em `config/agentes.json` (`proibidas`, `registro`, `abasProibidas`). Filtro por aba e por palavras/padrões do título, motivo gravado como `proibida:<id>`, `categoria_proibida` ou `sem_registro`. Limite: só o título é conferido, então o item 8 é conservador (barra categoria regulada sem Anvisa/Inmetro no título).
3. **O 3º papel ("Pedir outro") não é agente do Paperclip:** um terceiro `gemini_local` passaria o orçamento de 14/dia. Roda no Core, sem LLM.
4. **Revisão pelo agente é só conferência e relato.** Quem barra é o Revisor determinístico (P10) e quem aprova é o Davi.
5. **Paperclip não claimado:** `paperclip/agentes/agentes.json` e os `AGENTS.md` estão prontos. Falta o claim (navegador), criar a empresa e importar os dois agentes (`docs/integrations/paperclip.md`). O custo que o `gemini_local` reporta ao orçamento do Paperclip continua **não confirmado** (testar ao importar; o orçamento simbólico é de US$ 1/agente/mês).
6. Cada tentativa de LLM, inclusive nova tentativa depois de 503, passa por `canCallLlm` (cota por modelo, 18 de 20).

## Rodada real (2026-11-29, 3 produtos)
**O que rodou:** Shopee real (busca em 10 abas, 201 candidatos, 8 propostos), link de afiliado gerado e validado, recheck, foto da API, roteiro por modelo, render (≈ 12 s cada), Revisor e pacote no Telegram. Resultado: **3 pacotes enviados; o Davi aprovou 2 e reprovou 1** (a reprovação não é erro do Core, mas o nome curto "mimo para o seu Cabelo" ficou ruim; ver pendências).

**O Gemini 3.8 estava em 503 ("high demand") o tempo todo.** Os dois despertares pelo Gemini CLI (`gemini -m gemini-3.8-flash`, mesmas instruções do `AGENTS.md`) **nunca chegaram à primeira chamada de ferramenta**: o CLI só repetiu 503 até o timeout.

| Passo | Requisições ao Gemini 3.8 | Resultado |
|---|---|---|
| Pesquisador via CLI (280 s) | 7 (contadas pelas linhas "Attempt N failed") | 503, nada feito |
| Reserva do Core (`POST /v1/agentes/reserva`, 3 tentativas de 30 s) | 3 | 503 → **caiu no Groq** |
| Preparador via CLI (150 s) | 5 | 503, nada feito |
| **Total no Gemini** | **15 de 20 (75%); o Core bloqueia em 18** | |
| Groq `openai/gpt-oss-120b` | 1 de 1.000 | confirmou 3 de 8 propostas |

**O que isso mostra**
- A **reserva funcionou de verdade**: Gemini 503 ×3 (máximo de 2 novas tentativas, espera respeitada) → `llm.fallback` → Groq respondeu → 3 produtos confirmados, de 3 categorias.
- O **teto de 14 funcionou**: depois de 15, `POST /v1/agentes/despertar` devolveu `llm_soft_cap` (429).
- **Risco novo, que a estimativa não previa:** o retry interno do Gemini CLI (não controlável por nós) gasta cota mesmo sem fazer nada. Em 503 prolongado, **um despertar queima 5 a 7 requisições em 2,5 a 5 minutos**. Por isso o `timeoutSec` dos agentes caiu de 300 para 90 s em `paperclip/agentes/agentes.json`. Ainda assim, **num dia de 503 o Gemini pelo CLI não é confiável**; o que segura a esteira é o Core (reserva e relógio), não o agente.
- Como o CLI não passou pelo `despertar`, as 12 requisições dele foram lançadas à mão em `POST /v1/llm/requests` (status 503), para o contador ficar certo.

**Pendências / decisões**
- O Pesquisador e o Preparador **não foram exercitados com Gemini funcionando**; a medição de requisições por despertar (4?) continua sem número bom.
- Nome curto do produto na abertura (`nomeCurto`) ainda gera "mimo para o seu Cabelo" e "óculos de Sol Valencia Gatinho" (minúscula só na 1ª letra). Vale melhorar antes de ligar a aprovação automática.
- Abas `casa` e `automotivo` devolvem "System Error" na Shopee (ids ainda `nao_verificado` em `config/categorias.json`); a busca segue sem elas.
- Claim do Paperclip, criação da empresa e importação dos agentes: manual.

## P12b: Groq como principal (2026-11-29)

- **Quem decide:** o Core chama o Groq (`openai/gpt-oss-120b`) pelo gateway, no mesmo contador, com no máximo 2 novas tentativas, jitter e `retry-after`. Entre chamadas ao mesmo provedor o gateway espera `llmEspacoMs` (12 s, `config/agentes.json`) para caber nos 8K tokens/min; o prompt de seleção usa títulos de até 80 caracteres.
- **Gemini desligado** pela flag `llm_gemini` (padrão off): `despertar` responde `llm_gemini_off`, os agentes do Paperclip ficam parados e o tick do Core confirma as propostas na hora pelo Groq (ou pela regra, se o Groq falhar). Ligar a flag religa o Gemini **só como reserva do Groq** (e volta a valer o despertar, com teto de 14).
- **Gemini CLI, nova tentativa interna.** Na doc oficial ([configuração](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/reference/configuration.md)) existe `general.maxAttempts` ("máximo de tentativas para requisições ao modelo principal", padrão 10, máximo 10), também presente na 0.68.0 instalada; `general.retryFetchErrors` só cobre erro de rede, não 503. Em `settings.json`, `{"general":{"maxAttempts":1}}` deveria desligar o retry. **Não ficou ligado nem testado:** o código da 0.68.0 deixa a política de disponibilidade do modelo sobrepor esse valor (`getAvailabilityContext()?.policy.maxAttempts ?? maxAttempts`), então 1 pode não valer, e testar custa requisições. Para religar o Gemini como reserva: ligar a flag `llm_gemini`, pôr `maxAttempts: 1` no `~/.gemini/settings.json` do usuário que roda o agente e medir 1 despertar antes de confiar.
- **Paperclip e API compatível com OpenAI:** não achei adaptador oficial para isso. Há o adaptador HTTP embutido ([doc](https://docs.paperclip.ing/adapters/http)), que **chama um webhook** (não é cliente de chat completions; fora do seletor de agentes, só por API ou importação), Codex com endpoint customizado via `config.toml` e OpenCode com gateway próprio. Existe o pacote comunitário `@bbugs280/openai-compatible-paperclip-adapter` (não revisado). Nada implementado: o Core continua orquestrando.
- **Aba `casa` (diagnóstico, 1 chamada real):** `productOfferV2(page:1, limit:50, productCatId:100636)`, a mesma consulta da busca, devolveu 50 ofertas. O "System Error" (10000) da rodada anterior não se repetiu nessa chamada isolada. Na rodada seguinte voltou, mas em abas diferentes a cada busca (`casa`, `eletrodomesticos`, `acessorios`), mesmo com pausa de 2,5 s entre abas (`pausaEntreAbasMs`): é falha intermitente do lado da Shopee, não id nem parâmetro de uma aba. Aba mantida ativa (motivo em `config/categorias.json`); a busca continua tolerando falha por aba. A `automotivo` não foi diagnosticada (não pedida).

## P12b: rodada real (2026-11-29, 3 produtos)

- Busca real: 174 candidatos, 5 propostos, 11 barrados pelos filtros novos (`sem_registro` ×8, `proibida:cosmetico_terapeutico`, `proibida:fumo_alcool`). Abas com System Error nessa busca: `casa`, `eletrodomesticos`.
- Decisão: **1 requisição no Groq** (`reserva --max 3`, 3 de 5 mantidas), **0 no Gemini** (segue 15 de 20 da rodada anterior). Groq no dia: 2 de 1.000.
- Os 3 do Pacote da P12 (Hamburgueira, Óculos, Mimo) já estavam no Telegram; nesta rodada saíram também a "Progressiva Não Chore Mais" (pacote pronto) e um saquinho de maternidade (em render). Nome curto: "hamburgueira Isopor H1", "progressiva Não Chore Mais Passo".
- Limite do item 8: só o título é visto, então `sem_registro` barra muita coisa de beleza e brinquedo (ex.: shampoo, "organizador de brinquedos"). A "Progressiva" passou antes de `progressiva` entrar na lista; o pacote dela está no Telegram para o Davi reprovar.
