# Fuçô — Agência de Vendas Afiliadas com IA · Documento de Design

**Data:** 2026-11-25 · **Dono:** Davi · **Status:** rascunho para aprovação

> Este documento registra o que foi decidido no brainstorming. Itens marcados **[decisão do Davi]** foram escolhidos por ele; itens **[proposta]** são escolhas do Claude que o Davi pode corrigir; itens **[a confirmar]** precisam de verificação na documentação oficial ou num teste antes de construir.

---

## 1. Intenção e o porquê

- Davi tem um MEI parado e quer **faturar como afiliado** (Shopee e Mercado Livre já aprovados; TikTok Shop ainda não).
- Quer uma "agência" quase autônoma de agentes de IA que **descobre produtos, gera links de afiliado, produz criativos, publica e atende o público**, com ele aprovando pelo celular antes de qualquer publicação.
- **Recomeço limpo [decisão do Davi]:** este é um sistema novo, com arquitetura de agentes limpa. O sistema de afiliados atual (repo `davi-rocha-15/afiliados`) segue rodando até a troca e não é reaproveitado como base.
- **Marca nova [decisão do Davi]:** **Fuçô** — "a gente fuça, você economiza". Mascote: um **quati** fuçando. Perfil de **achadinhos geral** (todas as categorias) [decisão do Davi].

## 2. Metas, não-metas e anti-metas

**Metas**
- Gerar receita de comissão com custo de operação coberto pelas próprias comissões.
- Pipeline ponta a ponta: produto → links por plataforma → dados/fotos → criativos → aprovação → agenda → publicação → métricas → atendimento.
- Links de afiliado **nunca se misturam** entre plataformas.
- Tudo self-hosted em Docker Compose no servidor do Davi.

**Não-metas (agora)**
- Canal do WhatsApp (só grupo).
- Pinterest e Facebook (estavam no sistema antigo; não estão neste escopo).
- Tráfego pago.
- Nicho específico.

**Anti-metas (seria fracasso mesmo funcionando)**
- Gastar qualquer dinheiro antes de existir receita.
- Publicar um **post** que o Davi não aprovou. (As respostas do Atendente saem sem aprovação, mas com travas no código; ver §5.7.)
- Postar link de uma plataforma no lugar de outra, ou preço desatualizado.
- O Atendente inventar especificação de produto.
- Banir o número pessoal do Davi (o WhatsApp não oficial usa só chip dedicado).
- Contornar CAPTCHA ou outras proteções anti-robô.

## 3. Restrições

### 3.1 Dinheiro [decisão do Davi]
- **Custo zero até a primeira receita.** Nada pago hoje.
- Depois: **100% das comissões são reinvestidas**, com teto mensal subindo até **~R$ 1.000/mês** [proposta de leitura — Davi disse "B até chegar uns 1000 reais"; interpretado como teto mensal].
- Preferência por APIs pagas por uso. **Achado:** praticamente nenhuma API de IA é pós-paga para conta nova (Gemini exige pré-pago mínimo de US$ 10 e só libera pós-pago no Tier 3; Anthropic e fal são pré-pagas). **[proposta]** usar pré-pago em recargas pequenas com **recarga automática desligada** — funciona como teto rígido.
- **Controlador de orçamento [proposta]:** serviço que lê a receita e o gasto, define o teto do dia e desliga recursos pagos ao atingir o teto, avisando no Telegram.

### 3.2 Infraestrutura
- **Servidor:** Ubuntu, AMD Athlon, 16 GB RAM, **sem GPU**, disco de 1,5 TB só para mídia. Acesso via SSH.
- **Raspberry Pi 3 (1 GB)** — papel **[proposta]**: vigia externo (ping do servidor e containers, alerta no Telegram), disparo do backup noturno do Postgres para o Google Drive via rclone, Wake-on-LAN. **Não roda:** render, IA, navegador/Playwright, banco de dados, n8n.
- **Docker Compose**, com volumes de mídia no disco de 1,5 TB.
- Sem domínio próprio no modo zero.
- **Claude Pro** é usado para **construir** o sistema (Claude Code), **não** para rodar os agentes [proposta aceita implicitamente — Davi pediu APIs por uso para a IA do sistema].

### 3.3 Plataformas — fatos verificados que moldam o design
| Fato | Consequência |
|---|---|
| WhatsApp Groups API oficial: máx. 8 participantes, só Official Business Account; Canais e Comunidades não têm API | Grupo de promoções só via **Evolution API (não oficial)** num **chip dedicado** [decisão do Davi]. **O Davi já tem 1 chip para isso**; o chip reserva vem depois da primeira receita. Risco de banimento aceito |
| Mercado Livre não tem API para gerar link de afiliado; o link sai do portal (Ferramentas > Gerador de link) e não pode ser alterado | **Híbrido [decisão do Davi]:** Playwright no portal com sessão logada; se falhar (sessão, CAPTCHA, erro), cai para semiautomático no pacote de aprovação (Davi cola o link). Risco à conta ML aceito |
| TikTok Content Posting API: apps não auditados só postam em privado (Direct Post) | **Rascunho na caixa de entrada [decisão do Davi]** (escopo `video.upload`, Davi toca em publicar). Pedir auditoria em paralelo. **[a confirmar]** aprovação do escopo para app de uso pessoal; plano C: vídeo vai pelo Telegram e Davi sobe na mão |
| YouTube: documentação contraditória sobre vídeos de projetos não verificados ficarem privados | **[a confirmar] por teste** no início. Se privado, YouTube segue a lógica semiautomática do TikTok |
| Links clicáveis: Shorts perdeu link em comentário (31/08/2026); Instagram não tem link na legenda; TikTok exige requisitos para link na bio | **Funil pela bio** (ver §5.4) |
| Instagram: publicação na conta profissional própria pela API oficial | Instagram Reels **automático** |
| Paperclip tem adaptador `gemini_local` (Gemini CLI, com injeção de skills) | Agentes rodam no Gemini com chave de API, inclusive o que usa a skill lemo-opuscar |

## 4. Abordagens consideradas

| Abordagem | Resumo | Trade-off |
|---|---|---|
| **A) Paperclip = empresa, n8n = encanamento, Fuçô Core = regras** ✅ | Todos os papéis são agentes no Paperclip; um serviço próprio guarda as invariantes; n8n faz horários, webhooks e integrações | Mais peças, mas IA em todo lugar com garantias em código. **Escolhida pelo Davi**, também porque ele quer o Atendente como agente |
| B) n8n como espinha, Paperclip só como painel | Fluxos n8n chamam o Gemini passo a passo | Mais simples e barato, mas os agentes viram passos de fluxo e o vídeo 1 precisaria de um agente de qualquer jeito |
| C) Só Paperclip, sem n8n | Agentes fazem até os horários e as integrações | Menos peças, mas Telegram, webhooks e Evolution viram código sob medida; descarta o n8n pedido |

**Princípio da abordagem A:** *agentes decidem, ferramentas garantem.* Toda regra que não pode falhar (isolamento de link, preço rechecado, teto de gasto, rótulos obrigatórios) vive no Fuçô Core, com testes, e não no prompt.

## 5. O que o Davi decidiu sobre o "como"

### 5.1 Componentes
| Componente | Papel | Roda local? |
|---|---|---|
| **Paperclip** | Organograma de agentes, tarefas, orçamento por agente, governança | Sim (Node, Docker) |
| **Gemini (API)** | Cérebro dos agentes via `gemini_local`. Plano gratuito no modo zero; modelo barato como padrão, modelo melhor só para roteiros e revisor [proposta] | API |
| **Fuçô Core** | API interna + Postgres. Ferramentas que os agentes chamam; invariantes; controlador de orçamento | Sim |
| **n8n** (self-hosted) | Cron, webhooks, bot do Telegram, Evolution, APIs das redes, coleta de métricas | Sim |
| **Evolution API** | Grupo do WhatsApp (chip dedicado) e privado do chip | Sim |
| **VoiceStudio** | Narração PT-BR local (CPU suportada; tem API local e MCP) | Sim. **[a confirmar]** qualidade PT-BR e velocidade no Athlon. Fallback [proposta]: outro TTS local leve |
| **Remotion** | Molde do vídeo 2 | Sim. **[a confirmar]** licença para empresa individual |
| **lemo-opuscar** | Vídeo 1, filme feito em código | Sim (agente + render no navegador). Render por software, sem GPU: lento |
| **fal (ou similar)** | Vídeo 3: imagens e clipe curto | API paga, desligada no modo zero |
| **OpenSEO** | Palavras-chave para legendas e títulos; usa DataForSEO pago | Desligado no modo zero |
| **last30days** | Tendências (Reddit, X, YouTube, TikTok, HN, Polymarket, GitHub, web) | Sim. No modo zero, só as fontes gratuitas. **[a confirmar]** quais fontes exigem chave paga. Não cobre Shopee nem ML |
| **Vitrine** | Site estático no Cloudflare Pages (`*.pages.dev`) | Grátis |
| **Bot do Telegram** | Aprovações, alertas, `/receita`, escalonamentos | Grátis |
| **Raspberry Pi** | Vigia, backup, Wake-on-LAN | Sim |

### 5.2 Agentes (no Paperclip)
**Camada global**
- **Pesquisador de Produtos:** acha produtos em alta (fontes gratuitas primeiro: ofertas da API da Shopee, mais vendidos do ML, tendências do last30days; OpenSEO quando liberado). Gera uma lista priorizada (nome, categoria, motivo, plataformas onde existe), evita repetir produtos recentes e envia às esteiras.
- **Criativos [proposta aceita]:** os vídeos são feitos **uma vez por produto**, não por esteira, porque o link não vai no vídeo. Isso corta o custo de vídeo por 3.
- **Revisor e conformidade:** valida o pacote antes da aprovação.
- **Atendente:** ver §5.7.

**Esteiras isoladas por plataforma** (Shopee, Mercado Livre, TikTok Shop atrás de feature flag), cada uma com agentes próprios:
1. **Link:** acha o anúncio e gera **o link de afiliado do Davi**. Shopee via API de afiliados; ML híbrido (§3.3); TikTok Shop a pesquisar.
2. **Extrator:** nome, descrição, preço atual, **preço cheio quando há promoção**, todas as imagens salvas no disco de mídia.
3. **Agenda:** horários de pico por categoria e por rede. Começa com heurística e depois ajusta pelas métricas.
4. **Publicador:** publica no grupo do WhatsApp (foto principal + legenda + link da plataforma) e alimenta a vitrine. Nas redes sociais, o post é por produto, com CTA para a bio.

**Isolamento de links (garantido no Core, não no prompt):**
- Cada esteira tem credencial própria no Core e só escreve links da sua plataforma.
- O banco valida domínio e formato do link contra a plataforma (constraint/validador com testes).
- O mesmo produto pode ter um link por plataforma.

### 5.3 Criativos (3 vídeos 9:16 por produto, narração PT-BR, legenda embutida, CTA)
| Vídeo | Como | Custo | Modo zero |
|---|---|---|---|
| **1 — Problema → solução** | **Filme sob medida por produto [decisão do Davi]**: um agente com a skill lemo-opuscar escreve e programa o filme do zero | Estimativa: R$ 2,50–8 em IA por filme, mais 30–60 min de render no Athlon (**a medir**) | Só roda se sobrar cota gratuita do Gemini no dia |
| **2 — Direto ao produto** | Molde Remotion com as fotos reais, benefícios, preço "de/por", CTA | ~R$ 0 (local) | **Ligado** |
| **3 — Realista barato [decisão do Davi]** | 2–3 imagens geradas do personagem com a **foto real do produto como referência**, mais um clipe de ~5 s em 480p e movimento de câmera | ~R$ 2–3 por vídeo | Desligado |

- **Modo zero [decisão do Davi + proposta]:** fotos do anúncio e vídeo 2 (que é grátis). Davi disse "rodamos somente fotos dos anúncios até entrar receita"; a proposta de incluir o vídeo 2, por ser local e grátis, foi feita e não contestada.
- **Escada de desbloqueio [proposta]:** com a receita entrando, libera nesta ordem: vídeo 3 → vídeo 1 com Gemini pago → OpenSEO → domínio próprio.
- **Teste descartável [proposta]:** antes de fixar números, gerar 2–3 filmes reais com a lemo-opuscar no Gemini e medir custo, tempo de render e qualidade.
- **Identidade visual [proposta]:** amarelo-etiqueta + preto + laranja de destaque, tipografia condensada e grossa, etiqueta "DE/POR" entrando carimbada, quati no canto, fecho "Fuçô? Link na bio." O logo, o mascote e as telas são desenhados numa fase de design visual, para Davi reagir.
- Legendas e hashtags por rede, com `#publi` e o rótulo de conteúdo gerado por IA quando a rede exigir.

### 5.4 Funil [decisão do Davi]
- **Um link na bio** das 3 redes → **página-vitrine Fuçô**, com o botão "Entrar no grupo de promoções" no topo (atende os dois destinos que o Davi escolheu).
- **Vitrine [decisão do Davi]:** abas por categoria e filtro por plataforma. Produtos numerados ("procura o nº 12"), um card por produto e plataforma, cada um com o link certo. Cada clique é registrado.
- **Grupo do WhatsApp:** foto principal, legenda e link.
- No futuro, as tags nativas de produto (TikTok Shop, YouTube Shopping) entram como extra.

### 5.5 Aprovação [proposta]
- Pelo **bot do Telegram**: é oficial, tem botões nativos, não tem risco de banimento e o Davi já usa Telegram para alertas.
- Um **pacote por produto:** vídeos, legendas por rede, links por plataforma, prévia do post do grupo. Botões **Aprovar**, **Rejeitar** e **Refazer (com comentário)**, com rejeição por peça.
- O fallback do link do ML chega dentro desse pacote.
- Só o que é aprovado entra na agenda.

### 5.6 Publicação
| Destino | Modo |
|---|---|
| Instagram Reels | Automático (API oficial) |
| YouTube Shorts | Automático se o teste mostrar que sai público; senão, semiautomático |
| TikTok | Rascunho no app, Davi toca em publicar [decisão do Davi]; plano C pelo Telegram |
| Grupo do WhatsApp | Automático via Evolution, no chip dedicado que o Davi já tem; chip reserva depois [decisão do Davi] |
| Vitrine | Automático |

O Agendador dispara cada item no horário; nos semiautomáticos, avisa o Davi na hora certa.

### 5.7 Atendente [decisão do Davi]
- Vigia **comentários e privado** de Instagram, YouTube e TikTok, além do privado do chip do WhatsApp.
- **Foco:** levar a pessoa ao grupo e à vitrine. Exemplo: comentário "link?" → resposta pública "te chamei no direct! 🦝" + mensagem privada com o convite do grupo e o link da vitrine com o número do produto.
- **Também responde dúvidas de produto (opção C)**, **só com os dados extraídos do anúncio**. Se a informação não estiver lá, diz que não tem e aponta para o anúncio. Nunca inventa.
- Reclamações de entrega ou pedido → direciona para o suporte da plataforma.
- **Responde sozinho, sem aprovação [decisão do Davi].** As travas ficam no Core: só pode mandar os links da vitrine e do grupo e os links de afiliado já aprovados; só usa os dados extraídos do anúncio; tem limite de respostas por hora e por pessoa. Toda resposta fica registrada para auditoria.
- **[a confirmar] por rede** o que a API permite (Instagram: respostas a comentários e mensagem privada a quem comentou; TikTok e YouTube: mais limitado). Onde não der, o Atendente fica desligado naquela rede.

### 5.8 Receita e métricas
- Receita da Shopee pelo relatório de conversões da API **[a confirmar]**; ML lançado pelo Davi com `/receita` no Telegram.
- Métricas: visualizações e cliques por post, produto, vídeo, rede e plataforma (os cliques vêm da vitrine). Alimentam o Agendador e o Pesquisador.

### 5.9 Operação
- Logs, retries e alertas de falha no Telegram.
- Chamadas de IA com retries, timeouts e fallback de modelo [proposta: aplicar a skill omniout].
- Segredos no `.env`, nunca no código.
- Respeito aos limites de taxa e aos termos de cada plataforma.

### 5.10 Decisões tomadas após a revisão [proposta]
- **O que conta como receita:** só comissão **confirmada** pela plataforma (não a pendente). O teto do mês é igual à menor destas duas: a comissão confirmada do mês anterior ou R$ 1.000. Comissão estornada é descontada do teto do mês seguinte, e o teto nunca fica negativo.
- **Preço no vídeo 2:** o vídeo 2 é renderizado **por plataforma** só quando os preços diferem entre elas. O render é local e grátis; só custa tempo de CPU. Antes de publicar, o Core recheca o preço. **Qualquer mudança** desde a aprovação faz o vídeo ser renderizado de novo, gera um novo pedido de aprovação e cancela o post agendado.
- **Acesso externo (webhooks e OAuth):** **Tailscale Funnel**, que dá um endereço fixo `*.ts.net` grátis, como no setup anterior do Davi. Onde não houver webhook, usa polling. A vitrine continua no Cloudflare Pages.

### 5.11 Painel Fuçô [decisão do Davi; detalhes são proposta]
Um painel web local para o Davi **colar links manualmente**, **gerenciar**, **visualizar a operação** e **corrigir coisas com facilidade**.
- **Acesso:** fica no servidor e só abre pela rede privada do Tailscale, no PC ou no celular, nunca pelo Funnel público. Tem login simples.
- **O que faz:**
  - Cadastro manual de produto e links por plataforma. O link passa pelas mesmas validações do Core (domínio ou formato errado é recusado), e esse é também o caminho de entrada manual do link do ML.
  - Visão da esteira: cada produto e a etapa em que está (pesquisado → link → extraído → criativos → aprovação → agendado → publicado), com botão de reprocessar uma etapa.
  - Aprovações pelo painel, como alternativa ao Telegram, com as mesmas regras.
  - Editar legenda, agenda e dados extraídos antes da publicação. Editar algo já aprovado gera uma nova aprovação.
  - Agenda e publicações por rede.
  - Métricas: cliques, visualizações, receita por produto, plataforma e rede.
  - Orçamento: gasto do dia e do mês, teto, recursos desbloqueados, lançamento de receita (além do `/receita` no Telegram).
  - Feature flags (TikTok Shop, vídeos 1 e 3, OpenSEO) e o modo zero.
  - Log do Atendente para auditoria.
- **O painel nunca fura uma regra do Core:** ele usa a mesma API e as mesmas validações dos agentes.
- **O que fica fora do painel:** a gestão dos agentes continua no painel do próprio Paperclip, e os fluxos continuam no editor do n8n. O Painel Fuçô cuida dos dados do negócio.
- **Fase:** o básico (links manuais, produtos, esteira, orçamento) entra na Fase 1, e as outras telas entram nas fases em que as funções nascem.

## 6. Pré-requisitos que só o Davi pode fazer
- Confirmar se o @**fuco** (ou variação) está livre nas 4 redes e criar as contas novas: Instagram profissional, TikTok, YouTube.
- Chip dedicado para o grupo: **o Davi já tem 1**. O chip reserva (~R$ 10) vem depois da primeira receita.
- Apps de desenvolvedor: Meta (Instagram), Google (YouTube Data API), TikTok (Content Posting API, escopo `video.upload`; pedir auditoria).
- Chave do Gemini (plano gratuito), credenciais da API de afiliados da Shopee, bot do Telegram.
- Conta Cloudflare (Pages, grátis).
- Cadastro no TikTok Shop afiliados (passos e requisitos a pesquisar no plano).
- Conferir com um contador se o CNAE do MEI cobre receita de afiliado.

## 7. Deixado para quem constrói (no plano)
- Modelo de dados detalhado. Mínimo: produtos, anúncios por plataforma (link, preço, preço cheio, verificado em), mídia, criativos, legendas, pacotes de aprovação, itens de agenda, publicações, cliques, métricas, receitas, livro de gastos, conversas do Atendente.
- Postgres como banco (o Paperclip já traz Postgres embutido; o Core e o n8n usam uma instância própria ou compartilhada, a critério de quem constrói).
- Contratos entre Paperclip, Core e n8n (API do Core, webhooks).
- Como registrar cliques da vitrine sem custo (ex.: função gratuita do Cloudflare ou redirecionamento pelo servidor).
- Política de limpeza de mídia (apaga só o arquivo, nunca o post publicado; manter metadados e miniatura).
- Estimativas finais de CPU, RAM, disco e custo para 1, 3 e 5 produtos por dia, com base no teste descartável.
- Roadmap em fases [decisão do Davi, ajustada]: **Fase 1** MVP com Shopee, vídeo 2, grupo do WhatsApp **e Instagram Reels** (trazido da Fase 3 para a conta Fuçô crescer desde o início), além da vitrine e da aprovação pelo Telegram. **Fase 2** ML e vídeo 1. **Fase 3** vídeo 3, YouTube Shorts, TikTok e o Atendente nas redes. **Fase 4** TikTok Shop e otimização por métricas. Os recursos pagos entram pela escada de desbloqueio, não pela fase.
- Entregáveis finais pedidos pelo Davi: documento de planejamento (Mermaid, Paperclip × n8n, fluxo, modelo de dados, custos, riscos, roadmap) e uma sequência de prompts para o Claude Code, um por módulo, com TDD.
