# TTS local da Fuçô: Kokoro-82M (principal) e Piper (reserva). Ver docs/integrations/tts.md.
# Uso interno: NÃO distribuir esta imagem (espeak-ng e piper-tts são GPLv3).
# Mesmas versões medidas na P01 (spikes/medicao/tts/Dockerfile), agora presas.
FROM python:3.12.16-slim-trixie
RUN apt-get update && apt-get install -y --no-install-recommends espeak-ng ffmpeg \
 && rm -rf /var/lib/apt/lists/*
RUN pip install --no-cache-dir "torch==2.15.0+cpu" --index-url https://download.pytorch.org/whl/cpu
RUN pip install --no-cache-dir "kokoro==0.9.4" "misaki[en]==0.9.4" "soundfile==0.14.0" "piper-tts==1.8.0" "numpy==2.5.5"
RUN useradd --create-home --uid 1000 tts && mkdir -p /models && chown tts:tts /models
WORKDIR /app
COPY server.py test_server.py ./
USER tts
EXPOSE 8000
CMD ["python", "-u", "server.py"]
