# Instagram Platform API — Reels e stories

> **P15 (2026-12-01): caminho em uso = Instagram API com login unificado** (Facebook Login for Business, token de usuário do sistema, `graph.facebook.com` + `rupload.facebook.com`, Graph API **v27.0** desde a P20; era v25.0). As seções abaixo da linha "Registro de 2026-11-26" são o levantamento antigo (login do Instagram) e ficam só como histórico.

## P15 — conferido na doc oficial em 2026-12-01

Fontes: `instagram-platform/content-publishing`, `content-publishing/resumable-uploads`, `instagram-graph-api/reference/ig-user/media`, `.../ig-user/content_publishing_limit`, `.../ig-container`, `.../ig-media`, `instagram-platform/overview`, `graph-api/guides/error-handling`, `graph-api/changelog` (todas em developers.facebook.com/docs).

- **Login unificado:** permissões `instagram_basic` + `instagram_content_publish`; token "Business Integration System User Access Token"; exige portfólio empresarial. Recomendado pela Meta para integrações novas.
- **Versão:** **v27.0** (lançada 2026-11-04; changelog oficial: "The latest Graph API version is: v27.0"), a mesma que a API devolve nas URLs de paginação. Subiu da v25.0 na P20, num lugar só (`config/instagram.json`, `graphVersion`). O changelog da v26/v27 não muda nada de publicação nem de insights do Instagram. Os testes de Reels e stories passaram de novo com a v27.0.
- **Upload resumível (sem URL pública):** "available only for apps that have implemented Facebook Login for Business". A tabela de hosts da página de publicação lista `rupload.facebook.com` para login unificado e login do Facebook (não para o login do Instagram).
  1. `POST https://graph.facebook.com/v25.0/{IG_USER_ID}/media` com `media_type=REELS`, `upload_type=resumable`, `caption`, `is_ai_generated` → `{"id", "uri": "https://rupload.facebook.com/ig-api-upload/v25.0/{CONTAINER_ID}"}`. Parâmetros de Reels aceitos no resumível: `audio_name, caption, collaborators, cover_url, is_ai_generated, location_id, thumb_offset, user_tags` ("Other parameters are not supported": por isso **não** mandamos `share_to_feed`).
  2. `POST {uri}` com headers `Authorization: OAuth <token>`, `offset: 0`, `file_size: <bytes>` e o MP4 no corpo → `{"success": true, "message": "Upload successful."}`.
  3. `GET /{CONTAINER_ID}?fields=status_code,status` → `IN_PROGRESS | FINISHED | ERROR | EXPIRED | PUBLISHED`. Recomendação da Meta: 1 consulta por minuto, por no máximo 5 minutos (`esperaIntervaloSeg: 60`, `esperaMaxTentativas: 5`).
  4. `POST /{IG_USER_ID}/media_publish` com `creation_id` → `{"id": MEDIA_ID}`. Link: `GET /{MEDIA_ID}?fields=permalink`.
- **Rótulo de IA:** `is_ai_generated` ("Set to `true` to self-disclose that the reel contains AI-generated content"). Mandamos sempre `true` (o vídeo tem narração TTS e roteiro de LLM); a legenda também leva "Feito com IA".
- **Limite:** `GET /{IG_USER_ID}/content_publishing_limit?fields=quota_usage,config&since=<unix>` → `{"data":[{"quota_usage", "config": {"quota_total": 50, "quota_duration": 86400}}]}`. A página de publicação ainda diz 100/24 h; a referência diz 50. O Core usa o menor entre `quota_total` e o teto compartilhado "instagram" de `config/agenda.json` (50, Reels + Stories). A doc **não diz** se stories contam: tratamos como se contassem. Máximo de 400 contêineres em 24 h.
  - **Número real (chamada em 2026-12-01, conta `fuco_01`, v25.0):** `{"quota_usage": 0, "config": {"quota_total": 100, "quota_duration": 86400}}`. A API devolve **100**, não 50; o Core continua travando em **50** (o menor, pela config). `since` de exatas 24 h volta `code 100` ("has to be within 1 days ago"): o Core manda 23h55.
- **Legenda:** até 2.200 caracteres, 30 hashtags, 20 @.
- **Vídeo de Reels:** MP4/MOV com moov no início, H.264 ou HEVC, 4:2:0, AAC ≤ 48 kHz, 23–60 fps, largura ≤ 1920, 9:16 recomendado, 3 s a 15 min, ≤ 300 MB.
- **Erros que pausam o canal:** token (`190`, `102`, HTTP 401), permissão (`3`, `10`, `200–299`, `24/2207006`), limite (`9/2207042`, `4`, `17`, `341`). O resto (ex.: `352/2207026` formato, `ERROR` no processamento, timeout) falha só o item.
- **Token:** vai só no header (`Authorization: Bearer` na Graph, `Authorization: OAuth` no rupload), nunca na URL, e é apagado de qualquer mensagem de erro.

## P15b — stories em vídeo (conferido na doc oficial em 2026-12-01)

Fontes: `instagram-graph-api/reference/ig-user/media` (seções "Video Story Containers", "Story Video Specifications", "Story Limitations" e a tabela de parâmetros), `instagram-platform/content-publishing` (Rate Limit, Story posts), `content-publishing/resumable-uploads`, `.../ig-user/media_publish`, `.../ig-user/content_publishing_limit` (developers.facebook.com/docs).

- **Por que vídeo:** story de imagem só por `image_url` (URL pública); o vídeo aceita `upload_type=resumable` ("`media_type` – Set to `REELS`, `STORIES`, or `VIDEO`", página de upload resumível). Nada de URL pública: o story vai pelo mesmo `rupload.facebook.com` dos Reels.
- **Contêiner:** `POST /{IG_USER_ID}/media` com `media_type=STORIES`, `upload_type=resumable` → `{id, uri}`; depois upload, `status_code` e `media_publish`, iguais aos Reels.
- **`caption`:** a doc não lista para story ("A caption for the image, video, or carousel"; os exemplos de story não têm). **Não mandamos.** A data do preço não vai em lugar nenhum (o vídeo não tem data, regra da marca).
- **`is_ai_generated`:** a linha do parâmetro diz só "self-disclosure of AI usage in the post. Not available for carousel children"; a página de upload resumível o lista só para Reels. **A doc não confirma para story → não mandamos** (`config/instagram.json`, `storiesAiGenerated: false`). O vídeo tem a etiqueta "Feito com IA" em todos os quadros. Testar 1 chamada com `true` fica como pendência (não foi feita para não arriscar o 1º story).
- **Especificação do vídeo de story:** MOV ou MP4, sem edit lists, `moov` no início; H.264 ou HEVC, progressivo, GOP fechado, 4:2:0; 23–60 fps; largura ≤ 1920; proporção entre 0,1:1 e 10:1 (9:16 recomendado); vídeo ≤ 25 Mbps; **3 a 60 s**; **≤ 100 MB**; áudio AAC ≤ 48 kHz, 1 ou 2 canais, 128 kbps. **A doc não diz que o áudio é obrigatório.** O render sai H.264 yuv420p 1080×1920 30 fps, 7 s, com trilha AAC 48 kHz 128 kbps **muda** (segue o formato sem pôr som); o teste do render-worker confere com `ffprobe` e o `moov` antes do `mdat`.
- **Limites do story:** expira em 24 h; **adesivos (link, enquete, localização) não são publicados** pela API.
- **Limite de publicação:** a página de publicação diz 100 posts/24 h; a referência e `content_publishing_limit` dizem 50 (a chamada real de 2026-12-01 devolveu `quota_total: 100`). **A doc não diz se story conta**: tratamos como se contasse. O story usa o **mesmo teto compartilhado** dos Reels (o menor entre a API e o "instagram" de `config/agenda.json`, 50) e o mesmo tratamento de erro: token, permissão ou limite → canal pausa e aviso no Telegram com Retomar.

---

## Registro de 2026-11-26 (histórico: login do Instagram)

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

## P20: insights (métricas por publicação e da conta) — 2026-12-01

Fontes oficiais lidas: `developers.facebook.com/docs/instagram-platform/reference/instagram-media/insights`, `.../documentation/instagram-platform/api-reference/instagram-user/insights`, `.../docs/graph-api/overview/rate-limiting`, `.../docs/graph-api/changelog` (v27.0) e o changelog da Instagram Platform. **Chamadas reais** (v27.0, login unificado, conta `fuco_01`, ~20 leituras, nenhuma escrita):

- **Permissão:** `instagram_manage_insights` já funciona no token do usuário do sistema (as leituras voltaram 200).
- **Reel** (`GET /{media-id}/insights`): aceitou `views, reach, likes, comments, saved, shares, total_interactions, ig_reels_avg_watch_time, ig_reels_video_view_total_time, reposts` numa chamada só. `total_views` também volta no login unificado (a doc diz "Facebook Login only"). Fica fora da config para não depender disso.
- **Período:** pedir `period=day` volta `lifetime` mesmo assim. Para mídia, é sempre `lifetime`.
- **Story com menos de 5 espectadores:** o erro `10` ("Not enough viewers for the media to show insights") vale para a **chamada inteira**, inclusive pedindo 1 métrica por vez. A doc fala por métrica. O Core grava todas como `null` (não é falha).
- **Conta por dia** (`GET /{ig-user-id}/insights?period=day&metric_type=total_value&since&until`): voltaram `reach, views, accounts_engaged, total_interactions, likes, comments, shares, saves, replies, profile_links_taps`. `follows_and_unfollows` **não volta** (a doc: só com 100+ seguidores). `profile_views`, `follower_count` e `impressions` ficam fora (obsoletos ou fora da tabela da doc).
- **Limite de taxa (doc):** "Calls within 24 hours = 4800 * Number of Impressions", por par app/usuário, numa janela móvel de 24 h. Cada resposta traz `X-Business-Use-Case-Usage` com `type: instagram`, `call_count`, `total_cputime`, `total_time` (%) e `estimated_time_to_regain_access` (min). O erro de limite do Instagram é o `80002`. Visto: `call_count: 1`.
- **Como o Core respeita:** no máximo `maxChamadasPorCiclo` (40) por ciclo de 30 min; para o ciclo quando o uso passa de `usoMaxPct` (75%); um erro de limite (`4`, `17`, `32`, `341`, `613`, `80002`) pausa a coleta pela espera do cabeçalho, no mínimo `esperaLimiteMin` (60 min). Tudo em `config/metricas.json`.
- **Quando coleta:** Reel 1 h, 24 h, 7 dias e 28 dias depois de publicar. Story a cada 2 h e a última em 23 h (a Meta só guarda 24 h). Story que passou de 24 h sem coletar vira `perdida`, sem chamada, com 1 alerta por dia. A conta: o dia anterior, depois das 03:00 (a doc avisa atraso de até 48 h).
- **Onde fica:** tabela `metrics` (uma linha por coleta: `kind`, `status`, `slot_h`, `values`) e `account_metrics` (uma por dia). Leitura: `GET /v1/metricas?periodo=hoje|semana`, `GET /v1/metricas/publicacoes?desde=AAAA-MM-DD`, `fuco metricas [hoje|semana]` e uma linha no resumo das 20h do Telegram.
