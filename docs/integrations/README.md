# Integrações: verificação (Task P00)

Cada arquivo traz as URLs consultadas, os endpoints, a autenticação, os limites e "o que NÃO existe". **Regra:** nenhuma task usa um endpoint que não esteja num destes arquivos. Se faltar algo, pare e pergunte.

Legenda: ✅ confirmado · ⚠️ confirmado com ressalva ou lacuna · ❌ não verificado / bloqueia

| Serviço | Verificado em | Status | Divergências do spec / plano |
|---|---|---|---|
| [shopee-affiliate](shopee-affiliate.md) | 2026-11-26 | ❌ | Doc técnica só com login. `productOfferV2`, campos de preço/imagem, endpoint BR e formato do link **não confirmados**. Pode não existir detalhe do produto (descrição, galeria) → afeta o Extrator. **P06 bloqueada** até introspecção com AppId/Secret |
| [paperclip](paperclip.md) | 2026-11-26 | ⚠️ | Orçamento em **USD**, não em BRL nem em tokens. Uso sem preço **bloqueia** trabalho, e não está confirmado que o `gemini_local` reporta custo. "Orçamento = R$ 0" precisa de teste (pode pausar tudo). Engine padrão é ACP. `cwd` deprecated. Claim da instância é manual. Sem `setup.sh` oficial (via API, ok). Telemetria ligada por padrão |
| [gemini](gemini.md) | 2026-11-26 | ⚠️ | Pré-pago mínimo **US$ 5** (spec: US$ 10). **Nenhum modelo topo no plano gratuito** → "modelo melhor para roteiro e revisor" não existe no modo zero. Gemini CLI com chave grátis: **250 req/dia, só Flash**. Login Google grátis do CLI foi para o Antigravity CLI (18/06/2026). Dados do plano grátis são usados pelo Google |
| [instagram](instagram.md) | 2026-11-26 | ⚠️ | `is_ai_generated` existe ✅. **Login do Instagram exige `video_url` público** (sem upload resumable) → o vídeo precisa de URL pública. Limite: 100 ou 50 posts/24 h (a doc se contradiz). Especificações de vídeo e de legenda **não confirmadas**. Private reply (Fase 3): janela de 7 dias e 1 mensagem por comentarista |
| [evolution](evolution.md) | 2026-11-26 | ⚠️ | Doc e repo mudaram de lugar. `sendMedia` é **multipart** na spec. Payload de `CONNECTION_UPDATE` não documentado. **2.4.0+ exige ativação de licença com coleta de telefone/e-mail** → prender 2.3.8. **Licença exige aviso visível "usa Evolution API"** no sistema (Painel) |
| [voicestudio](voicestudio.md) | 2026-11-26 | ❌ | **Pesos do modelo padrão (OmniVoice) são CC-BY-NC, não comerciais**, e o PT-BR confirmado é desse modelo. Precisa de outra engine com licença comercial e PT-BR, a escolher na P01. Entre containers, exige `OMNIVOICE_API_KEY` |
| [telegram](telegram.md) | 2026-11-26 | ✅ | `sendMediaGroup` não aceita botões → botões em mensagem separada. Vídeo ≤ 50 MB. `callback_data` ≤ 64 bytes. Webhook só em 443/80/88/8443 |
| [cloudflare-pages](cloudflare-pages.md) | 2026-11-26 | ⚠️ | Pages não está depreciado, mas a Cloudflare **recomenda Workers** para projetos novos. Cotas grátis cabem (100k req/dia, 100k escritas D1/dia). Endpoint REST de query do D1 e permissão do token **não confirmados** |
| [tailscale](tailscale.md) | 2026-11-26 | ⚠️ | **Plano Personal "only suitable for non-commercial use"**, e a Fuçô é comercial. Funnel só nas portas 443/8443/10000 e só para `127.0.0.1`. Não há bind num IP `100.x`: o Painel usa `tailscale serve` |
| [remotion](remotion.md) | 2026-11-26 | ✅ | Resolve o **[a confirmar]** do spec: o MEI de 1 pessoa cabe na licença grátis, **com automação**. Precisa de fontes instaladas no container (senão o texto some sem erro) |
| [n8n](n8n.md) | 2026-11-26 | ⚠️ | `WEBHOOK_URL` deprecated → `N8N_WEBHOOK_URL`. Telegram Trigger só por webhook e **1 por bot** → um único workflow de entrada. Postgres 16 é só compatibilidade (o plano fixa 16; o recomendado é 17). Sem nó nativo de Instagram; Evolution é community node. Licença **não lida** |

## Fora do escopo desta verificação
Ficam para as fases em que entram: YouTube (teste público/privado), TikTok Content Posting, Mercado Livre (portal), fal, OpenSEO, last30days.

## Pendências que dependem do Davi
1. AppId e Secret da Shopee → introspecção do schema (destrava a P06).
2. Decidir o acesso externo comercial: Tailscale pago, aceitar o risco do Personal, ou Cloudflare Tunnel.
3. Aceitar (ou não) a ativação de licença da Evolution 2.4+ no futuro; por enquanto, 2.3.8.
4. Os 2 links reais de afiliado por plataforma (já previsto).
