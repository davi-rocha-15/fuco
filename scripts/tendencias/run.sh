#!/usr/bin/env bash
# Tendências semanais (P21). Roda a skill last30days pelo `claude -p --bare` (só com ANTHROPIC_API_KEY,
# nunca com o login da assinatura) e grava docs/tendencias/AAAA-SS.md (semana ISO, horário de Brasília).
# Commit e push só desse arquivo. Falha → POST /v1/alerts (Telegram) e saída != 0.
#
# Ambiente (o systemd lê de ~/.config/fuco/tendencias.env, fora do git):
#   ANTHROPIC_API_KEY   obrigatória
#   FUCO_URL, FUCO_KEY  core e ADMIN_KEY, para o alerta
#   LAST30DAYS_SKILL_DIR  opcional; padrão: a cópia mais nova em ~/.claude/remote/plugins/*/*/skills/last30days
#   CLAUDE_BIN          opcional (padrão: claude)
#   TENDENCIAS_NOW      só para teste (data no formato do `date -d`)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$ROOT"
CFG=config/tendencias.json
SEMANA="$(TZ=America/Sao_Paulo date -d "${TENDENCIAS_NOW:-now}" +%G-%V)"
REL="docs/tendencias/$SEMANA.md"
SAIDA="$ROOT/$REL"

alerta() {
  local msg="Tendências $SEMANA: $1"
  echo "FALHA: $msg" >&2
  if [ -n "${FUCO_URL:-}" ] && [ -n "${FUCO_KEY:-}" ]; then
    jq -n --arg m "$msg" --arg k "tendencias:$SEMANA:$(date +%s)" '{kind:"tendencias.falhou", message:$m, dedupeKey:$k}' \
      | curl -fsS -m 15 -X POST -H "Authorization: Bearer $FUCO_KEY" -H 'Content-Type: application/json' --data-binary @- "$FUCO_URL/v1/alerts" >/dev/null \
      || echo "FALHA: o alerta também falhou (core fora?)" >&2
  else
    echo "FALHA: FUCO_URL/FUCO_KEY vazias, sem alerta" >&2
  fi
  exit 1
}

if [ -f "$SAIDA" ]; then echo "$REL já existe; nada a fazer"; exit 0; fi
[ -n "${ANTHROPIC_API_KEY:-}" ] || alerta "ANTHROPIC_API_KEY vazia (o job não usa o login da assinatura)"

SKILL_DIR="${LAST30DAYS_SKILL_DIR:-$(ls -1dt "$HOME"/.claude/remote/plugins/*/*/skills/last30days 2>/dev/null | head -1 || true)}"
[ -n "$SKILL_DIR" ] && [ -d "$SKILL_DIR" ] || alerta "skill last30days não encontrada"

# Nichos: abas de categorias.json menos abasProibidas de agentes.json.
NICHOS="$(jq -r --slurpfile ag config/agentes.json '.abas[] | select(.slug as $s | ($ag[0].abasProibidas // []) | index($s) | not) | "- \(.nome)"' config/categorias.json)"
FONTES="$(jq -r '.fontes | join(",")' "$CFG")"
MODELO="$(jq -r '.modelo' "$CFG")"
ORCAMENTO="$(jq -r '.orcamentoUsd' "$CFG")"
TIMEOUT_MIN="$(jq -r '.timeoutMin' "$CFG")"

PROMPT="$(sed -e "s|{{SEMANA}}|$SEMANA|g" -e "s|{{SAIDA}}|$REL|g" -e "s|{{FONTES}}|$FONTES|g" -e "s|{{SKILL_DIR}}|$SKILL_DIR|g" -e "s|{{HOJE}}|$(TZ=America/Sao_Paulo date -d "${TENDENCIAS_NOW:-now}" +%F)|g" scripts/tendencias/prompt.md)"
PROMPT="${PROMPT//'{{NICHOS}}'/$NICHOS}"

echo "== tendências $SEMANA: fontes=$FONTES modelo=$MODELO orçamento=US\$$ORCAMENTO timeout=${TIMEOUT_MIN}min"
export TENDENCIAS_SAIDA="$SAIDA" LAST30DAYS_DEFAULT_SEARCH="$FONTES"
set +e
timeout -k 60 "${TIMEOUT_MIN}m" "${CLAUDE_BIN:-claude}" -p "$PROMPT" --bare \
  --model "$MODELO" --max-budget-usd "$ORCAMENTO" \
  --allowedTools "Bash,Read,Write,WebSearch" --add-dir "$SKILL_DIR" \
  --output-format text
rc=$?
set -e

falta=""
if [ -f "$SAIDA" ]; then
  for s in "# Tendências $SEMANA" "## Fontes" "## Em alta" "## Subindo" "## Ganchos e formatos que funcionam" "## Produtos citados"; do
    grep -qxF -- "$s" "$SAIDA" || falta="$falta, $s"
  done
fi
if [ "$rc" != 0 ] || [ ! -f "$SAIDA" ] || [ -n "$falta" ]; then
  rm -f "$SAIDA"
  [ "$rc" = 124 ] && alerta "passou de ${TIMEOUT_MIN} min (timeout)"
  [ "$rc" != 0 ] && alerta "claude saiu com código $rc (orçamento de US\$$ORCAMENTO, chave ou rede)"
  [ -n "$falta" ] && alerta "faltou seção obrigatória: ${falta#, }"
  alerta "arquivo não foi escrito"
fi

git add -- "$REL"
git commit -q -m "docs(tendencias): semana $SEMANA (P21)" -- "$REL"
git push -q origin HEAD:main || alerta "commit feito, mas o push falhou"
echo "ok: $REL"
