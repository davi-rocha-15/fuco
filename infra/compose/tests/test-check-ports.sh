#!/usr/bin/env bash
# Testa a checagem de portas do smoke.sh (só a parte estática, sem subir nada).
set -uo pipefail
DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
falhas=0
espera() { # espera <0|1> <override ou -> <descrição>
  local esperado="$1" ovr="$2" desc="$3" saida rc
  if [ "$ovr" = "-" ]; then saida="$(SMOKE_SKIP_UP=1 "$DIR/smoke.sh" 2>&1)"; rc=$?
  else saida="$(SMOKE_SKIP_UP=1 EXTRA_COMPOSE_FILE="$DIR/tests/$ovr" "$DIR/smoke.sh" 2>&1)"; rc=$?; fi
  if { [ "$esperado" = 0 ] && [ $rc -eq 0 ]; } || { [ "$esperado" = 1 ] && [ $rc -ne 0 ] && grep -q "porta" <<<"$saida"; }; then
    echo "ok   - $desc"
  else
    echo "FAIL - $desc (rc=$rc)"; echo "$saida" | sed 's/^/       /'; falhas=$((falhas+1))
  fi
}
espera 0 -                          "compose atual: tudo em 127.0.0.1"
espera 1 porta-0000.override.yml    "0.0.0.0 é recusado"
espera 1 porta-sem-ip.override.yml  "porta sem host_ip (= 0.0.0.0) é recusada"
espera 1 porta-ipv6.override.yml    "[::] é recusado"
espera 1 network-host.override.yml  "network_mode host é recusado"
espera 0 painel-lan.override.yml    "painel no IP da LAN é permitido"
espera 1 painel-0000.override.yml   "painel em 0.0.0.0 é recusado"
espera 1 outro-na-lan.override.yml  "outro serviço no IP da LAN é recusado"
[ $falhas -eq 0 ] && echo "todos ok" || { echo "$falhas falha(s)"; exit 1; }
