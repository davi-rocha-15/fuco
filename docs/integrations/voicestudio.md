# VoiceStudio (TTS local)

**Verificado em:** 2026-11-26 · **Repo:** https://github.com/debpalash/VoiceStudio (antigo OmniVoice-Studio) · **Licença do app:** AGPL-3.0 · **Status:** ⚠️ **bloqueio de licença do modelo padrão**

## Fontes
- https://raw.githubusercontent.com/debpalash/VoiceStudio/main/README.md
- https://raw.githubusercontent.com/debpalash/VoiceStudio/main/docs/install/docker.md
- https://raw.githubusercontent.com/debpalash/VoiceStudio/main/docs/api-auth.md
- https://raw.githubusercontent.com/debpalash/VoiceStudio/main/docs/speech-platform.md
- https://raw.githubusercontent.com/debpalash/VoiceStudio/main/docs/engines/README.md
- https://raw.githubusercontent.com/debpalash/VoiceStudio/main/docs/languages.md
- https://raw.githubusercontent.com/debpalash/VoiceStudio/main/docs/mcp.md

Não lidas: `docs/performance.md`, `docs/engines/disk-usage.md`, `docs/engines/omnivoice.md`, `deploy/docker-compose.yml`.

## ⚠️ Licença
- App: **AGPL-3.0**. Uso comercial permitido nos termos da AGPL. Rodar sem modificar, como serviço interno, não cria obrigação de publicar o código do Fuçô.
- **Pesos do modelo padrão (OmniVoice): "non-commercial (CC-BY-NC)"** (README). **A Fuçô é uso comercial (comissão de afiliado), então o modelo padrão não serve.**
- Precisamos de uma engine com **licença comercial e PT-BR**. A doc não traz a licença por engine. Candidatas que rodam em CPU (a conferir na P01): KittenTTS, Supertonic-3, PocketTTS, Sherpa-ONNX, VoxCPM2. Evitar audio.cpp/Breeze (pesos não comerciais).

## Rodar no servidor sem GPU
- Imagem: `ghcr.io/debpalash/voicestudio:<versão>` (ex.: `:0.5.6`; também `:stable`). A imagem de CPU é `linux/amd64` (serve no Athlon).
  ```
  docker run -d -p 127.0.0.1:3900:3900 -e OMNIVOICE_API_KEY=... ghcr.io/debpalash/voicestudio:0.5.6
  ```
- Compose oficial em `deploy/docker-compose.yml`, com profile `cpu`.
- Modelos (~2,4 GB) baixados na 1ª execução, em `/app/omnivoice_data/huggingface` → **volume persistente**.
- RAM mínima: não publicada.

## API local
- Porta `3900` (`OMNIVOICE_PORT`). `GET /health`.
- TTS compatível com OpenAI:
  ```
  POST /v1/audio/speech
  Authorization: Bearer <OMNIVOICE_API_KEY>
  {"model": "...", "voice": "...", "input": "texto", "response_format": "wav"}
  ```
  - O schema completo (valores aceitos de `model`/`voice`, se aceita `mp3`) **não está documentado**. Descobrir com `GET /v1/audio/voices` e `GET /.well-known/voicestudio-speech`.
- WebSocket de streaming: `/ws/tts`.
- **Auth entre containers:** o Core não é loopback, então **precisa** de `OMNIVOICE_API_KEY` + `Authorization: Bearer`. Sem chave, nome de host como `voicestudio` é recusado, a menos que esteja em `OMNIVOICE_ALLOWED_HOSTS`. `OMNIVOICE_TRUSTED_NETWORKS` (CIDR) isenta PIN/chave, mas não dá admin.
- Saída: WAV (padrão). Ogg/Opus pelo MCP.

## PT-BR
- `languages.md`: "Portuguese"/`pt` = **português do Brasil**, no catálogo do OmniVoice (o modelo não comercial).
- Não há lista de quais **outras** engines têm PT-BR. **A P01 tem de testar engine por engine.**

## MCP
- `http://localhost:3900/mcp/` (Streamable HTTP). Tools: `generate_speech`, `list_voices`, `list_languages`, `check_health`, entre outras.

## O que NÃO existe
- Requisito de RAM publicado.
- Schema formal do `/v1/audio/speech`.
- Imagem CPU para ARM64 (não roda no Pi, o que já estava previsto).
- Matriz de licença e idioma por engine.
