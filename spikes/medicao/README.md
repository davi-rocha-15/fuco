# Spike P01: medições (descartável, fora de `apps/`)

Resultados em `docs/integrations/medicoes-p01.md`. `medir.sh <rótulo> <cmd>` mede tempo, RAM de pico (cgroup) e CPU.

- **TTS:** `cd tts && docker build -t fuco-spike-tts .`, baixar as vozes Piper (`pt/pt_BR/<voz>/medium` de `rhasspy/piper-voices`) para `models/` e rodar:
  `docker run --rm -v $PWD:/work -v $PWD/hf:/root/.cache/huggingface fuco-spike-tts /usr/bin/time -v python kokoro_run.py pf_dora pm_alex pm_santa`
  `docker run --rm -v $PWD:/work fuco-spike-tts /usr/bin/time -v sh piper_run.sh cadu-medium jeff-medium faber-medium`
  WER: `~/lemo-opuscar/.venv/bin/python -I wer.py` (faster-whisper `small`).
- **Remotion:** `cd remotion && npm install && ../medir.sh remotion npx remotion render src/index.ts Hello out/hello.mp4`
- **V1:** `MODELO=gemini-3.6-flash v1/rodar_filme.sh 1` (Gemini CLI + skill lemo-opuscar em `v1/.gemini/skills/`, biblioteca em `~/lemo-opuscar`). Requisições anotadas em `v1/requests.log`.

Imagem do TTS: uso interno, **não distribuir** (espeak-ng e piper são GPLv3).
