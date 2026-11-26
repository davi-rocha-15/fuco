# Cloudflare Pages, Pages Functions e D1

**Verificado em:** 2026-11-26 · **Status:** ✅ confirmado; ⚠️ endpoint REST de query do D1 e permissões do token não confirmados

## Fontes
- https://developers.cloudflare.com/pages/platform/limits/
- https://developers.cloudflare.com/pages/functions/routing/
- https://developers.cloudflare.com/pages/functions/bindings/
- https://developers.cloudflare.com/pages/functions/pricing/
- https://developers.cloudflare.com/pages/get-started/direct-upload/
- https://developers.cloudflare.com/d1/platform/limits/
- https://developers.cloudflare.com/d1/platform/pricing/
- https://developers.cloudflare.com/d1/worker-api/
- https://developers.cloudflare.com/workers/platform/pricing/
- https://developers.cloudflare.com/workers/static-assets/migration-guides/migrate-from-pages/
- https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/export/

## Pages (plano grátis)
- 500 builds/mês (não usamos build na Cloudflare: o deploy é direto). **20.000 arquivos por site**, **25 MiB por arquivo**, 100 projetos.
- Deploy direto: `npx wrangler pages deploy <dir>` (`--branch=<x>` para preview). Projeto criado com `npx wrangler pages project create`.
  - O flag `--project-name` **não foi confirmado** (a página de comandos veio truncada). Conferir com `wrangler pages deploy --help` na P16.
- Um projeto criado por Direct Upload **não pode** virar integração com Git depois.
- **Status:** a Cloudflare **recomenda Workers (Static Assets) para projetos novos** e tem guia de migração, mas **não declara o Pages depreciado**. Pages tem menos recursos (sem Cron, sem Rate Limiting).

## Pages Functions (`/r/:id`)
- `functions/r/[id].ts` → `/r/:id`, com `context.params.id` (string). Se nenhuma Function casar, o Pages serve o arquivo estático.
- `_routes.json` gerado sozinho; até 100 regras.
- Cobrança: requisições de Function contam na cota de **Workers: 100.000/dia grátis** (somando Workers e Functions), com reset às 00:00 UTC. Arquivos estáticos são grátis e ilimitados. CPU: 10 ms por invocação.
- Ao estourar no grátis: **não há cobrança**. Fail open (serve estáticos) ou fail closed (erro), configurável.

## D1 (cliques)
- Grátis: 10 bancos, 500 MB por banco, 5 GB por conta. **5 milhões de linhas lidas/dia** e **100.000 linhas escritas/dia**. 50 queries por invocação.
- Linha lida conta por scan, não pelo resultado: **criar índice** em `listing_id`/`id`.
- Binding: Settings → Bindings → D1, e no código `context.env.DB.prepare("...").bind(x).run()`. Local: `wrangler pages dev <dir> --d1 DB=<id>`.
- Ler os cliques do servidor: **endpoint REST de query não confirmado**. O padrão de caminho confirmado é `https://api.cloudflare.com/client/v4/accounts/{account_id}/d1/database/{database_id}/<ação>`, com `Authorization: Bearer <token>` (vale para `export`). O provável é `/query`. Confirmar, junto com o nome da permissão do token (provavelmente "D1 Edit"), na P16.
  - Alternativa sem REST: uma Function `/api/clicks?since=` protegida por segredo, que o Core chama de hora em hora.

## O que NÃO existe
- Cobrança automática no plano grátis (estourou = erro, não fatura).
- Cron Triggers e Rate Limiting no Pages.
- Deploy de `functions/` por arrastar e soltar (só via Wrangler).
