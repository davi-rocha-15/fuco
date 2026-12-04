-- P29: clique no botão "Ver na loja" passa por /ir/<nº>/<loja>, que grava aqui e redireciona ao link de afiliado.
-- O Core importa os cliques (pela API do D1, na sincronização de hora em hora) e apaga os já importados.
-- Nada de IP, cookie ou user-agent: só o produto, a loja e a hora.
CREATE TABLE clicks (
  id             INTEGER PRIMARY KEY AUTOINCREMENT, -- AUTOINCREMENT: id apagado (já importado) nunca volta
  product_number INTEGER NOT NULL,
  platform       TEXT NOT NULL CHECK (platform IN ('shopee', 'ml')),
  clicked_at     TEXT NOT NULL
) STRICT;
