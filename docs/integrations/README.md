# Integrações: verificação (Task P00)

Cada arquivo traz as URLs consultadas, os endpoints, a autenticação, os limites e "o que NÃO existe". **Regra:** nenhuma task usa um endpoint que não esteja num destes arquivos. Se faltar algo, pare e pergunte.

Legenda: ✅ confirmado · ⚠️ confirmado com ressalva ou lacuna · ❌ não verificado / bloqueia · ⛔ não usado (substituído por decisão do Davi)

| Serviço | Verificado em | Status | Divergências do spec / plano | Decisão do Davi (2026-11-26) |
|---|---|---|---|---|
| [shopee-affiliate](shopee-affiliate.md) | 2026-11-26 (P05b) | ⚠️ | **Lido na API real** (introspecção + chamadas; schema em `shopee-schema.graphql`). `productOfferV2` com `keyword` dá `10000` e `sortType` não ordena. Sem preço cheio e só 1 imagem na oferta; o **feed de itens** tem descrição, preço cheio e até 2 imagens, mas sem busca por id. Link: `s.shopee.com.br/<código>` (o `offerLink` já vem pronto). `conversionReport` vazio: campo da comissão confirmada não verificado. Erros com HTTP 200; rate limit não verificado | Chaves no `.env` do servidor (`SHOPEE_APP_ID`, `SHOPEE_SECRET`). Sem galeria → v2 com as imagens da API (1 a 2). **Raspar a página é proibido**. **P05b feita.** Busca da P06: **por categoria (`productCatId`) e ordenação local** por vendas ou comissão, sem `keyword`. **P06 feita:** `Int64` vai como string (número dá `10010 wrong type`); ids do `shopeeOfferV2` valem como `productCatId` (testado com `100001`). **P07 feita:** 1 imagem por produto (v2 com 1 imagem fica para a P09); download só de `cf.shopee.com.br` (`config/media.json`) |
| [paperclip](paperclip.md) | 2026-11-26 | ⚠️ | Orçamento em **USD**, não em BRL nem em tokens. Uso sem preço **bloqueia** trabalho, e não está confirmado que o `gemini_local` reporta custo. Engine padrão é ACP. `cwd` deprecated. Claim da instância é manual. Sem `setup.sh` oficial (via API, ok). Telemetria ligada por padrão | O orçamento do Paperclip **não é a trava de gasto** (a trava é a chave do Gemini sem faturamento). Valor simbólico em USD por agente. A P12 testa se o custo desconhecido pausa os agentes |
| [gemini](gemini.md) | 2026-11-26 | ⚠️ | Pré-pago mínimo **US$ 5** (spec: US$ 10). **Nenhum modelo topo no plano gratuito**. Gemini CLI com chave grátis: **250 req/dia, só Flash** segundo a doc; **medido na P01: 20 req/dia por modelo Flash, e 503 consome cota**. Login Google grátis do CLI foi para o Antigravity CLI (18/06/2026). Dados do plano grátis são usados pelo Google | Modo zero **só com Flash**; o modelo melhor só pela escada de desbloqueio. O controlador conta requisições além de reais. **Pós-P01:** `LLM_DAILY_REQUESTS=20` por modelo, bloqueio em 18, contagem por modelo; a P12 mede 1 ciclo e, acima de 70%, lista alternativas para o Davi escolher. Chave num projeto **sem faturamento vinculado**. Aviso de uso dos dados no spec |
| [instagram](instagram.md) | 2026-11-26 | ⚠️ | `is_ai_generated` existe ✅. **Login do Instagram exige `video_url` público** (sem upload resumable). Limite: 100 ou 50 posts/24 h (a doc se contradiz). Especificações de vídeo e de legenda **não confirmadas**. Private reply (Fase 3): janela de 7 dias e 1 mensagem por comentarista | A P15 começa confirmando se o **login do Facebook** (Página grátis) permite upload direto. Se não, URL temporária só durante a publicação, apagada depois. **50 posts/dia**. Usar `is_ai_generated`. Comentários e mensagens por polling. **P15b (2026-12-01):** story em vídeo por `media_type=STORIES` + `upload_type=resumable` ✅ (sem URL pública); `caption` e `is_ai_generated` não citados para story → não mandamos; áudio não exigido; vídeo de story 3–60 s, ≤ 100 MB, AAC ≤ 48 kHz/128 kbps |
| [evolution](evolution.md) | 2026-11-26 | ⚠️ | Doc e repo mudaram de lugar. `sendMedia` é **multipart** na spec. Payload de `CONNECTION_UPDATE` não documentado. **2.4.0+ exige ativação de licença com coleta de telefone/e-mail**. **Licença exige aviso visível "usa Evolution API"** no sistema | **Presa na 2.3.8**, com o aviso no rodapé do Painel (P17). Risco novo: se o WhatsApp mudar o protocolo, atualizar para a 2.4 com licença |
| [voicestudio](voicestudio.md) | 2026-11-26 | ⛔ | **Pesos do modelo padrão (OmniVoice) são CC-BY-NC, não comerciais**, e o PT-BR confirmado é desse modelo | **Substituído pelo Kokoro-82M** (Apache-2.0; vozes `pf_dora`, `pm_alex`, `pm_santa`) como primeira opção. A P01 compara com mais 1 engine comercial PT-BR, escolhe e cria `tts.md`. espeak-ng é GPLv3: uso interno, sem distribuição |
| [telegram](telegram.md) | 2026-11-26 | ✅ | `sendMediaGroup` não aceita botões. Vídeo ≤ 50 MB. `callback_data` ≤ 64 bytes. Webhook só em 443/80/88/8443 | Botões numa **mensagem separada** do álbum. Prévia do vídeo em **720p, < 50 MB**. Entrada por **long polling** (`getUpdates`), num único workflow do n8n, sem webhook |
| [cloudflare](cloudflare.md) | 2026-11-27 | ✅ | Workers + Static Assets + D1 da vitrine (P16): `run_worker_first`, `_headers`, limites, deploy em workers.dev e permissões mínimas do token (Workers Scripts: Edit, D1: Edit). Deploy real ainda não feito | Substitui o que o cloudflare-pages dizia sobre Pages |
| [cloudflare-pages](cloudflare-pages.md) | 2026-11-26 | ⚠️ | Pages não está depreciado, mas a Cloudflare **recomenda Workers** para projetos novos. Cotas grátis cabem (100k req/dia, 100k escritas D1/dia). Endpoint REST de query do D1 e permissão do token **não confirmados** | Vitrine no **Cloudflare Workers com arquivos estáticos + D1**, no lugar do Pages. A P16 completa a doc de Workers antes de codar. Cliques **puxados** do D1 pelo servidor |
| [tailscale](tailscale.md) | 2026-11-26 | ⛔ | **Plano Personal "only suitable for non-commercial use"**, e a Fuçô é comercial. Funnel só nas portas 443/8443/10000 e só para `127.0.0.1` | **Removido.** Nenhuma entrada pública: polling para Telegram e Instagram, cliques puxados do D1, OAuth uma vez por cloudflared quick tunnel encerrado logo depois. Painel só na LAN. Fora de casa: Telegram + app do Claude. SSH pelo roteador opcional (só chave + fail2ban) |
| [remotion](remotion.md) | 2026-11-26 | ✅ | Resolve o **[a confirmar]** do spec: o MEI de 1 pessoa cabe na licença grátis, **com automação**. Precisa de fontes instaladas no container (senão o texto some sem erro) | **Confirmado** e marcado no spec e no planejamento |
| [tts](tts.md) | 2026-11-26 | ✅ | Criado na P01. Kokoro-82M (Apache-2.0 no código e nos pesos) é o principal; Piper `cadu` (GPLv3 no código, voz CC0) é a reserva. Nota subjetiva **não verificada** | Principal Kokoro `pf_dora`, reserva Piper `cadu`. **Escolha final pendente da audição do Davi** |
| [youtube](youtube.md) | 2026-12-03 (P24) | ✅ | `youtube.upload`; cota de **100 `videos.insert`/dia** (1 unidade cada), zera à meia-noite do Pacífico; trava "privado" de projeto não verificado **acabou em 2026-11-02**; `status.containsSyntheticMedia` para IA; app em Testing = refresh token de **7 dias** | Cliente "App para computador" (loopback + PKCE) e app **Personal** ou **External publicado**; refresh token só no `.env`; 1º Short pelo Telegram |
| [n8n](n8n.md) | 2026-11-26 | ⚠️ | `WEBHOOK_URL` deprecated → `N8N_WEBHOOK_URL`. Telegram Trigger só por webhook e **1 por bot**. Postgres 16 é só compatibilidade (o recomendado é 17). Sem nó nativo de Instagram; Evolution é community node. Licença **lida na P02**: Sustainable Use License, uso interno no próprio negócio **permitido** | **Postgres 17.** `N8N_WEBHOOK_URL` com endereço interno. Telegram por polling (`getUpdates`), não pelo Trigger. **A P02 lê a licença do n8n antes de subir** |

## Fora do escopo desta verificação
Ficam para as fases em que entram: YouTube (teste público/privado), TikTok Content Posting, Mercado Livre (portal), fal, OpenSEO, last30days. Também fica para a P16: Cloudflare Workers com assets. Medições da P01 em [`medicoes-p01.md`](medicoes-p01.md).

## Pendências que dependem do Davi
1. ~~Colocar o AppId e o Secret da Shopee no `.env`.~~ Feito; P05b concluída.
2. Criar a chave do Gemini num projeto **sem faturamento vinculado**.
3. Se a P15 adotar o login do Facebook: criar uma Página do Facebook (grátis) ligada à conta profissional do Instagram.
4. ~~Os 2 links reais de afiliado por plataforma.~~ Recebidos (fora do git, em `~/fuco-local/links-reais.txt`) e usados na P03.

## Formatos de link de afiliado (P03, 2026-11-26)
Regras em `config/link-rules.json`, tiradas **só** dos 2 links reais por plataforma (Shopee **confirmada pela API na P05b**: `generateShortLink` e `offerLink` devolvem `s.shopee.com.br/<9 ou 10 letras e números>`, sem query):
- **Shopee:** `https://s.shopee.com.br/<código alfanumérico>`. Página de produto: host `shopee.com.br` (recusada com "isso é o link do produto, não o seu link de afiliado").
- **Mercado Livre:** `https://meli.la/<código alfanumérico>`.
- **Não verificado:** parâmetro de afiliado na query (nenhum doc define; os links reais não têm query, o identificador está no caminho), host de página de produto do ML, `www.shopee.com.br`, `shope.ee`, e TikTok Shop (recusa tudo até existir `tiktok-shop.md`).

## Pendência nova (pós-P01)
5. Ouvir as amostras de TTS (`spikes/medicao/tts/out/`; frase da P08 em `~/fuco-local/amostras-tts/p08/`) e dar a nota de 1 a 5 ao Kokoro. Abaixo de 3, o Piper vira o principal.

## Decisões pós-P01 (2026-11-26)
- Cota do Gemini: 20 req/dia **por modelo** Flash, e 503 consome cota. Ver `gemini.md` e P05.
- Vídeo 1 (lemo-opuscar) adiado: degrau da escada (P22), só com chave paga. Licença **a confirmar**.
- Skills globais do Gemini (`complain`, `suggestion-box`, `paperclip`) desligadas por projeto (P02, Step 3b, e P12).
- RAM do servidor: 13 GiB visíveis + 3 GiB de swap.

## Decisões já tomadas (antes eram pendências)
- Acesso externo comercial: **nenhuma entrada pública** (sem Tailscale).
- Evolution: **presa na 2.3.8**; atualizar para a 2.4 com licença só se o WhatsApp mudar o protocolo.
