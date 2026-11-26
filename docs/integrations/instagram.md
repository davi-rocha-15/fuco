# Instagram Platform API — Reels

**Verificado em:** 2026-11-26 · **Versão da Graph API nos exemplos:** v27.0 · **Status:** ✅ fluxo confirmado; ⚠️ especificações de vídeo e limite de legenda **não confirmados**

## Fontes
- https://developers.facebook.com/docs/instagram-platform/content-publishing (e `/documentation/...`)
- https://developers.facebook.com/docs/instagram-platform/content-publishing/resumable-uploads
- https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login
- https://developers.facebook.com/docs/instagram-platform/reference/instagram-media
- https://developers.facebook.com/docs/instagram-platform/overview
- https://developers.facebook.com/docs/instagram-platform/comment-moderation
- https://developers.facebook.com/docs/instagram-platform/private-replies
- https://developers.facebook.com/docs/instagram-platform/reference/access_token
- https://developers.facebook.com/docs/instagram-platform/reference/refresh_access_token
- **Falharam** (404 ou página vazia): `reference/ig-user/media` e `reference/ig-user/content_publishing_limit`, nos caminhos `/docs/` e `/documentation/`.

## Escolha: "Instagram API com login do Instagram"
- Host `graph.instagram.com`. Escopos: `instagram_business_basic` + `instagram_business_content_publish` (+ `instagram_business_manage_comments` e `instagram_business_manage_messages` para o Atendente, Fase 3).
- **Não precisa de Página do Facebook.** Conta Instagram **profissional** (business ou creator).
- Acesso **Standard** basta para contas que o próprio Davi possui e adicionou ao app (sem App Review). Advanced = contas de terceiros, com App Review.

## Fluxo de Reels
1. **Criar o container**
   ```
   POST https://graph.instagram.com/v27.0/{IG_ID}/media
     media_type=REELS
     video_url=<URL PÚBLICA do .mp4>
     caption=<texto>
     is_ai_generated=true        # só quando houver conteúdo de IA
   → {"id": "<CONTAINER_ID>"}
   ```
   - ⚠️ **`video_url` precisa ser uma URL pública** que a Meta baixa ("cURL") no momento.
   - ⚠️ O upload resumable (`rupload.facebook.com`) **só existe com login do Facebook**, não com login do Instagram.
2. **Esperar o processamento:** `GET /{CONTAINER_ID}?fields=status_code` → `IN_PROGRESS | FINISHED | ERROR | EXPIRED | PUBLISHED`. A Meta recomenda consultar 1 vez por minuto, por até 5 min.
3. **Publicar:** `POST /{IG_ID}/media_publish creation_id=<CONTAINER_ID>` → `{"id": "<MEDIA_ID>"}`.
4. Ao ler a mídia, `media_type` volta `VIDEO`; para saber se é Reel, use `media_product_type`.

## Rótulo de IA
- ✅ **Existe:** parâmetro `is_ai_generated=true` no `POST /{IG_ID}/media`. Também é campo de leitura em IG Media. Em carrossel, só no container pai.

## Limites
- Publicação: **100 posts pela API em 24 h móveis** (seção "Rate Limit"). A mesma página diz **50** na seção de carrossel. **Adotar 50 como teto seguro** até confirmar.
- `GET /{IG_ID}/content_publishing_limit` existe. Os parâmetros (`fields=config,quota_usage`) **não foram confirmados**.
- Especificações de vídeo (codec, fps, duração, tamanho) e limite de legenda/hashtags: **não confirmados** (página de referência inacessível). Até confirmar, usar o padrão conservador: MP4 H.264 + AAC, 1080×1920, 30 fps, ≤ 90 s, legenda ≤ 2.200 caracteres, ≤ 30 hashtags. **Isso é suposição e precisa ser validado na P15 com 1 Reel real.**

## Tokens
- Código de autorização: 1 h. Token curto: 1 h.
- Troca por token longo: `GET https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=...&access_token=...` (60 dias).
- Renovar: `GET https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=...`. O token precisa ter ≥ 24 h e não ter expirado. Ele volta a valer 60 dias. → **job de renovação semanal no n8n.**

## Comentários e privado (Fase 3, Atendente)
- Listar: `GET /{MEDIA_ID}/comments`. Responder: `POST /{COMMENT_ID}/replies message=...`.
- Private reply: `POST /{IG_ID}/messages` com `recipient: {"comment_id": "..."}`. **Janela de 7 dias** depois do comentário, **1 mensagem por comentarista**. Follow-up só se a pessoa responder (até 24 h depois).
- Limite: 750 chamadas/h por conta para private replies. Webhook `comments` recomendado.

## O que NÃO existe
- Upload resumable com login do Instagram.
- Shopping tags e filtros na publicação.
- Rótulo de IA além de `is_ai_generated`.
- Mais de uma private reply por comentário sem resposta da pessoa.
