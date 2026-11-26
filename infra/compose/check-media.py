"""Falha se core, tts ou render-worker não montarem MEDIA_ROOT (do .env) em /midia.

Uso (lê o JSON de `docker compose ... config --format json` da entrada padrão):
  docker compose ... config --format json | MEDIA_ROOT=/mnt/... python3 -I check-media.py
"""
import json
import os
import sys

SERVICOS = ("core", "tts", "render-worker")


def main() -> int:
    media_root = os.environ.get("MEDIA_ROOT", "").rstrip("/")
    if not media_root:
        print("FALHA: MEDIA_ROOT vazio no .env", file=sys.stderr)
        return 1
    servicos = json.load(sys.stdin).get("services") or {}
    erros = []
    for nome in SERVICOS:
        vols = (servicos.get(nome) or {}).get("volumes") or []
        ok = any(
            v.get("type") == "bind"
            and str(v.get("source", "")).rstrip("/") == media_root
            and v.get("target") == "/midia"
            and not v.get("read_only")
            for v in vols
        )
        if ok:
            print(f"   {nome}: {media_root} -> /midia")
        else:
            erros.append(nome)
    for nome in erros:
        print(f"FALHA: {nome} não monta {media_root} em /midia (leitura e escrita)", file=sys.stderr)
    return 1 if erros else 0


if __name__ == "__main__":
    sys.exit(main())
