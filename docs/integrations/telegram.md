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


## Como a P11 usa isto (implementado no Core, sem n8n)
**Verificado em:** 2026-11-27 contra https://core.telegram.org/bots/api (Bot API 10.5): `getUpdates` (offset, timeout, allowed_updates; não funciona com webhook), `deleteWebhook`, `sendVideo` (até 50 MB, multipart), `sendMessage`, `editMessageText`, `answerCallbackQuery` (texto até 200 caracteres).

- **Divergência do plano:** a P11 previa dois workflows do n8n. O Core faz tudo (`apps/core/src/approval/`): o mesmo processo abre o pacote, envia e lê o `getUpdates`. Menos uma peça no caminho e testável sem n8n. O `/receita` e os alertas (outras tasks) vão reaproveitar `createTelegramClient`.
- **Sem entrada pública:** só chamadas de saída para `api.telegram.org`. Ao subir, o bot chama `deleteWebhook` (sem webhook, `getUpdates` funciona). Nenhuma porta nova.
- **Formato:** `sendVideo` (prévia 720p, legenda curta) e, logo depois, `sendMessage` com o resumo e os 3 botões (preço, hora do recheck, link validado, resultado do Revisor, legendas, validade). `callback_data = ap:<idDoPacote>:<a|r|g>` (41 bytes, limite 64).
- **Segurança:** só `TELEGRAM_ADMIN_ID` (um ou mais chat_id) age; usuário e chat precisam estar na lista. Outros são ignorados sem resposta e registrados (`telegram.ignored`, com os ids). `TELEGRAM_BOT_TOKEN` e `TELEGRAM_ADMIN_ID` só no `.env` do servidor; o token é removido de qualquer mensagem de erro.
- **Estados:** `pending → approved | rejected | expired | regenerate` ("Pedir outro"). A troca é um `UPDATE ... WHERE status = 'pending'`: clique duplo, cliques simultâneos e reentrega do Telegram não duplicam. Versão velha: "pacote desatualizado".
- **Regras duras:** aprovar roda o Revisor de novo (inclui o recheck de preço ≤ 60 min, `price_stale`) e compara os preços com os de quando o pacote abriu; se mudaram, responde "preço mudou, reaprove" e o pacote segue pendente (o vídeo com preço velho continua barrado pelo Revisor até um re-render e um pacote novo). Quem refaz o recheck é o agente (`PATCH /v1/listings/:id/price`); o bot não consulta a Shopee.
- **Prazo:** `APPROVAL_TTL_HOURS` (padrão **24 h**; o plano não fixa o valor, escolha do Claude). Passou do prazo sem resposta, vira `expired` e a mensagem é atualizada.
- **Queda do Telegram:** o pacote fica no banco. Envio com até 4 tentativas por chamada (rede, 5xx, 429 com `retry_after`) e, no nível do pacote, até 5 rodadas com espera crescente (`send_attempts`, `next_send_at`). Passou disso, `send_error` e o pacote continua `pending`, sem apagar nada. Vídeo já enviado não é reenviado se só a mensagem dos botões falhar.
- **Prévia ≥ 50 MB:** bloqueia o envio antes de qualquer chamada (`send_error = preview_too_large`).
- **Fora do escopo desta task:** criar os itens de agenda ao aprovar (P13), aprovação por peça (`itemDecisions`) e pelo Painel (P17; a rota `POST /v1/packages/:id/decision` já existe para ele).
