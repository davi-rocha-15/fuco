# n8n self-hosted

**Verificado em:** 2026-11-26 · **Versão estável citada na doc:** 2.49.6 · **Status:** ✅ confirmado; ⚠️ licença não lida

## Fontes
- https://docs.n8n.io/hosting/installation/docker/ (→ `deploy/host-n8n/install-options/install-with-docker.md`)
- https://docs.n8n.io/hosting/configuration/configuration-examples/webhook-url/
- https://docs.n8n.io/deploy/host-n8n/configure-n8n/basic-configuration/use-environment-variables/endpoints.md
- https://docs.n8n.io/deploy/host-n8n/configure-n8n/basic-configuration/use-environment-variables/deployment.md
- https://docs.n8n.io/hosting/configuration/supported-databases-settings/
- https://docs.n8n.io/integrations/builtin/trigger-nodes/n8n-nodes-base.telegramtrigger/ (+ `common-issues.md`)
- https://docs.n8n.io/integrations/builtin/app-nodes/n8n-nodes-base.telegram/
- https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.scheduletrigger.md
- https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.webhook/
- https://docs.n8n.io/hosting/cli-commands/
- https://docs.n8n.io/api/ e https://docs.n8n.io/connect/n8n-api/authentication.md
- **Falhou:** https://docs.n8n.io/sustainable-use-license/ (404).

## Docker
- Imagem `n8nio/n8n:<versão>` (prender, ex.: `2.49.6`). Porta `5678`. Volume `/home/node/.n8n`.
- A doc marca o guia Docker como desatualizado e recomenda Compose (repo `n8n-io/n8n-hosting`).
- `N8N_ENCRYPTION_KEY`: definir no `.env`. Senão, é gerada no volume, e as credenciais se perdem se o volume sumir.

## Banco
- `DB_TYPE=postgresdb`, `DB_POSTGRESDB_HOST|PORT|DATABASE|USER|PASSWORD|SCHEMA`.
- Postgres suportado: **17 e 18**; o **16 só por compatibilidade** ("as of July 2026").

## URL pública e fuso
- **`N8N_WEBHOOK_URL=https://<máquina>.<tailnet>.ts.net/`** (`WEBHOOK_URL` está deprecated desde a 2.35.0). Atrás de proxy: `N8N_PROXY_HOPS=1`.
- `GENERIC_TIMEZONE=America/Bahia` e `TZ=America/Bahia`. O padrão é America/New_York.

## Telegram
- O Telegram Trigger usa **só webhook** (não há modo polling documentado). Precisa de HTTPS público.
- **Um webhook por bot:** só **um** workflow com Telegram Trigger pode ficar ativo por bot, e as URLs de teste e produção se sobrescrevem. → Concentrar aprovações, `/receita` e comandos num único workflow "telegram-entrada" que roteia por tipo; ou usar um bot separado para testes.
- Eventos: Message, Callback Query etc. Opção "Restrict to Chat IDs" → limitar ao chat do Davi.
- Nó Telegram: Send Photo/Video/Media Group/Message, Edit Message Text, **Answer Query** (callback). Parâmetros de `reply_markup` no nó não foram verificados.

## Schedule
- Para alinhar ao relógio, usar cron `*/5 * * * *` (o intervalo em minutos conta a partir da publicação). O workflow precisa estar **publicado**.

## Workflows versionados
- `n8n import:workflow --separate --input=n8n/workflows/` (`--activeState` padrão `false`; um ID repetido **sobrescreve**). Publicar: `n8n publish:workflow --id=<ID>` (na 2.x, "active" virou publish/unpublish).
- Em Docker: `docker exec -u node n8n n8n import:workflow ...`.
- API REST pública: disponível no self-hosted grátis. Header `X-N8N-API-KEY`, base `/api/v1`.

## Nós
- Instagram: **não há nó nativo confirmado** → HTTP Request para a Graph API.
- Evolution: **community node** (`n8n-nodes-evolution-api`). Preferir HTTP Request para não depender dele.

## Licença
- **Não verificada** (a URL deu 404). Ler o `LICENSE.md` do repo `n8n-io/n8n` antes da P02. Pelo que se sabe da Sustainable Use License, uso interno no próprio negócio é permitido, mas isso **não foi confirmado nesta verificação**.

## O que NÃO existe
- Telegram Trigger por polling.
- Dois Telegram Triggers ativos no mesmo bot.
- Nó nativo de Evolution.
