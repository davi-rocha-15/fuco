# Fuçô — Agência de Vendas Afiliadas com IA · Documento de Design

**Data:** 2026-11-25 · **Dono:** Davi · **Status:** rascunho para aprovação

> Este documento registra o que foi decidido no brainstorming. Itens marcados **[decisão do Davi]** foram escolhidos por ele; itens **[proposta]** são escolhas do Claude que o Davi pode corrigir; itens **[a confirmar]** precisam de verificação na documentação oficial ou num teste antes de construir.
>
> **Atualizado em 2026-11-26** com as decisões do Davi depois da verificação das integrações (Task P00, `docs/integrations/README.md`). Também foi atualizado com as decisões depois das medições (Task P01, `docs/integrations/medicoes-p01.md`). O resumo das duas rodadas está na §5.12.
>
> **Atualizado em 2026-12-01 (Task D2)** com as decisões do Davi para a Fase 2 (métricas, tendências, agentes que só recomendam, YouTube, carrosséis, tráfego pago e vídeo realista). Estão na §5.13, e a verificação das APIs está em `docs/integrations/fase2-verificacao.md`.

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
- Tráfego pago **sem o OK do Davi** (a P26 só recomenda; ver §5.13).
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
- Preferência por APIs pagas por uso. **Achado:** praticamente nenhuma API de IA é pós-paga para conta nova (Gemini exige pré-pago mínimo de **US$ 5**, verificado na P00, e só libera pós-pago no Tier 3; Anthropic e fal são pré-pagas). **[proposta]** usar pré-pago em recargas pequenas com **recarga automática desligada** — funciona como teto rígido.
- **Garantia de custo zero [decisão do Davi]:** a chave gratuita do Gemini fica num projeto do Google Cloud **sem faturamento vinculado**. Sem faturamento, a API não tem como cobrar; essa é a trava de gasto do modo zero (e não o orçamento do Paperclip).
- **Controlador de orçamento [proposta]:** serviço que lê a receita e o gasto, define o teto do dia e desliga recursos pagos ao atingir o teto, avisando no Telegram. **Também conta requisições de IA [decisão do Davi]:** no modo zero, o limite é de **20 requisições/dia por modelo Flash** (medido na P01; a doc do CLI dizia 250), e **tentativas que voltam 503 também consomem cota**. O controlador conta separado por modelo e segura os agentes em 18 de 20.

### 3.2 Infraestrutura
- **Servidor:** Ubuntu, AMD Athlon Gold 3150G (4 threads), **13 GiB de RAM visíveis + 3 GiB de swap** (medido na P01; antes constava 16 GB), **sem GPU**, mídia no SSD de 480 GB em `/mnt/ssd480/fuco-midia` [decisão do Davi, 2026-11-26; antes constava um disco de 1,5 TB, que não existe no host]. Acesso via SSH.
- **Raspberry Pi 3 (1 GB)** — papel **[proposta]**: vigia externo (ping do servidor e containers, alerta no Telegram), disparo do backup noturno do Postgres para o Google Drive via rclone, Wake-on-LAN. **Não roda:** render, IA, navegador/Playwright, banco de dados, n8n.
- **Docker Compose**, com volumes de mídia em `/mnt/ssd480/fuco-midia`.
- Sem domínio próprio no modo zero.
- **Nenhuma entrada pública no servidor [decisão do Davi]:** nada de webhook vindo da internet. Ver §5.10.
- **Claude Pro** é usado para **construir** o sistema (Claude Code), **não** para rodar os agentes [proposta aceita implicitamente — Davi pediu APIs por uso para a IA do sistema].

### 3.3 Plataformas — fatos verificados que moldam o design
| Fato | Consequência |
|---|---|
| WhatsApp Groups API oficial: máx. 8 participantes, só Official Business Account; Canais e Comunidades não têm API | Grupo de promoções só via **Evolution API (não oficial)** num **chip dedicado** [decisão do Davi]. **O Davi já tem 1 chip para isso**; o chip reserva vem depois da primeira receita. Risco de banimento aceito |
| Mercado Livre não tem API para gerar link de afiliado; o link sai do portal (Ferramentas > Gerador de link) e não pode ser alterado | **Híbrido [decisão do Davi]:** Playwright no portal com sessão logada; se falhar (sessão, CAPTCHA, erro), cai para semiautomático no pacote de aprovação (Davi cola o link). Risco à conta ML aceito |
| TikTok Content Posting API: apps não auditados só postam em privado (Direct Post) | **Rascunho na caixa de entrada [decisão do Davi]** (escopo `video.upload`, Davi toca em publicar). Pedir auditoria em paralelo. **[a confirmar]** aprovação do escopo para app de uso pessoal; plano C: vídeo vai pelo Telegram e Davi sobe na mão |
| YouTube: a doc atual (lida em 2026-12-01) diz que vídeos de projetos não verificados **não** ficam privados; a auditoria só é exigida para pedir mais cota. Cota padrão: 100 `videos.insert` por dia | **[a confirmar] por 1 upload real** na P24. Se sair privado, YouTube segue a lógica semiautomática do TikTok |
| Links clicáveis: Shorts perdeu link em comentário (31/08/2026); Instagram não tem link na legenda; TikTok exige requisitos para link na bio | **Funil pela bio** (ver §5.4) |
| Instagram: publicação na conta profissional própria pela API oficial. Com login do Instagram, o vídeo precisa estar numa URL pública (sem upload direto); o upload direto (resumable) só existe com login do Facebook. Limite conservador de 50 posts/dia. Existe o campo `is_ai_generated` | Instagram Reels **automático**. A P15 confirma primeiro se o login do Facebook (com uma Página do Facebook grátis) permite upload direto; senão, o vídeo fica numa URL temporária só durante a publicação e é apagado depois [decisão do Davi] |
| Paperclip tem adaptador `gemini_local` (Gemini CLI, com injeção de skills) | Agentes rodam no Gemini com chave de API. O agente do vídeo 1 (skill lemo-opuscar) só com chave paga (P27). As skills globais do Gemini `complain`, `suggestion-box` e `paperclip` são desligadas por projeto (P02/P12), sem mexer na configuração global |
| Gemini: nenhum modelo topo tem plano gratuito. **Medido na P01: 20 requisições/dia por modelo Flash** (não 250), e 503 também consome cota | **Modo zero só com modelos Flash** [decisão do Davi]. O "modelo melhor" só entra pela escada de desbloqueio. A P12 mede o gasto real de 1 ciclo; se passar de 70% da cota, lista alternativas de LLM verificadas e o Davi escolhe |
| Shopee Affiliate: a documentação técnica só abre com login | Schema real lido com as chaves do Davi na Task P05b, antes de construir a P06 [decisão do Davi] |

## 4. Abordagens consideradas

| Abordagem | Resumo | Trade-off |
|---|---|---|
| **A) Paperclip = empresa, n8n = encanamento, Fuçô Core = regras** ✅ | Todos os papéis são agentes no Paperclip; um serviço próprio guarda as invariantes; n8n faz horários, polling e integrações | Mais peças, mas IA em todo lugar com garantias em código. **Escolhida pelo Davi**, também porque ele quer o Atendente como agente |
| B) n8n como espinha, Paperclip só como painel | Fluxos n8n chamam o Gemini passo a passo | Mais simples e barato, mas os agentes viram passos de fluxo e o vídeo 1 precisaria de um agente de qualquer jeito |
| C) Só Paperclip, sem n8n | Agentes fazem até os horários e as integrações | Menos peças, mas Telegram, webhooks e Evolution viram código sob medida; descarta o n8n pedido |

**Princípio da abordagem A:** *agentes decidem, ferramentas garantem.* Toda regra que não pode falhar (isolamento de link, preço rechecado, teto de gasto, rótulos obrigatórios) vive no Fuçô Core, com testes, e não no prompt.

## 5. O que o Davi decidiu sobre o "como"

### 5.1 Componentes
| Componente | Papel | Roda local? |
|---|---|---|
| **Paperclip** | Organograma de agentes, tarefas, orçamento por agente, governança | Sim (Node, Docker) |
| **Gemini (API)** | Cérebro dos agentes via `gemini_local`. Plano gratuito no modo zero, **só com modelos Flash** [decisão do Davi]. O modelo melhor para roteiros e revisor só entra pela escada de desbloqueio. **Aviso:** no plano gratuito, o Google usa os dados enviados para melhorar os produtos dele; não mandar nada sensível aos agentes | API |
| **Fuçô Core** | API interna + Postgres. Ferramentas que os agentes chamam; invariantes; controlador de orçamento | Sim |
| **n8n** (self-hosted) | Cron, polling (Telegram, comentários e mensagens do Instagram, métricas), Evolution, APIs das redes. Sem webhook vindo da internet | Sim |
| **Evolution API** | Grupo do WhatsApp (chip dedicado) e privado do chip. **Presa na versão 2.3.8** [decisão do Davi] (a 2.4+ exige ativação de licença). A licença exige um aviso visível de uso da Evolution API, que fica no rodapé do Painel | Sim |
| **TTS: Kokoro-82M + Piper** | Narração PT-BR local. **Principal: Kokoro-82M, voz `pf_dora`** (Apache-2.0 no código e nos pesos). **Reserva: Piper `pt_BR-cadu-medium`** (código GPLv3, voz com dados CC0). **Escolha final pendente da audição do Davi** [decisão do Davi]: se o Kokoro levar nota < 3/5, as duas trocam de papel. O espeak-ng (fonemas) é GPLv3: uso interno, sem distribuição. O VoiceStudio/OmniVoice saiu porque os pesos são de uso não comercial | Sim. Medido na P01: Kokoro ~14 s por voz (~23 s de áudio), 1,6 GB de pico; Piper ~2 s, 0,25 GB |
| **Remotion** | Molde do vídeo 2 | Sim. **Licença confirmada na P00:** a licença grátis cobre empresa de 1 pessoa (o MEI do Davi), inclusive automação |
| **lemo-opuscar** | Vídeo 1, filme feito em código. **Adiado [decisão do Davi]:** degrau da escada de desbloqueio (P27), só com chave paga. **Licença [a confirmar]:** filmes comerciais ok; docs CC BY-NC 4.0; a licença comercial cobre pôr os docs "into a product or service run for commercial advantage", o que pode incluir um agente da Fuçô: perguntar à LemoLab (§5.13) | Sim (agente + render no navegador). Render por software, sem GPU: lento. Não cabe na cota grátis (P01) |
| **fal (ou similar)** | Vídeo 3: imagens e clipe curto | API paga, desligada no modo zero |
| **OpenSEO** | Palavras-chave para legendas e títulos; usa DataForSEO pago | Desligado no modo zero |
| **last30days** | Tendências semanais (§5.13). Roda numa sessão headless do Claude Code no servidor, agendada por systemd timer | Sim. Sem chave: HN, Polymarket, YouTube (yt-dlp) e Reddit. TikTok e Instagram exigem a chave da ScrapeCreators (10 mil chamadas grátis, depois paga), e o X também exige chave: ficam desligados no modo zero. Não cobre Shopee nem ML |
| **Vitrine** | Site estático no **Cloudflare Workers com arquivos estáticos + D1** (`*.workers.dev`) [decisão do Davi; a Cloudflare recomenda Workers no lugar do Pages para projetos novos] | Grátis |
| **Bot do Telegram** | Aprovações, alertas, `/receita`, escalonamentos. Lido por **long polling** (`getUpdates`) num único workflow de entrada do n8n | Grátis |
| **Raspberry Pi** | Vigia, backup, Wake-on-LAN | Sim |

### 5.2 Agentes (no Paperclip)
**Camada global**
- **Pesquisador de Produtos:** acha produtos em alta (fontes gratuitas primeiro: ofertas da API da Shopee, mais vendidos do ML, tendências do last30days; OpenSEO quando liberado). Gera uma lista priorizada (nome, categoria, motivo, plataformas onde existe), evita repetir produtos recentes e envia às esteiras.
- **Criativos [proposta aceita]:** os vídeos são feitos **uma vez por produto**, não por esteira, porque o link não vai no vídeo. Isso corta o custo de vídeo por 3.
- **Revisor e conformidade:** valida o pacote antes da aprovação.
- **Atendente:** ver §5.7.

**Esteiras isoladas por plataforma** (Shopee, Mercado Livre, TikTok Shop atrás de feature flag), cada uma com agentes próprios:
1. **Link:** acha o anúncio e gera **o link de afiliado do Davi**. Shopee via API de afiliados; ML híbrido (§3.3); TikTok Shop a pesquisar.
2. **Extrator:** nome, descrição, preço atual, **preço cheio quando há promoção**, todas as imagens salvas no disco de mídia. **Na Shopee, só pela API [decisão do Davi]:** se a API não tiver consulta de galeria, o v2 usa as 1 a 3 imagens que a própria API devolve. **Raspar a página da Shopee é proibido.**
3. **Agenda:** horários de pico por categoria e por rede. Começa com heurística e depois ajusta pelas métricas.
4. **Publicador:** publica no grupo do WhatsApp (foto principal + legenda + link da plataforma) e alimenta a vitrine. Nas redes sociais, o post é por produto, com CTA para a bio.

**Isolamento de links (garantido no Core, não no prompt):**
- Cada esteira tem credencial própria no Core e só escreve links da sua plataforma.
- O banco valida domínio e formato do link contra a plataforma (constraint/validador com testes).
- O mesmo produto pode ter um link por plataforma.

### 5.3 Criativos (3 vídeos 9:16 por produto, narração PT-BR, legenda embutida, CTA)
| Vídeo | Como | Custo | Modo zero |
|---|---|---|---|
| **1 — Problema → solução** | **Filme sob medida por produto [decisão do Davi]**: um agente com a skill lemo-opuscar escreve e programa o filme do zero | Estimativa: R$ 2,50–8 em IA por filme, mais 30–60 min de render no Athlon (**não medido**: na P01 a cota grátis acabou na leitura da skill; mede no Step 0 da P27, com chave paga) | **Desligado.** Só com chave paga, pela escada [decisão do Davi] |
| **2 — Direto ao produto** | Molde Remotion com as fotos reais, benefícios, preço "de/por", CTA | ~R$ 0 (local) | **Ligado** |
| **3 — Realista barato [decisão do Davi]** | A IA cria a cena (personagem e ambiente), mais um clipe de ~5 s em 480p e movimento de câmera. **O produto aparece sempre pela foto real do anúncio**, nunca redesenhado pela IA, com rótulo de IA (§5.13) | ~R$ 2–3 por vídeo (preços de tabela de 2026-12-01: US$ 0,025 a 0,15 por segundo de clipe; `docs/integrations/fase2-verificacao.md` §9) | Desligado |

- **Modo zero [decisão do Davi + proposta]:** fotos do anúncio e vídeo 2 (que é grátis). Davi disse "rodamos somente fotos dos anúncios até entrar receita"; a proposta de incluir o vídeo 2, por ser local e grátis, foi feita e não contestada.
- **Escada de desbloqueio [proposta]:** com a receita entrando, libera nesta ordem: vídeo 3 → vídeo 1 com Gemini pago → OpenSEO → domínio próprio.
- **Teste descartável [proposta, feito na P01]:** TTS e render do vídeo 2 medidos (render ~37 s por 30 s de vídeo; TTS ~14 s por voz). O filme do vídeo 1 não coube na cota grátis e passou para o Step 0 da P27 (antes P22).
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
- **Formato no Telegram [decisão do Davi]:** o álbum de mídia não aceita botões, então os botões vão numa **mensagem separada** logo depois do álbum. A prévia do vídeo sai em **720p e com menos de 50 MB** (limite de envio do bot); o arquivo final em 1080p fica no servidor.
- O fallback do link do ML chega dentro desse pacote.
- Só o que é aprovado entra na agenda.

### 5.6 Publicação
| Destino | Modo |
|---|---|
| Instagram Reels | Automático (API oficial), com o campo `is_ai_generated` quando houver IA e no máximo 50 posts/dia. Upload direto se o login do Facebook permitir; senão, URL temporária apagada depois da publicação (§3.3) |
| YouTube Shorts | Automático se o teste mostrar que sai público; senão, semiautomático |
| TikTok | Rascunho no app, Davi toca em publicar [decisão do Davi]; plano C pelo Telegram |
| Grupo do WhatsApp | Automático via Evolution, no chip dedicado que o Davi já tem; chip reserva depois [decisão do Davi] |
| Vitrine | Automático |

O Agendador dispara cada item no horário; nos semiautomáticos, avisa o Davi na hora certa.

### 5.7 Atendente [decisão do Davi]
- Vigia **comentários e privado** de Instagram, YouTube e TikTok, além do privado do chip do WhatsApp. Como não há entrada pública, os comentários e as mensagens das redes chegam por **polling** (o n8n consulta as APIs em intervalos), não por webhook.
- **Foco:** levar a pessoa ao grupo e à vitrine. Exemplo: comentário "link?" → resposta pública "te chamei no direct! 🦝" + mensagem privada com o convite do grupo e o link da vitrine com o número do produto.
- **Também responde dúvidas de produto (opção C)**, **só com os dados extraídos do anúncio**. Se a informação não estiver lá, diz que não tem e aponta para o anúncio. Nunca inventa.
- Reclamações de entrega ou pedido → direciona para o suporte da plataforma.
- **Responde sozinho, sem aprovação [decisão do Davi].** As travas ficam no Core: só pode mandar os links da vitrine e do grupo e os links de afiliado já aprovados; só usa os dados extraídos do anúncio; tem limite de respostas por hora e por pessoa. Toda resposta fica registrada para auditoria.
- **[a confirmar] por rede** o que a API permite (Instagram: respostas a comentários e mensagem privada a quem comentou; TikTok e YouTube: mais limitado). Onde não der, o Atendente fica desligado naquela rede.

### 5.8 Receita e métricas
- Receita da Shopee pelo relatório de conversões da API **[a confirmar]**; ML lançado pelo Davi com `/receita` no Telegram.
- Métricas: visualizações e cliques por post, produto, vídeo, rede e plataforma (os cliques vêm da vitrine). Alimentam o Agendador e o Pesquisador.
- **Fase 2 (P20):** insights do Instagram (Reels e stories; stories por polling antes de 24 h), conversões da Shopee e uma tabela de métricas por publicação. Os agentes (P22, P23, P26) leem essa tabela.

### 5.9 Operação
- Logs, retries e alertas de falha no Telegram.
- Chamadas de IA com retries, timeouts e fallback de modelo [proposta: aplicar a skill omniout].
- Segredos no `.env`, nunca no código.
- Respeito aos limites de taxa e aos termos de cada plataforma.

### 5.10 Decisões tomadas após a revisão [proposta]
- **O que conta como receita:** só comissão **confirmada** pela plataforma (não a pendente). O teto do mês é igual à menor destas duas: a comissão confirmada do mês anterior ou R$ 1.000. Comissão estornada é descontada do teto do mês seguinte, e o teto nunca fica negativo.
- **Preço no vídeo 2:** o vídeo 2 é renderizado **por plataforma** só quando os preços diferem entre elas. O render é local e grátis; só custa tempo de CPU. Antes de publicar, o Core recheca o preço. **Qualquer mudança** desde a aprovação faz o vídeo ser renderizado de novo, gera um novo pedido de aprovação e cancela o post agendado.
- **Acesso externo [decisão do Davi, 2026-11-26; substitui o Tailscale Funnel]:** o servidor **não tem nenhuma entrada pública**. (O plano grátis do Tailscale é só para uso não comercial, e a Fuçô é comercial.)
  - **Telegram:** long polling (`getUpdates`) num **único workflow de entrada** do n8n, que roteia aprovações, `/receita` e comandos.
  - **Comentários e mensagens do Instagram:** polling.
  - **Cliques da vitrine:** o servidor puxa do D1 da Cloudflare.
  - **OAuth de cada rede:** feito **uma única vez**, por um túnel temporário (cloudflared quick tunnel) que é encerrado logo depois. Depois disso, os tokens são renovados por API, sem redirecionamento.
  - **Fora de casa:** Telegram e o app do Claude. SSH pelo roteador é opcional (só com chave + fail2ban), descrito no runbook.

### 5.11 Painel Fuçô [decisão do Davi; detalhes são proposta]
Um painel web local para o Davi **colar links manualmente**, **gerenciar**, **visualizar a operação** e **corrigir coisas com facilidade**.
- **Acesso:** fica no servidor e só abre na **rede local de casa (LAN)**, no PC ou no celular. Nunca fica exposto na internet. Tem login simples. Fora de casa, o Davi usa o Telegram.
- **Rodapé:** mostra o aviso de que o sistema usa a Evolution API (exigência da licença dela).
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

### 5.12 Decisões pós-verificação das integrações (2026-11-26) [decisão do Davi]
| Tema | Decisão |
|---|---|
| Shopee | AppId e Secret no `.env` do servidor (`SHOPEE_APP_ID`, `SHOPEE_SECRET`). Nova Task P05b lê o schema real antes da P06. Sem galeria na API → v2 com 1 a 3 imagens da API. Raspar a página é proibido |
| TTS | Kokoro-82M como primeira opção, no lugar do VoiceStudio/OmniVoice (pesos não comerciais). A P01 compara com mais 1 engine comercial PT-BR. espeak-ng é GPLv3 (uso interno, sem distribuição) |
| Acesso externo | Nenhuma entrada pública: sem Tailscale Funnel. Polling para Telegram e Instagram, cliques puxados do D1, OAuth uma vez por túnel temporário, Painel só na LAN (§5.10) |
| Evolution | Presa na 2.3.8, com aviso de uso no rodapé do Painel. Se o WhatsApp mudar o protocolo, atualizar para a 2.4 com licença |
| Gemini | Modo zero só com Flash; controlador conta requisições além de reais; chave num projeto sem faturamento; pré-pago mínimo US$ 5; plano gratuito usa os dados |
| Instagram | P15 confirma upload direto com login do Facebook; senão, URL temporária. 50 posts/dia. `is_ai_generated` |
| Paperclip | O orçamento dele não é a trava de gasto. Valor simbólico em USD por agente. A P12 testa se custo desconhecido pausa os agentes |
| Telegram | Botões numa mensagem separada do álbum. Prévia do vídeo em 720p, < 50 MB |
| Infra | Postgres 17. `N8N_WEBHOOK_URL`. A P02 lê a licença do n8n antes de subir |
| Vitrine | Cloudflare Workers com arquivos estáticos + D1, no lugar do Pages |
| Remotion | Licença confirmada (MEI de 1 pessoa, com automação) |

**Depois das medições da P01 (2026-11-26):**

| Tema | Decisão |
|---|---|
| Cota do Gemini | **20 req/dia por modelo Flash** (não 250). `LLM_DAILY_REQUESTS=20` por modelo, bloqueio em 18, contagem separada por modelo. Tentativas com 503 também consomem cota |
| Vídeo 1 | Adiado. Degrau da escada (P27; era P22), só com chave paga. Nenhuma dependência na Fase 1. Licença do lemo-opuscar **a confirmar** |
| P12 | Step 0 obrigatório: medir as requisições de 1 ciclo de produto (legenda, revisão, atendente). Acima de 70% da cota → listar alternativas de LLM verificadas na doc oficial e parar para o Davi escolher |
| Gemini CLI | Skills globais `complain`, `suggestion-box` e `paperclip` desligadas por projeto (P02/P12), sem tocar em `~/.gemini/` |
| Servidor | 13 GiB de RAM visíveis + 3 GiB de swap |
| TTS | Principal Kokoro `pf_dora`, reserva Piper `cadu`. Escolha final pendente da audição do Davi |
| Fila | Dimensionada pelos tempos medidos: render V2 ~37 s por 30 s de vídeo; TTS ~14 s por voz |

### 5.13 Decisões da Fase 2 (2026-12-01) [decisão do Davi]
Verificação das APIs: `docs/integrations/fase2-verificacao.md`. Plano: `docs/superpowers/plans/2026-11-25-fuco-fases-2-4.md` (P20–P34).

**Regras novas**
| Tema | Regra |
|---|---|
| Vídeo realista com IA | A IA cria a cena, mas **o produto aparece sempre pela foto real do anúncio** (composta sobre a cena, nunca gerada nem redesenhada pela IA), com rótulo de IA (`is_ai_generated` e "Feito com IA"). **Nunca mostrar uma função que o anúncio não comprova** (CDC art. 37, publicidade enganosa). O Revisor compara o roteiro com os dados extraídos e bloqueia ação sem prova |
| Tendências | Pesquisa **semanal** com a skill last30days numa **sessão headless do Claude Code no servidor** (`claude -p`), agendada por **systemd timer** (não cron do Claude), sobre os nichos de `config/categorias.json`. Saída em `docs/tendencias/AAAA-SS.md` (ano e semana ISO). Os agentes leem esse arquivo; o dia a dia vem dos **nossos números** (métricas, cliques, comissão) |
| Agentes só recomendam | Toda mudança de config sugerida por agente vai ao **Telegram para o Davi aprovar** (botões Aprovar/Recusar). Nenhum agente grava config. **Gasto com tráfego pago só com o OK do Davi** e dentro do teto mensal: `max(0, min(comissão confirmada do mês anterior, R$ 1.000) − estornos)`, o mesmo teto do §5.10 |
| LLM dos agentes | **Groq principal** (`openai/gpt-oss-120b`), contado pelo **mesmo contador do Core** (`llm_usage`/`llm_requests`, `config/llm-models.json`). **Gemini desligado** para os agentes novos |
| Música | Só trilha **livre de direitos com licença registrada** (arquivo e licença guardados). A API do Instagram não permite som da plataforma: o `audio_name` só renomeia o áudio original |

**Achados da verificação que mudam o desenho**
- **Insights de stories só existem por 24 h** e o webhook `story_insights` exige entrada pública: a coleta é por **polling antes de 24 h**. Valor abaixo de 5 espectadores volta como erro `10` e é gravado como vazio. Métricas podem atrasar até 48 h.
- **Busca de hashtag exige App Review** (Instagram Public Content Access), com limite de 30 hashtags únicas em 7 dias. Até a aprovação, as hashtags saem só dos nossos números e das tendências.
- **Carrossel:** só JPEG, URL pública, até 20 itens, 8 MB, proporção de 4:5 a 1,91:1. Conta como 1 post. Por isso as imagens são servidas por **URL temporária e assinada na vitrine** (expira em minutos).
- **YouTube:** a doc atual diz que projeto não verificado **não** fica privado, e a auditoria só serve para mais cota (a confirmar por teste).
- **TikTok:** a análise exige vídeo de demonstração no Sandbox e site com política de privacidade e termos, e recusa app "for private or personal use" (risco registrado).
- **lemo-opuscar:** a licença comercial cobre pôr os docs "into a product or service run for commercial advantage". Usar num agente da Fuçô **a confirmar** com a LemoLab.

## 6. Pré-requisitos que só o Davi pode fazer
- Confirmar se o @**fuco** (ou variação) está livre nas 4 redes e criar as contas novas: Instagram profissional, TikTok, YouTube.
- Chip dedicado para o grupo: **o Davi já tem 1**. O chip reserva (~R$ 10) vem depois da primeira receita.
- Apps de desenvolvedor: Meta (Instagram; talvez com uma Página do Facebook grátis, conforme a P15), Google (YouTube Data API), TikTok (Content Posting API, escopo `video.upload`; pedir auditoria).
- Chave do Gemini (plano gratuito) num projeto **sem faturamento vinculado**, credenciais da API de afiliados da Shopee (no `.env` do servidor), bot do Telegram.
- Conta Cloudflare (Workers e D1, grátis).
- Cadastro no TikTok Shop afiliados (passos e requisitos a pesquisar no plano).
- Conferir com um contador se o CNAE do MEI cobre receita de afiliado.
- **Fase 2 (2026-12-01):** adicionar `instagram_manage_insights` ao caso de uso do app da Meta (P20); pedir App Review do Instagram Public Content Access, se quiser a busca de hashtag (P23); OAuth do YouTube na conta da Fuçô e o projeto no Google Cloud (P24); gravar o vídeo de demonstração do TikTok no Sandbox, salvar o app e enviar para análise (P28); aprovar no Telegram cada mudança de config e cada gasto pago; perguntar à LemoLab sobre a licença comercial (P27); escolher a trilha livre de direitos.

## 7. Deixado para quem constrói (no plano)
- Modelo de dados detalhado. Mínimo: produtos, anúncios por plataforma (link, preço, preço cheio, verificado em), mídia, criativos, legendas, pacotes de aprovação, itens de agenda, publicações, cliques, métricas, receitas, livro de gastos, conversas do Atendente.
- Postgres como banco (o Paperclip já traz Postgres embutido; o Core e o n8n usam uma instância própria ou compartilhada, a critério de quem constrói).
- Contratos entre Paperclip, Core e n8n (API do Core, eventos internos na rede do Docker; nada vindo da internet).
- Como registrar cliques da vitrine sem custo (ex.: função gratuita do Cloudflare ou redirecionamento pelo servidor).
- Política de limpeza de mídia (apaga só o arquivo, nunca o post publicado; manter metadados e miniatura).
- Estimativas finais de CPU, RAM, disco e custo para 1, 3 e 5 produtos por dia, com base no teste descartável.
- Roadmap em fases [decisão do Davi, ajustada]: **Fase 1** MVP com Shopee, vídeo 2, grupo do WhatsApp **e Instagram Reels** (trazido da Fase 3 para a conta Fuçô crescer desde o início), além da vitrine e da aprovação pelo Telegram. **Fase 2 [decisão do Davi, 2026-12-01]** métricas, tendências semanais, agentes de análise, orgânico e tráfego pago (só recomendam), YouTube Shorts, carrosséis e TikTok (rascunho e análise do app); vídeo explicativo e realista ficam bloqueados pela escada. **Fase 3** ML, Atendente nas redes e OpenSEO. **Fase 4** TikTok Shop e a escada de desbloqueio automática. (O ML saiu da Fase 2 para dar lugar a essas tasks.) Os recursos pagos entram pela escada de desbloqueio, não pela fase.
- Entregáveis finais pedidos pelo Davi: documento de planejamento (Mermaid, Paperclip × n8n, fluxo, modelo de dados, custos, riscos, roadmap) e uma sequência de prompts para o Claude Code, um por módulo, com TDD.
