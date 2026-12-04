# Mercado Livre (P29, 2026-12-04)

Segunda plataforma, com **entrada manual pelo Telegram**. (O outro caminho do ML — gerar o link de afiliado pelo
portal para um produto que já existe — está em [mercadolivre-afiliados.md](mercadolivre-afiliados.md); o recheck do
listing do ML que nasce por lá usa a mesma fonte descrita aqui.) O Davi gera o link de afiliado no Portal de Afiliados do ML e
cola no bot; o Core faz o resto pela mesma esteira da Shopee.

## Como usar

- `/ml <link>` ou só colar o link (vários por mensagem, até `linksPorMensagem` em `config/mercado-livre.json`).
- Links aceitos: `https://meli.la/<código>` e o link longo do ML **com `matt_tool`** (link de compartilhamento do
  programa de afiliados). Página de produto sem `matt_tool` é recusada ("isso é o link do produto").
- Resposta, uma linha por link:
  - `✅ MLB123 – título – R$ X – na fila`
  - `❌ … – motivo` (link inválido, anúncio sumido/esgotado, categoria proibida, personalizado, sem foto liberada,
    bloqueio anti-robô do ML)
  - `⏸️ … – o vendedor já tem N hoje (limite N)` (limite por vendedor; mande de novo amanhã)
  - `↩️ … – já recebido`
- Depois do "na fila", se o preparo cair (anúncio sumiu, render falhou, produto repetido), o bot avisa
  `❌ MLB… – saiu da fila: motivo`.

## Caminho

1. `validateAffiliateLink('ml')` (config/link-rules.json: `meli.la` + regra alternativa com `matt_tool`).
2. Resolve o link (redirect manual, um passo por vez, **só por hosts do ML**) até uma URL com o id `MLB…`
   (`wid`/`item_id` > `/MLB-123` > `/p/MLB123` de catálogo). A página de verificação de conta não é atravessada: só se lê
   o destino que ela traz no `go`.
3. Dados do anúncio pela **fonte** (`MlSource`). Hoje: página pública (`integrations/ml/pagina.ts`), JSON-LD `Product`
   (título, preço, fotos, disponibilidade, nota, descrição, vendedor) + `BreadcrumbList` (categorias) + preço riscado
   do HTML ("Antes: …") — o "de" só existe se a página mostra; nunca vem do histórico próprio (`semHistorico`).
4. Mesmas regras da Shopee: personalizado, categorias proibidas (título + caminho de categorias), foto de host liberado
   (`http2.mlstatic.com` em config/media.json), limite por vendedor por dia (`shop_id = ml:<seller_id>`).
5. Vira `agent_candidates` com `platform = ml`, status `selected` (o Davi já escolheu), `affiliate_url` = link ORIGINAL
   colado e `source_url` = URL do anúncio. Daí em diante é a esteira de sempre: preparo (produto, listing `manual`,
   fotos `ml_pagina`), roteiro (abertura que cita a Shopee nunca é sorteada), render, recheck ≤ 60 min pela MESMA
   fonte, Revisor, pacote, agenda por canal, stories, WhatsApp (link original), vitrine (selo e filtro por loja),
   animados (`fuco animados insumos` inclui o ML: foto JPEG e benefício da descrição), preço mudou → refaz.
6. Anúncio que some (404) ou esgota/pausa → `offer_not_found`: o recheck falha, a agenda pula e a vitrine esconde
   preço e botão depois de 60 min (oferta encerrada), igual à Shopee.

## Métricas

- Clique: o botão da vitrine passa por `/ir/<nº>/<loja>` (grava `clicks` no D1, sem IP/cookie/user-agent, e
  redireciona ao link de afiliado). O Core importa a cada sincronização para `clicks` e apaga do D1 os importados.
  O resumo das 20h mostra os cliques do dia.
- Comissão do ML: manual por enquanto — `fuco receita lancar --plataforma ml --mes AAAA-MM --valor "R$ 12,34" --status confirmed`.
  Entra no teto e na linha do resumo das 20h ("ML (manual)").

## API oficial (pendente: precisa de app)

`GET https://api.mercadolibre.com/items/MLB…` sem token responde **403** (`PA_UNAUTHORIZED_RESULT_FROM_POLICIES`,
conferido em 2026-12-04). Para usar a API é preciso:

1. Criar uma aplicação em <https://developers.mercadolivre.com.br/devcenter> (conta do Davi): nome "Fuçô", URL de
   redirect qualquer HTTPS que seja nossa (ex.: a da vitrine), escopo **somente leitura** (`read`), sem notificações.
2. Guardar `ML_CLIENT_ID` e `ML_CLIENT_SECRET` no `.env` do servidor.
3. Implementar a fonte da API (`MlSource`): token por `client_credentials`, renovado antes das 6 h, e
   `/items/{id}` (preço, `original_price`, fotos, `seller_id`, `category_id`, `status`) + `/categories/{id}` (caminho).

Até lá, a fonte é a página pública. **Daqui (IP do servidor) o ML responde com a verificação de conta** em páginas de
produto e de busca: nesse caso o link é recusado com "o Mercado Livre bloqueou a leitura do anúncio (verificação
anti-robô)". Não há tentativa de contornar o bloqueio.
