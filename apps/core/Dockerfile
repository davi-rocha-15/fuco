# Contexto: raiz do repo (infra/compose/docker-compose.yml usa context: ../..).
FROM node:22.23.4-alpine AS build
ENV COREPACK_ENABLE_DOWNLOAD_PROMPT=0
RUN corepack enable pnpm
WORKDIR /repo
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY apps/core/package.json apps/core/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile --filter @fuco/core...
COPY apps/core apps/core
COPY packages/shared packages/shared
# `...`: builda o @fuco/shared antes do core.
RUN pnpm --filter "@fuco/core..." build \
 && pnpm --filter @fuco/core deploy --prod --legacy /out

FROM node:22.23.4-alpine
RUN apk add --no-cache tzdata
ENV NODE_ENV=production TZ=America/Bahia LINK_RULES_PATH=/app/config/link-rules.json LLM_MODELS_PATH=/app/config/llm-models.json CATEGORIAS_PATH=/app/config/categorias.json MEDIA_RULES_PATH=/app/config/media.json TTS_PRONUNCIA_PATH=/app/config/tts-pronuncia.json TTS_ROTEIRO_PATH=/app/config/roteiro-falado.json REVISOR_PATH=/app/config/revisor.json AGENTES_PATH=/app/config/agentes.json ABERTURAS_PATH=/app/config/aberturas.json AGENDA_PATH=/app/config/agenda.json STORIES_PATH=/app/config/stories.json WHATSAPP_PATH=/app/config/whatsapp.json INSTAGRAM_PATH=/app/config/instagram.json METRICAS_PATH=/app/config/metricas.json
WORKDIR /app
COPY --from=build --chown=node:node /out ./
COPY --chown=node:node config/link-rules.json config/llm-models.json config/categorias.json config/media.json config/tts-pronuncia.json config/roteiro-falado.json config/revisor.json config/agentes.json config/aberturas.json config/agenda.json config/stories.json config/whatsapp.json config/instagram.json config/metricas.json config/
USER node
EXPOSE 8080
CMD ["node", "dist/index.js"]
