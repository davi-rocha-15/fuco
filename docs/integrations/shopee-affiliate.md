# Shopee Affiliate Open API (Brasil)

**Verificado em:** 2026-11-26 (P05b, com o AppId e o Secret do Davi) · **Status:** ⚠️ **confirmado na API real, com lacunas.** Busca por palavra-chave quebrada, ordenação sem efeito, sem preço cheio na oferta e relatório de conversão sem nenhum pedido para conferir valores.

Como foi lido: **introspecção GraphQL** (o servidor permite) e 63 chamadas mínimas de leitura, mais **1** `generateShortLink` (a única chamada de escrita, permitida pelo Davi). Nada foi raspado. Schema completo em [`shopee-schema.graphql`](shopee-schema.graphql). Fixtures reais mascaradas em `apps/core/test/fixtures/shopee/`. Código da leitura (assinatura, máscara, parser e testes) em `spikes/shopee-schema/`.

Legenda: ✅ visto numa resposta real · ⚠️ visto, com ressalva · ❌ não verificado

## Fontes

| Fonte | Tipo | Resultado |
|---|---|---|
| `POST https://open-api.affiliate.shopee.com.br/graphql` (introspecção + chamadas) | oficial, API real | Fonte de tudo o que está marcado ✅ |
| https://affiliate.shopee.com.br/open_api e `/explorer` | oficial | Só a casca (JS). Não usado |
| help.shopee.sg 191702 e 191696 | oficial (SG) | Lista de capacidades. Confirmada pela introspecção |
| SDK `snja/shopee-affiliate-openapi` (Indonésia, 2024) | terceiro | A assinatura descrita **bate** com a API BR |

## Endpoint ✅
- `POST https://open-api.affiliate.shopee.com.br/graphql`, corpo JSON `{"query": "...", "variables": {...}}`.
- Tipos raiz: `Query` e `Mutation`. Introspecção (`__schema`) liberada.

## Autenticação ✅
```
payload   = corpo JSON exato que vai no POST (string)
timestamp = Unix em SEGUNDOS
signature = sha256_hex(appId + timestamp + payload + secret)   # concatenação direta, sem separador
Authorization: SHA256 Credential=<appId>, Timestamp=<timestamp>, Signature=<signature>
Content-Type: application/json
```
- Testado: assinatura certa → dados; secret errado ou corpo diferente do assinado (1 espaço a mais) → `10020 Invalid Signature`; sem `Authorization` → `10020 Invalid Authorization Header`; AppId desconhecido → `10035`.
- Janela do timestamp: **−6 min e +10 min aceitos, −10 min recusado** (`10020 Request Expired`). Timestamp em milissegundos → `Request Expired`. ❌ Limite exato não verificado (fica entre 6 e 10 min no passado). O terceiro falava em ~5 min: **diverge**.
- Testes da assinatura: `spikes/shopee-schema/test/sign.test.mjs` (vetor calculado fora do código com `sha256sum`).

## Erros ✅
**A API responde HTTP 200 mesmo com erro.** O erro vem em `errors[0]`, com o código numérico em `extensions.code` e o texto em `extensions.message`. Todos os exemplos estão em `fixtures/shopee/erros.json`.

| Código | Mensagem real | Quando |
|---|---|---|
| `10000` | `System Error` | `productOfferV2` com `keyword` (6 de 6 tentativas) ou com `shopId` (1 tentativa) |
| `10010` | `graphql: got null for non-null` | **variável declarada e não enviada**: vira `null`, não usa o default (ex.: `$listType` sem valor) |
| `10010` | `syntax error: ...` / `Cannot query field "x" on type "Y"` | query malformada ou campo inexistente |
| `10020` | `Invalid Signature` / `Request Expired` / `Invalid Authorization Header` | autenticação |
| `10031` | `access deny` | `partnerOrderReport` (é para parceiros, não para afiliado) |
| `10035` | `You currently do not have access to the Shopee Affiliate Open API Platform...` | AppId sem acesso |
| `11001` | `Params Error : Exceeded the maximum number of page limit, the maximum limit is 50` | `limit` > 50 |
| `11001` | `Params Error : can only query data for the last 3 months` | `conversionReport` com início há mais de 3 meses |
| `11001` | `Params Error : invalid validation id` | `validatedReport(validationId: 0)` |

**Regra para a P06:** mandar só as variáveis que têm valor (ou montar a query só com os argumentos usados).

## Limites de taxa ❌
- **Não verificado.** Nenhum cabeçalho de rate limit nas respostas (só `content-type` e `x-request-id`). 63 chamadas em ~10 min, com 1 a 2 s entre elas, sem nenhuma recusa. Não forcei o limite de propósito.
- O código `10030` como rate limit (página de terceiro) **não foi observado**. A P06 deve tratar como "desconhecido" e fazer backoff em `10000` também, que aparece como erro genérico.
- `limit` máximo por página: **50** ✅.

## Consultas disponíveis (introspecção) ✅

| Consulta | Uso na Fuçô | Testada |
|---|---|---|
| `productOfferV2` | ofertas de produto (busca, preço, comissão, 1 imagem, link de afiliado) | ✅ (com lacunas, ver abaixo) |
| `getItemFeedData` + `listItemFeeds` | **feed de itens com descrição, preço cheio e até 2 imagens** | ✅ |
| `generateShortLink` (mutation) | link curto de afiliado | ✅ (1 chamada) |
| `generateBatchShortLink` (mutation) | vários links numa chamada | ❌ não chamada |
| `conversionReport` | conversões e comissão | ⚠️ só resposta vazia (a conta não tem pedidos) |
| `validatedReport(validationId!)` | comissão validada | ❌ não se sabe de onde vem o `validationId` |
| `shopeeOfferV2` | ofertas de categoria/campanha da Shopee | ✅ |
| `shopOfferV2` | ofertas de loja | ✅ |
| `partnerOrderReport` | relatório de parceiro | ⛔ `10031 access deny` |
| `productOffer`, `shopeeOffer`, `brandOffer`, `checkAffiliateId`, `syncAffiliateStatus` | — | `@deprecated` no schema. Não usar |

### `productOfferV2` ✅⚠️
```graphql
productOfferV2(listType: Int = 0, matchId: Int64, keyword: String, sortType: Int, page: Int = 1,
               limit: Int = 20, itemId: Int64, shopId: Int64, productCatId: Int,
               isAMSOffer: Boolean, isKeySeller: Boolean): ProductOfferConnectionV2!
```
Exemplo real (`fixtures/shopee/productOfferV2.json`, 1º nó):
```json
{ "itemId": 26444674638, "productName": "Brinquedo Criativo Do Alívio Estresse ...",
  "price": "9.5", "priceMin": "9.5", "priceMax": "37.99", "priceDiscountRate": 84,
  "commission": "1.045", "commissionRate": "0.11", "sellerCommissionRate": "0.08", "shopeeCommissionRate": "0.03",
  "appExistRate": "0.11", "appNewRate": "0.11", "webExistRate": "0.11", "webNewRate": "0.11",
  "sales": 405, "ratingStar": "4.5",
  "imageUrl": "https://cf.shopee.com.br/file/sg-11134201-820lz-mnfixsgco7ie26",
  "productLink": "https://shopee.com.br/product/383864148/26444674638",
  "offerLink": "https://s.shopee.com.br/FICTsh01xx",
  "shopId": 383864148, "shopName": "ggg2021.br", "shopType": [2], "productCatIds": [100632, 100684, 101014],
  "periodStartTime": 1787713200, "periodEndTime": 32503651199 }
```
- **Preço:** string decimal em **reais com ponto** (`"9.5"`, `"119.95"`), não centavos. `priceMin`/`priceMax` = faixa das variações. Converter com `decimalToCents` (o `parseBrlToCents` do shared espera vírgula e não serve).
- **Preço cheio: não existe** no `productOfferV2`. Só `priceDiscountRate` (inteiro, %). ❌ Não verificado se `price / (1 − rate/100)` dá o preço cheio que a loja mostra: **não derivar**.
- **Reconferido em 2026-11-27 (P10b)** por introspecção (`__type(name: "ProductOfferV2")`, 1 leitura): os campos de preço são só `price`, `priceMin`, `priceMax` e `priceDiscountRate`. Nenhum preço cheio. O site `affiliate.shopee.com.br/open_api` continua só com a casca em JS.
- **DE pelo histórico próprio (P10b):** cada recheck grava preço e hora em `price_checks`. O DE só aparece com **5+ observações nos últimos 30 dias** e o **maior preço** delas **acima do atual** (DE = esse maior). Sem histórico suficiente, sem DE. Preço cheio dado pela plataforma (ML, feed, `fuco preco gravar --preco-cheio`) vence o histórico. Código: `apps/core/src/services/price-history.ts`; o histórico guarda o que a plataforma disse e o DE derivado fica só em `listings.original_price_cents`.
- **Comissão:** `commissionRate` é fração (`"0.11"` = 11%) = `sellerCommissionRate` + `shopeeCommissionRate`. `commission` = valor em R$ por unidade, string, **pode ter 3 casas** (`"1.045"` = 9.5 × 0.11).
- **Imagem:** **1 só** (`imageUrl`). Pedir `imageUrls` → `10010 Cannot query field`.
- **Links:** `productLink` = página do produto (`shopee.com.br/product/<shopId>/<itemId>`); `offerLink` = **link de afiliado já pronto** (`s.shopee.com.br/<código>`).
- `itemId`/`shopId` são `Int64` (no JSON vêm como número; os vistos cabem em `Number`). Guardar como string.
- `periodEndTime: 32503651199` = ano 3000, ou seja, sem fim.

**O que funciona e o que não funciona:**

| Argumento | Resultado |
|---|---|
| nenhum, `page`, `limit` ≤ 50 | ✅ lista (`hasNextPage: true`, `scrollId: null`) |
| `itemId` | ✅ 1 nó (é a "consulta de detalhe" possível, mas com os mesmos campos da lista) |
| `productCatId` | ✅ filtra (ids de `productCatIds`) |
| `listType: 1` | ✅ lista vazia · `listType: 2` ✅ 2 nós. ❌ significado não documentado |
| `keyword` | ❌ **sempre `10000 System Error`** ("fone bluetooth", "fone", "celular", "mouse", com e sem `sortType`/`listType`). No `shopeeOfferV2` e no `shopOfferV2` a `keyword` funciona |
| `shopId` | ❌ `10000 System Error` (1 tentativa) |
| `sortType` 1 a 5 | ⚠️ **aceito, mas a ordem não muda** (sem `keyword`, os 5 primeiros são idênticos em todos). O significado de cada valor não está no schema |
| `matchId`, `isAMSOffer`, `isKeySeller` | ❌ não testados |

### Feed de itens: `listItemFeeds` + `getItemFeedData` ✅
```graphql
listItemFeeds(feedMode: FeedMode): ItemFeedListConnection!          # FULL | DELTA
getItemFeedData(datafeedId: String!, offset: Int = 0, limit: Int = 500): ItemFeedDataConnection!
```
- `listItemFeeds(feedMode: FULL)` devolveu 2 feeds: `"Shopee Brasil - 2022"` (10 000 itens) e `"Shopee Oficial BR - 2022"` (100 000 itens), com `datafeedId` = `<referenceId>_FULL_<data>` (data de ontem, `2026-11-25`). Ver `fixtures/shopee/listItemFeeds.json`.
- Cada linha tem `columns` = **JSON dentro de uma string**, chaves em snake_case, **todos os valores string**. Chaves vistas em 50 linhas (quantas linhas tinham):
  `itemid` 50, `title` 50, `description` 50, `price` 50, `sale_price` 50, `discount_percentage` 50, `image_link` 50, `image_link_3` 38, `product_link` 50, `product_short link` 50 (sic, com espaço), `item_rating` 50, `like` 50, `shop_name` 50, `shop_rating` 50, `condition` 50, `cb_option` 50, `model_ids` 50 e `model_names` 50 (separados por `|`), `global_category1..3` e `global_catid1..3` (3 em 47), `global_item_attributes` (às vezes, JSON em string).
- **Preço:** `sale_price` = preço atual, `price` = preço cheio, `discount_percentage` = % (ex.: `price "42"`, `sale_price "27.99"`, `"33"`). Sem desconto: os dois iguais e `"0"`.
- **Descrição:** sim, texto completo do anúncio.
- **Imagens:** `image_link` sempre e `image_link_3` em 76% das linhas. **Nenhuma linha tinha `image_link_2` nem outra imagem.** Ou seja: **no máximo 2 imagens**.
- `product_short link` **não é** `s.shopee.com.br`: é `https://shopee.com.br/universal-link/product/<shopId>/<itemId>?gads_t_sig=…&utm_medium=affiliates&utm_source=an_<id>…`. ❌ Não verificado se conta comissão. A P06 deve usar o `offerLink`/`generateShortLink`.
- `updateType` veio `null` no FULL. `DELTA` ❌ não testado.
- ❌ **Não existe busca por `itemId` no feed.** Para achar um produto é preciso percorrer o feed (até 100 000 linhas, 500 por página → ~200 chamadas). ❌ Não verificado se os itens do feed são os mesmos do `productOfferV2`.

### `generateShortLink` ✅ (1 chamada, 2026-11-26)
```graphql
mutation { generateShortLink(input: { originUrl: "https://shopee.com.br/product/383864148/26444674638" }) { shortLink longLink } }
```
Resposta real (`fixtures/shopee/generateShortLink.json`):
```json
{ "shortLink": "https://s.shopee.com.br/FICTsh01xx",
  "longLink": "https://shopee.com.br/universal-link/product/383864148/26444674638?gads_t_sig=***&utm_campaign=-&utm_content=***&utm_medium=affiliates&utm_source=an_***" }
```
- **Formato:** `https://s.shopee.com.br/<código>`, sem query. Códigos vistos: 9 e 10 letras e números (`FICTsh01xx`, `FICTsh03x`, `FICTsh05x`). **Passa** em `config/link-rules.json` (teste em `parse.test.mjs`).
- **É o mesmo link** que o `offerLink` do `productOfferV2` devolveu para o mesmo produto. Ou seja, para produtos que vêm do `productOfferV2`, o link já vem pronto.
- `input.subIds: [String!]` existe. ✅ **Testado na P20** (ver a seção P20 abaixo).
- O número em `utm_source=an_<id>` do `longLink` é **igual ao AppId** (conferido por máscara; o valor não está em lugar nenhum do repo).
- `generateBatchShortLink(input: {links: [ShortLinkInput!]!})` → `{links {originUrl shortLink longLink success errorMessage} total successCount}`. ❌ Não chamado.

### `conversionReport` ⚠️
```graphql
conversionReport(purchaseTimeStart: Int64, purchaseTimeEnd: Int64, completeTimeStart: Int64, completeTimeEnd: Int64,
  conversionStatus: ConversionStatus = ALL, orderStatus: DisplayOrderStatus = ALL, ...,
  limit: Int = 20, scrollId: String = ""): ConversionReportConnection!
```
- Resposta real nos últimos 30 e 89 dias: **vazia** (`nodes: []`, `hasNextPage: false`, `scrollId: ""`). A conta ainda não tem pedidos. Início há 200 dias → `11001 can only query data for the last 3 months` ✅.
- **Campos (só pelo schema, nenhum valor real visto ❌):** por conversão `conversionId`, `purchaseTime`, `clickTime`, `totalCommission`, `netCommission`, `sellerCommission`, `shopeeCommissionCapped`, `mcnManagementFee`, `buyerType`, `device`, `utmContent`; por pedido `orders[].orderId`, `orders[].orderStatus` (`UNPAID`/`PENDING`/`COMPLETED`/`CANCELLED`); por item `itemId`, `itemName`, `itemPrice`, `qty`, `actualAmount`, `refundAmount`, `itemTotalCommission`, `displayItemStatus`, `fraudStatus`, `completeTime`. Valores em `String` (formato ❌ não visto; pelo resto da API, decimal com ponto).
- **Status:** o argumento `conversionStatus` aceita `PENDING`/`COMPLETED`/`CANCELLED`. O **campo** `conversionStatus` e `estimatedTotalCommission`, `grossCommission`, `cappedCommission`, `totalBrandCommission`, `checkoutId` estão marcados **"deprecated"** na descrição. Para "comissão confirmada", a candidata é `orderStatus = COMPLETED` + `totalCommission`/`netCommission`, mas ❌ **não verificado** qual dos dois é o que cai na conta.
- `validatedReport(validationId: Int64!)`: mesmos campos, mas ❌ não se sabe de onde sai o `validationId` (o schema não tem consulta que o liste).
- Fixture: `fixtures/shopee/conversionReport-vazio.json` (só a forma vazia).

### `shopeeOfferV2` e `shopOfferV2` ✅
- `shopeeOfferV2(keyword, sortType, page, limit)`: ofertas de categoria/campanha (`offerName`, `commissionRate` `"0.03"`, `imageUrl`, `offerLink` `s.shopee.com.br/…`, `originalLink` = página da categoria, `offerType` 2, `categoryId`). `keyword` aceita.
- `shopOfferV2(keyword, shopType, sortType, sellerCommCoveRatio, page, limit, shopId, isKeySeller)`: ofertas de loja (`shopName`, `commissionRate`, `ratingStar`, `offerLink`, `originalLink` = `shopee.com.br/shop/<id>`, `remainingBudget`, `sellerCommCoveRatio`, `bannerInfo`). `imageUrl` pode vir `""`.
- Não servem para produto individual, mas o link é do mesmo formato.

## P06: adaptador e chamadas reais (2026-11-26)

Código em `apps/core/src/integrations/shopee/` (`client`, `sign`, `offers`, `links`, `conversions`, `categorias`) e rotas em `apps/core/src/routes/shopee.ts`. Testes em `apps/core/test/shopee/` com as fixtures desta página.

**Achado novo ✅:** variável `Int64` (`itemId`) enviada como **número JSON** dá `10010 wrong type`. Como **string** (`"58203576008"`), funciona. O adaptador manda todo `Int64` como string (no `conversionReport` também, ❌ não testado lá).

**Teste de categoria ✅:** `productOfferV2(productCatId: 100001, page: 1, limit: 50)`, com o `100001` = `categoryId` "Health" do `shopeeOfferV2`. Voltaram 50 ofertas, **todas com `100001` em `productCatIds[0]`** (suplementos e vitaminas). Os ids do `shopeeOfferV2` **valem** como `productCatId` (nível 1). Mapa das abas em `config/categorias.json`.

**Chamadas reais da P06** (todas com as chaves do `.env`, nenhuma impressa; gasto R$ 0):

| Hora (UTC) | Consulta | Resultado |
|---|---|---|
| 21:05:03 | `productOfferV2(productCatId: 100001, limit: 50)` | 1ª tentativa com erro "retentável" (tipo não registrado: o smoke ainda não guardava o código) → retry depois de 1 s → ✅ 50 ofertas |
| 21:05:38 | `productOfferV2(itemId: 58203576008)` (número) | `10010` (mensagem não capturada) |
| 21:06:00 | idem | `10010 wrong type` (repetida só para ler a mensagem) |
| 21:06:25 | `productOfferV2(itemId: "58203576008")` (string) | ✅ 1 oferta (R$ 27,90, 1 imagem) |
| 21:06:27 | `generateShortLink` de `shopee.com.br/product/1525354941/58203576008` | ✅ `https://s.shopee.com.br/FICTsh02x`. **Geração 1 de no máximo 3** |

Total: 6 requisições HTTP (5 leituras e 1 geração). A última leitura e a geração rodaram pelo fluxo inteiro do Core (`POST /v1/products` → `POST /v1/shopee/listings`) contra o Postgres de teste local.

**Retry:** `10000`, código desconhecido, erro de rede, corpo inválido, HTTP 429 e 5xx fazem até **3 retries** com backoff de 1 s, 2 s e 4 s. Os erros documentados (`10010`, `10020`, `10031`, `10035`, `11001`) e os outros 4xx falham na hora. O cliente faz uma chamada por vez, com pelo menos 1 s entre elas. O retry da 1ª chamada acima pode ter sido de rate limit ou não: ❌ continua não verificado.

## P07: extrator e mídia (2026-11-26)

- **Imagens por produto:** `searchOffers` e `getOffer` (`productOfferV2`, lista e `itemId`) dão **1** (`imageUrl`). Nenhuma das duas traz mais. O feed tem até 2, mas sem busca por id (fora, como na P06). O extrator aceita até 3 e grava o que vier. **Com 1 só, o v2 fica para a P09.**
- **Avaliação:** `ratingStar` (string, `"4.5"`) passou a ser pedido na query do adaptador. Vira `rating` (número de 0 a 5, ou `null`).
- **CDN de imagem ✅:** `https://cf.shopee.com.br/file/<id>`, o único host visto em `imageUrl` e `image_link`. `HEAD` e `GET` reais em 2026-11-26 (imagem da fixture): `HTTP/2 200`, `content-type: image/jpeg`, `content-length: 345428`, **sem redirecionamento** e sem cookie. É o único host da allowlist (`config/media.json`). ❌ Não verificado: se alguma `imageUrl` aponta para outro host (`susercontent` e afins) ou se o CDN às vezes manda webp ou png.
- **Página do produto:** nunca é buscada. O `itemId` sai do texto do `productLink`/`sourceUrl`, e `shopee.com.br` fica fora da allowlist.

## O que NÃO existe
- **Consulta de detalhe do produto com galeria.** O mais perto: `productOfferV2(itemId:)` (1 imagem, sem descrição) e o feed (descrição e até 2 imagens, sem busca por id).
- **Preço cheio no `productOfferV2`** (só `priceDiscountRate`). Existe no feed.
- **Lista de imagens** em qualquer consulta. Máximo: 2 no feed, 1 no `productOfferV2`.
- **Cabeçalhos de rate limit.**
- **Status HTTP de erro** (tudo é 200).

## Fixtures (`apps/core/test/fixtures/shopee/`)
Só o corpo da resposta GraphQL. Mascarados: AppId, Secret, assinatura, `gads_t_sig`, `utm_content`, `utm_source=an_<id>` e as chaves de conta (`affiliateId`, `checkoutId`, `conversionId`, `orderId`, `buyerId`, `utmContent`, `subIds`, …; lista em `spikes/shopee-schema/keys.mjs`). Ids de produto e de loja são públicos e ficaram.

**Mascaramento extra (P07, 2026-11-26):** os **códigos dos links curtos de afiliado** (`s.shopee.com.br/<código>`, de `offerLink`, `shortLink` e da geração da P06) foram trocados por códigos fictícios `FICTshNN…` do **mesmo tamanho** e com a mesma relação (o mesmo link real virou o mesmo código fictício, então "`shortLink` = `offerLink`" continua visível). O `referenceId`/`datafeedId` dos feeds também foi trocado (`000…001`, `000…002`), por precaução: não se sabe se é da conta. Os valores reais **continuam no histórico do git** (commits anteriores a este).

| Arquivo | Conteúdo |
|---|---|
| `productOfferV2.json` | 5 ofertas, todos os campos |
| `productOfferV2-itemId.json` | 1 oferta por `itemId` |
| `getItemFeedData.json` | 2 linhas do feed de 10 000 (resposta inteira) |
| `getItemFeedData-recorte.json` | 4 linhas reais tiradas de uma resposta de 50 (2 com desconto, 1 com só 1 imagem, 1 com várias variações). **Recorte**, não resposta inteira |
| `listItemFeeds.json` | os 2 feeds |
| `generateShortLink.json` | a chamada única |
| `shopeeOfferV2.json`, `shopOfferV2.json` | 3 e 2 ofertas |
| `conversionReport-vazio.json` | forma vazia |
| `erros.json` | 14 erros reais, por rótulo |

## Divergências do spec e do plano
1. **Busca por palavra-chave não funciona** no `productOfferV2` (`10000`). Sem `keyword`, funciona por lista geral, `productCatId` e `itemId`. **Decisão do Davi (2026-11-26):** a P06 busca **por categoria** (`productCatId`) ou pela lista geral, sem `keyword`.
2. **`sortType` não muda a ordem**. **Decisão do Davi:** o `sortBy: 'sales'|'commission'` da P06 é **ordenação local** (por `sales` e `commissionRate`) sobre as páginas buscadas (até 50 por página).
   ❌ Não existe consulta que liste as categorias. Os ids vêm do `productCatIds` das ofertas (ex.: `100632`). Não verificado se o `categoryId` do `shopeeOfferV2` (ex.: `100001` = Health) é o mesmo espaço de ids do `productCatId`.
3. **Preço cheio:** o `Offer.originalPriceCents` da P06 fica `null` vindo do `productOfferV2`. Só o feed tem `price`/`sale_price`.
4. **Imagens:** o spec fala em "1 a 3 imagens da API". O real é **1** (`productOfferV2`) ou **até 2** (feed).
5. **Detalhe do produto:** não existe como consulta, mas **o feed tem descrição**. O Extrator (P07) só a terá se o produto estiver no feed, e achar exige varrer o feed.
6. **`generateShortLink` é opcional** para ofertas do `productOfferV2`: o `offerLink` já é o mesmo link curto.
7. **Comissão confirmada:** o `conversionReport` tem status por pedido, mas sem nenhum pedido real não dá para confirmar campo nem formato. `fetchConfirmedConversions` da P06 fica com o campo de valor **não verificado**.
8. **Erro com HTTP 200** e código em `extensions.code`. O "retry de rate limit" da P06 não tem código confirmado.
9. **Janela do timestamp** maior que os ~5 min do terceiro (−6 min passou).

## Não verificado (resumo)
Limite exato da janela do timestamp · limites de taxa e o código de rate limit · significado de `sortType`, `listType` e `matchId` · por que `keyword`/`shopId` dão `10000` (bug da Shopee ou restrição da conta) · `subIds` e `generateBatchShortLink` · valores e formato de qualquer campo do `conversionReport` · origem do `validationId` · se o `product_short link` do feed conta comissão · feed `DELTA` · se o feed e o `productOfferV2` cobrem os mesmos itens · se `price / (1 − priceDiscountRate/100)` dá o preço cheio.

## P20: subIds e relatório de conversões (2026-12-01)

**Doc oficial:** `affiliate.shopee.com.br/open_api` (e `/document`), `help.shopee.sg` 191702/191696 e os portais de ID e MY **só devolvem a casca em JS**; nada legível. A central de ajuda da Shopee (SG, portal de afiliados) diz que dá para pôr **até 5 Sub IDs** num link. Tamanho máximo e caracteres aceitos: **não documentados**.

### `generateShortLink` com `subIds` ✅ (1 chamada real)
```graphql
mutation { generateShortLink(input: { originUrl: "https://shopee.com.br/product/383864148/26444674638", subIds: ["wa", "p0f3c2a9e8b7d4c1a9e6f5b4a3c2d1e0f"] }) { shortLink longLink } }
```
- Aceitou. O `shortLink` continua `https://s.shopee.com.br/<10 letras e números>`, ou seja, **passa na validação de links** igual.
- O `longLink` voltou com `utm_content=wa-p0f3c2a9e8b7d4c1a9e6f5b4a3c2d1e0f---`: os subIds **unidos por `-` em 5 posições**. Logo, um subId com `-` quebraria a leitura. É esse o `utmContent` do `conversionReport` (o mesmo nome no schema); ❌ não visto num pedido real.
- **Regra do Core:** até 5 subIds, cada um `^[A-Za-z0-9]{1,50}$` (o maior que usamos tem 33). Fora disso, recusa antes de chamar a API.
- **Uso:** WhatsApp → link próprio por publicação, subId `p` + id da publicação sem hífens. Listing novo (vitrine e pacote) → subId `vitrine`. Reel e story **não têm link clicável** (o Reel diz "link na bio"; a API não publica figurinha de link no story): o clique deles passa pela vitrine e cai na conta do listing.

### `conversionReport` com todos os status (P20) ⚠️
- O Core pede por `purchaseTimeStart/End` (últimos 89 dias; acima de 3 meses dá `11001`), **sem** filtro de status, com `conversionId purchaseTime netCommission totalCommission utmContent orders { orderId orderStatus items { itemId completeTime refundAmount } }`. Todos os campos existem no schema.
- **Status:** algum pedido `UNPAID`/`PENDING` → pendente; senão algum `COMPLETED` → confirmada; todos `CANCELLED` → cancelada.
- **Comissão líquida:** `netCommission`. Pelo schema, o `totalCommission` vem antes da taxa de MCN (`mcnManagementFee`); a doc que diria isso não carrega. ❌ Não verificado num pedido real.
- **Teto (P05):** só a confirmada entra, com a comissão líquida, no mês da conclusão. Queda depois de confirmada (reembolso) ou cancelamento depois de confirmada vira estorno (`reversed`) no mês em que apareceu. Pendente e cancelada antes de confirmar não entram.
- **A 1ª conversão real manda um alerta no Telegram** para conferir valor e status no painel da Shopee. Até lá, com o relatório vazio, nada é gravado em `/v1/revenue`.
