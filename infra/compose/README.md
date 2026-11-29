# Docker Compose da Fuçô

Sobe a base da Fase 1 num único projeto Compose (`fuco`), na rede `fuco`.

```bash
cp .env.example .env        # na raiz do repo; preencha (openssl rand -hex 32 para os segredos)
docker compose --project-name fuco --env-file .env -f infra/compose/docker-compose.yml up -d --build
infra/compose/smoke.sh      # valida, confere portas, sobe postgres+core e testa /health
infra/compose/tests/test-check-ports.sh   # prova que a checagem de portas recusa porta aberta
```

## Serviços

| Serviço | Imagem (presa) | Porta no host | `mem_limit` | Observação |
|---|---|---|---|---|
| `postgres` | `postgres:17.6-alpine` | nenhuma (só rede interna) | 512m | Um banco e um usuário por serviço (`postgres/initdb/10-bancos.sh`, só no 1º boot) |
| `core` | build `apps/core/Dockerfile` (`node:22.23.4-alpine`) | `127.0.0.1:${CORE_PORT:-18080}` → 8080 | 384m | `GET /health` → `{"status":"ok"}` |
| `n8n` | `n8nio/n8n:2.49.6` | `127.0.0.1:${N8N_PORT:-15678}` → 5678 | 1g | `N8N_WEBHOOK_URL=http://n8n:5678/` (interno), fuso `America/Bahia`, telemetria desligada |
| `paperclip` | `ghcr.io/paperclipai/paperclip:2026.1117.0` | `127.0.0.1:${PAPERCLIP_PORT:-13100}` → 3100 | 2g | Banco no Postgres da Fuçô. Workspace dos agentes em `/fuco/paperclip` (pasta `paperclip/` do repo). Telemetria desligada. "Claim this instance" é manual (P12) |
| `evolution` | `evoapicloud/evolution-api:v2.3.8` | `127.0.0.1:${EVOLUTION_PORT:-18081}` → 8080 | 512m | Sem Redis (cache local). Telemetria desligada. Aviso de uso no rodapé do Painel (P17) |
| `tts` | build `infra/tts` (`python:3.12.16-slim-trixie`, Kokoro 0.9.4 + Piper 1.8.0) | nenhuma | 2g | P08: `POST /synthesize` (só rede interna), 1 síntese e 1 engine carregada por vez, modelos no volume `tts-models`. **Não distribuir a imagem** (GPLv3) |
| `render-worker` | build `infra/render-worker` (`node:22.23.4-bookworm-slim` + fontes) | nenhuma | 2g | Fila do V2 (P09). Entra no Core com `RENDER_WORKER_KEY` (P10b), que só alcança `POST /v1/render-jobs/claim`, `/:id/complete`, `/:id/fail`, `/v1/tts` e `/v1/tts/unload` (o resto dá 403 `render_worker_only`) |

Soma dos limites: 8,4 GiB (era 9,75 GiB antes da P13a). Os limites são teto, não reserva. `memswap_limit` = `mem_limit`: nenhum container usa swap (`memory.swap.max = 0` no cgroup).

## Memória medida (P13a, 2026-11-29)

`memory.peak` do cgroup de cada container desde a última subida (render-worker e tts: 2 a 3 dias de rodada real, com renders de 3 em paralelo). O pico inclui cache de página, que o kernel devolve sob pressão; "anon" é a memória do processo de fato.

| Serviço | Agora (`docker stats`) | Pico do cgroup | Limite antes | Limite agora | Por quê |
|---|---|---|---|---|---|
| `postgres` | 84 MiB | 130 MiB | 512m | 512m | ~4x o pico; `shared_buffers` padrão (128 MB) cabe com folga |
| `core` | 53 MiB | 98 MiB | 512m | **384m** | ~4x o pico |
| `n8n` | 312 MiB | 906 MiB (anon 280) | 1g | 1g | Pico perto do teto é cache; anon é 1/3 |
| `paperclip` | 431 MiB | 689 MiB | 2g | 2g | Só 1 subida medida e os agentes ainda não rodam pelo agendador (cada Gemini CLI é um node a mais). Rever depois da 1ª semana de agendador |
| `evolution` | 94 MiB | 388 MiB | 768m | **512m** | ~1,3x o pico com cache, ~6x a anon (76 MiB) |
| `tts` | 88 MiB | 1982 MiB (anon 1,42 GiB, P08) | 2g | 2g | Kokoro carregado: 1,42 GiB de anon. Menos que 2g faria OOM |
| `render-worker` | 238 MiB | 1142 MiB | 3g | **2g** | ~1,8x o pico com `RENDER_CONCURRENCY=3` |

Quem ocupava o swap do host (4,0 de 4,0 GiB) **não era a Fuçô**: `open-webui` (368 MiB), o servidor do Claude Code remoto (172 MiB), o Paperclip nativo em `~/.paperclip` (129 MiB), `ollama`, `immich`, `homarr`, o outro `n8n` e várias sessões antigas do Claude Code (23 processos, 4,2 GiB de RSS). Da Fuçô só `n8n` (65 MiB) e `evolution` (27 MiB), porque tinham sido criados de um compose de worktree antigo com `memory.swap.max = max`; recriados da `main`, ficaram com 0.

## Zumbis (P13a)

`init: true` em todos os serviços (no `x-base`): o `docker-init` (tini) vira PID 1 e recolhe órfãos. Antes, o `node` do render-worker era PID 1 e acumulou 36 zumbis `chrome-headless` (helpers do Chrome que o Remotion abre a cada render). Não eram do Gemini CLI nem do Paperclip. Conferir:

```bash
ps -eo pid,ppid,stat,cmd | awk '$3 ~ /Z/'
```

## Por que as portas não são as do plano (8080, 5678, 3100)

O host já tem outros serviços nelas: `adguardhome` em `0.0.0.0:8080`, outro `n8n` em `0.0.0.0:5678` e um Paperclip nativo em `127.0.0.1:3100`. Por isso as portas **do host** ficam na faixa 1xxxx (configuráveis no `.env`). **Dentro da rede `fuco` as portas são as do plano:** `core:8080`, `n8n:5678`, `paperclip:3100`, `evolution:8080`.

Para abrir uma UI de fora do servidor, use túnel SSH (nada fica exposto na LAN):

```bash
ssh -L 15678:127.0.0.1:15678 -L 13100:127.0.0.1:13100 -L 18081:127.0.0.1:18081 davi@<servidor>
```

## Regras de rede

- Toda porta publicada é `127.0.0.1:...`. Só o `painel` (P17) poderá usar `${LAN_IP}`. Nunca `0.0.0.0`/`::`, nunca `network_mode: host`.
- `smoke.sh` confere isso no compose (estático) e nos containers rodando (`docker compose ps`), e sai com erro se achar porta aberta para fora.
- Nenhum serviço recebe conexão da internet. Telegram e Instagram por polling (tasks seguintes).

## Mídia

`${MEDIA_ROOT}` (`/mnt/ssd480/fuco-midia`, decisão do Davi) é montado em `/midia` no `core`, `n8n`, `paperclip`, `tts` e `render-worker`. O `smoke.sh` confere `core`, `tts` e `render-worker` (`check-media.py`).

## Gemini CLI dos agentes

`paperclip/.gemini/settings.json` desliga, **só neste workspace**, as skills globais `complain`, `suggestion-box` e `paperclip` (mandam relatos sozinhas e gastam cota). Conferido com `gemini skills list` dentro de `paperclip/`: as 3 aparecem `[Disabled]`; fora da pasta continuam `[Enabled]`. `~/.gemini/` não é alterado. Equivalente: `gemini skills disable <nome> --scope workspace`.

## Operação

```bash
dc() { docker compose --project-name fuco --env-file .env -f infra/compose/docker-compose.yml "$@"; }
dc ps
dc logs -f core
dc down            # para tudo (volumes ficam)
```

O `initdb` só roda com o volume `pgdata` vazio. Para recriar os bancos do zero: `dc down -v` (**apaga os dados**).

## Limpeza de mídia (P10b)

`fuco midia limpar --dry-run` lista; sem `--dry-run` apaga. Fica o último vídeo e a última prévia de cada produto (e plataforma); os renders velhos saem (linha em `media` e arquivo; o criativo velho vira `discarded`). Arquivo sem linha em `media` e com mais de 15 min também sai. Produto com job `queued`/`running` não é tocado. Só admin.
