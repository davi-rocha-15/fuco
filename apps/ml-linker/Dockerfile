# ml-linker (Task P29): Gerador de link do portal de afiliados do ML via Playwright. Contexto: raiz do repo.
# Base oficial do Playwright (Chromium e bibliotecas na mesma versão do pacote). Xvfb + x11vnc só para o login
# do Davi (`fuco ml login`): a porta VNC é publicada só no IP da LAN (ML_VNC_BIND), com senha aleatória por login.
FROM mcr.microsoft.com/playwright:v1.65.1-noble
RUN apt-get update && apt-get install -y --no-install-recommends xvfb x11vnc tzdata \
 && rm -rf /var/lib/apt/lists/*
ENV TZ=America/Bahia
RUN npm install -g pnpm@10.24.0
WORKDIR /repo
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY apps/ml-linker/package.json apps/ml-linker/
RUN pnpm install --frozen-lockfile --filter "@fuco/ml-linker..."
COPY apps/ml-linker apps/ml-linker
COPY config/ml-linker.json config/ml-linker.json
RUN pnpm --filter "@fuco/ml-linker" build && mkdir -p /sessao && chown -R pwuser:pwuser /repo /sessao
ENV NODE_ENV=production ML_SESSAO_DIR=/sessao ML_LINKER_CONFIG=/repo/config/ml-linker.json PORT=8100 VNC_PORT=5900
USER pwuser
EXPOSE 8100 5900
CMD ["node", "apps/ml-linker/dist/index.js"]
