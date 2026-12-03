# Fuçô — Documento de Planejamento

**Data:** 2026-11-25 · **Base:** `docs/superpowers/specs/2026-11-25-fuco-agencia-afiliados-design.md` (design aprovado)
**Prompts de construção:** `docs/superpowers/plans/2026-11-25-fuco-fase1.md` e `docs/superpowers/plans/2026-11-25-fuco-fases-2-4.md`

> Números de custo, tempo e recursos são **estimativas** até o teste descartável (prompt P01) medir os valores reais. A verificação das integrações (P00) está em `docs/integrations/`, e as decisões do Davi sobre ela (2026-11-26) estão na §5.12 do spec e já aplicadas aqui. **A P01 mediu** TTS, render do vídeo 2, RAM da máquina e cota do Gemini (`docs/integrations/medicoes-p01.md`); os números abaixo marcados "medido na P01" são reais, e os demais seguem como estimativa. O vídeo 1 foi adiado para a escada de desbloqueio (só com chave paga).
>
> **Atualizado em 2026-12-01 (Task D2):** a Fase 2 passou a ser métricas, tendências, agentes que só recomendam, YouTube Shorts, carrosséis e TikTok (§8). O ML foi para a Fase 3. Decisões no §5.13 do spec e verificação das APIs em `docs/integrations/fase2-verificacao.md`.

---

## 1. Visão geral

A Fuçô é uma agência de afiliados de achadinhos que roda sozinha no servidor do Davi. Ela funciona assim:

1. Um **Pesquisador** escolhe produtos em alta.
2. Cada **esteira** (Shopee, Mercado Livre e TikTok Shop, este desligado por flag) gera o link de afiliado da sua plataforma e extrai preço e fotos.
3. Os **Criativos** fazem uma vez, por produto, as fotos e até 3 vídeos.
4. O **Revisor** confere o pacote, e o **Davi aprova** pelo Telegram ou pelo Painel.
5. O **Agendador** e o **Publicador** soltam o conteúdo no grupo do WhatsApp, no Instagram, no YouTube e no TikTok.
6. A **vitrine** reúne os links e conta os cliques, e o **Atendente** responde comentários e mensagens privadas.

O dinheiro só é gasto depois de existir receita, controlado pelo **controlador de orçamento**.

### 1.1 Arquitetura

```mermaid
flowchart LR
  subgraph Servidor["Servidor Ubuntu (Docker Compose)"]
    PC["Paperclip<br/>agentes (Gemini CLI)"]
    CORE["Fuçô Core<br/>API + regras + orçamento"]
    DB[("Postgres")]
    N8N["n8n<br/>horários, polling, integrações"]
    EVO["Evolution API 2.3.8<br/>chip dedicado"]
    VS["TTS local<br/>Kokoro-82M (ou a escolhida na P01)"]
    RQ["Fila de render<br/>Remotion / lemo-opuscar"]
    PAINEL["Painel Fuçô<br/>(só na rede local)"]
    MIDIA[("Mídia: SSD 480 GB")]
  end
  PI["Raspberry Pi<br/>vigia + backup"]
  TG["Bot Telegram<br/>aprovações e alertas<br/>(long polling)"]
  CF["Cloudflare Workers<br/>vitrine + /r/ + D1"]
  GEM["Gemini API"]
  FAL["fal (vídeo 3)<br/>desligado no modo zero"]
  SH["Shopee Affiliate API"]
  ML["Portal de afiliados ML<br/>(Playwright + fallback)"]
  IG["Instagram API"]
  YT["YouTube Data API"]
  TT["TikTok Content Posting<br/>(rascunho)"]
  WA["Grupo WhatsApp"]

  PC -- "CLI fuco" --> CORE
  PC --> GEM
  CORE --> DB
  CORE --> MIDIA
  N8N <--> CORE
  N8N <-->|"getUpdates e envio"| TG
  N8N --> EVO --> WA
  N8N -->|"publica e faz polling"| IG & YT & TT
  CORE --> SH
  CORE --> ML
  CORE --> VS
  CORE --> RQ --> MIDIA
  CORE -. flag .-> FAL
  CORE -- "deploy e puxa cliques" --> CF
  PAINEL --> CORE
  PI -- ping / backup --> Servidor
  PI --> TG
```

**Sem entrada pública [decisão do Davi]:** todas as setas que cruzam a internet partem do servidor (saída). Não há webhook vindo de fora, nem Tailscale Funnel. O OAuth de cada rede é feito uma vez, por um túnel temporário (cloudflared quick tunnel) encerrado logo depois. O Painel só abre na rede local. Fora de casa, o Davi usa o Telegram e o app do Claude.

## 2. Divisão de responsabilidades

| Camada | Faz | Não faz |
|---|---|---|
| **Paperclip** (agentes no Gemini CLI) | Decide e cria: escolhe produtos, escreve roteiros e legendas, monta o pacote (o vídeo 1 só pela escada, com chave paga), conversa no Atendente. Cada agente tem um orçamento **simbólico em USD** no Paperclip, que não é a trava de gasto (a trava é a chave do Gemini sem faturamento) | Não grava no banco direto. Usa só a CLI `fuco`, que passa pelas regras do Core |
| **Fuçô Core** | Guarda as regras que não podem falhar: validação de link por plataforma, isolamento por esteira, rechecagem de preço, teto de gasto **e de requisições de IA**, flags, rótulos obrigatórios. Expõe a API para agentes, n8n e Painel. Tem as integrações da Shopee e do ML, a extração e a fila de render | Não tem "criatividade" e não chama redes sociais |
| **n8n** | Cron, polling do Telegram (um único workflow de entrada), Evolution (webhook só na rede interna do Docker), APIs do Instagram, YouTube e TikTok, coleta de métricas, polling de comentários e mensagens para o Atendente | Não aplica regras de negócio. Toda decisão passa pelo Core. Não recebe nada da internet |
| **Painel Fuçô** | Links manuais, esteira, aprovação, edição, orçamento, flags, auditoria. Só na rede local; rodapé com o aviso de uso da Evolution API | Não fura regras do Core (usa a mesma API) |
| **Raspberry Pi** | Vigia externo, backup noturno via rclone, Wake-on-LAN | Render, IA, navegador, banco, n8n |

## 3. Fluxo de ponta a ponta

```mermaid
sequenceDiagram
  autonumber
  participant P as Pesquisador
  participant E as Esteira (Link+Extrator)
  participant C as Criativos
  participant R as Revisor
  participant Core
  participant TG as Davi (Telegram/Painel)
  participant A as Agendador
  participant Pub as Publicador (n8n)
  P->>Core: fuco produto criar (lista priorizada)
  Core-->>E: tarefa por plataforma (Paperclip)
  E->>Core: fuco link gravar (validado por plataforma)
  E->>Core: fuco extrair (preço, preço cheio, fotos)
  C->>Core: fuco criativo (fotos, v2 local; v1/v3 se o orçamento liberar)
  R->>Core: fuco revisar (regras + texto)
  Core->>TG: pacote do produto [Aprovar / Rejeitar / Refazer]
  TG->>Core: decisão (ou link do ML colado no fallback)
  Core->>A: pacote aprovado
  A->>Core: itens de agenda por rede
  Pub->>Core: antes de postar, rechecar preço
  alt preço mudou
    Core->>C: re-render v2 + novo pacote
  else ok
    Pub->>Pub: publica (auto ou rascunho/aviso)
    Pub->>Core: publicação registrada
  end
  Note over Core: vitrine reconstruída e cliques coletados
```

## 4. Modelo de dados (resumo)

```mermaid
erDiagram
  products ||--o{ listings : "1 por plataforma"
  products ||--o{ media : tem
  products ||--o{ creatives : tem
  products ||--o{ captions : tem
  products ||--o{ approval_packages : tem
  approval_packages ||--o{ approval_items : contém
  approval_packages ||--o{ schedule_items : gera
  schedule_items ||--o| publications : vira
  publications ||--o{ metrics : coleta
  listings ||--o{ clicks : recebe
  listings ||--o{ price_checks : histórico
  conversations }o--|| products : "sobre (opcional)"
  revenue_entries }o--|| budget_months : alimenta
  spend_ledger }o--|| budget_months : consome
```

| Tabela | Campos-chave |
|---|---|
| `products` | id, title, category, research_reason, vitrine_number, status, last_worked_at |
| `listings` | id, product_id, **platform** (`shopee`/`ml`/`tiktok`), source_url, affiliate_url, price_cents, original_price_cents, price_checked_at, link_source (`generated`/`manual`, decisão do Davi na P04), único (product_id, platform) |
| `media` | id, product_id, kind, path, sha256, source_url, deleted_at |
| `creatives` | id, product_id, kind (`photo`/`v1`/`v2`/`v3`), platform (só o v2 quando o preço difere), media_id, price_snapshot_cents, status |
| `captions` | id, product_id, network (`instagram`/`youtube`/`tiktok`/`whatsapp`), text, hashtags, has_publi, ai_label |
| `approval_packages` / `approval_items` | versão, status (`pending`/`approved`/`rejected`/`redo`), comentário, decisão por peça |
| `schedule_items` / `publications` | network, platform, scheduled_at, mode (`auto`/`semi`), status, external_id, erro |
| `clicks` / `metrics` | por listing e por publicação |
| `revenue_entries` | platform, month, amount_cents, status (`pending`/`confirmed`/`reversed`), source (`api`/`manual`) |
| `spend_ledger` / `budget_months` | provider, feature, amount_cents / month, cap_cents |
| `feature_flags` | key, enabled |
| `conversations` | network, external_user, inbound, outbound, intent, links_sent, product_id |
| `esteira_keys` | chave de API por esteira, presa a **uma** plataforma |

## 5. Ferramentas: local × API, com custos

| Função | Escolha | Roda neste servidor sem GPU? | Custo |
|---|---|---|---|
| Orquestração | Paperclip | Sim | R$ 0 |
| Cérebro dos agentes | Gemini. **Modo zero: só modelos Flash**; o modelo melhor (roteiro e revisão) só entra pela escada de desbloqueio | API | Plano gratuito no modo zero: **20 requisições/dia por modelo Flash** (medido na P01; a doc do CLI dizia 250, e tentativas com erro 503 também contam), chave num projeto **sem faturamento vinculado** (garantia de R$ 0). O Google usa os dados do plano gratuito para melhorar os produtos dele. Pago: pré-pago mínimo de US$ 5, sem recarga automática |
| Automações | n8n self-hosted | Sim | R$ 0 |
| WhatsApp | Evolution API **2.3.8** (presa; a 2.4+ exige licença) | Sim | R$ 0 (chip já existe) |
| TTS PT-BR | **Kokoro-82M** (Apache-2.0), voz `pf_dora`, como principal; **Piper** `pt_BR-cadu-medium` (GPLv3 no código, voz com dados CC0) como reserva (P01, `docs/integrations/tts.md`). **Escolha final pendente da audição do Davi.** espeak-ng é GPLv3 (uso interno, sem distribuição) | Sim (P01: ~0,6× o tempo real, 1,6 GB de pico) | R$ 0 |
| Vídeo 2 | Remotion. **Licença confirmada na P00:** grátis para empresa de 1 pessoa, automação incluída | Sim | R$ 0 |
| Vídeo 1 | Agente + lemo-opuscar, render no navegador. **Adiado:** degrau da escada (P27), só com chave paga. Licença do lemo-opuscar **a confirmar** (filmes comerciais ok; docs CC BY-NC; permissão extra lida como cobrindo agente, sem confirmação) | Sim, lento (render por software) | R$ 2,50–8 por filme em IA **[não medido: na P01 a cota grátis acabou antes do 1º filme; mede no Step 0 da P27]** |
| Vídeo 3 | fal: 2–3 imagens + clipe de 5 s em 480p | Não (API) | R$ 2–3 por vídeo |
| Tendências | last30days, 1 vez por semana, numa sessão headless do Claude Code agendada por systemd timer. Sem chave: HN, Polymarket, YouTube (yt-dlp), Reddit | Sim (Python 3.12+, yt-dlp) | R$ 0 (TikTok/Instagram via ScrapeCreators e X ficam desligados; a ScrapeCreators cobra depois de 10 mil chamadas) |
| LLM dos agentes da Fase 2 | Groq `openai/gpt-oss-120b`, no mesmo contador do Core (1.000 req/dia medidos). Gemini desligado | API | R$ 0 |
| Vídeo realista (P27) | fal, Runway ou Replicate, imagem → vídeo, com a foto real composta por cima | Não (API) | US$ 0,025–0,15 por segundo de clipe (tabela de 2026-12-01) |
| SEO | OpenSEO (DataForSEO) | API | Pago por uso; desligado até liberar |
| Vitrine | Cloudflare Workers com arquivos estáticos + rota `/r/` + D1 (`*.workers.dev`) | — | R$ 0 (100 mil requisições/dia na rota `/r/`; arquivos estáticos ilimitados) |
| Acesso externo | **Nenhuma entrada pública.** Polling para Telegram e Instagram; cliques puxados do D1. OAuth uma vez por cloudflared quick tunnel, encerrado logo depois | Sim | R$ 0 |
| Aprovação e alertas | Bot do Telegram (long polling) | — | R$ 0 |

### 5.1 Custo mensal por volume (depois do desbloqueio)

| Volume | Vídeo 1 | Vídeo 3 | IA dos agentes | **Total/mês** | Cabe no teto? |
|---|---|---|---|---|---|
| Modo zero (fotos + v2) | — | — | gratuito | **R$ 0** | Sim |
| 1 produto/dia | R$ 75–240 | R$ 60–90 | ~R$ 15 | **R$ 150–345** | Cabe em R$ 300 só na faixa baixa; cabe em R$ 1.000 |
| 3 produtos/dia | R$ 225–720 | R$ 180–270 | ~R$ 45 | **R$ 450–1.035** | Só com teto de R$ 1.000 e na faixa baixa |
| 5 produtos/dia | R$ 375–1.200 | R$ 300–450 | ~R$ 75 | **R$ 750–1.725** | Não. O controlador corta o v1/v3 |

O controlador de orçamento faz o volume caber no teto. O teto do mês é a menor destas duas: a comissão confirmada do mês anterior ou R$ 1.000.

## 6. Recursos do servidor (estimativa; RAM da máquina, TTS e render medidos na P01)

| Serviço | RAM típica | Pico |
|---|---|---|
| Postgres | 0,3 GB | 0,5 GB |
| n8n | 0,4 GB | 0,8 GB |
| Paperclip + 1–2 Gemini CLI | 0,8 GB | 2 GB |
| Evolution | 0,3 GB | 0,5 GB |
| Core + Painel | 0,3 GB | 0,5 GB |
| TTS (Kokoro-82M carregado) | 0,5 GB (não medido) | **1,6 GB** (medido na P01) |
| Render (Chromium, Remotion ou lemo) | 1,5 GB | 3 GB |
| Playwright (ML) | 0,5 GB | 1 GB |

- **Memória disponível (medido na P01):** **13 GiB de RAM visíveis ao Linux + 3 GiB de swap**, não 16 GB (o resto deve ser a reserva do vídeo integrado, não verificado). No dia da medição, outros serviços do host (`agencia-postgres`, `fenix-farm`) já usavam ~5 GiB.
- **Regra:** a fila de trabalhos pesados (TTS, render, Playwright) roda **um por vez**, com `nice`. Serviços fixos no pico: ~4,3 GB (Postgres, n8n, Paperclip, Evolution, Core). Somando o maior trabalho pesado (render, 3 GB) e o TTS carregado (0,5 GB), fica em **~8 GB**, dentro dos 13 GiB, mas com pouca folga se os outros ~5 GiB do host continuarem rodando. Não contar com o swap para o render. (Com o Kokoro, o TTS caiu de ~4 GB para 1,6 GB de pico, medido na P01. O render de um V2 "hello world" de 30 s no Remotion deu 1,4 GB de pico.)
- **Tempos medidos na P01 (Athlon Gold 3150G, 4 threads), base da fila:**
  - render do vídeo 2: **~37 s por 30 s de vídeo** (1080×1920, 30 fps, "hello world"; ~1,2× o tempo real, CPU médio de 2 threads). Um V2 real com fotos e legendas deve pesar mais; a fila usa timeout de 5 min por job;
  - TTS: **~14 s por voz** no Kokoro (~23 s de áudio), mais ~7 s para carregar o modelo; o Piper (reserva) leva ~2 s;
  - por produto: TTS + 1 ou 2 renders de v2 + prévias de 720p ≈ **1–2 min**. Para 3 produtos por dia, **menos de 10 min de fila**, que cabe com folga na madrugada;
  - vídeo 1: **não medido** (adiado; a estimativa de 30–60 min fica para o Step 0 da P27).
- **Disco:** uns 60 MB por produto (fotos, áudio, 3 vídeos). Com 3 por dia, dá cerca de 5,4 GB por mês.
- **Limpeza:** os vídeos são apagados 60 dias depois da publicação, e as fotos e miniaturas ficam. Assim o uso estabiliza perto de 12 GB, bem abaixo dos ~417 GB livres do SSD de mídia. A limpeza apaga só o arquivo, nunca o post.

## 7. Riscos e mitigação

| Risco | Prob. | Impacto | Mitigação |
|---|---|---|---|
| Chip do WhatsApp banido (API não oficial) | Média | Grupo fora do ar | Ritmo humano entre envios, só grupo com opt-in por link, chip reserva depois da 1ª receita, detecção de desconexão com alerta, troca rápida do número |
| WhatsApp muda o protocolo e a Evolution 2.3.8 para de funcionar | Média | Grupo fora do ar | A versão fica presa na 2.3.8 de propósito (a 2.4+ exige ativação de licença com coleta de dados). Se o protocolo mudar, atualizar para a 2.4 com licença, com o Davi aceitando a ativação |
| Licença de TTS impede uso comercial | Baixa (após a P01) | Narração precisa ser refeita | VoiceStudio/OmniVoice descartado (pesos não comerciais). Kokoro-82M é Apache-2.0; a P01 registra a licença do código e dos pesos da engine escolhida. espeak-ng (GPLv3) só em uso interno, sem distribuir a imagem |
| Instagram não aceita upload direto | Média | Vídeo precisa de URL pública | A P15 testa o login do Facebook (upload resumable). Senão, URL temporária só durante a publicação, apagada logo depois |
| Paperclip pausa agentes por custo desconhecido | Média | Esteira para | Orçamento simbólico em USD por agente; a P12 testa o comportamento antes de ligar |
| Conta de afiliado do ML afetada pela automação | Baixa a média | Perde comissões do ML | Playwright com baixo volume e ritmo humano, sem contornar CAPTCHA, fallback manual automático. O Davi aceitou o risco |
| App do TikTok não aprovado para `video.upload` | Média | TikTok semiautomático | Plano C: vídeo pelo Telegram e upload manual |
| YouTube deixa vídeos privados | Baixa (revision history de 2026-11-02 acabou com a trava) | Shorts semiautomático | 1º Short real pela prévia no Telegram (P24). Se sair privado, vira modo aviso |
| Refresh token do YouTube expira | Média se o app ficar em Testing (7 dias) | Shorts param | App em Personal ou External publicado (P24); erro de token pausa o canal e avisa no Telegram |
| App do TikTok recusado por ser "de uso pessoal" | Média | TikTok fica no plano C | A descrição do app apresenta a Fuçô como serviço, com a vitrine pública, `/privacidade` e `/termos`; demonstração no Sandbox (P28) |
| Insights de story perdidos (só existem por 24 h) | Média | Story sem métrica | Polling com a última coleta antes de 23 h; falha vira alerta (P20) |
| Agente propõe mudança ruim de config | Média | Queda de alcance | Agentes só recomendam; toda mudança passa pela aprovação no Telegram e fica registrada (P22, P23, P26) |
| Vídeo realista mostra o que o produto não faz | Média | Propaganda enganosa (CDC art. 37) | Produto só pela foto real; o Revisor bloqueia ação que os dados extraídos não comprovam; rótulo de IA (P27) |
| Música com direitos no vídeo | Baixa | Vídeo derrubado ou mudo | Só trilha livre de direitos com licença registrada (P23) |
| Plano gratuito do Gemini estoura o limite (**20 requisições/dia por modelo Flash**, medido na P01; **erros 503 também consomem cota**) | **Muito alta** (na P01 a cota acabou só na leitura da skill do vídeo 1) | Esteira atrasa ou para | O controlador conta **por modelo** (`LLM_DAILY_REQUESTS=20`, bloqueio em 18) e registra toda tentativa, inclusive 503; no máximo 2 retries de 503 por chamada; retry depois do reset (meia-noite do Pacífico); prioridade para v2 e legendas. **A P12 mede o gasto real de 1 ciclo**: acima de 70% da cota, lista alternativas de LLM verificadas e o Davi escolhe. Chave sem faturamento: estourar nunca vira cobrança |
| Dados enviados ao Gemini gratuito usados pelo Google | Certa | Privacidade | Não mandar dados sensíveis aos agentes (só dados públicos de produto) |
| Custo real do vídeo 1 acima do estimado | Média | Menos produtos por dia | Vídeo 1 adiado: só entra pela escada, com chave paga. O Step 0 da P27 mede o custo antes de construir; o controlador corta o v1 primeiro |
| Licença do lemo-opuscar não cobre uso por agente | Média | Vídeo 1 precisa de licença comercial ou de outro caminho | **A confirmar** antes de ativar a P27 (a cláusula comercial cobre docs dentro de um serviço comercial; perguntar à LemoLab). Não afeta a Fase 1 |
| Preço muda depois da aprovação | Alta | Post com preço errado | Rechecagem antes de cada post; mudou → re-render + nova aprovação |
| IA deforma o produto no vídeo 3 | Média | Propaganda enganosa | Foto real como referência, Revisor e aprovação humana |
| Atendente erra especificação | Baixa a média | Reclamação | Só responde com dados extraídos; se não tiver a informação, não inventa; log auditável |
| Link de uma plataforma no lugar de outra | Baixa | Comissão perdida, confiança | Validação no banco e chave de API por esteira, com testes |
| Rótulos #publi e IA ausentes | Baixa | Problema com rede/CONAR | Revisor bloqueia o pacote sem os rótulos |
| Servidor cai | Baixa | Operação parada | Pi vigia, alerta e tenta Wake-on-LAN; backup noturno |
| Termos de uso das redes mudam | Média | Integração quebra | Integrações isoladas por módulo, `docs/integrations/` com data da última verificação |

## 8. Roadmap

| Fase | Entra | Critério de pronto |
|---|---|---|
| **1 — MVP** | Shopee, fotos + vídeo 2, grupo do WhatsApp, Instagram Reels, vitrine, aprovação no Telegram, Painel básico, controlador de orçamento (modo zero), vigia no Pi | Um produto vai de pesquisado a publicado no grupo e no Reels, com link certo, preço rechecado e clique contado, a R$ 0 |
| **1 (fechamento)** | P15b stories, P17 Painel (LAN), P18 alertas, backup e Pi, P19 ponta a ponta | Definição de pronto da Fase 1 |
| **2 [decisão do Davi, 2026-12-01]** | P20 métricas → P21 tendências → P22 agente de análise → P23 agente orgânico → P24 YouTube Shorts → P25 carrosséis → P26 agente de tráfego pago → P27 vídeos explicativo e realista (bloqueado pela escada) → P28 TikTok (rascunho e análise do app) | Relatório semanal no Telegram com 3 recomendações; Shorts e carrossel publicados; app do TikTok enviado para análise |
| **3** | P29 link do ML, P30 extrator do ML, P31 Atendente, P32 OpenSEO e telas extras do Painel | Produto com links Shopee e ML separados na vitrine; Atendente responde "link?" |
| **4** | P33 esteira do TikTok Shop (flag), P34 escada de desbloqueio automática e domínio próprio | TikTok Shop liga sem mexer nas outras esteiras |

**Estado em 2026-12-03 (P24):**
- **P21 tendências: pausada até haver receita.** O timer semanal `fuco-tendencias.timer` foi desligado (`systemctl --user disable --now`). O código, o `/v1/tendencias` e a doc ficam; para voltar: `systemctl --user enable --now fuco-tendencias.timer`.
- **P24 YouTube Shorts:** canal `youtube_shorts` (2/dia, FIFO, mesmos aprovados, mesmo MP4 dos Reels até 60 s). 1º Short só pelo botão no Telegram depois da prévia. Doc e passo a passo: `docs/integrations/youtube.md`.
- **P24 TikTok assistido** (até o app do TikTok ser aprovado na P28): canal `tiktok_manual`, nos horários do TikTok (2/dia). Com recheck ≤ 60 min, o bot manda ao Telegram o MP4 e a legenda pronta (`config/tiktok-manual.json`), com os botões Postei / Pular; a publicação fica marcada `postado` ou `pulado` para métricas manuais.

 (independe da fase): vídeo realista (P27) → vídeo explicativo com lemo-opuscar (P27, só com chave paga e licença confirmada) → OpenSEO → domínio próprio. Tráfego pago não é degrau automático: cada gasto precisa do OK do Davi, dentro do teto.

## 9. Pré-requisitos que só o Davi pode fazer

1. Verificar e reservar o @ **fuco** (ou variação) no Instagram, TikTok e YouTube. Criar as contas e converter o Instagram em conta **profissional**.
2. Criar o **grupo de promoções** no WhatsApp do chip dedicado e conectar o chip à Evolution (QR code).
3. Criar o **bot do Telegram** (BotFather) e pegar o seu chat ID.
4. Gerar a **chave do Gemini** no AI Studio (plano gratuito), num projeto do Google Cloud **sem faturamento vinculado**. Não vincular cartão a esse projeto.
5. Pegar o **App ID e o Secret da Shopee Affiliate Open API** no painel de afiliados (seção Open API) e colocá-los no `.env` do servidor como `SHOPEE_APP_ID` e `SHOPEE_SECRET` (destrava a P05b).
6. Criar o **app da Meta** (publicação, comentários e mensagens do Instagram). Se a P15 adotar o login do Facebook, criar também uma **Página do Facebook** (grátis) ligada à conta profissional.
7. Criar o **projeto no Google Cloud** com a YouTube Data API.
8. Criar o **app no TikTok for Developers** (Content Posting API, escopo `video.upload`) e pedir a auditoria.
9. Criar a **conta Cloudflare** (Workers e D1, grátis).
10. Fazer o **OAuth de cada rede uma única vez**, com o Claude Code, por um cloudflared quick tunnel temporário que é encerrado logo depois. Não é preciso instalar Tailscale nem abrir porta no roteador.
11. Mandar **2 links reais de afiliado de cada plataforma** para calibrar o validador.
12. **TikTok Shop afiliados:** pelo TikTok Studio, área TikTok Shop para Criadores. Pelo que foi pesquisado, os requisitos incluem 18 anos ou mais, 1.000 seguidores (algumas páginas citam 2.000 ou 5.000; vale o que o app mostrar para a sua conta), conta em situação regular e verificação de identidade. Faça isso quando a conta Fuçô do TikTok chegar lá.
13. **Contador:** confirmar se o CNAE do seu MEI cobre receita de comissão de afiliado.

**Fase 2 (2026-12-01):**

14. **Meta:** adicionar a permissão `instagram_manage_insights` ao caso de uso do app (com o Claude no navegador). Destrava a P20.
15. **Meta (opcional):** pedir App Review do **Instagram Public Content Access** para a busca de hashtag (P23). Sem ele, as hashtags saem só dos nossos números.
16. **last30days:** rodar a primeira configuração uma vez, de forma interativa, no servidor, recusando a leitura de cookies. Decidir se cadastra a chave da ScrapeCreators (10 mil chamadas grátis, depois paga). Confirmar se o seu plano do Claude permite a sessão headless semanal (P21).
17. **YouTube:** criar o canal da Fuçô, o projeto no Google Cloud com a YouTube Data API, a tela de consentimento OAuth (Personal ou External publicado, nunca Testing) e fazer o login uma vez com `scripts/youtube-auth.mjs` (loopback no servidor; sem túnel público). Passo a passo em `docs/integrations/youtube.md` (P24).
18. **TikTok:** gravar o vídeo de demonstração no Sandbox, salvar o app e enviar para análise (P28).
19. **Licença do lemo-opuscar:** mandar e-mail à LemoLab perguntando sobre o uso por agente (P27).
20. **Aprovações no Telegram:** cada mudança de config sugerida por agente e cada gasto com tráfego pago.
21. **Trilha:** escolher as trilhas livres de direitos e guardar a licença de cada uma.
22. **Carrossel:** aprovar o modelo de carrossel na `MARCA.md` (rascunho da P25).
