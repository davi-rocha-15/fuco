# YouTube Data API v3: Shorts (P24)

Verificado em **2026-12-03**, só em páginas oficiais do Google. ✅ confirmado · ⚠️ com ressalva · ❓ a confirmar.

## Fontes

- `developers.google.com/youtube/v3/docs/videos/insert` (escopos, cota do upload, campos obrigatórios)
- `developers.google.com/youtube/v3/docs/videos` (recurso `video`: `status.*`, limites de título e descrição)
- `developers.google.com/youtube/v3/determine_quota_cost` e `.../getting-started` (cota)
- `developers.google.com/youtube/v3/guides/using_resumable_upload_protocol` (upload resumível)
- `developers.google.com/youtube/v3/guides/uploading_a_video` (escopo de upload)
- `developers.google.com/youtube/v3/docs/errors` e `.../docs/core_errors` (erros)
- `developers.google.com/youtube/v3/revision_history` (2024-10-30: conteúdo sintético; 2026-11-02: fim da trava "privado")
- `developers.google.com/identity/protocols/oauth2` ("Refresh token expiration")
- `developers.google.com/identity/protocols/oauth2/native-app` (cliente "Desktop app", loopback, PKCE, OOB)
- `developers.google.com/identity/protocols/oauth2/limited-input-device` ("Allowed scopes")
- `support.google.com/cloud/answer/15549945` (Audience: status de publicação, usuários de teste, tipo Personal)
- `support.google.com/cloud/answer/7454865` (apps não verificados) e `.../answer/10311615` (branding e verificação)
- `support.google.com/youtube/answer/15424877` (Shorts de até 3 minutos)

## O que a doc diz

| Ponto | Resposta | Status |
|---|---|---|
| Escopo do upload | `videos.insert` aceita `youtube`, `youtubepartner`, `youtube.force-ssl` ou `youtube.upload`. O guia de upload diz que `youtube.upload` "grants upload access ... without granting other types of account access". **Usamos só `youtube.upload`.** | ✅ |
| Cota | `videos.insert` tem balde próprio: **100 por dia** (e 100 por minuto) por projeto, **1 unidade por chamada**. O resto da API: 10.000 unidades/dia. Zera à **meia-noite do Pacífico**. "Default quota, which is subject to change." 2 Shorts/dia cabem com folga. | ✅ |
| Vídeo preso em privado | Revision history, **2026-11-02**: "Videos uploaded through the videos.insert method from unverified API projects are no longer restricted to private viewing mode" (reverte a regra de 2020-07-28). | ✅ (o 1º Short confirma) |
| Conteúdo alterado/sintético (IA) | `status.containsSyntheticMedia` (boolean), gravável em `videos.insert`/`videos.update`: "allows the channel owner to disclose that a video contains realistic Altered or Synthetic (A/S) content". Não volta no `videos.list`. **Mandamos `true`.** | ✅ |
| Promoção paga | `paidProductPlacementDetails` é parte gravável. Mandamos `hasPaidProductPlacement: true` (é publi de afiliado). Desligável em `config/youtube.json`. | ⚠️ efeito na tela a conferir no 1º Short |
| Infantil | `status.selfDeclaredMadeForKids` gravável no insert. Mandamos `false`. | ✅ |
| Título / descrição | Título até **100** caracteres; descrição até **5.000**; os dois sem `<` e `>`. Nada é obrigatório no corpo (`privacyStatus` padrão = `public`). | ✅ |
| Upload resumível | `POST https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=...` com `X-Upload-Content-Length` e `X-Upload-Content-Type` → `200` com `Location`; `PUT` do MP4 no `Location` → `201` com o recurso `video`. | ✅ |
| Erros | `401 authError`/`expired`/`required` (token); `403 quotaExceeded`, `dailyLimitExceeded`, `rateLimitExceeded`, `429` (cota); `401 youtubeSignupRequired`, `403 forbidden`/`insufficientPermissions` (permissão). `400 uploadLimitExceeded` (limite de upload do canal) veio de um trecho resumido da página de erros. | ✅ / ⚠️ `uploadLimitExceeded` |
| Short | Vertical ou quadrado com até **3 min** (desde 2024-10-15) é Short. A API não tem campo de Short. A doc não fala de `#shorts`; pusemos na descrição só como hashtag. Nosso teto: **60 s** (decisão do Davi). | ✅ / ❓ efeito do `#shorts` |

## OAuth: Testing, verificação e 7 dias

- **Testing expira em 7 dias** ✅: "A Google Cloud Platform project with an OAuth consent screen configured for an external user type and a publishing status of 'Testing' is issued a refresh token expiring in 7 days", a não ser que os escopos sejam só nome, e-mail e perfil. `youtube.upload` não é: **em Testing o token morre em 7 dias**.
- **Como não expirar** ✅: tirar de Testing.
  - **Opção A, tipo de usuário "Personal"** (se o Console oferecer): só a conta Google que criou o projeto autoriza; "do not display the unverified app screen" e "not subject to the OAuth user cap or 7-day test user token expiration". **A escolha é definitiva** (não vira External/Internal depois). Serve se o projeto for criado na mesma conta Google que gerencia o canal da Fuçô.
  - **Opção B, External + "Publicar app" (In production)**: o token deixa de expirar em 7 dias. Sem verificação, aparece a tela "O Google não verificou este app" (dá para seguir em "Avançado"), com teto de **100 usuários novos** na vida do projeto. Para a Fuçô (1 conta) basta. "If your app is experimental or a test build, you don't need to go through verification unless you decide to launch it to the public."
  - ❓ Se o `youtube.upload` aparece como **sensível** no Console: a página de escopos lida não marca. Confira o selo ao adicionar o escopo; ele só muda a tela de aviso, não o fluxo.
- **Outras formas de perder o token** ✅: acesso revogado; **6 meses sem uso** (2 Shorts/dia usam todo dia); limite de 100 refresh tokens por conta por cliente (rodar o script de novo gera outro e o mais velho cai); troca de senha só afeta escopos do Gmail.
- **Tipo de cliente** ✅: **"App para computador" (Desktop app)** com redirect loopback `http://127.0.0.1:<porta>` e PKCE. O copia-e-cola (OOB) "is no longer supported". O fluxo de TV/entrada limitada **não aceita `youtube.upload`** (só `youtube` e `youtube.readonly`). No Desktop app, o client secret "is obviously not treated as a secret", mas fica no `.env` mesmo assim.
- O loopback dispensa túnel público: o script escuta em `127.0.0.1` no servidor; com o navegador em outra máquina, `ssh -L` leva o retorno até ele.

## Como a Fuçô usa

- Canal `youtube_shorts` da agenda: 2 por dia (`config/agenda.json`: 13:00 e 20:00), FIFO com os mesmos produtos aprovados.
- Vídeo: o mesmo MP4 v2 dos Reels (vertical), até 60 s (`config/youtube.json`).
- Título: nome curto + preço (até 100). Descrição: nome, preço (DE só se real), "Conferido hoje às HH:MM. Preço pode mudar." (hora do recheck ≤ 60 min), `Veja na vitrine: <VITRINE_URL>/p/<slug>`, "Feito com IA", "#publi #shorts".
- Cota: o Core conta os uploads reais em 24 h e para em `cotaUploadsDia` (100). Erro de token, cota ou permissão pausa o canal e avisa no Telegram com o botão Retomar.
- Trava do canal: o escopo `youtube.upload` não lê o canal antes de subir. A resposta do upload diz o canal (`snippet.channelId`); com `YOUTUBE_CHANNEL_ID` no `.env`, um canal diferente pausa tudo.
- 1º Short: `POST /v1/channels/youtube_shorts/previa {productId}` manda a prévia ao Telegram. Só o botão publica e liga o canal.

## Passo a passo (Davi)

1. **Projeto**: console.cloud.google.com → seletor de projeto → **Novo projeto** "fuco-youtube". Use a conta Google que gerencia o canal da Fuçô. Não vincule faturamento.
2. **API**: APIs e serviços → Biblioteca → **YouTube Data API v3** → Ativar.
3. **Tela de consentimento** (Google Auth Platform → Branding / Público-alvo): nome "Fuçô", e-mail de suporte, página inicial e privacidade da vitrine (`/privacidade`).
   - Tipo de usuário: **Personal**, se aparecer (opção A). Senão **External** e, no fim, **Publicar app** (opção B). Não deixe em Testing: o token morreria em 7 dias.
   - Acesso a dados → Adicionar escopo → `https://www.googleapis.com/auth/youtube.upload` (só ele).
4. **Credencial**: Clientes → Criar cliente → tipo **App para computador** → nome "fuco-servidor". Copie o ID e a chave secreta para o `.env` do servidor como `YOUTUBE_CLIENT_ID` e `YOUTUBE_CLIENT_SECRET` (direto no arquivo, não no chat).
5. **Vitrine**: ponha `VITRINE_URL=https://fuco-vitrine.<subdominio>.workers.dev` no `.env`.
6. **Autorização única**, no servidor: `node scripts/youtube-auth.mjs --port 8765`. Navegador em outra máquina: antes, nela, `ssh -N -L 8765:127.0.0.1:8765 davi@<servidor>`. Abra a URL, entre com a conta, **escolha o canal da Fuçô**, aceite (na opção B: "Avançado" → "Acessar Fuçô"). O script grava `YOUTUBE_REFRESH_TOKEN` no `.env` sem imprimir.
7. Recrie o core: `docker compose -f infra/compose/docker-compose.yml up -d core`.
8. **1º Short**: peça a prévia (`POST /v1/channels/youtube_shorts/previa`). Confira vídeo, título e descrição no Telegram e toque em **Publicar o 1º Short**. O aviso traz o link e o id do canal: ponha `YOUTUBE_CHANNEL_ID=UC...` no `.env` e recrie o core.
