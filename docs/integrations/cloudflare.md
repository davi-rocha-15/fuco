# Cloudflare Workers (Static Assets) + D1: vitrine da Fuçô (P16, P16b, P16c)

**Verificado em:** 2026-11-27 na documentação oficial (developers.cloudflare.com) · **Status:** ✅ limites, `assets`, `run_worker_first`, `_headers`, permissões · ⚠️ deploy real **não executado** (sem token; regra da task).
Substitui o que `cloudflare-pages.md` dizia sobre Pages: a vitrine usa **Workers com arquivos estáticos**, não Pages.

## Fontes
- https://developers.cloudflare.com/workers/static-assets/binding/ (`directory`, `binding`, `run_worker_first`)
- https://developers.cloudflare.com/workers/static-assets/headers/ (`_headers`)
- https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/
- https://developers.cloudflare.com/workers/platform/limits/
- https://developers.cloudflare.com/d1/platform/limits/
- https://developers.cloudflare.com/fundamentals/api/reference/permissions/
- https://developers.cloudflare.com/workers/wrangler/system-environment-variables/

## Limites do plano grátis que importam
| Item | Limite |
|---|---|
| Requisições ao Worker | **100.000/dia** (reseta 00:00 UTC). Estourou: erro 1027/429, sem cobrança |
| CPU por requisição | 10 ms (renderizar HTML com ≤ 48 cartões cabe com folga) |
| Subrequests (inclui D1) por invocação | 50 (a vitrine faz 1 `batch` por página) |
| Arquivos estáticos | 20.000 por versão, 25 MiB cada. **Requisições a estáticos são grátis e ilimitadas** |
| D1 | 10 bancos, 500 MB/banco, 5 GB/conta, 50 queries/invocação |

## Como a vitrine usa isso
- `apps/vitrine/wrangler.jsonc`: `assets.directory = ./dist/public`, `binding = ASSETS`, `run_worker_first = ["/*", "!/a/*"]`.
  - Páginas HTML são renderizadas pelo Worker (a regra dos 60 min é calculada na hora).
  - `/a/*` (CSS, fontes, SVG, imagem OG, todos com hash no nome) **não invoca o Worker**: sai grátis, com `Cache-Control: immutable` vindo de `dist/public/_headers`.
  - ⚠️ A doc diz que `_headers` **não vale** para respostas geradas pelo Worker; por isso o Worker aplica os mesmos headers de segurança (`src/security.ts`) em todas as respostas e o build gera o `_headers` a partir da mesma função.
- Orçamento: cada página vista = 1 requisição de Worker (os estáticos não contam). 100 mil/dia dá ~3.000 visitas/dia com 30 páginas cada. Passou disso a vitrine devolve erro até 00:00 UTC (sem custo).
- D1 é só leitura no Worker. A escrita é feita fora (importação), nunca por rota pública.

## Deploy em workers.dev (P16b: pronto para rodar; falta só a credencial no `.env`)
Pré-requisito: conta Cloudflare gratuita e um **token de API** (abaixo). Nunca cole o token no chat nem no git. Ponha no `.env` da raiz (fora do git):
```
CLOUDFLARE_API_TOKEN=...
CLOUDFLARE_ACCOUNT_ID=...      # painel → Workers & Pages (barra lateral)
```
Depois, um comando (lê só essas duas variáveis, nunca as imprime):
```bash
pnpm --filter @fuco/vitrine run deploy   # nunca importa exemplo (recusa --import-exemplo); produção só recebe dado real do Core
```
O `scripts/deploy.mjs` faz, em ordem: `wrangler d1 create fuco-vitrine` (se o `wrangler.jsonc` ainda tem o id de mentira) e grava o `database_id` real no `wrangler.jsonc` (não é segredo, vai no git); `wrangler d1 migrations apply fuco-vitrine --remote`; build com `{{DATA}}` das políticas = data do deploy; `wrangler deploy`; imprime a URL `https://fuco-vitrine.<subdominio>.workers.dev`. `CI=true` evita perguntas (a doc diz que a confirmação das migrações é pulada em CI).
⚠️ A doc da Cloudflare não diz se o `wrangler deploy` cria o subdomínio `workers.dev` da conta quando ele ainda não existe; se o deploy reclamar, registre-o no painel (Workers & Pages → *Your subdomain*) e rode de novo.
Opcional: fixe a URL canônica com `vars: { "SITE_URL": "https://..." }` no `wrangler.jsonc`; sem isso o Worker usa a origem da requisição.

## Grupo e redes na vitrine (P16c)
Os `vars` do `wrangler.jsonc` controlam o que aparece na faixa da home, em `/sobre` e na página de oferta encerrada:

| var | o que faz |
|---|---|
| `VITRINE_GRUPO_WHATSAPP` | a flag `vitrine_grupo_whatsapp`. Só `true` (ou `1`) mostra o botão "Entrar no grupo de promoções" |
| `GRUPO_WHATSAPP_URL` | link de convite (`https://chat.whatsapp.com/...`). Sem ele, o botão não aparece nem com a flag ligada |
| `INSTAGRAM_URL`, `TIKTOK_URL` | perfis (`https://www.instagram.com/...`, `https://www.tiktok.com/@...`). Sem link, o ícone não aparece |

- Link de outro host, sem `https` ou com usuário/porta é ignorado (`src/social.ts`).
- A flag fica **na vitrine**, não na tabela `feature_flags` do Core: o Worker não lê o Postgres. Para ligar, edite o `wrangler.jsonc` e rode o deploy. O `wrangler deploy` sobrescreve o que estiver no painel.

## SEO da vitrine (P16c)
- `sitemap.xml` só lista `/`, `/sobre`, `/privacidade` e `/termos`. Produto e categoria mudam a toda hora.
- `/p/:slug` sempre leva `noindex` (meta + `X-Robots-Tag`), porque a oferta expira em horas. Se o produto saiu da vitrine, a página responde 200 (não 404) com "Essa oferta já acabou." e até 4 ofertas com preço fresco, para quem chegou por link compartilhado.
- `/como-funciona` → 301 para `/sobre`.
- JSON-LD `Organization` na home e em `/sobre`. É um bloco de dados que a CSP (`script-src 'none'`) não bloqueia e que não executa nada. Não há `Product` nem `Offer`.

## Sincronização Core → vitrine (P16b)
O Core (`apps/core/src/vitrine/`) escreve no D1 **pela API HTTP do D1**; a vitrine segue sem nenhuma rota de escrita.
- **API usada** ([doc](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/query/), lida em 2026-11-27): `POST /accounts/{account_id}/d1/database/{database_id}/query`, corpo `{"batch":[{"sql","params"}]}`, resposta `{success, errors, result:[{success, results, meta}]}`.
- **Limites** ([doc](https://developers.cloudflare.com/d1/platform/limits/)): 100 KB por instrução, **100 parâmetros** por instrução, 30 s por chamada, `params` é "array of string" (por isso só texto vai como parâmetro; inteiros vão como literais validados). **Não está na doc:** limite de taxa da API REST, se o `batch` é transacional, códigos HTTP de erro. O job é idempotente e tolera falha parcial.
- **Plano grátis do D1:** 100 mil linhas escritas/dia e 5 milhões lidas/dia, reinício 00:00 UTC; banco até 500 MB. Linhas sem mudança não são reescritas (`ON CONFLICT … DO UPDATE … WHERE`), então a rodada escreve só as ofertas cujo preço/hora mudou (≈ 50 produtos × 2 plataformas × 24 rodadas × ~3 linhas com índices ≈ 7 mil/dia no pior caso).
- **O que sincroniza, de hora em hora** (`VITRINE_SYNC_INTERVAL_MIN`, mínimo 10): produtos postados (`publications`) ou aprovados (`approval_packages.approved`) nos últimos `VITRINE_SYNC_WINDOW_DAYS` (7), no máximo `VITRINE_SYNC_MAX` (50), os mais recentes primeiro. Cada listing da Shopee é reconferido (`getOffer` + `updatePrice`, que grava `price_checks`). Imagem: a primeira foto `shopee_api` do produto (host permitido por `config/media.json`; as dimensões são fixas 800×800, a API não as devolve). Link de afiliado só entra se passa em `config/link-rules.json`. Categoria: aba (`fuco_category`) da listing, senão `achadinhos`.
- **Saiu da janela:** o produto e as ofertas são apagados do D1. **Recheck falhou** (erro, oferta sumida, URL sem itemId): a oferta segue com o preço e a hora antigos e a vitrine esconde preço e botão depois de 60 min (regra da P16). Mercado Livre não tem recheck (sem adaptador): a oferta vai com a hora do último preço no Core.
- **Chamadas à Shopee:** 1 `productOfferV2` por listing da Shopee na janela = **no máximo 50 por hora (1.200/dia)**, nenhuma para ML, espaçadas por `VITRINE_SYNC_PAUSE_MS` (1,5 s; a rodada leva ≈ 75 s). O limite da Shopee não é documentado (docs/integrations/shopee-affiliate.md).
- **Falha da Cloudflare:** vira o log `vitrine.sync.failed` (só o texto do erro, sem token) e a rodada seguinte tenta de novo; o Core continua de pé. Uma rodada por vez (`vitrine.sync.skipped` se a anterior ainda roda).
- **Ligar:** no `.env` do servidor, `CLOUDFLARE_ACCOUNT_ID`, `VITRINE_D1_DATABASE_ID` (o do `wrangler.jsonc`) e `VITRINE_D1_API_TOKEN`. Qualquer uma vazia = desligada. Depois `docker compose up -d core` (sem rebuild da stack inteira).

## Permissões mínimas do token de API
Criar em *Manage Account → API Tokens* (ou *My Profile*), escopo **só a conta da Fuçô**. A doc da Cloudflare ([permissões](https://developers.cloudflare.com/fundamentals/api/reference/permissions/)) não diz qual o mínimo do Wrangler; o abaixo é o que a P16 usou e ainda **não foi exercitado numa conta real**:
| Token | Permissão (Account) | Para quê |
|---|---|---|
| **Deploy** (só no seu `.env`, nunca no container) | **Workers Scripts: Edit** | `wrangler deploy` |
| | **D1: Edit** | `d1 create`, `migrations apply --remote`, importação |
| **Core** (`VITRINE_D1_API_TOKEN`, no container) | **D1: Edit** | só a API HTTP `/query` do D1 |
⚠️ A doc nomeia as permissões de forma inconsistente (Edit/Write). Se o Wrangler reclamar de outra (ex.: *Account Settings: Read*, *User Details: Read*, *Memberships: Read*), adicione só a que ele citar. A página do D1 lista para `/query` as permissões "D1 Read", "D1 Write" e "D1 Metadata Read"; use **D1 Edit** (escrita) no token do Core.
Plano grátis: a doc lida não diz se Workers/D1 pedem cartão; se alguma tela pedir, pare.

## Mercado Livre: host de imagem (P16b, NÃO resolvido)
A API do ML exige OAuth: `GET api.mercadolibre.com/sites/MLB/search`, `/items/{id}`, `/products/{id}` e `/sites/MLB/categories` responderam **403/401** sem token (testado em 2026-11-27, sem credenciais). A página de docs (developers.mercadolivre.com.br) devolveu 403 ao leitor automático. Sem um app do ML (credenciais no `.env`), **nenhum host de imagem foi visto numa resposta real**, então nenhum foi registrado em `config/media.json` (regra: nada de inventar). Para fechar: criar um app em developers.mercadolivre.com.br, pôr `ML_APP_ID`/`ML_SECRET` no `.env`, obter token de app, ler um item real e registrar o host de `pictures[].secure_url`.

## Fora do escopo (fica para depois)
- **Contagem de cliques** (`/r/:id` do plano da P16): não existe nesta versão. Os botões levam direto ao link de afiliado e **não há nenhuma rota de escrita pública**. Para contar cliques, o plano prevê um Worker `/r/:id` que grava no D1; isso é uma rota GET que escreve e precisa de decisão (rate limit, bots).
- **Imagens do Mercado Livre:** `config/link-rules.json` e `config/media.json` não trazem host de imagem do ML. Até alguém verificar um host, a vitrine só aceita imagem da Shopee (`cf.shopee.com.br`) e mostra o quati no lugar das demais.
- **Compressão:** o `wrangler dev` não comprime; na Cloudflare o texto sai com gzip/brotli. O peso reportado na QA estima isso com brotli.
