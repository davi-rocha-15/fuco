# Fuçô — Documento de Planejamento

**Data:** 2026-11-25 · **Base:** `docs/superpowers/specs/2026-11-25-fuco-agencia-afiliados-design.md` (design aprovado)
**Prompts de construção:** `docs/superpowers/plans/2026-11-25-fuco-fase1.md` e `docs/superpowers/plans/2026-11-25-fuco-fases-2-4.md`

> Números de custo, tempo e recursos são **estimativas** até o teste descartável (prompt P01) medir os valores reais. Itens marcados **[confirmar]** dependem da documentação oficial e serão verificados no prompt P00.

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
    N8N["n8n<br/>horários, webhooks, integrações"]
    EVO["Evolution API<br/>chip dedicado"]
    VS["VoiceStudio<br/>TTS local"]
    RQ["Fila de render<br/>Remotion / lemo-opuscar"]
    PAINEL["Painel Fuçô<br/>(só pelo Tailscale)"]
    MIDIA[("Disco de mídia 1,5 TB")]
  end
  PI["Raspberry Pi<br/>vigia + backup"]
  TG["Bot Telegram<br/>aprovações e alertas"]
  CF["Cloudflare Pages<br/>vitrine + /r/ cliques"]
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
  N8N --> TG
  N8N --> EVO --> WA
  N8N --> IG & YT & TT
  CORE --> SH
  CORE --> ML
  CORE --> VS
  CORE --> RQ --> MIDIA
  CORE -. flag .-> FAL
  CORE -- deploy --> CF
  CF -- cliques --> CORE
  PAINEL --> CORE
  PI -- ping / backup --> Servidor
  PI --> TG
```

## 2. Divisão de responsabilidades

| Camada | Faz | Não faz |
|---|---|---|
| **Paperclip** (agentes no Gemini CLI) | Decide e cria: escolhe produtos, escreve roteiros e legendas, programa o vídeo 1, monta o pacote, conversa no Atendente. Cada agente tem orçamento próprio | Não grava no banco direto. Usa só a CLI `fuco`, que passa pelas regras do Core |
| **Fuçô Core** | Guarda as regras que não podem falhar: validação de link por plataforma, isolamento por esteira, rechecagem de preço, teto de gasto, flags, rótulos obrigatórios. Expõe a API para agentes, n8n e Painel. Tem as integrações da Shopee e do ML, a extração e a fila de render | Não tem "criatividade" e não chama redes sociais |
| **n8n** | Cron, webhooks, bot do Telegram, Evolution, APIs do Instagram, YouTube e TikTok, coleta de métricas, encaminhamento de comentários e mensagens para o Atendente | Não aplica regras de negócio. Toda decisão passa pelo Core |
| **Painel Fuçô** | Links manuais, esteira, aprovação, edição, orçamento, flags, auditoria | Não fura regras do Core (usa a mesma API) |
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
| `listings` | id, product_id, **platform** (`shopee`/`ml`/`tiktok`), source_url, affiliate_url, price_cents, original_price_cents, price_checked_at, link_source (`api`/`playwright`/`manual`), único (product_id, platform) |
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
| Cérebro dos agentes | Gemini (modelo barato padrão; melhor só em roteiro e revisão) | API | Plano gratuito no modo zero (limite de requisições; Google pode usar os dados). Pago: pré-pago, sem recarga automática |
| Automações | n8n self-hosted | Sim | R$ 0 |
| WhatsApp | Evolution API | Sim | R$ 0 (chip já existe) |
| TTS PT-BR | VoiceStudio (CPU) | Sim, lento **[medir]** | R$ 0. Fallback: TTS local leve |
| Vídeo 2 | Remotion (licença grátis para pessoa física e empresa de até 3 pessoas, automação incluída) | Sim | R$ 0 |
| Vídeo 1 | Agente + lemo-opuscar, render no navegador | Sim, lento (render por software) | R$ 2,50–8 por filme em IA **[medir]** |
| Vídeo 3 | fal: 2–3 imagens + clipe de 5 s em 480p | Não (API) | R$ 2–3 por vídeo |
| Tendências | last30days (só fontes gratuitas no modo zero) | Sim | R$ 0 |
| SEO | OpenSEO (DataForSEO) | API | Pago por uso; desligado até liberar |
| Vitrine | Cloudflare Pages + Function `/r/` + D1 | — | R$ 0 |
| Acesso externo | Tailscale Funnel (`*.ts.net`) | Sim | R$ 0 |
| Aprovação e alertas | Bot do Telegram | — | R$ 0 |

### 5.1 Custo mensal por volume (depois do desbloqueio)

| Volume | Vídeo 1 | Vídeo 3 | IA dos agentes | **Total/mês** | Cabe no teto? |
|---|---|---|---|---|---|
| Modo zero (fotos + v2) | — | — | gratuito | **R$ 0** | Sim |
| 1 produto/dia | R$ 75–240 | R$ 60–90 | ~R$ 15 | **R$ 150–345** | Cabe em R$ 300 só na faixa baixa; cabe em R$ 1.000 |
| 3 produtos/dia | R$ 225–720 | R$ 180–270 | ~R$ 45 | **R$ 450–1.035** | Só com teto de R$ 1.000 e na faixa baixa |
| 5 produtos/dia | R$ 375–1.200 | R$ 300–450 | ~R$ 75 | **R$ 750–1.725** | Não. O controlador corta o v1/v3 |

O controlador de orçamento faz o volume caber no teto. O teto do mês é a menor destas duas: a comissão confirmada do mês anterior ou R$ 1.000.

## 6. Recursos do servidor (estimativa)

| Serviço | RAM típica | Pico |
|---|---|---|
| Postgres | 0,3 GB | 0,5 GB |
| n8n | 0,4 GB | 0,8 GB |
| Paperclip + 1–2 Gemini CLI | 0,8 GB | 2 GB |
| Evolution | 0,3 GB | 0,5 GB |
| Core + Painel | 0,3 GB | 0,5 GB |
| VoiceStudio (modelo carregado) | 2 GB | 4 GB |
| Render (Chromium, Remotion ou lemo) | 1,5 GB | 3 GB |
| Playwright (ML) | 0,5 GB | 1 GB |

- **Regra:** a fila de trabalhos pesados (TTS, render, Playwright) roda **um por vez**, com `nice`. Assim o pico fica abaixo de 12 GB, dentro dos 16 GB.
- **CPU:** o vídeo 2 (30 s, 1080×1920) leva em torno de 5–15 min, e o vídeo 1, 30–60 min **[medir]**. Para 3 produtos por dia, a fila cabe na madrugada.
- **Disco:** uns 60 MB por produto (fotos, áudio, 3 vídeos). Com 3 por dia, dá cerca de 5,4 GB por mês.
- **Limpeza:** os vídeos são apagados 60 dias depois da publicação, e as fotos e miniaturas ficam. Assim o uso estabiliza perto de 12 GB, bem abaixo de 1,5 TB. A limpeza apaga só o arquivo, nunca o post.

## 7. Riscos e mitigação

| Risco | Prob. | Impacto | Mitigação |
|---|---|---|---|
| Chip do WhatsApp banido (API não oficial) | Média | Grupo fora do ar | Ritmo humano entre envios, só grupo com opt-in por link, chip reserva depois da 1ª receita, detecção de desconexão com alerta, troca rápida do número |
| Conta de afiliado do ML afetada pela automação | Baixa a média | Perde comissões do ML | Playwright com baixo volume e ritmo humano, sem contornar CAPTCHA, fallback manual automático. O Davi aceitou o risco |
| App do TikTok não aprovado para `video.upload` | Média | TikTok semiautomático | Plano C: vídeo pelo Telegram e upload manual |
| YouTube deixa vídeos privados | Média | Shorts semiautomático | Teste no P00/Fase 3. Se privado, vira modo aviso |
| Plano gratuito do Gemini estoura o limite | Alta | Esteira atrasa | Fila com retry no dia seguinte, modelo menor, prioridade para v2 e legendas |
| Custo real do vídeo 1 acima do estimado | Média | Menos produtos por dia | Teste descartável (P01) antes de construir; controlador corta o v1 primeiro |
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
| **2** | Esteira do ML (Playwright + fallback), vídeo 1 (lemo-opuscar) atrás do orçamento | Produto com links Shopee e ML separados na vitrine; vídeo 1 só sai com teto disponível |
| **3** | Vídeo 3, YouTube Shorts, TikTok (rascunho), Atendente (Instagram, WhatsApp e onde a API deixar), OpenSEO quando liberado, telas extras do Painel | Atendente responde "link?" com convite do grupo e vitrine; TikTok recebe rascunho |
| **4** | Esteira do TikTok Shop (flag), otimização por métricas (Agendador e Pesquisador aprendem), domínio próprio | Agenda ajustada por dados reais; TikTok Shop liga sem mexer nas outras esteiras |

**Escada de desbloqueio** (independe da fase): vídeo 3 → vídeo 1 com Gemini pago → OpenSEO → domínio próprio.

## 9. Pré-requisitos que só o Davi pode fazer

1. Verificar e reservar o @ **fuco** (ou variação) no Instagram, TikTok e YouTube. Criar as contas e converter o Instagram em conta **profissional**.
2. Criar o **grupo de promoções** no WhatsApp do chip dedicado e conectar o chip à Evolution (QR code).
3. Criar o **bot do Telegram** (BotFather) e pegar o seu chat ID.
4. Gerar a **chave do Gemini** no AI Studio (plano gratuito).
5. Pegar o **App ID e o Secret da Shopee Affiliate Open API** no painel de afiliados (seção Open API).
6. Criar o **app da Meta** (Instagram API com login do Instagram: publicação, comentários e mensagens).
7. Criar o **projeto no Google Cloud** com a YouTube Data API.
8. Criar o **app no TikTok for Developers** (Content Posting API, escopo `video.upload`) e pedir a auditoria.
9. Criar a **conta Cloudflare** (Pages e D1, grátis).
10. Instalar o **Tailscale** no servidor, no celular e no Pi, e ativar o Funnel.
11. Mandar **2 links reais de afiliado de cada plataforma** para calibrar o validador.
12. **TikTok Shop afiliados:** pelo TikTok Studio, área TikTok Shop para Criadores. Pelo que foi pesquisado, os requisitos incluem 18 anos ou mais, 1.000 seguidores (algumas páginas citam 2.000 ou 5.000; vale o que o app mostrar para a sua conta), conta em situação regular e verificação de identidade. Faça isso quando a conta Fuçô do TikTok chegar lá.
13. **Contador:** confirmar se o CNAE do seu MEI cobre receita de comissão de afiliado.
