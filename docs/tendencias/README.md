# Tendências semanais (P21)

Um arquivo por semana ISO: `AAAA-SS.md` (ex.: `2026-49.md`). O job do host escreve o arquivo e faz commit e push só dele. O core lê o mais recente em `GET /v1/tendencias` (até 14 dias, contados do domingo que fecha a semana). Os agentes da P22/P23 usam essa rota.

- Timer: `fuco-tendencias.timer` do **usuário davi** (`systemctl --user`), domingo 06:00 de Brasília, `Persistent=true`.
- Job: `scripts/tendencias/run.sh` + `scripts/tendencias/prompt.md`, configurado em `config/tendencias.json` (fontes, modelo, orçamento, timeout).
- Nichos: as abas de `config/categorias.json` menos `abasProibidas` de `config/agentes.json` (hoje sem Saúde).
- Formato fixo: `# Tendências AAAA-SS`, `## Fontes`, `## Em alta`, `## Subindo`, `## Ganchos e formatos que funcionam` e `## Produtos citados`. Se faltar uma seção, o arquivo é apagado e sai o alerta `tendencias.falhou` no Telegram.

## Verificado em 2026-12-02

**Claude Code agendado.** O login desta máquina é do plano **Pro**. A doc não deixa claro que a assinatura pode ser usada por um timer. Os [termos de consumidor](https://www.anthropic.com/legal/consumer-terms), na seção 3, item 7, proíbem o acesso automatizado *"except when you are accessing our Services via an Anthropic API Key or where we otherwise explicitly permit it"*. Decisão do Davi: **usar chave da API**. O job roda `claude -p --bare`. O modo `--bare` nunca lê o login da assinatura e exige `ANTHROPIC_API_KEY`. Sem a chave, o `run.sh` nem chama o `claude`.

**Fontes do last30days.** Lidas no `SKILL.md` da skill instalada e em páginas oficiais.

| Fonte | Chave | Uso automatizado semanal | No job |
|---|---|---|---|
| Hacker News (Algolia) | não | API pública. A página da API não traz termos nem limites | **sim** |
| Polymarket (Gamma) | não | Permitido. A doc diz *"Public market data is available without credentials."* | **sim** |
| Busca na web do Claude (WebSearch) | a mesma chave da API | Ferramenta da própria Anthropic. É cobrada junto com a chave | **sim** (até 3 buscas por nicho) |
| Reddit (caminho grátis) | não | **Não conferido**: as páginas de termos recusaram a leitura automática. O User Agreement proíbe coleta sem autorização, e a Fuçô é comercial | não |
| YouTube (yt-dlp) | não | **Não**: o `robots.txt` bloqueia `/results` e `/youtubei/` para qualquer robô | não |
| TikTok e Instagram (ScrapeCreators) | sim | 10.000 chamadas grátis, depois pago por uso | não |
| X, Brave, Perplexity, OpenRouter, Parallel | sim | Pagos | não |

Para ligar uma fonte, edite `fontes` em `config/tendencias.json`. Antes, confira os termos dela.

**Consumo.** Cada execução tem `--max-budget-usd` (`orcamentoUsd`, US$ 3), `timeout` de `timeoutMin` (60 min) e `TimeoutStartSec=90min` no systemd. O modelo é o `sonnet`. Ponha também um limite de gasto mensal na chave, no Console da Anthropic.

## Instalação (uma vez, pelo Davi)

1. Crie uma chave em <https://console.anthropic.com/settings/keys> e ponha um limite de gasto em *Limits*. A chave **nunca** entra no git.
2. Crie o arquivo de ambiente do job. A chave é digitada sem eco e não fica no histórico do shell:

   ```bash
   mkdir -p ~/.config/fuco && install -m 600 /dev/null ~/.config/fuco/tendencias.env
   ```

   ```bash
   read -rsp 'Chave da API da Anthropic: ' K && printf 'ANTHROPIC_API_KEY=%s\n' "$K" >> ~/.config/fuco/tendencias.env && unset K && echo
   ```

   ```bash
   printf 'FUCO_URL=http://127.0.0.1:18080\nFUCO_KEY=%s\n' "$(grep '^ADMIN_KEY=' ~/fuco/.env | cut -d= -f2-)" >> ~/.config/fuco/tendencias.env
   ```

3. Faça a primeira configuração do last30days, de forma interativa e uma vez só. Ela usa o seu login normal do Claude Code, com você na frente:

   ```bash
   cd ~/fuco && claude "/last30days:last30days achadinhos de casa no Brasil"
   ```

   - "How would you like to set up?" → **Skip for now**. Isso grava `SETUP_COMPLETE=true` e `BROWSER_CONSENT=false` em `~/.config/last30days/.env`. Nenhum cookie é lido.
   - Se ele perguntar sobre X ou cookies do navegador → **não**.
   - "Want to add TikTok and Instagram?" (ScrapeCreators) → **Skip for now**.
   - Depois da pesquisa, saia com `/exit`.
   - Para conferir, rode `grep -E 'SETUP_COMPLETE|BROWSER_CONSENT' ~/.config/last30days/.env`. A saída deve ser `SETUP_COMPLETE=true` e `BROWSER_CONSENT=false`.

Os passos abaixo (o clone do job, as units e o `TENDENCIAS_HOST_DIR`) ficaram feitos pelo Claude na P21.

```bash
git clone -q git@github.com:davi-rocha-15/fuco.git ~/.local/share/fuco-tendencias
mkdir -p ~/.config/systemd/user && cp ~/fuco/infra/systemd/fuco-tendencias.{service,timer} ~/.config/systemd/user/
systemctl --user daemon-reload && systemctl --user enable --now fuco-tendencias.timer
# .env do compose: TENDENCIAS_HOST_DIR=/home/davi/.local/share/fuco-tendencias/docs/tendencias
```

## Operação

- Próxima execução: `systemctl --user list-timers fuco-tendencias.timer`
- Rodar agora: `systemctl --user start fuco-tendencias.service` (leva minutos). Se o arquivo da semana já existe, o job não faz nada.
- Log: `journalctl --user -u fuco-tendencias.service -n 100`
- Ler pelo core: `curl -s -H "Authorization: Bearer $ADMIN_KEY" http://127.0.0.1:18080/v1/tendencias | jq -r .markdown`
- O job roda num clone só dele (`~/.local/share/fuco-tendencias`), que antes de cada execução volta a ser igual ao `origin/main`. Assim ele nunca commita no branch em que você estiver trabalhando em `~/fuco`. Para ver o arquivo em `~/fuco`, rode `git pull`.
