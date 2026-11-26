# Shopee Affiliate Open API (Brasil)

**Verificado em:** 2026-11-26 · **Status:** ⚠️ **NÃO VERIFICADO na fonte oficial.** A documentação técnica fica atrás de login (explorer com AppId/Secret). A Task P06 não pode começar até o Davi liberar a leitura do schema (ver "Próximo passo").

## Fontes consultadas

| URL | Tipo | Resultado |
|---|---|---|
| https://affiliate.shopee.com.br/open_api | oficial | Página renderizada por JS; só veio o título. Sem conteúdo técnico |
| https://open-api.affiliate.shopee.com.br/explorer e `/explorer/v2` | oficial | Casca do explorer GraphQL. Pede **AppId** e **Secret** para funcionar |
| https://help.shopee.sg/10/article/191702-API-Access | oficial (Singapura) | Lista as capacidades: listas de ofertas (Shopee, marca, produto), Short Link, Conversion & Validated Reports |
| https://help.shopee.sg/10/article/191696-Affiliate-Link-Generation | oficial (SG) | Geração manual: até 5 links por lote, até 5 `sub_id` |
| https://raw.githubusercontent.com/snja/shopee-affiliate-openapi/master/shopee_affiliate/__init__.py | **terceiro**, arquivado em 2024, aponta para a Indonésia | Assinatura, `generateShortLink` e `conversionReport` |
| github.com/gregojoao/shopee-affiliate | terceiro | 404 |

## O que se sabe (com grau de confiança)

### Endpoint
- **Não confirmado.** Por inferência do host do explorer: `POST https://open-api.affiliate.shopee.com.br/graphql`. O SDK de terceiro usa `https://open-api.affiliate.shopee.co.id/graphql` (Indonésia).

### Autenticação (terceiro, não verificado no BR)
```
signature = sha256_hex(appId + timestamp + payloadJson + secret)   # concatenação direta, sem separador
Authorization: SHA256 Credential=<appId>, Timestamp=<ts>, Signature=<signature>
Content-Type: application/json
```
- `timestamp` = Unix em **segundos**.
- O corpo enviado precisa ser **byte a byte** igual ao `payloadJson` assinado.
- Janela de validade: não documentada (uma fonte de terceiro fala em ~5 min).

### `generateShortLink` (terceiro)
```graphql
mutation { generateShortLink(input: {originUrl: "<url do produto>", subIds: ["s1","","","",""]}) { shortLink } }
```
- Até 5 `subIds`.
- **Formato do link gerado: desconhecido** (`s.shopee.com.br/...`? `shope.ee/...`?). Vai sair dos 2 links reais que o Davi mandar.
- **Formato visto nos 2 links reais do Davi (P03, 2026-11-26):** `https://s.shopee.com.br/<código>`, código de 9 ou 10 letras e números, sem query. É o que `config/link-rules.json` aceita (`^/[A-Za-z0-9]+$`). **Não verificado:** se o `generateShortLink` da API devolve esse mesmo formato (a P05b confirma), `shope.ee`, `www.shopee.com.br` e qualquer parâmetro de afiliado na query (nenhuma fonte define um).

### `conversionReport` (terceiro)
- Argumentos vistos: `purchaseTimeStart`, `purchaseTimeEnd` (Unix s), `scrollId`, `limit` (500), `orderStatus` (`ALL`, `COMPLETE`).
- Campos vistos: `estimatedTotalCommission`, `grossCommission`, `cappedCommission`, `totalBrandCommission`, `checkoutId`, `purchaseTime`. Paginação: `pageInfo { scrollId hasNextPage }`.
- Os valores parecem vir como **string decimal** (o SDK faz `float()`), não em centavos.
- **Não está claro** como distinguir pendente / confirmada / cancelada. Existe também um `validatedReport` (citado pela Shopee SG), que pode ser o certo para "comissão confirmada".

### `productOfferV2`
- **Nenhuma fonte lida confirma o nome, os argumentos ou os campos.** A Shopee SG só diz que existe "Product Offer List".
- Desconhecido: se o preço vem em string ou centavos, se vem **preço cheio** ou só taxa de desconto, se vem **lista de imagens** ou só 1.

### Limites de taxa e erros
- Não documentados nas fontes lidas. O código `10030` como rate limit aparece só numa página de terceiro (Apify).

## O que NÃO existe (ou não foi achado)
- Nenhum endpoint documentado de **detalhe do produto** (descrição completa, galeria de imagens). Se não existir, o Extrator (P07) não tem de onde tirar descrição e todas as fotos pela API.

## Próximo passo (precisa do Davi)
1. Davi pega **AppId e Secret** (painel de afiliados → Open API).
2. Com as credenciais no `.env`, rodar uma **introspecção GraphQL** (`{ __schema { ... } }`) no endpoint BR, ou abrir o explorer logado e exportar o schema. Salvar o resultado em `docs/integrations/shopee-schema.graphql`.
3. Fazer 1 chamada real de cada (`productOfferV2`, `generateShortLink`, `conversionReport`/`validatedReport`) e gravar como fixtures em `apps/core/test/fixtures/shopee/`.
4. Só então atualizar este arquivo e liberar a P06.
