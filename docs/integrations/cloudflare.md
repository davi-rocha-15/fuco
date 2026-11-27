# Cloudflare Workers (Static Assets) + D1: vitrine da Fuçô (P16)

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

## Deploy em workers.dev (a fazer pelo Davi; NÃO foi feito)
Pré-requisito: conta Cloudflare gratuita e um **token de API** (abaixo). Nunca cole o token no chat nem no git: exporte só no seu terminal.

```bash
export CLOUDFLARE_API_TOKEN=...      # só no seu shell
export CLOUDFLARE_ACCOUNT_ID=...     # id da conta (painel → Workers & Pages)
cd apps/vitrine
pnpm build
pnpm exec wrangler d1 create fuco-vitrine
```
1. Copie o `database_id` impresso para `apps/vitrine/wrangler.jsonc` (o id não é segredo; hoje está um placeholder).
2. Crie as tabelas e carregue os dados no banco remoto:
```bash
pnpm exec wrangler d1 migrations apply fuco-vitrine --remote
node scripts/import-products.mjs <seu-arquivo.json> --remote
```
3. Publique:
```bash
pnpm exec wrangler deploy
```
A URL sai como `https://fuco-vitrine.<seu-subdominio>.workers.dev`. ⚠️ Não verificado: se o `wrangler deploy` registra o subdomínio `workers.dev` da conta na primeira vez ou se isso é feito antes no painel; siga o que o Wrangler pedir.
4. (Opcional) fixe a URL canônica com `vars: { "SITE_URL": "https://..." }` no `wrangler.jsonc`; sem isso o Worker usa a origem da requisição.

## Permissões mínimas do token de API
Criar em *My Profile → API Tokens → Create Custom Token*, escopo **só a conta da Fuçô**, sem zonas e sem IP aberto a tudo se possível:
| Permissão (Account) | Para quê |
|---|---|
| **Workers Scripts: Edit** | `wrangler deploy` |
| **D1: Edit** | `d1 create`, `migrations apply --remote`, importação |

Depois do primeiro deploy, troque para um token com só **D1: Edit** (importações) e use o de deploy apenas quando precisar. O Core não precisa de token da Cloudflare para a vitrine ser lida. ⚠️ Se o Wrangler reclamar de outra permissão (ex.: leitura de conta ou de subdomínio), adicione só a que ele citar; a doc da Cloudflare usa o modelo "Edit Cloudflare Workers", que é mais largo que o necessário.

## Fora do escopo da P16 (fica para depois)
- **Sincronização Core → vitrine** (tarefa própria, depois da P11): o Core gera o JSON no formato de `apps/vitrine/data/amostras.exemplo.json` (ou grava no D1) a cada preço rechecado; sem isso os cartões ficam em "Conferindo preço" depois de 60 min.
- **Contagem de cliques** (`/r/:id` do plano da P16): não existe nesta versão. Os botões levam direto ao link de afiliado e **não há nenhuma rota de escrita pública**. Para contar cliques, o plano prevê um Worker `/r/:id` que grava no D1; isso é uma rota GET que escreve e precisa de decisão (rate limit, bots).
- **Imagens do Mercado Livre:** `config/link-rules.json` e `config/media.json` não trazem host de imagem do ML. Até alguém verificar um host, a vitrine só aceita imagem da Shopee (`cf.shopee.com.br`) e mostra o quati no lugar das demais.
- **Compressão:** o `wrangler dev` não comprime; na Cloudflare o texto sai com gzip/brotli. O peso reportado na QA estima isso com brotli.
