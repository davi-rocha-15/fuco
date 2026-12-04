# Medições

## P09: render do vídeo 2 (2026-11-26, CPU 4 threads, container `render-worker`)
| Vídeo | Áudio (Kokoro pf_dora) | TTS | Render | Job total |
|---|---|---|---|---|
| Borrifador (30,07 s) | 28,55 s | 23,9 s | **30,0 s** | 54,0 s |
| Acendedores (25,57 s) | 24,05 s | 23,1 s | 26,3 s | 49,7 s |

- Concorrência (mesmo vídeo de 30 s, host): 2 → 41,6 s; **3 → 29,5 s (escolhida)**; 4 → 27,2 s. `superfast`/`ultrafast` não ganham tempo e incham o arquivo (6,9 MB / 18,6 MB contra 3,4 MB). Preset `veryfast`.
- **Memória:** render-worker pico 0,89–0,93 GiB (cgroup). Sem descarregar o Kokoro, o conjunto render + tts chegou a **2124 MiB (> 2 GiB)** → o worker chama `POST /v1/tts/unload` antes de renderizar (`RENDER_UNLOAD_TTS=true`). Com a descarga: soma de `memory.current` 1,70–1,95 GiB (inclui cache de página do modelo no cgroup do tts) e soma de memória anônima **1,38–1,46 GiB**.
- MP4: h264 1080×1920 30 fps + AAC 48 kHz, ~3,6 MB por 30 s.
- **Prévia 720p** (720×1280, H.264 CRF 26 + AAC 96 kb/s, ffmpeg `veryfast`): acendedores (25,6 s) **971 484 bytes (0,93 MiB)**; borrifador (30,1 s) **986 154 bytes (0,94 MiB)**. Saiu na 1ª tentativa, em ~4,4 s, muito abaixo dos 50 MB do bot. Gravada em `media` (`kind=preview`, `origin=render`) e ligada ao job por `render_jobs.preview_media_id`.

## P10: voz, tempo por palavra e Revisor (2026-11-26, CPU 4 threads)
| Medida | Valor |
|---|---|
| Kokoro `pf_dora`, roteiro do borrifador (28,6 s de áudio) com tempo por palavra | síntese 17,0 s + carga 5,8 s; 98/98 palavras com tempo do modelo |
| Precisão do tempo por palavra (Kokoro) contra `silencedetect` | ~10 ms |
| Memória do serviço `tts` (cgroup, limite 2 GiB, Kokoro carregado, 2 sínteses com tempos) | pico 1,41–1,42 GiB |
| Frase de comparação (32 palavras): Kokoro speed 1 / speed 1,1 / Piper | áudio 10,9 / 10,4 / 12,3 s; síntese 6,2 / 5,8 / 0,85 s |
| Revisor determinístico | sem rede, sem LLM (milissegundos) |
| Segunda opinião por LLM (Gemini CLI 0.68 headless, `gemini-3.5-flash-lite`) | 3 chamadas: 4,5–9,6 s; ~9.000 tokens de entrada (quase tudo é o prompt de sistema do CLI) e 4–85 de saída |
| `gemini-3.8-flash` | 1 chamada: sem resposta em 120 s (o CLI repete sozinho em 503; tentativas não contadas) |

- **Gasto de LLM na P10:** 5 autorizações no contador do Core (`/v1/llm/authorize`): 1 sem chamada à API (o CLI recusou a pasta sem `--skip-trust`), 1 no 3.8-flash (timeout) e 3 no 3.5-flash-lite. Custo zero (plano gratuito).
- **O que o LLM achou e a lista fixa não:** "nunca mais vai ficar encharcada", "economiza metade do azeite", "o borrifador que todo chef usa", "dura para sempre", "melhor que qualquer isqueiro", "não falha nunca", "aprovado por bombeiros". Legenda limpa do acendedor: nenhuma marcação. Fica como conselho; quem aprova é a regra determinística.

