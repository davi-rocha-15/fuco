# TTS local (Task P01)

**Verificado em:** 2026-11-26 · **Status:** ✅ licenças do código e dos pesos confirmadas nas fontes oficiais · ⚠️ nota subjetiva de qualidade **não verificada** (falta o Davi ouvir)

Substitui o VoiceStudio/OmniVoice (pesos CC-BY-NC, ver `voicestudio.md`). Medições completas em [`medicoes-p01.md`](medicoes-p01.md).

## Escolha
| Papel | Engine | Voz | Por quê |
|---|---|---|---|
| **Principal** | Kokoro-82M (`kokoro==0.9.4`) | `pf_dora` (feminina); `pm_alex` como masculina | Melhor inteligibilidade medida (WER 2,6% nas 3 vozes). Apache-2.0 no código e nos pesos |
| **Reserva** | Piper (`piper-tts==1.8.0`) | `pt_BR-cadu-medium` | ~7× mais rápido e ~6× menos RAM que o Kokoro. WER 5,1%. Dados de treino CC0 |

**Escolha final pendente da audição do Davi** [decisão do Davi, 2026-11-26]. Regra do plano: se ele der nota **< 3/5** ao Kokoro, o Piper vira o principal. Por isso, a P08 lê principal e reserva do `.env` (`TTS_PRIMARY`, `TTS_FALLBACK`). Amostras em `spikes/medicao/tts/out/` (não versionadas; gerar de novo com o README da pasta).

## Licenças (com fonte)
| Item | Licença | Fonte |
|---|---|---|
| Kokoro: código (`hexgrad/kokoro`) | Apache-2.0 | https://github.com/hexgrad/kokoro/blob/main/LICENSE e PyPI `kokoro` 0.9.4 |
| Kokoro: pesos (`hexgrad/Kokoro-82M`) | Apache-2.0 | https://huggingface.co/hexgrad/Kokoro-82M (cartão: `license: apache-2.0`; "deployed in numerous projects and commercial APIs") |
| Kokoro: dados de treino | parte CC BY (Koniwa, SIWIS), listada no cartão, seção "Creative Commons Attribution" | mesmo cartão. Não afeta o PT-BR diretamente; manter o crédito no `NOTICE` se distribuir |
| Kokoro PT-BR | `lang_code='p'`, fonemas via **espeak-ng `pt-br`** | https://huggingface.co/hexgrad/Kokoro-82M/blob/main/VOICES.md (vozes PT-BR **sem nota de qualidade** publicada, ao contrário das inglesas) |
| Piper: código (`OHF-Voice/piper1-gpl`) | **GPL-3.0-or-later** | PyPI `piper-tts` 1.8.0 e GitHub API do repo. O `rhasspy/piper` antigo (MIT) foi arquivado: "Development has moved" |
| Piper: vozes (`rhasspy/piper-voices`) | repo `license: mit` | https://huggingface.co/rhasspy/piper-voices |
| Voz `pt_BR-cadu-medium` | dados CC0; afinada do modelo base `rdh` (nl_BE, CC0) | `pt/pt_BR/cadu/medium/MODEL_CARD` no repo acima |
| Voz `pt_BR-faber-medium` | dados CC0; afinada do `hifi_tts_92` (en-US) | MODEL_CARD. Licença do dataset base Hi-Fi TTS: **não verificada** → não usar como reserva |
| espeak-ng (usado por Kokoro e Piper) | **GPLv3** | já registrado na P00 |
| Kokoro-FastAPI (`remsky/Kokoro-FastAPI`, servidor HTTP opcional) | Apache-2.0, release v0.10.0 (08/11/2026) | GitHub API do repo. Declara suporte a "Brazilian Portuguese". **Não testado** nesta P01 |

**GPL (espeak-ng e Piper):** uso interno no servidor, **sem distribuir a imagem Docker**. O áudio gerado não é obra derivada do programa. Se um dia a imagem for distribuída, rever.

## API local
- **Kokoro (Python, no processo):** `from kokoro import KPipeline; p = KPipeline(lang_code='p', repo_id='hexgrad/Kokoro-82M'); for _,_,a in p(texto, voice='pf_dora', speed=1.0): ...` → áudio float 24 kHz. Precisa de `espeak-ng` no sistema.
- **Kokoro (HTTP, opção para a P08):** Kokoro-FastAPI, imagem `ghcr.io/remsky/kokoro-fastapi-cpu`, porta 8880, `POST /v1/audio/speech` (formato OpenAI), `GET /v1/audio/voices`. Tag fixa e uso de `pf_dora` **não verificados**.
- **Piper (CLI):** `python -m piper -m pt_BR-cadu-medium.onnx -f saida.wav < texto.txt` → WAV 22,05 kHz.
- **Piper (HTTP):** `pip install piper-tts[http]`, `python -m piper.http_server -m <voz>` (porta 5000; `--host`, `--port`, `--data-dir`). Fonte: `docs/API_HTTP.md` do `piper1-gpl`. Formato do POST **não verificado**.

## Imagem Docker
Não há imagem oficial do Kokoro nem do Piper verificada. A P01 usou uma imagem própria (`spikes/medicao/tts/Dockerfile`): `python:3.12-slim` + `espeak-ng` + `torch` CPU + `kokoro==0.9.4` + `misaki[en]==0.9.4` + `piper-tts==1.8.0`. **Python ≤ 3.12**: o `kokoro` 0.9.4 exige `<3.13` (o host tem 3.14). Imagem resultante: **3,08 GB** (quase tudo é o `torch`). Pesos do Kokoro + 3 vozes PT-BR: 314 MB em cache do Hugging Face (montar volume); vozes Piper: ~63 MB cada.

## Limites medidos (CPU AMD Athlon Gold 3150G, 4 threads)
- Kokoro: ~0,6× tempo real (23 s de áudio em ~13,5 s), carga do modelo ~7 s, RAM de pico **~1,6 GB**.
- Piper: ~0,08× tempo real (25–28 s de áudio em ~2 s), RAM de pico **~0,25 GB**.
- `mem_limit` sugerido para o serviço `tts`: **2g** (cabe o Kokoro com folga).

## Serviço da P08 (2026-11-26)
**Fluxo:** Core `POST /v1/tts {productId, text, voice?}` → normaliza o texto (`apps/core/src/tts/normalize.ts`, dicionário em `config/tts-pronuncia.json`) → serviço `tts` `POST /synthesize {engine, voice, text, timeoutMs}` (só na rede `fuco`, **sem porta publicada**) → WAV → `${MEDIA_ROOT}/produtos/<id>/audio/<sha256>.wav` e linha em `media` (`kind=audio`, `origin=tts`, `tts_engine`, `tts_voice`, `duration_ms`, `mime_type=audio/wav`).

- **Principal e reserva** no `.env`: `TTS_PRIMARY` e `TTS_FALLBACK` (`engine:voz`; reserva vazia = sem reserva). `TTS_TIMEOUT_MS=60000`. Se a principal falha (fora do ar, erro HTTP, WAV inválido) ou passa do prazo, o Core usa a reserva e loga `tts.fallback {from, to, reason}`; se as duas falham, `tts.failed` e `503 tts_failed`.
- **Fila:** uma síntese por vez no Core e no serviço (trava). Quem espera na fila do serviço mais que o próprio prazo leva `503 queue_timeout`.
- **Memória:** cada engine roda num subprocesso com `nice 10`; **só uma engine carregada por vez** (trocar de engine descarrega a outra). No timeout o subprocesso é morto. Medido: pico do cgroup **1,83 GiB** com o Kokoro (inclui cache de página), **410 MiB** depois de trocar para o Piper; limite 2 GiB.
- **Vozes aceitas:** Kokoro `pf_dora`, `pm_alex`, `pm_santa`; Piper só `pt_BR-cadu-medium` (faber e jeff ficam de fora, ver licenças acima).
- **Modelos:** baixados no boot para o volume `tts-models` (Kokoro do repo `hexgrad/Kokoro-82M`, Piper pelo `piper.download_voices`); o worker roda com `HF_HUB_OFFLINE=1`. Primeira vez: Kokoro 33 s, Piper 7 s; depois ~1 s. **Revisão do repo não presa** (usa `main`).
- **Determinismo:** ~~o Kokoro devolve os mesmos bytes para o mesmo texto~~ **corrigido na P09:** nem o Kokoro nem o Piper garantem bytes idênticos para o mesmo texto. Na P09, o mesmo roteiro (433 caracteres, `pf_dora`) sintetizado em rodadas diferentes deu WAVs de mesmo tamanho e mesma duração (24 050 ms), mas `sha256` diferentes. O `sha256` só deduplica o arquivo idêntico; não conte com ele para evitar uma segunda síntese ou um segundo render do mesmo texto.
- **GPLv3 (espeak-ng e piper-tts):** uso interno no servidor da Fuçô, **imagem `fuco/tts` não distribuída** (aviso também no `Dockerfile` e no `server.py`).

**Tempos medidos na P08** (frase de amostra, 202 caracteres falados; CPU de 4 threads):

| Engine | Áudio | Carga do modelo | Síntese | Total pelo Core |
|---|---|---|---|---|
| Kokoro `pf_dora` (frio) | 11,5 s | 6,1–7,8 s | 6,5–6,9 s | 13,6 s |
| Kokoro `pf_dora` (quente) | 11,5 s | 0 | 6,6 s | — |
| Piper `cadu` (frio) | 13,1 s | 0,4 s | 0,8–1,5 s | — |
| Reserva real (Core com prazo de 3 s, Kokoro frio) | 2,7 s | — | — | 3,9 s (`tts.fallback reason=timeout`) |

## P10 (2026-11-26): roteiro falado, ritmo e tempo por palavra
- **Roteiro falado** (`apps/core/src/tts/roteiro.ts`, regras em `config/roteiro-falado.json`), antes da normalização: unidade depois de número por extenso (`100ml` → `100 mililitros`, `360°` → `360 graus`), vírgula antes de "mas/então/porém", frase com mais de 15 palavras quebrada em ", então", preço no fim da frase (`Tá por R$ 10,99 na Shopee.` → `Na Shopee, tá por R$ 10,99.`). O que não dá para arrumar sem inventar (frase longa sem ponto de quebra, sigla desconhecida) volta em `scriptWarnings` no `/v1/tts`.
- **Ritmo:** `TTS_SPEED` (0,7 a 1,4; padrão 1). Kokoro: parâmetro `speed` de `KPipeline.__call__` (kokoro 0.9.4, `kokoro/pipeline.py`: `speed: Union[float, Callable[[int], float]] = 1`). Piper: `SynthesisConfig.length_scale` ("< 1 is faster, > 1 is slower", `piper/config.py` do piper-tts 1.8.0) = `length_scale da voz / speed`. Gravado em `media.tts_params` (`{"speed": ...}`).
- **Tempo por palavra:** o serviço devolve JSON `{wav (base64), words: [{text, startMs, endMs}], timing}` quando o pedido tem `"timings": true`. Gravado em `media.word_timings` e passado à composição `Video2Produto` (legenda destaca a palavra atual).
  - **Kokoro: tempos do próprio modelo.** Para PT-BR o `KPipeline` não preenche `tokens`/`start_ts` (isso só existe no ramo inglês, `join_timestamps`), mas cada pedaço devolve `pred_dur` (duração de cada fonema; 1 quadro = 600 amostras = 25 ms, comentário do `join_timestamps`). O serviço junta os fonemas por palavra (espaço do espeak-ng) e confere: `len(pred_dur) == fonemas no vocab + 2` e mesmo número de palavras que o texto; senão, estima. Medido no roteiro do borrifador: 98 palavras, todas com tempo do modelo (`timing=tts`); início das palavras depois de pausa bate com o `silencedetect` do ffmpeg em ~10 ms (0,225 / 2,950 / 4,200 s contra 0,222 / 2,960 / 4,193 s).
  - **Piper: estimado** (`timing=estimated`, proporcional ao tamanho da palavra). A voz `cadu` não tem a saída de alinhamento (o piper-tts 1.8.0 traz `patch_voice_with_alignment.py` para isso; não aplicado).
  - **Transcrição local (whisper.cpp, remotion-captions) não foi necessária:** o Kokoro já entrega os tempos, sem modelo extra, sem custo de CPU/RAM a mais. Medido (container descartável, limite 2 GiB, Kokoro carregado): pico do cgroup **1,41–1,42 GiB** com 2 sínteses com tempos (antes, sem tempos: 1,83 GiB com cache de página, P08); síntese do roteiro de 28,6 s em 17,0 s + 5,8 s de carga.
- **Comparação às cegas** (mesma frase, `~/fuco-local/amostras-tts/p10/{A,B,C}.wav`, todas reamostradas para 24 kHz; chave em `~/fuco-local/amostras-tts/p10-chave.json`): Kokoro `pf_dora` speed 1 (10,9 s de áudio, 6,2 s de síntese), Kokoro `pf_dora` speed 1,1 (10,4 s, 5,8 s) e Piper `cadu` padrão (12,3 s, 0,85 s). **Escolha pendente da audição do Davi.**

## P10b (2026-11-27): legenda com o texto escrito
- **A tela mostra o que está escrito, no tempo da fala** (`apps/core/src/tts/display-words.ts`). O TTS devolve as palavras faladas ("dez reais e noventa e nove centavos"); o Core normaliza prefixos do texto escrito (o roteiro já arrumado) com a mesma função da fala e dá a cada palavra escrita o tempo das faladas que saem dela. Quando a palavra seguinte muda a fala de antes, as escritas viram um grupo só: `R$ 10,99.` (7 palavras faladas), `2 peças` ("duas peças"). Se a contagem não bater com a do TTS, a legenda fica com o texto falado.
- `media.word_timings` = `{source, words (escritas), spoken (faladas)}`; o `/v1/tts` devolve as escritas em `words`.
- Render real (2026-11-27): borrifador 92 palavras na tela para 98 faladas, `R$ 10,99.` de 23,00 a 25,15 s; acendedores 73 para 81, `R$ 39,88.` de 17,88 a 20,63 s. Quadro conferido a olho: a legenda mostra "Na Shopee, tá por **R$ 10,99.**" com o preço em destaque. Amostras: `~/fuco-local/amostras-video/p10b/`.

## O que NÃO existe / não verificado
- Nota de qualidade das vozes PT-BR do Kokoro (nem no cartão, nem medida aqui: falta ouvir).
- Imagem Docker oficial de Kokoro ou Piper.
- Controle de entonação/emoção no Kokoro além de `speed`.
