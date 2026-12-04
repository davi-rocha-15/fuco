# Fase 2 — verificação das APIs na doc oficial (Task D2)

**Verificado em:** 2026-12-01 · **Como:** leitura das páginas oficiais listadas em cada seção (nenhuma chamada real). O que a doc não diz está marcado **a confirmar**. Nenhum limite ou campo abaixo foi deduzido: quando duas páginas oficiais se contradizem, as duas versões estão registradas.

## 1. Instagram — insights de mídia (P20)

Fontes: `developers.facebook.com/docs/instagram-platform/reference/instagram-media/insights`, `.../instagram-graph-api/reference/ig-media/insights`, `.../instagram-platform/insights`, `.../docs/permissions`.

- **Endpoint:** `GET /{IG_MEDIA_ID}/insights?metric=...` em `graph.facebook.com`.
- **Permissões (login unificado, o da P15):** `instagram_basic` + `instagram_manage_insights`. No login do Facebook, também `pages_read_engagement` (e `ads_management`/`ads_read` se o papel na Página veio do Business Manager). Acesso **Standard** basta para contas que o próprio Davi possui e adicionou ao app.
- **Métricas de REELS:** `comments`, `likes`, `reach` (estimada), `saved`, `shares`, `total_interactions` (em desenvolvimento), `views` (em desenvolvimento), `ig_reels_avg_watch_time`, `ig_reels_video_view_total_time` (em desenvolvimento), `reels_skip_rate` (estimada, em desenvolvimento), `reposts`, `facebook_views`, `crossposted_views` (dá erro se o Reel não foi compartilhado no Facebook), `total_comments`, `total_likes`, `total_views` (estes três: "Facebook Login only"; no login unificado, **a confirmar**). `plays` não aparece na doc. `impressions` está obsoleta para mídias criadas depois de 2024-07-02.
- **Métricas de STORY:** `reach`, `views`, `replies` (0 para contas da Europa e do Japão), `navigation` (breakdown `story_navigation_action_type`: `TAP_FORWARD`, `TAP_BACK`, `TAP_EXIT`, `SWIPE_FORWARD`; o exemplo da doc vem em minúsculas), `follows`, `profile_visits`, `profile_activity` (breakdown `action_type`), `shares`, `total_interactions`, `link_clicks`, `reposts`, `facebook_views`, `total_views`.
- **Stories só por 24 h:** "Story media metrics are only available for 24 hours." A doc sugere o webhook `story_insights`, mas **não temos entrada pública**: a coleta é por polling antes de 24 h.
- **Poucos espectadores:** métrica de story com valor menor que 5 devolve erro `10` ("Not enough viewers for the media to show insights"). Isso não é falha: grava `null`.
- **Atraso:** "Data used to calculate metrics can be delayed up to 48 hours." Os dados ficam guardados por até 2 anos. Dado inexistente volta como lista vazia, não como 0.
- **Período:** a doc lista `day, week, days_28, month, lifetime, total_over_range`, mas a mesma página diz que, para mídia, o período é sempre `lifetime`. **A confirmar** com 1 chamada real.
- **Carrossel:** não há insights dos itens de dentro de um álbum; só do post.
- **Limite de taxa das chamadas de insights:** a doc não informa. **A confirmar.**
- **P20 (2026-12-01), confirmado com chamadas reais na v27.0:** período sempre `lifetime`; `total_views` existe no login unificado; o erro `10` de story vale para a chamada inteira; o limite de taxa está na página de rate limiting ("4800 * Number of Impressions" por 24 h, cabeçalho `X-Business-Use-Case-Usage`, erro `80002`). Detalhes em `instagram.md`, seção P20.

## 2. Instagram — busca de hashtag (P23)

Fontes: `.../instagram-graph-api/reference/ig-hashtag-search`, `.../instagram-api-with-facebook-login/hashtag-search`, `.../ig-hashtag/top-media`, `.../ig-hashtag/recent-media`.

- `GET /ig_hashtag_search?user_id=<IG_USER_ID>&q=<hashtag>` → id; depois `GET /{hashtag-id}/top_media` ou `/recent_media`.
- **Exige App Review** para a feature **Instagram Public Content Access** e a permissão `instagram_basic` ("you must undergo App Review and request approval for"). Funciona com login do Facebook e com o login unificado.
- **Limite: 30 hashtags únicas em 7 dias corridos** por conta. Buscar mídia de uma hashtag também conta como consulta.
- `top_media`: as mais populares, só públicas, sem anúncios, até 50 por página. A partir de **2027-02-16**: no máximo 200 resultados, e os Reels passam a entrar.
- `recent_media`: só mídia publicada **nas últimas 24 h**, até 50 por página, nem sempre em ordem.
- Campos: `caption, comments_count, like_count, media_type, media_url, permalink, timestamp, children`. **Não há contagem de posts por hashtag** nas páginas lidas. Stories não entram. Não dá para comentar na mídia encontrada.
- **Consequência:** sem App Review, o agente orgânico escolhe hashtags só pelos **nossos números** e pelo arquivo de tendências. A busca de hashtag fica atrás da flag `ig_hashtag_search`, que só é ligada depois da aprovação.

## 3. Instagram — carrossel, música e stories (P23, P25)

Fontes: `.../instagram-platform/content-publishing`, `.../ig-user/media`.

- **Carrossel:** até **20** itens (imagem ou vídeo; Reels não entram). Contêiner de cada item com `is_carousel_item=true`, depois contêiner `media_type=CAROUSEL` com `children` (até 20 ids) e `caption`. Conta como **1 post** no limite.
- **Imagem:** **só JPEG** (MPO e JPS não). **Precisa de URL pública** no momento da chamada ("We cURL media"). O upload resumível só existe para vídeo. Até **8 MB**, largura de 320 a 1440, sRGB, proporção de **4:5 a 1,91:1**. Todas as imagens são cortadas pela primeira (padrão 1:1).
- **Limite de posts:** a mesma página diz **50** num trecho e **100** noutro; a API da conta devolveu 100 (P15). Continua valendo o teto de 50 da config.
- **Música:** `audio_name` só **renomeia o áudio original** do Reel (uma vez só). "Music tagging is only available for original audio." Nenhuma forma de pôr som da biblioteca do Instagram pela API. → Trilha só livre de direitos, com licença registrada.
- **Stories pela API:** sem figurinhas ("Publishing stickers (i.e., link, poll, location) is not supported"). Vídeo de 3 a 60 s, até 100 MB.

## 4. YouTube Data API (P24)

> **Atualizado em 2026-12-03 (P24):** reverificado em `youtube.md`. A trava "privado" acabou (revision history, 2026-11-02); o upload custa 1 unidade num balde de 100/dia.

Fontes: `developers.google.com/youtube/v3/docs/videos/insert`, `.../determine_quota_cost`, `.../getting-started`, `.../guides/quota_and_compliance_audits`, `.../terms/developer-policies`, `support.google.com/youtube/answer/15424877`.

- **Escopo:** `https://www.googleapis.com/auth/youtube.upload`.
- **Cota:** a cota padrão é de **100 chamadas por dia de `videos.insert`** (num balde próprio, a 1 unidade cada) e **10.000 unidades por dia** para o resto. A cota zera à meia-noite do horário do Pacífico. A doc avisa que o padrão pode mudar.
- **Vídeo privado:** a doc atual diz o contrário do que estava no spec: "Videos uploaded from unverified API projects are not restricted to private viewing mode" e "you don't need an audit to upload public or unlisted videos within your default quota". A frase antiga sobre projetos criados depois de 28/07/2020 **não aparece mais**. **A confirmar por 1 upload real** antes de ligar o modo automático.
- **Auditoria:** só é exigida para pedir **mais cota** (formulário "YouTube API Services - Audit and Quota Extension Form"). Exige política de privacidade aceita pelo usuário e visível, e pedir só os escopos usados. Prazo: "as soon as possible", sem SLA. Se pedem vídeo de demonstração: **a confirmar** (não está nas páginas lidas).
- **Shorts:** vídeo vertical ou quadrado com até **3 minutos**, enviado a partir de 2024-10-15, é Short. A API não tem campo próprio para Shorts. O `#Shorts` no título não aparece na doc. Links clicáveis na descrição: **a confirmar**.

## 5. TikTok — Content Posting API e análise do app

Fontes: `developers.tiktok.com/doc/content-posting-api-get-started`, `.../content-posting-api-get-started-upload-content`, `.../app-review-guidelines`, `.../add-a-sandbox`, `.../content-sharing-guidelines` (atualizadas entre 26 e 30/11/2026).

- **Análise do app:** pelo menos 1 vídeo de demonstração do fluxo completo (até 5 vídeos de 50 MB). **App nunca aprovado precisa demonstrar no Sandbox.** O vídeo mostra o site ou app real, a interface, e cada produto e escopo pedido, com a explicação de cada um. Site oficial com **política de privacidade e termos visíveis**.
- ⚠️ **"Apps must not be for private or personal use"** e "Apps that are still in development or testing will not be approved." É um risco para um app usado só pela Fuçô. A descrição do app deve mostrar a Fuçô como serviço com site público (a vitrine, com `/privacidade` e `/termos`). **A confirmar** se é aprovado.
- **Sandbox:** até 5 sandboxes e 10 contas. Não dá acesso a post público. Se escopos não aprovados funcionam no Sandbox: **a confirmar**.
- **Rascunho (`video.upload`):** `POST https://open.tiktokapis.com/v2/post/publish/inbox/video/init/`. O usuário conclui pela notificação no app. A doc não informa limite diário de envios para a caixa de entrada: **a confirmar**.
- **Clientes não auditados:** o post direto sai só como `SELF_ONLY`, com no máximo 5 usuários em 24 h. A conta precisa estar privada na hora do post. O post direto tem um limite por criador ("typically around 15 posts per day").
- **Status:** `POST https://open.tiktokapis.com/v2/post/publish/status/fetch/` com `publish_id`. Intervalo de polling: não informado.
- **URL de vídeo por domínio verificado:** exige verificar o domínio ("Manage URL properties"). Upload do arquivo dispensa isso.

## 6. Meta Marketing API — tráfego pago (P26)

Fontes: `developers.facebook.com/docs/marketing-api/get-started`, `.../overview/authorization`.

- Para gerenciar só a própria conta de anúncios, o acesso **Standard** (agora "Limited Access") a `ads_read` e `ads_management` basta. "Limited Access: For development only. Not for production apps running for live advertisers." O "Full Access" exige 500 chamadas em 15 dias com menos de 15% de erro.
- Criar anúncio a partir de um post existente do Instagram (impulsionar): **a confirmar** (não está nas páginas lidas).
- **Decisão:** a integração com a API de anúncios fica **a confirmar**. A P26 só recomenda, e o Davi faz o anúncio no app.

## 7. last30days (P21)

Fonte: `SKILL.md` do plugin instalado (licença MIT).

- **Requer:** Python **3.12+** e `yt-dlp` (YouTube sem chave). Uma pesquisa de tendências usa o protocolo de descoberta em 3 comandos (`--discover --nominate-only` → `--judgments` → `--finalize`). Em sessão headless/cron, a skill planeja sozinha.
- **Sem chave:** Hacker News (Algolia), Polymarket, YouTube (yt-dlp) e Reddit pelo caminho gratuito.
- **Com chave (opcional):** `SCRAPECREATORS_API_KEY` para TikTok e Instagram (**10.000 chamadas grátis, depois pago por uso**). X precisa de `X_BEARER_TOKEN`/`XAI_API_KEY` ou de cookie do navegador. Brave, Perplexity, OpenRouter e Parallel são opcionais e pagos.
- **Primeira execução:** tem um assistente de configuração que pede consentimento (cookies do navegador, cadastro na ScrapeCreators). Roda **uma vez, de forma interativa**, com respostas "não" para cookies. Depois disso, o `SETUP_COMPLETE=true` fica em `~/.config/last30days/.env`.
- **Não cobre Shopee nem ML.**
- **Conferido na P21 (2026-12-02):**
  - **Sessão agendada:** o plano do Davi é o Pro, e os termos de consumidor (seção 3, item 7) só liberam acesso automatizado "via an Anthropic API Key or where we otherwise explicitly permit it". A doc do Claude Code não permite isso de forma explícita para a assinatura. Decisão do Davi: chave da API, com `claude -p --bare`, que nunca usa o login da assinatura.
  - **Fontes:** só HN e Polymarket (grátis, sem chave), mais a busca na web do Claude, cobrada na mesma chave.
  - **Fora:** YouTube (o `robots.txt` bloqueia `/results` e `/youtubei/`), Reddit (os termos não abriram para leitura automática, então fica fora até ser conferido) e ScrapeCreators (exige chave). Detalhes em `docs/tendencias/README.md`.

## 8. lemo-opuscar (P27)

Fonte: `LICENSE` do repo (commit `8ca0dd8`, 2026-11-23), cópia local em `~/lemo-opuscar`.

- Os filmes feitos com a biblioteca são do usuário, inclusive os comerciais. Código MIT. Docs (`*.md`, inclusive o `SKILL.md`) em **CC BY-NC 4.0**, com permissão extra para "you and the people working with you on a film" seguirem e adaptarem os docs nos próprios filmes.
- ⚠️ A cláusula de licença comercial cobre "putting them [os docs], whole, in part or adapted, into a product or service run for commercial advantage". Injetar a skill num agente automático da Fuçô pode cair aí. **A confirmar** por e-mail com a LemoLab (o contato está no `LICENSE`) antes de ativar.

## 9. Vídeo realista com IA — provedores e preço (P27)

Preços de tabela nas páginas oficiais, lidos em 2026-12-01, em USD. A resolução só aparece onde a página informa. **Antes de ativar, refazer a leitura** (os preços mudam).

| Provedor | Modelo (imagem → vídeo) | Preço | Fonte |
|---|---|---|---|
| fal | Wan 3.0 I2V | US$ 0,05/s | fal.ai/pricing |
| fal | MiniMax H3 Max Turbo I2V | US$ 0,025/s | fal.ai/pricing |
| fal | MiniMax H3 Max I2V | US$ 0,05/s | fal.ai/pricing |
| fal | Kling v2.5 Turbo Pro / v2.6 Pro I2V | US$ 0,07/s | fal.ai/pricing |
| fal | Kling v3 Pro I2V | US$ 0,14/s | fal.ai/pricing |
| fal | Veo 3.1 Fast I2V | US$ 0,15/s | fal.ai/pricing |
| Runway | `gen4_turbo` | 5 créditos/s (US$ 0,05/s a US$ 0,01 o crédito) | docs.dev.runwayml.com/guides/pricing |
| Runway | `hailuo3` 768p | 10 créditos/s + 2 por imagem de referência | idem |
| Runway | `wan3` 480p/720p/1080p | 5/10/20 créditos/s | idem |
| Replicate | `wavespeedai/wan-2.1-i2v-480p` | US$ 0,09/s | replicate.com/pricing |

- Kling direto (kling.ai/dev/pricing) e Veo na API do Gemini: **preço não encontrado** na página oficial.
- O Seedance na fal é cobrado por token, não por segundo: **a confirmar** quanto sai por clipe.
- **Estimativa para um clipe de 5 s**, sem contar imagens e narração: de US$ 0,13 (MiniMax Turbo) a US$ 0,75 (Veo 3.1 Fast).
