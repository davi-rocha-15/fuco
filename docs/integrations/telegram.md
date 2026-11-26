# Telegram Bot API

**Verificado em:** 2026-11-26 · **Versão:** Bot API 10.5 (changelog de 22/11/2026) · **Status:** ✅ confirmado

## Fontes
- https://core.telegram.org/bots/api
- https://core.telegram.org/bots/faq
- https://core.telegram.org/bots/features#botfather (só resumo)

## Arquivos
- Upload multipart: fotos até **10 MB**, outros arquivos (vídeo) até **50 MB**.
- Envio por URL: fotos até 5 MB, outros até 20 MB.
- `getFile` (download): até 20 MB.
- → O v2 (30 s, 1080×1920) precisa sair com **menos de 50 MB** para ir no pacote de aprovação. Se passar, mandar uma prévia comprimida.

## Pacote de aprovação
- `sendMediaGroup` (2 a 10 itens) **não aceita `reply_markup`**. **Os botões vão numa `sendMessage` separada**, logo depois do álbum.
- `InlineKeyboardButton.callback_data`: **1 a 64 bytes**. Usar algo como `ap:<packageId>:<version>` e guardar o resto no Core.
- Legenda de mídia: 0 a 1.024 caracteres. Texto de mensagem: 1 a 4.096.
- `answerCallbackQuery.text`: até 200 caracteres.
- **"Refazer (com comentário)":** responder com `ForceReply` (`input_field_placeholder` até 64 caracteres) e guardar no backend o estado "aguardando comentário do pacote X". No privado o bot recebe tudo; não existe "esperar a próxima mensagem" nativo.

## Webhook
- `setWebhook`: **HTTPS obrigatório**, portas **443, 80, 88 ou 8443**, certificado válido, sem redirect.
- `secret_token` (1 a 256 caracteres, `A-Za-z0-9_-`) volta no header `X-Telegram-Bot-Api-Secret-Token`.
- **Um webhook por bot.** Com webhook ativo, `getUpdates` não funciona. Updates não ficam guardados mais de 24 h.

## Limites de taxa
- Mesmo chat: ~1 mensagem/s. Grupo: 20/min. Bot inteiro: ~30/s.
- 429 traz `parameters.retry_after` (segundos).

## O que NÃO existe
- Teclado inline em `sendMediaGroup`.
- `callback_data` acima de 64 bytes.
- Upload acima de 50 MB sem um Local Bot API Server próprio.
- Webhook e `getUpdates` ao mesmo tempo.
