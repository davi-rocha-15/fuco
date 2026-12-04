#!/usr/bin/env bash
# Smoke test do Docker Compose da Fuçô (Task P02).
# 1. `docker compose config -q` (o compose é válido e o .env tem o obrigatório).
# 2. Nenhuma porta publicada fora de 127.0.0.1. Exceção única: o serviço `painel`
#    pode usar o IP da LAN (LAN_IP), nunca 0.0.0.0/::. `network_mode: host` é proibido.
# 2b. core, tts e render-worker montam MEDIA_ROOT (do .env) em /midia.
# 3. Sobe `postgres` e `core`, espera o healthcheck e faz `curl /health`.
# 3b. Dentro do core, abre cada config/*.json do repo (falha se faltar ou não abrir).
# 4. Confere de novo as portas nos containers que estão rodando.
# Sai com código != 0 na primeira falha. No fim imprime `ok`.
#
# Variáveis opcionais:
#   ENV_FILE            .env a usar (padrão: <raiz do repo>/.env)
#   EXTRA_COMPOSE_FILE  override extra (usado para testar que a checagem de portas falha)
#   SMOKE_SKIP_UP=1     só faz as checagens estáticas (passos 1 e 2)
set -euo pipefail

DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$DIR/../.." && pwd)"
ENV_FILE="${ENV_FILE:-$ROOT/.env}"

fail() { echo "FALHA: $*" >&2; exit 1; }

[ -f "$DIR/docker-compose.yml" ] || fail "não achei $DIR/docker-compose.yml"
[ -f "$ENV_FILE" ] || fail "não achei o .env ($ENV_FILE). Copie .env.example para .env e preencha."

COMPOSE_ARGS=(--project-name fuco --env-file "$ENV_FILE" -f "$DIR/docker-compose.yml")
if [ -n "${EXTRA_COMPOSE_FILE:-}" ]; then COMPOSE_ARGS+=(-f "$EXTRA_COMPOSE_FILE"); fi
dc() { docker compose "${COMPOSE_ARGS[@]}" "$@"; }

# Lê uma variável do .env sem executar o arquivo.
env_get() { grep -E "^$1=" "$ENV_FILE" | tail -n1 | cut -d= -f2- | sed -e 's/^"//' -e 's/"$//' || true; }
LAN_IP="$(env_get LAN_IP)"
CORE_PORT="$(env_get CORE_PORT)"; CORE_PORT="${CORE_PORT:-18080}"

echo "== 1. docker compose config -q"
dc --profile "*" config -q || fail "docker compose config -q"

echo "== 2. portas publicadas (estático)"
dc --profile "*" config --format json | LAN_IP="$LAN_IP" python3 -I "$DIR/check-ports.py" config \
  || fail "porta publicada fora de 127.0.0.1"

echo "== 2b. MEDIA_ROOT montado em /midia"
dc --profile "*" config --format json | MEDIA_ROOT="$(env_get MEDIA_ROOT)" python3 -I "$DIR/check-media.py" \
  || fail "MEDIA_ROOT não montado em /midia"

if [ "${SMOKE_SKIP_UP:-}" = "1" ]; then echo ok; exit 0; fi

echo "== 3. sobe postgres e core"
dc up -d --build --wait --wait-timeout 180 postgres core || { dc ps; dc logs --tail 50 postgres core; fail "postgres/core não ficaram saudáveis"; }

body="$(curl -fsS -m 5 "http://127.0.0.1:${CORE_PORT}/health")" || fail "curl http://127.0.0.1:${CORE_PORT}/health"
echo "   /health -> $body"
echo "$body" | python3 -I -c 'import json,sys; sys.exit(0 if json.load(sys.stdin).get("status")=="ok" else 1)' \
  || fail "/health não respondeu {status:\"ok\"}"

echo "== 3b. config/*.json dentro do container core"
cfgs="$(cd "$ROOT/config" && ls -1 *.json)"
[ -n "$cfgs" ] || fail "nenhum config/*.json no repo"
echo "$cfgs" | dc exec -T core node -e '
  const fs = require("fs");
  const nomes = fs.readFileSync(0, "utf8").split("\n").filter(Boolean);
  let erros = 0;
  for (const n of nomes) {
    try { JSON.parse(fs.readFileSync("/app/config/" + n, "utf8")); }
    catch (e) { console.error("   " + n + ": " + e.message); erros++; }
  }
  console.log("   " + (nomes.length - erros) + "/" + nomes.length + " config/*.json abertos");
  process.exit(erros ? 1 : 0);
' || fail "config/*.json faltando ou inválido no container core"

echo "== 4. portas publicadas (containers rodando)"
dc ps --format json | LAN_IP="$LAN_IP" python3 -I "$DIR/check-ports.py" ps \
  || fail "container com porta fora de 127.0.0.1"

echo ok
