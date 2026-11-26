#!/bin/sh
# Cria um banco e um usuário por serviço. Roda só na primeira subida (volume pgdata vazio).
# As senhas vêm do .env (via environment do serviço postgres).
set -eu
criar() {
  usuario="$1"; banco="$2"; senha="$3"
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --dbname postgres \
    -v usuario="$usuario" -v banco="$banco" -v senha="$senha" <<'SQL'
CREATE ROLE :"usuario" LOGIN PASSWORD :'senha';
CREATE DATABASE :"banco" OWNER :"usuario";
REVOKE ALL ON DATABASE :"banco" FROM PUBLIC;
SQL
}
criar fuco      fuco      "$CORE_DB_PASSWORD"
criar n8n       n8n       "$N8N_DB_PASSWORD"
criar evolution evolution "$EVOLUTION_DB_PASSWORD"
criar paperclip paperclip "$PAPERCLIP_DB_PASSWORD"
