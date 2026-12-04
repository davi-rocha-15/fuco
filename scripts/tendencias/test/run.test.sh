#!/usr/bin/env bash
# Testes do run.sh (P21) com `claude`, `curl` e remoto git falsos. Uso: bash scripts/tendencias/test/run.test.sh
set -euo pipefail
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
falhas=0
ok() { echo "ok   $1"; }
nok() { echo "FALHA $1" >&2; falhas=$((falhas + 1)); }

# Repo de teste: só o que o run.sh usa, com um remoto bare para o push.
prepara() {
  rm -rf "$T/repo" "$T/remoto.git" "$T/bin" "$T/log"; mkdir -p "$T/repo/config" "$T/repo/scripts" "$T/repo/docs/tendencias" "$T/bin" "$T/log"
  cp "$SRC"/config/{categorias,agentes,tendencias}.json "$T/repo/config/"
  cp -r "$SRC/scripts/tendencias" "$T/repo/scripts/"
  touch "$T/repo/docs/tendencias/.gitkeep"
  git init -q --bare -b main "$T/remoto.git"
  git -C "$T/repo" init -q -b main
  git -C "$T/repo" -c user.name=t -c user.email=t@t add -A
  git -C "$T/repo" -c user.name=t -c user.email=t@t commit -qm init
  git -C "$T/repo" remote add origin "$T/remoto.git"
  git -C "$T/repo" push -q origin main
  # claude falso: registra a chamada e escreve $TENDENCIAS_SAIDA conforme FAKE_MODO.
  cat > "$T/bin/claude" <<'FAKE'
#!/usr/bin/env bash
printf '%s\n' "$@" > "$LOG/claude.args"
echo x >> "$LOG/claude.calls"
secoes='## Fontes\n- hackernews: ok\n\n## Em alta\n- a\n\n## Subindo\n- b\n\n## Ganchos e formatos que funcionam\n- c\n\n## Produtos citados\n- d\n'
[ "$FAKE_MODO" = sem_fontes ] && secoes="${secoes/'## Fontes'/'## Fonts'}"
printf "# Tendências %s\n\n$secoes" "$SEMANA_ESPERADA" > "$TENDENCIAS_SAIDA"
[ "$FAKE_MODO" = erro ] && exit 3
exit 0
FAKE
  cat > "$T/bin/curl" <<'FAKE'
#!/usr/bin/env bash
printf '%s\n' "$@" >> "$LOG/curl.calls"; case " $* " in *' @- '*) cat >> "$LOG/curl.calls"; echo >> "$LOG/curl.calls";; esac; echo '---' >> "$LOG/curl.calls"
echo '{"enviado":true}'
FAKE
  chmod +x "$T/bin/claude" "$T/bin/curl"
}

roda() {
  ( cd "$T/repo" && env PATH="$T/bin:$PATH" LOG="$T/log" FAKE_MODO="$1" SEMANA_ESPERADA=2026-49 \
      TENDENCIAS_NOW="2026-12-06 06:00" LAST30DAYS_SKILL_DIR="$T" FUCO_URL=http://core FUCO_KEY=k ANTHROPIC_API_KEY=sk-teste \
      GIT_AUTHOR_NAME=t GIT_AUTHOR_EMAIL=t@t GIT_COMMITTER_NAME=t GIT_COMMITTER_EMAIL=t@t \
      bash scripts/tendencias/run.sh ) > "$T/log/saida" 2>&1
}
chamadas() { [ -f "$T/log/$1.calls" ] && grep -c . "$T/log/$1.calls" | head -1 || echo 0; }

# (a) todas as seções → arquivo da semana criado, commit só dele e push.
prepara; echo 'outra coisa' > "$T/repo/sujo.txt"
if roda ok; then
  [ -f "$T/repo/docs/tendencias/2026-49.md" ] && ok "a: 2026-49.md criado" || nok "a: arquivo não criado"
  [ "$(git -C "$T/remoto.git" log -1 --format=%s main)" = "docs(tendencias): semana 2026-49 (P21)" ] && ok "a: commit no remoto" || nok "a: commit/push"
  [ "$(git -C "$T/remoto.git" show --name-only --format= main)" = "docs/tendencias/2026-49.md" ] && ok "a: commit só do arquivo" || nok "a: commit levou outros arquivos"
  grep -qx -- '--bare' "$T/log/claude.args" && grep -qx -- '--max-budget-usd' "$T/log/claude.args" && ok "a: claude com --bare e --max-budget-usd" || nok "a: flags do claude"
  grep -q 'Casa' "$T/log/claude.args" && ! grep -q '^- Saúde' "$T/log/claude.args" && ok "a: nichos sem a aba proibida" || nok "a: nichos"
  [ "$(chamadas curl)" = 0 ] && ok "a: sem alerta" || nok "a: alertou sem falha"
else nok "a: run.sh saiu com erro: $(cat "$T/log/saida")"; fi

# (b) sem ## Fontes → arquivo removido, 1 alerta, saída != 0, nada no remoto.
prepara
if roda sem_fontes; then nok "b: deveria sair com erro"; else ok "b: saiu com erro"; fi
[ ! -f "$T/repo/docs/tendencias/2026-49.md" ] && ok "b: parcial removido" || nok "b: parcial ficou"
[ "$(chamadas claude)" = 1 ] && grep -q '/v1/alerts' "$T/log/curl.calls" && [ "$(grep -c '^---$' "$T/log/curl.calls")" = 1 ] && ok "b: 1 alerta" || nok "b: alerta"
grep -q 'tendencias.falhou' "$T/log/curl.calls" && ok "b: kind tendencias.falhou" || nok "b: kind"
[ "$(git -C "$T/remoto.git" log --oneline main | wc -l)" = 1 ] && ok "b: nada empurrado" || nok "b: empurrou"

# (b2) claude sai com erro (timeout, orçamento) → também alerta e não grava.
prepara
roda erro && nok "b2: deveria sair com erro" || ok "b2: saiu com erro"
[ ! -f "$T/repo/docs/tendencias/2026-49.md" ] && [ "$(grep -c '^---$' "$T/log/curl.calls")" = 1 ] && ok "b2: removido e 1 alerta" || nok "b2"

# (c) arquivo da semana já existe → não chama o claude.
prepara; echo '# já existe' > "$T/repo/docs/tendencias/2026-49.md"
roda ok && ok "c: saiu ok" || nok "c: saiu com erro"
[ "$(chamadas claude)" = 0 ] && ok "c: claude não chamado" || nok "c: chamou o claude"
[ "$(cat "$T/repo/docs/tendencias/2026-49.md")" = '# já existe' ] && ok "c: não sobrescreveu" || nok "c: sobrescreveu"

# (d) sem ANTHROPIC_API_KEY → não roda (nunca cai na assinatura) e alerta.
prepara
( cd "$T/repo" && env -u ANTHROPIC_API_KEY PATH="$T/bin:$PATH" LOG="$T/log" FAKE_MODO=ok SEMANA_ESPERADA=2026-49 TENDENCIAS_NOW="2026-12-06 06:00" LAST30DAYS_SKILL_DIR="$T" FUCO_URL=http://core FUCO_KEY=k bash scripts/tendencias/run.sh ) > "$T/log/saida" 2>&1 && nok "d: deveria falhar" || ok "d: falhou sem chave"
[ "$(chamadas claude)" = 0 ] && [ "$(grep -c '^---$' "$T/log/curl.calls")" = 1 ] && ok "d: sem claude, 1 alerta" || nok "d"

[ "$falhas" = 0 ] && echo "TUDO OK" || { echo "$falhas falha(s)" >&2; exit 1; }
