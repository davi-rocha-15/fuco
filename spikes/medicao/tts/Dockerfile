# Spike P01: TTS em CPU (Kokoro-82M e Piper). Uso interno, não distribuir (espeak-ng e piper são GPLv3).
FROM python:3.12-slim
RUN apt-get update && apt-get install -y --no-install-recommends espeak-ng time ffmpeg && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir torch --index-url https://download.pytorch.org/whl/cpu
RUN pip install --no-cache-dir "kokoro==0.9.4" "misaki[en]==0.9.4" soundfile "piper-tts==1.8.0"
WORKDIR /work
