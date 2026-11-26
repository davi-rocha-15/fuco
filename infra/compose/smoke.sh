#!/usr/bin/env bash
# Smoke test do Docker Compose da Fuçô (Task P02).
# 1. `docker compose config -q` (o compose é válido e o .env tem o obrigatório).
# 2. Nenhuma porta publicada fora de 127.0.0.1. Exceção única: o serviço `painel`
#    pode usar o IP da LAN (LAN_IP), nunca 0.0.0.0/::. `network_mode: host` é proibido.
# 3. Sobe `postgres` e `core`, espera o healthcheck e faz `curl /health`.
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
dc config -q || fail "docker compose config -q"

echo "== 2. portas publicadas (estático)"
dc config --format json | LAN_IP="$LAN_IP" python3 -I -c '
import json, os, sys
cfg = json.load(sys.stdin)
lan = os.environ.get("LAN_IP", "").strip()
bad = []
for name, svc in (cfg.get("services") or {}).items():
    if svc.get("network_mode") == "host":
        bad.append(f"{name}: network_mode host")
    for p in svc.get("ports") or []:
        ip = (p.get("host_ip") or "").strip()
        pub = p.get("published")
        if not pub:
            continue
        ok = ip == "127.0.0.1" or (name == "painel" and lan and ip == lan and lan not in ("0.0.0.0", "::"))
        print(f"   {name}: {ip or \"0.0.0.0 (sem host_ip)\"}:{pub} -> {p.get(\"target\")} {\"ok\" if ok else \"ABERTA\"}")
        if not ok:
            bad.append(f"{name}: {ip or \"0.0.0.0\"}:{pub}")
if bad:
    print("porta aberta para fora de 127.0.0.1: " + "; ".join(bad), file=sys.stderr)
    sys.exit(1)
' || fail "porta publicada fora de 127.0.0.1"

if [ "${SMOKE_SKIP_UP:-}" = "1" ]; then echo ok; exit 0; fi

echo "== 3. sobe postgres e core"
dc up -d --build --wait --wait-timeout 180 postgres core || { dc ps; dc logs --tail 50 postgres core; fail "postgres/core não ficaram saudáveis"; }

body="$(curl -fsS -m 5 "http://127.0.0.1:${CORE_PORT}/health")" || fail "curl http://127.0.0.1:${CORE_PORT}/health"
echo "   /health -> $body"
echo "$body" | python3 -I -c 'import json,sys; sys.exit(0 if json.load(sys.stdin).get("status")=="ok" else 1)' \
  || fail "/health não respondeu {status:\"ok\"}"

echo "== 4. portas publicadas (containers rodando)"
dc ps --format json | LAN_IP="$LAN_IP" python3 -I -c '
import json, os, sys
raw = sys.stdin.read().strip()
rows = json.loads(raw) if raw.startswith("[") else [json.loads(l) for l in raw.splitlines() if l.strip()]
lan = os.environ.get("LAN_IP", "").strip()
bad = []
for r in rows:
    for p in r.get("Publishers") or []:
        if not p.get("PublishedPort"):
            continue
        ip = p.get("URL") or ""
        ok = ip == "127.0.0.1" or (r.get("Service") == "painel" and lan and ip == lan)
        if not ok:
            bad.append(f"{r.get(\"Service\")}: {ip}:{p.get(\"PublishedPort\")}")
if bad:
    print("porta aberta para fora de 127.0.0.1: " + "; ".join(bad), file=sys.stderr)
    sys.exit(1)
print("   nenhuma porta fora de 127.0.0.1")
' || fail "container com porta fora de 127.0.0.1"

echo ok
