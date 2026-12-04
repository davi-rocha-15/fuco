# Mercado Livre: link de afiliado pelo portal (P29)

O ML não tem API para gerar o link de afiliado. O link sai do **Gerador de link** do portal de afiliados, com a sessão do Davi. Qualquer falha cai no fallback manual, que aparece no pacote de aprovação.

## Como funciona

1. `fuco ml pedir <productId> <url do produto no ML>` (ou `POST /v1/ml/links`). Só aceita URL de produto do `mercadolivre.com.br`, e cada produto tem no máximo 1 pedido aberto.
2. De 10 em 10 minutos, o Core manda um lote de até 20 pedidos ao **ml-linker** (`apps/ml-linker`). É um container com Playwright, e a sessão fica no volume `ml-sessao`.
3. O ml-linker trata um pedido por vez:
   - no máximo **20 links por hora**;
   - **espera aleatória de 20 a 90 s** entre um link e outro;
   - classifica a página: link `meli.la`, sessão expirada, CAPTCHA ou layout mudou. Se o portal travar, a falha vira `timeout`.
4. Quando dá certo, o link passa por `validateAffiliateLink('ml')` e vira o listing do ML com `link_source = generated`.
5. Quando falha, o pedido fica `manual_pending`, com o motivo:
   - **Sessão expirada ou CAPTCHA param o lote.** O resto do lote vira manual sem tocar no portal, e sai **1 aviso** no Telegram para o lote inteiro.
   - O pacote de aprovação mostra "Mercado Livre: 🔗 link pendente (motivo)" e o comando para mandar o link.
   - O Davi gera o link no portal e manda com `fuco ml link <8 primeiros caracteres do id> https://meli.la/...`. O listing nasce com `link_source = manual`.
6. **CAPTCHA nunca é resolvido.** Só é reconhecido.

### Diferença da task

A task pedia o listing marcado com `link_source: 'manual_pending'`. Não deu para seguir isso: `listings.affiliate_url` é obrigatório, validado e usado por todos os publicadores. Por isso, a pendência fica na tabela `ml_links`, e o listing do ML só nasce quando o link existe.

## Login (`fuco ml login`)

1. Ponha `ML_VNC_BIND=<IP da LAN do servidor>` no `.env`. O padrão é `127.0.0.1`. A porta 5900 **nunca** sai da LAN.
2. Suba o container: `docker compose --project-name fuco --env-file .env -f infra/compose/docker-compose.yml --profile ml up -d ml-linker`.
3. Rode `fuco ml login`. O comando devolve a porta e uma **senha nova a cada login**.
4. Conecte um cliente VNC em `<IP da LAN>:5900`, entre no Mercado Livre e vá ao portal de afiliados.
5. Rode `fuco ml login --fim`. O navegador fecha, o ml-linker confere a sessão no Gerador de link e, se ela estiver ok, os pedidos parados por sessão expirada voltam à fila.

## Não verificado (conferir no 1º login)

Os valores abaixo estão em `config/ml-linker.json` e ninguém conferiu no portal real:

- `portalUrl`, o endereço do Gerador de link;
- `loginUrl`;
- os seletores do campo da URL e do botão "Gerar".

Se um seletor não existir, o pedido cai em `layout_changed` (fallback manual). Para corrigir, ajuste o JSON e reconstrua o ml-linker.

## Variáveis

| Variável | Onde | Para quê |
|---|---|---|
| `ML_LINKER_URL` | Core | `http://ml-linker:8100`. Vazia: sem portal, os pedidos esperam `fuco ml link`. |
| `ML_LINKER_KEY` | Core e ml-linker | Chave da rede interna. Precisa ter 32 caracteres ou mais. |
| `ML_VNC_BIND` | compose | IP da LAN onde a porta 5900 do VNC fica publicada. |
