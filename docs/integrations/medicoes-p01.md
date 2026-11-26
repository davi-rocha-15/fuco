# Medições da Task P01 (spike)

**Medido em:** 2026-11-26 (UTC 01:30–02:10) · **Scripts:** `spikes/medicao/` · **Gasto:** R$ 0 (só a `GEMINI_API_KEY` do `.env`, modelos Flash)

## Máquina
| Item | Valor medido |
|---|---|
| CPU | AMD Athlon Gold 3150G, **4 threads**, sem GPU dedicada (só a Radeon integrada, não usada) |
| RAM visível ao Linux | **13 GiB** + 3 GiB de swap (`free -g`). O planejamento fala em 16 GB; a diferença provavelmente é a memória reservada para o vídeo integrado (**não verificado**) |
| Disco livre | 164 GB de 233 GB |
| Já rodando no host | `postgres:17.6-alpine` (`agencia-postgres`) e `fenix-farm` (fora do escopo; ocupam ~5 GiB "used" no momento) |

**Como foi medido:** `spikes/medicao/medir.sh` roda o comando num scope do systemd e lê o cgroup. **RAM de pico** = `memory.peak` (soma de todos os processos, ex.: os do Chrome). **CPU** = `cpu.stat usage_usec`, e "CPU médio" = CPU ÷ tempo de parede (400% = 4 threads cheias). O TTS rodou em Docker e foi medido com `/usr/bin/time -v` dentro do container (um processo só).

## Resumo
| Medição | Tempo | RAM de pico | CPU médio | Resultado |
|---|---|---|---|---|
| TTS Kokoro-82M, 3 vozes × ~23 s de áudio | 13,3–14,6 s por voz (+ ~7 s para carregar o modelo) | **1,62 GB** | ~295% | ✅ WER 2,6% nas 3 vozes |
| TTS Piper, 3 vozes × 25–28 s de áudio | 2,0–2,2 s por voz | **0,25 GB** | ~285% | ✅ WER 2,6–20,5% conforme a voz |
| Render V2: Remotion 4.0.547, 9:16 1080×1920, 30 s, 30 fps (900 quadros) | **36,8 s** | **1,40 GB** | ~200% | ✅ MP4 de 30,0 s, 1,3 MB |
| Filme V1: lemo-opuscar via Gemini CLI (Flash grátis) | — | 0,31 GB (só o CLI) | — | ❌ **não concluído**: cota grátis esgotada (ver abaixo) |

## 1. TTS
Texto: 78 palavras de roteiro "problema → solução" (`spikes/medicao/tts/texto.txt`). Duas rodadas de cada; as diferenças entre rodadas foram menores que 5%.

| Engine / voz | Áudio | Síntese | Fator de tempo real | RAM de pico | WER (Whisper `small`, pt) | Nota subjetiva 1–5 |
|---|---|---|---|---|---|---|
| Kokoro `pf_dora` | 23,1 s | 13,4–13,7 s | 0,58–0,59 | 1,62 GB (processo com as 3 vozes) | 0,026 | **não verificado** |
| Kokoro `pm_alex` | 23,2 s | 13,3–14,1 s | 0,57–0,61 | ″ | 0,026 | **não verificado** |
| Kokoro `pm_santa` | 23,3 s | 13,6–14,6 s | 0,59–0,63 | ″ | 0,026 | **não verificado** |
| Piper `pt_BR-cadu-medium` | 28,3–28,5 s | 2,2 s | 0,08 | 0,25 GB (processo com as 3 vozes) | 0,051 | **não verificado** |
| Piper `pt_BR-faber-medium` | 24,6–24,8 s | 2,0–2,2 s | 0,08 | ″ | 0,026 | **não verificado** |
| Piper `pt_BR-jeff-medium` | 25,3–25,4 s | 2,0 s | 0,08 | ″ | **0,205** (errou "conector", "nylon", "notebook", "lanche") | **não verificado** |

- Com o texto de 78 palavras, o Kokoro gera ~23 s de áudio, não 30 s. Para 30 s, o roteiro precisa de ~100 palavras.
- O único erro do Kokoro foi "nylon" → "nilom" (pronúncia do espeak em PT-BR). O Piper `faber` errou "notebook".
- **A nota subjetiva fica para o Davi:** o WER mede se dá para entender, não se a voz soa natural. Os WAVs estão em `spikes/medicao/tts/out/`.
- **Escolha** (detalhes e licenças em [`tts.md`](tts.md)): **principal = Kokoro `pf_dora`**, **reserva = Piper `cadu`** (o `faber` foi descartado porque a licença do modelo base não foi verificada). Se o Davi der < 3/5 ao Kokoro, o Piper vira o principal.

## 2. Render do V2 (Remotion)
- Projeto "hello world" em `spikes/medicao/remotion/`: 6 cenas com `spring` e `interpolate`, texto e preço animados, sem imagens, sem áudio e sem fontes externas.
- `npx remotion render`, concorrência padrão: **36,6–37,1 s** em 3 rodadas, ou ~1,2× o tempo real. `--concurrency=2` deu o mesmo tempo (37,1 s). RAM de pico de **1,40 GB** (Node + Chrome headless), com CPU médio de 200%.
- A primeira execução baixa o Chrome headless shell (não medido; só uma vez).
- **Não medido:** um V2 real, com fotos do produto, narração e legendas. Deve pesar mais que este "hello world".

## 3. Filme V1 (lemo-opuscar via Gemini CLI)
**Resultado: bloqueado no plano gratuito.** Nenhum filme foi gerado. Os 2 filmes do plano (Whiteboard Explainer: cabo USB-C; Pop Art: garrafa térmica; prompts em `spikes/medicao/v1/prompt{1,2}.txt`) não passaram da leitura da skill.

### O que foi medido
- **Limite real do plano gratuito: 20 requisições/dia por modelo**, não 250. A mensagem do 429 é literal: `Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: 20, model: gemini-3.8-flash` (e o mesmo para `gemini-3.6-flash`). O reset é à meia-noite do Pacífico (o 429 das 01:59 UTC dizia "retry in 6h12").
- **Tentativas que falham com 503 também gastam a cota.** No `gemini-3.6-flash` foram 3 respostas 200 + 17 tentativas com 503 ou timeout = 20, e aí veio o 429.
- **O plano gratuito estava instável:** a maioria das chamadas voltou `503 "This model is currently experiencing high demand"`, e uma ficou mais de 5 min sem resposta. O Gemini CLI repete sozinho (até 10 tentativas por turno), e cada repetição gasta cota.
- **O Gemini CLI 0.68.0 troca o modelo pedido:** `-m gemini-3.5-flash` vira `gemini-3.8-flash` (função `isPromotableFlashModel` no bundle). No servidor, `gemini-3.7-flash` e `gemini-flash-latest` contam na cota do `gemini-3.8-flash`, e `gemini-3.5-flash` é servido como `gemini-3.6-flash` (campo `modelVersion`).
- **Custo só de carregar a skill:** a única tentativa que andou (`3.8-flash`) fez 4 turnos e 7 chamadas de ferramenta (ativar a skill e ler `SKILL.md`, `AGENTS.md` e mais 2 arquivos da biblioteca) antes do 429. Gastou **65.415 tokens de entrada** (39.308 em cache) e **346 de saída**. No preço pago do 3.8 Flash (US$ 0,75/M de entrada, US$ 3,75/M de saída, tratando todo o cache como entrada cheia), isso dá **≈ US$ 0,05**. É um limite superior; o preço do cache não foi verificado.
- O processo do Gemini CLI ficou em ~0,31 GB de RAM e CPU desprezível. O render do lemo não chegou a rodar.

### O que não foi verificado
Requisições por filme, tokens por filme, custo por filme, tempo de render do lemo e qualidade. Pelo que se viu, um filme precisa de bem mais que 20 requisições: só a leitura inicial gastou 5, e o fluxo da biblioteca ainda tem treatment, look, voz, música, animação, mix e render.

### Contagem de requisições ao Gemini nesta P01
| Origem | Tentativas HTTP | Respostas 200 |
|---|---|---|
| Sondas REST diretas (`curl`, 1 por modelo) | 12 | 5 |
| 2 testes do CLI ("Responda só: ok") | 5 + **não verificado** (o 1º teste não registrou o stderr) | 0 |
| Filme 1, 5 tentativas (3.8 / 3.6 / 3.5→3.8 / 3.6 / 3.7) | 6 + 10 + 5 + 7 + 1 = 29 | 4 |
| **Total registrado** | **46** (+ o 1º teste do CLI, não verificado) | **9** |

Por modelo, a cota de hoje ficou assim: `gemini-3.8-flash` (com 3.7 e flash-latest) e `gemini-3.6-flash` (com 3.5) **esgotados**; `gemini-3.5-flash-lite` e `gemini-3.1-flash-lite` com 1 requisição cada. Log em `spikes/medicao/v1/requests.log`.

### Licença do lemo-opuscar (lida no `LICENSE` do repo, commit `8ca0dd8`, 23/11/2026)
- **Filmes feitos com a biblioteca são do usuário, inclusive os comerciais**, e não precisam de crédito. Código (`core/`, `tools/`): MIT. **Docs (STYLE.md, guias): CC BY-NC 4.0**, com uma permissão extra para "você e quem trabalha com você" lerem, seguirem e adaptarem os docs para fazer os próprios filmes, inclusive comerciais.
- ⚠️ **A confirmar:** o mesmo arquivo exige licença comercial para pôr os docs "into a product or service run for commercial advantage". Um agente da Fuçô que usa os docs para fazer os filmes da própria Fuçô parece coberto pela permissão extra, mas isso é leitura minha, não confirmação.
- A voz do lemo usa `kokoro-onnx` (MIT) com os pesos do Kokoro-82M (Apache-2.0), segundo `core/tts/KOKORO-SOURCES.md`. O `tts_zh.py` usa o edge-tts (serviço online da Microsoft): **não usar**.

## O que isto muda
1. **O limite de 250/dia não vale para a chave da Fuçô hoje:** são **20/dia por modelo Flash**, e os 503 contam. Atualizei o planejamento. O plano da Fase 1 (P05: `LLM_DAILY_REQUESTS=250`, bloqueio em 225) e o spec (§3.3, §5.12) diziam 250. **Decidido pelo Davi (2026-11-26):** 20 por modelo, bloqueio em 18, contagem separada; spec e planos corrigidos.
2. **O V1 via Gemini CLI grátis não cabe no modo zero** com esse limite. **Decidido pelo Davi:** V1 adiado para a escada de desbloqueio (P22), só com chave paga; a medição passa para o Step 0 da P22.
3. **TTS:** o Kokoro chega a 1,6 GB de pico (o planejamento estimava 1,5 GB). O `mem_limit: 2g` da P02 serve.
4. **Render V2:** 1,4 GB e ~37 s por vídeo de 30 s, dentro da estimativa de 1,5 GB típico e 3 GB de pico.
