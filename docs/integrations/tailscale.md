# Tailscale (Funnel e Serve)

**Verificado em:** 2026-11-26 · **Status:** ✅ confirmado; ⚠️ **o plano grátis (Personal) é "só para uso não comercial"**

## Fontes
- https://tailscale.com/kb/1223/funnel
- https://tailscale.com/kb/1311/tailscale-funnel
- https://tailscale.com/kb/1242/tailscale-serve
- https://tailscale.com/kb/1153/enabling-https
- https://tailscale.com/pricing
- https://tailscale.com/kb/1282/docker e https://tailscale.com/docs/features/containers/docker/docker-params

## ⚠️ Plano
- Personal: US$ 0, até 6 usuários, dispositivos ilimitados, Funnel incluso. A página de preços diz que o plano é **"only suitable for non-commercial use"**.
- A Fuçô roda num MEI com fim comercial. **O Davi precisa decidir:** aceitar o risco, usar um plano pago do Tailscale ou trocar o acesso externo (ex.: Cloudflare Tunnel, grátis).

## Funnel (público: webhooks e OAuth)
- Requisitos: Tailscale ≥ 1.38.3, MagicDNS ligado, HTTPS Certificates ligado, e `nodeAttrs` com `"funnel"` na policy.
- **Portas: só 443, 8443 e 10000.** Só TLS.
- Endereço fixo: `https://<máquina>.<tailnet>.ts.net`. Só muda se o nome da máquina ou do tailnet mudar. Ligar HTTPS publica os nomes das máquinas no log de Certificate Transparency.
- O proxy HTTP **só aponta para `http://127.0.0.1:<porta>`** → os serviços expostos precisam publicar porta no loopback do host (`127.0.0.1:5678:5678`).
- Comandos:
  ```
  tailscale funnel --bg 5678                     # raiz → n8n
  tailscale funnel --bg --set-path=/oauth 8080   # (sintaxe inferida das flags; testar)
  tailscale funnel status
  tailscale funnel reset
  ```
  Com `--bg`, a configuração sobrevive a reboot. A doc **não diz** se o prefixo do caminho é removido antes de chegar ao backend → **expor o n8n na raiz** e testar outros caminhos.
- Banda: "limites não configuráveis", valores não publicados.
- Uma porta não pode ser Serve e Funnel ao mesmo tempo.

## Serve (privado: Painel Fuçô)
- `tailscale serve --bg --https=8443 localhost:<porta-do-painel>` → acessível só dentro do tailnet. O Serve aceita qualquer porta.
- **Não existe flag de bind num IP `100.x` específico.** O caminho documentado é deixar o Painel em `127.0.0.1` e expor com `tailscale serve`. Isso substitui a ideia do plano de "escutar só no IP do Tailscale".
- Atenção: Funnel em 443 (público) e Serve do Painel numa porta diferente (ex.: 8443), porque uma porta não pode ser os dois.

## Docker (opcional)
- `TS_AUTHKEY`, `TS_STATE_DIR` (volume persistente), `TS_HOSTNAME`, `TS_SERVE_CONFIG` (JSON para Serve/Funnel; montar o **diretório**, não o arquivo).
- Recomendação: rodar o Tailscale **no host** (não em container), que é como o Davi já usa.

## O que NÃO existe
- Domínio próprio no Funnel (só `*.ts.net`).
- Portas arbitrárias no Funnel.
- Funnel apontando para um alvo que não seja `127.0.0.1`.
