"""Falha se alguma porta da Fuçô estiver publicada fora de 127.0.0.1.

Uso (lê JSON da entrada padrão):
  docker compose ... config --format json | python3 -I check-ports.py config
  docker compose ... ps --format json     | python3 -I check-ports.py ps

Regra: host_ip tem que ser 127.0.0.1. Exceção única: o serviço `painel` pode usar
o IP da LAN (variável LAN_IP). 0.0.0.0, `::` e porta sem host_ip são sempre recusados.
`network_mode: host` também é recusado (publicaria tudo no host).
"""
import json
import os
import sys

LOOPBACK = "127.0.0.1"
NUNCA = {"", "0.0.0.0", "::", "[::]"}


def permitido(servico: str, ip: str, lan: str) -> bool:
    if ip == LOOPBACK:
        return True
    return servico == "painel" and lan not in NUNCA and ip == lan


def portas_config(dados):
    for nome, svc in (dados.get("services") or {}).items():
        if svc.get("network_mode") == "host":
            yield nome, "network_mode=host", None
        for p in svc.get("ports") or []:
            if p.get("published"):
                yield nome, (p.get("host_ip") or "").strip(), p.get("published")


def portas_ps(texto):
    texto = texto.strip()
    linhas = json.loads(texto) if texto.startswith("[") else [json.loads(l) for l in texto.splitlines() if l.strip()]
    for c in linhas:
        for p in c.get("Publishers") or []:
            if p.get("PublishedPort"):
                yield c.get("Service", "?"), (p.get("URL") or "").strip(), p.get("PublishedPort")


def main() -> int:
    modo = sys.argv[1] if len(sys.argv) > 1 else "config"
    lan = os.environ.get("LAN_IP", "").strip()
    texto = sys.stdin.read()
    itens = portas_config(json.loads(texto)) if modo == "config" else portas_ps(texto)
    ruins = []
    total = 0
    for servico, ip, porta in itens:
        total += 1
        ok = porta is not None and permitido(servico, ip, lan)
        mostra = ip or "0.0.0.0 (sem host_ip)"
        print(f"   {servico}: {mostra}:{porta} {'ok' if ok else 'ABERTA PARA FORA'}")
        if not ok:
            ruins.append(f"{servico} {mostra}:{porta}")
    if ruins:
        print("porta aberta para fora de 127.0.0.1: " + "; ".join(ruins), file=sys.stderr)
        return 1
    if total == 0:
        print("   nenhuma porta publicada")
    return 0


if __name__ == "__main__":
    sys.exit(main())
