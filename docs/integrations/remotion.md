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

## P09: vídeo 2 (2026-11-26)
APIs usadas, conferidas na doc oficial em 2026-11-26: `bundle({entryPoint, publicDir, rootDir, outDir, webpackOverride})`, `selectComposition`, `renderMedia({codec:'h264', concurrency, x264Preset, cancelSignal})`, `renderStill`, `makeCancelSignal`, `ensureBrowser`, `calculateMetadata`, `<Img>`, `<Audio>` de `@remotion/media` (o recomendado; o antigo virou `Html5Audio`), `loadFont` de `@remotion/fonts` (segura o render até a fonte carregar).

- **Fontes locais:** Anton, Barlow Condensed 600/700/800 e Barlow 400/600 (OFL, repositório google/fonts) em `packages/video2/public/fonts`. Nada de Google Fonts no render; o único texto "fonts.googleapis" do bundle é o chunk da interface do Studio (não carrega no render).
- **Foto e áudio:** a doc só documenta `staticFile` (pasta public) ou URL remota com CORS. O worker serve a foto e o WAV do job num servidor **só em 127.0.0.1**, porta aleatória, prefixo aleatório, com CORS e Range. O schema recusa qualquer outra origem.
- **Decisão: 1 imagem por produto** (a Shopee só entrega 1). A foto fica **inteira** (`object-fit: contain`) num cartão creme com borda preta e sombra carimbo; o movimento é zoom lento até 1,06 + deriva de 8 px, que cabem na folga de 40 px do cartão (a foto nunca é cortada; teste confere). O resto do movimento vem das camadas: gancho que entra torto e sobe, título, selo DE/POR carimbado, chips de benefícios, legenda por frase do roteiro, listras do rabo descendo e o fecho. Sem banco de imagens e sem trilha: só a voz do TTS.
- **Timeline:** voz entra em 0,5 s; vídeo = áudio + 1,5 s; selo em ~3,5 s; fecho "Fuçô? Link na bio." nos últimos 2,5 s. `#publi` e "Feito com IA" em todos os quadros (z-index 100, sem fade; teste quadro a quadro).
- **Tipos:** tokens de texto ×2 no quadro de 1080 px; margem 48 px e 320 px livres embaixo, como na MARCA.md.
