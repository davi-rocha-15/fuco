# Remotion

**Verificado em:** 2026-11-26 · **Linha:** 4.x (a doc cita recursos até 4.0.547; Remotion 5.0 anunciado com mudanças) · **Status:** ✅ licença grátis cobre a Fuçô

## Fontes
- https://www.remotion.dev/license
- https://raw.githubusercontent.com/remotion-dev/remotion/main/LICENSE.md
- https://www.remotion.dev/docs/license e https://www.remotion.dev/docs/license/faq
- https://www.remotion.dev/docs/renderer/render-media
- https://www.remotion.dev/docs/renderer/render-still
- https://www.remotion.dev/docs/renderer/select-composition
- https://www.remotion.dev/docs/bundle
- https://www.remotion.dev/docs/docker
- https://www.remotion.dev/docs/miscellaneous/linux-dependencies
- https://www.remotion.dev/docs/miscellaneous/chrome-headless-shell
- https://www.remotion.dev/docs/gpu
- https://www.remotion.dev/docs/chromium-flags
- `remotion.pro/license` redireciona para o dashboard (não usada).

## Licença
- Grátis para: pessoa física; **"for-profit organization with up to 3 employees"**; organização sem fins lucrativos.
- FAQ: **empresa de 1 pessoa pode** ("Even if you are incorporated"), desde que o total de pessoas seja ≤ 3 → **o MEI do Davi cabe**.
- FAQ: **"Can I run an automation under the Free License?" → "Yes."** Ganhar dinheiro também é permitido.
- "Remotion for Automators" (US$ 0,01 por render, mínimo US$ 100/mês) **só vale para Company License** (> 3 pessoas).
- Não cobre patentes de codec (H.264/AAC).
- Se a Fuçô passar de 3 pessoas (contando prestadores), precisa de Company License.

## Requisitos e Docker
- Base oficial: `node:22-bookworm-slim` + `libnss3 libdbus-1-3 libatk1.0-0 libgbm-dev libasound2 libxrandr2 libxkbcommon-dev libxfixes3 libxcomposite1 libxdamage1 libatk-bridge2.0-0 libpango-1.0-0 libcairo2 libcups2`.
- **Fontes obrigatórias:** sem nenhuma fonte instalada, o texto some **sem erro**. Instalar `fonts-dejavu-core` + a fonte condensada da marca (e `fonts-noto-color-emoji` para o 🦝).
- `npx remotion browser ensure` baixa o Chrome Headless Shell (recomendado para CPU). Não instalar Chromium pelo apt.
- Servidor de longa duração: `npx remotion bundle --out-dir=build` na imagem, e passar `build` como `serveUrl`.
- glibc ≥ 2.35. Alpine não é suportado.

## APIs
- `bundle({entryPoint, ...}) → Promise<string>` (serveUrl). Uma vez por mudança de código, não por vídeo.
- `selectComposition({serveUrl, id, inputProps}) → {id, width, height, fps, durationInFrames}`.
- `renderMedia({composition, serveUrl, codec: 'h264', outputLocation, inputProps, concurrency, gl, ...})`.
- `renderStill({composition, serveUrl, output, frame, imageFormat: 'png', inputProps})` (bom para os snapshots da P09).

## Sem GPU
- Sem GPU, efeitos como `box-shadow`, `filter: blur()`, `transform` e WebGL ficam mais lentos. **Evitar blur e sombras pesadas no molde do v2.**
- `concurrency` padrão = metade das threads, até 8. Na fila do Fuçô, fixar algo como `concurrency: 2` para não brigar com os outros serviços.
- `gl`: `null` (padrão; o Chrome escolhe), `swangle`, `swiftshader`, `angle`... A doc não recomenda um valor para CPU → medir na P01.
- `disallowParallelEncoding: true` reduz RAM.

## O que NÃO existe
- Plano Automators grátis.
- Suporte a Alpine e nixOS.
- Versão mínima de Node publicada (404). Usar Node 22, como no Dockerfile oficial.
