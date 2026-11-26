# Paperclip

**Verificado em:** 2026-11-26 · **Licença:** MIT (© 2026 Paperclip Labs) · **Status:** ✅ confirmado, com ressalvas sobre orçamento

## Fontes
- https://docs.paperclip.ing/llms.txt (índice)
- https://docs.paperclip.ing/reference/deploy/docker.md
- https://docs.paperclip.ing/reference/deploy/environment-variables.md
- https://docs.paperclip.ing/reference/adapters/gemini-cli.md e https://docs.paperclip.ing/adapters/gemini-local
- https://docs.paperclip.ing/reference/adapters/overview
- https://docs.paperclip.ing/guides/day-to-day/costs.md
- https://docs.paperclip.ing/guides/projects-workflow/routines.md
- https://docs.paperclip.ing/guides/org/agents.md
- https://docs.paperclip.ing/reference/api/{overview,companies,agents}.md
- https://docs.paperclip.ing/reference/cli/overview.md
- https://raw.githubusercontent.com/paperclipai/paperclip/HEAD/README.md

Não lidas: `/guides/getting-started/installation`, `reference/api/costs`, `reference/cli/{company,agent}`.

## Instalação (Docker)
- Imagem: `ghcr.io/paperclipai/paperclip:<versão>` (**GHCR**, não Docker Hub). Prender a versão, não usar `latest`.
- Porta `3100` (`PORT`; no compose do repo, `PAPERCLIP_PORT`).
- Banco: **Postgres embutido** em `/paperclip` (bind mount). Externo via `DATABASE_URL`.
- Obrigatório: `BETTER_AUTH_SECRET` (sem ele não sobe). `PAPERCLIP_TOOL_ACTION_SIGNING_SECRET` para aprovações assinadas.
- Primeiro acesso: **"Claim this instance" pelo navegador** (passo manual). `npx paperclipai auth bootstrap-ceo` não funciona no container.
- Telemetria **ligada por padrão**. Desligar: `PAPERCLIP_TELEMETRY_DISABLED=1` ou `DO_NOT_TRACK=1`.
- Fora do Docker: `npx paperclipai@latest onboard --yes` (Node 24.11+).

## Adaptador `gemini_local`
- O **Gemini CLI já vem na imagem**, com `GEMINI_SANDBOX=false`. As credenciais precisam ser passadas.
- Auth: `GEMINI_API_KEY` (ou `GOOGLE_API_KEY`, ou login Google do CLI).
- Campos de `adapterConfig`: `model` (padrão `auto`), `instructionsFilePath` (Markdown posto antes do prompt), `promptTemplate`, `sandbox`, `yolo`, `approvalMode`, `command` (padrão `gemini`), `extraArgs`, `env` (aceita `secret_ref`), `timeoutSec`, `graceSec`, `helloProbeTimeoutSec`.
- `cwd` está **deprecated**: o diretório de trabalho vem do projeto.
- `engine`: `auto` (padrão → **ACP**, `gemini --acp`), `acp` ou `cli`. Para o Gemini CLI clássico, `engine: "cli"`.
- Skills: symlink em `~/.gemini/skills` (não sobrescreve as existentes). **Não confirmado se é isolado por agente**; pode ser compartilhado.
- Sessão retomada entre heartbeats (`--resume`) se o diretório não mudar.

## Instruções por agente
- Via `instructionsFilePath`, ou via `instructionsBundle` na API (`{"files": {"AGENTS.md": "..."}}`). A API recomenda não usar `promptTemplate` em agentes novos.
- A doc não diz como os dois caminhos se combinam: **escolher um** (recomendação: `instructionsBundle` com `AGENTS.md`).
- `AGENT_HOME` aponta para uma cópia privada da pasta do agente em cada run.

## Env por agente
- Sim: `adapterConfig.env` por agente, com `secret_ref` (`secretId`, `version`). **Dá para dar um `FUCO_KEY` diferente para cada agente.**
- `PAPERCLIP_API_KEY` não pode vir da config.

## Orçamento
- Unidade: **USD**, em centavos (`budgetMonthlyCents`). Não existe orçamento em tokens.
- Escopos: empresa (mensal UTC), agente (mensal UTC), projeto (vitalício).
- 80%: aviso. 100%: **pausa** o escopo (o agente para de receber heartbeat até aumentar o orçamento ou virar o mês).
- Custo vem do que o provedor reporta ou de tabela de preço. **Uso sem preço não vira zero; por padrão, bloqueia trabalho novo.**
- **Não confirmado** que o `gemini_local` reporta custo. Testar na P12.

## Heartbeats e rotinas
- Formas de acordar: timer, atribuição/comentário, "Wake now" manual, rotina.
- Timer **desligado por padrão** (`runtimeConfig.heartbeat.enabled=false`, `intervalSec`).
- Agendador global: `HEARTBEAT_SCHEDULER_ENABLED=true`, `HEARTBEAT_SCHEDULER_INTERVAL_MS=30000` (mín. 10000).
- Rotinas: cron (com fuso), **webhook assinado** ou API. Cada disparo cria uma tarefa para o agente. Concorrência: coalescer/pular/enfileirar (padrão coalescer + pular).

## API e CLI (para o `paperclip/setup.sh`)
- Base `/api`, `Authorization: Bearer <token>` (token de board).
- `POST /api/companies` `{name, description, budgetMonthlyCents}`
- `POST /api/companies/{companyId}/agents` `{name, role, title, adapterType, adapterConfig, runtimeConfig, budgetMonthlyCents, desiredSkills, instructionsBundle}`
- `PATCH /api/agents/{id}`, `POST /api/agents/{id}/pause|resume`
- Import: `POST /api/companies/{id}/imports/preview|apply` (ou `paperclipai company import`).
- Token de board: `paperclipai token board create`.

## O que NÃO existe
- Não há `setup.sh` oficial nem bootstrap 100% sem navegador (o claim é manual).
- Não há orçamento em tokens nem em BRL.
- Não há troca automática de modelo/chave ao estourar orçamento: só pausa.
