# Spike P05b: schema real da Shopee Affiliate (descartável, fora de `apps/`)

Resultado em `docs/integrations/shopee-affiliate.md` e `docs/integrations/shopee-schema.graphql`. Fixtures em `apps/core/test/fixtures/shopee/`. Sem dependências: Node 22.

- `lib/sign.mjs`: assinatura `sha256(appId+timestamp+payload+secret)` e cabeçalho `Authorization`.
- `lib/mask.mjs`: máscara de AppId/Secret/assinatura, chaves de conta (`keys.mjs`) e parâmetros de URL (`gads_t_sig`, `utm_source=an_…`, `utm_content`).
- `lib/parse.mjs`: parser das respostas (centavos, taxas, feed, link curto, erros).
- `call.mjs <rótulo> <query|arquivo.graphql> [variables.json]`: chamada real. Lê `SHOPEE_APP_ID`/`SHOPEE_SECRET` de `ENV_FILE` (padrão `/home/davi/fuco/.env`), nunca imprime as chaves, grava a resposta **já mascarada** em `OUT_DIR` (padrão `out/`, fora do git).
- `probe-errors.mjs`: sonda os códigos de erro de autenticação com `{ __typename }`.
- `to-sdl.mjs`: introspecção → SDL. `remask.mjs`: reaplica a máscara em arquivos JSON.

Testes: `node --test 'spikes/shopee-schema/test/*.test.mjs'`.

**Só leitura.** A única escrita permitida foi 1 `generateShortLink` (feita em 2026-11-26). Nunca raspar a página da Shopee.
