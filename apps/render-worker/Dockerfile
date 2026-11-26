# Worker de render do vídeo 2 (Remotion), Task P09. Contexto: raiz do repo.
# Base e bibliotecas do Chrome: docs/integrations/remotion.md (Dockerfile oficial do Remotion).
# ffmpeg (Debian, GPL; uso interno, imagem não distribuída): prévia 720p para o Telegram.
FROM node:22.23.4-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends \
      libnss3 libdbus-1-3 libatk1.0-0 libgbm-dev libasound2 libxrandr2 libxkbcommon-dev libxfixes3 \
      libxcomposite1 libxdamage1 libatk-bridge2.0-0 libpango-1.0-0 libcairo2 libcups2 \
      fonts-dejavu-core tzdata ffmpeg \
 && rm -rf /var/lib/apt/lists/*
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0 TZ=America/Bahia
RUN corepack enable pnpm
WORKDIR /repo
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY packages/video2/package.json packages/video2/
COPY apps/render-worker/package.json apps/render-worker/
RUN pnpm install --frozen-lockfile --filter "@fuco/render-worker..."
COPY packages/video2 packages/video2
COPY apps/render-worker apps/render-worker
# Chrome Headless Shell e bundle no build: o render roda sem rede (fontes locais, sem Google Fonts).
RUN pnpm --filter "@fuco/render-worker..." build \
 && node apps/render-worker/dist/prepare.js /repo/remotion-bundle \
 && chown -R node:node /repo
ENV NODE_ENV=production REMOTION_BUNDLE_DIR=/repo/remotion-bundle VIDEO2_DIR=/repo/packages/video2 MEDIA_ROOT=/midia
USER node
EXPOSE 8000
# Trabalho pesado com prioridade baixa (Global Constraints); o Chrome herda o nice.
CMD ["nice", "-n", "10", "node", "apps/render-worker/dist/index.js"]
