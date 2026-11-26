# Medições

## P09: render do vídeo 2 (2026-11-26, CPU 4 threads, container `render-worker`)
| Vídeo | Áudio (Kokoro pf_dora) | TTS | Render | Job total |
|---|---|---|---|---|
| Borrifador (30,07 s) | 28,55 s | 23,9 s | **30,0 s** | 54,0 s |
| Acendedores (25,57 s) | 24,05 s | 23,1 s | 26,3 s | 49,7 s |

- Concorrência (mesmo vídeo de 30 s, host): 2 → 41,6 s; **3 → 29,5 s (escolhida)**; 4 → 27,2 s. `superfast`/`ultrafast` não ganham tempo e incham o arquivo (6,9 MB / 18,6 MB contra 3,4 MB). Preset `veryfast`.
- **Memória:** render-worker pico 0,89–0,93 GiB (cgroup). Sem descarregar o Kokoro, o conjunto render + tts chegou a **2124 MiB (> 2 GiB)** → o worker chama `POST /v1/tts/unload` antes de renderizar (`RENDER_UNLOAD_TTS=true`). Com a descarga: soma de `memory.current` 1,70–1,95 GiB (inclui cache de página do modelo no cgroup do tts) e soma de memória anônima **1,38–1,46 GiB**.
- MP4: h264 1080×1920 30 fps + AAC 48 kHz, ~3,6 MB por 30 s.
