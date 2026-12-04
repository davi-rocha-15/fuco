#!/usr/bin/env bash
# Gera fonts/*.woff2 (subset pt-BR: Basic Latin + Latin-1 + pontuação tipográfica)
# a partir dos pacotes @fontsource (OFL). Rodar só quando mudar a lista; o resultado vai no git.
# Requer: fonttools e brotli (pip install fonttools brotli). Uso: scripts/subset-fonts.sh [caminho-do-pyftsubset]
set -euo pipefail
cd "$(dirname "$0")/.."
PYF="${1:-pyftsubset}"
U="U+0020-007E,U+00A0-00FF,U+2013,U+2014,U+2018,U+2019,U+201C,U+201D,U+2022,U+2026"
mkdir -p fonts
sub() { # pacote arquivo saída
  "$PYF" "node_modules/@fontsource/$1/files/$2" --unicodes="$U" --flavor=woff2 \
    --layout-features='kern,liga,ccmp,locl,mark,mkmk' --no-hinting --desubroutinize \
    --output-file="fonts/$3"
}
sub anton anton-latin-400-normal.woff2 anton-400.woff2
sub barlow-condensed barlow-condensed-latin-600-normal.woff2 barlow-condensed-600.woff2
sub barlow-condensed barlow-condensed-latin-700-normal.woff2 barlow-condensed-700.woff2
sub barlow-condensed barlow-condensed-latin-800-normal.woff2 barlow-condensed-800.woff2
sub barlow barlow-latin-400-normal.woff2 barlow-400.woff2
sub barlow barlow-latin-600-normal.woff2 barlow-600.woff2
ls -l fonts
