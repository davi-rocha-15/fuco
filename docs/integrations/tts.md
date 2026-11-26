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

## O que NÃO existe / não verificado
- Nota de qualidade das vozes PT-BR do Kokoro (nem no cartão, nem medida aqui: falta ouvir).
- Imagem Docker oficial de Kokoro ou Piper.
- Controle de entonação/emoção no Kokoro além de `speed`.
