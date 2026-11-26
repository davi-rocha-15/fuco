#!/bin/sh
# Uso: rodar_filme.sh N  -> roda o Gemini CLI (Flash, chave grátis) com promptN.txt e mede tempo/RAM/CPU.
cd "$(dirname "$0")"
set -a; . /home/davi/fuco/.env; set +a
../medir.sh "filme$1" gemini -m "${MODELO:-gemini-3.6-flash}" --approval-mode yolo --include-directories /home/davi/lemo-opuscar --output-format stream-json -p "$(cat prompt$1.txt)" > "filme$1.jsonl" 2> "filme$1.err"
tail -3 "filme$1.err"
