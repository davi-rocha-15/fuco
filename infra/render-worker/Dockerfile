# Worker de render (vídeo 2, Remotion). Esqueleto da P02: só /health.
# A P09 instala o Remotion, as dependências do Chrome headless e a fila.
FROM node:22.23.4-bookworm-slim
# Fontes: sem elas o Remotion renderiza texto vazio sem erro (docs/integrations/remotion.md).
RUN apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core fonts-liberation fonts-noto-core fonts-noto-color-emoji tzdata \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY server.mjs .
USER node
EXPOSE 8000
CMD ["node", "server.mjs"]
