# Fuçô — design system

**Fuçô** é a agência de achadinhos que fuça Shopee e Mercado Livre e mostra o preço que vale a pena. O mascote é um **quati**, o bicho que fuça tudo com o focinho comprido e anda de rabo listrado em pé. A marca parece **etiqueta de oferta de feira**: amarelo, preto e laranja, letra condensada e grossa, selo DE/POR em caixa reta.

> Status: **primeira versão (proposta)**. Cores, tipos e mascote foram decididos a partir do briefing ("marca nova viral", amarelo-etiqueta/preto/laranja, tipografia condensada, selo DE/POR, fecho "Fuçô? Link na bio.") e ainda não passaram por teste com público. O mascote é um esboço a refinar.

## Essência

- **Promessa:** a gente fuça, você economiza.
- **Personalidade:** direto, de feira, um pouco irreverente. Fala como amigo que achou promoção, não como loja.
- **O que nunca é:** desesperado ("ÚLTIMAS UNIDADES!!!"), mentiroso sobre preço, cheio de emoji.

## Voz

| Faça | Não faça |
|---|---|
| Frase curta, verbo na frente: "Fucei e achei." | Superlativo que não dá para provar: "o menor preço do Brasil" |
| Diga o preço e quando foi visto: "R$ 79,90, visto hoje às 14h" | Urgência falsa, contagem regressiva inventada |
| Gíria leve: "achadinho", "tá barato", "corre lá" | Mais de um emoji por legenda |
| Assuma que é afiliado: `#publi` sempre | Esconder que é link de afiliado |

**Fecho fixo** de todo vídeo e post: **"Fuçô? Link na bio."** — sempre com a interrogação, em `display`, sobre amarelo.

Ganchos de exemplo: "ACHADINHO DO DIA", "FUCEI E ACHEI", "TÁ BARATO, HEIN?", "QUEM PRECISA DISSO? VOCÊ."

## Regras obrigatórias (vêm do Core, não são opcionais)

1. **`#publi`** aparece em toda peça com link de afiliado (componente `Etiqueta tom="publi"`).
2. **Conteúdo feito com IA** leva a etiqueta `Feito com IA` (`Etiqueta tom="ia"`) e, no Instagram, o campo `is_ai_generated`.
3. **Preço sempre com horário** de conferência (`legenda`, ex.: "Conferido 26/11 · 14:02"). Preço com mais de 60 min não é publicado.
4. **DE só aparece se for maior que o POR** e vier da plataforma. Sem preço cheio confiável, o selo mostra só o POR.

## Categorias proibidas

Nunca entram na esteira, nem pelos agentes. A lista executável está em `config/agentes.json` (`proibidas`, `registro`, `abasProibidas`) e o Core confere o título de cada candidato (um teste por item).

1. Remédios, suplementos e qualquer produto com promessa de saúde, emagrecimento ou cura.
2. Cosméticos com promessa de efeito terapêutico (ex.: "acaba com a queda", "clareia mancha em 7 dias").
3. Produtos adultos e sex shop.
4. Armas, simulacros, facas táticas e itens de defesa pessoal.
5. Cigarro, vape, narguilé e bebida alcoólica.
6. Apostas e jogos de azar.
7. Réplicas e falsificados.
8. Itens que exigem registro na Anvisa ou Inmetro sem o registro visível no anúncio. O Core só enxerga o título: item de categoria regulada (protetor solar, brinquedo, carregador, mamadeira etc.) sem "Anvisa", "Inmetro" ou "registro" no título é barrado.

## Cores

Fundo da marca é `amarelo`; o texto sobre ele é sempre `on-amarelo` (preto). `laranja` é o **POR**: o preço novo e o desconto, sempre como fundo com texto `on-laranja` (preto). `preto` e `creme` são fixos nos dois temas; `surface`, `ink` e `ink-muted` mudam de tema.

- Proibido: texto laranja sobre creme (2,7:1), texto branco sobre laranja (2,9:1).
- `verde-ok` e `vermelho-alerta` são **estados**, nunca decoração.
- Em vídeo e post, o tema é sempre o **claro**. O tema **escuro** é para o Painel à noite e a vitrine com modo escuro do celular.

## Tipografia

Três famílias do Google Fonts, todas com licença OFL (uso comercial livre):

- **Anton** (`display`): nome, ganchos e o preço POR. Sempre caixa alta. Um peso só.
- **Barlow Condensed** (`condensed`): nome do produto, DE riscado, etiquetas e botões.
- **Barlow** (`sans`): texto corrido da vitrine e do Painel.

Carregue com
`https://fonts.googleapis.com/css2?family=Anton&family=Barlow+Condensed:wght@600;700;800&family=Barlow:wght@400;600&display=swap`.
No render do vídeo (Remotion), as fontes devem ser baixadas e servidas localmente, nunca buscadas na hora do render.

## Selo DE/POR

O coração da marca. Caixa de cantos retos (`radius-none`), borda `preto` de 3px e sombra `carimbo`, levemente torta (−3°) nas peças de vídeo e reta na vitrine. Em cima, `DE R$ 129,90` em `preco-de` riscado; embaixo, faixa `laranja` com `POR R$ 79,90` em `preco-por`. Desconto em % só se calculado pelo Core a partir do DE e do POR.

## Mascote e logo

O quati aparece de perfil, focinho comprido para a direita (sempre "indo atrás" da oferta), máscara amarela no olho e **rabo em anéis** subindo atrás da cabeça. Os anéis do rabo viram o padrão gráfico da marca: listras pretas em passo `space-6` sobre amarelo.

- `assets/Logos/quati-mark-amarelo.svg`: ícone de perfil (avatar das redes) e favicon.
- `assets/Logos/quati-mark.svg`: o quati sem fundo, para pôr sobre amarelo ou creme.
- Logo completo: o quati + "FUÇÔ" em Anton, montado pelo componente `Logo` (a palavra ainda não foi convertida em curvas; ver Pendências).
- Nunca deformar, girar ou recolorir o quati fora de preto + amarelo.

## Formatos

- **Vídeo V2 (9:16, 1080×1920):** margem segura `space-12` (48px) em cima e dos lados, 320px livres embaixo para a interface das redes. Ordem: gancho (`display-l`) → foto real → selo DE/POR → `Fecho`. Etiquetas `#publi` e `Feito com IA` no canto superior esquerdo. O vídeo mostra o preço, **nunca a data ou a hora**: o vídeo pode sair dias depois de renderizado. A data entra no **texto da publicação**, gerado na hora de publicar: "Conferido hoje às HH:MM. Preço pode mudar." (P14).
- **Story de oferta (9:16, 1080×1920, vídeo de 7 s, P15b):** composição `StoryOferta` (`packages/video2`). Ver a seção abaixo.
- **Vitrine (celular primeiro):** abas de categoria em `radius-pill`, cartões `CardProduto` numerados, botão "Entrar no grupo de promoções" fixo.
- **Post do grupo de WhatsApp:** 1 foto + texto curto: nome, preço POR (DE só se existir de verdade), "Conferido hoje às HH:MM. Preço pode mudar.", 1 único link (o de afiliado validado) e `#publi`. Sem vídeo (P14).

## Story de oferta

Story automático do Instagram (P15b), publicado como **vídeo curto** (a API só aceita imagem por URL pública; vídeo aceita upload resumível). Composição `StoryOferta` em `packages/video2`.

- **Tamanho e duração:** 1080×1920, 30 fps, **7 s**. Sem voz e sem trilha; o MP4 leva uma trilha AAC muda só para seguir o formato de áudio da doc da Meta (que não exige áudio).
- **Zonas seguras:** **250 px livres em cima** (barra de progresso e perfil do Instagram) e **340 px livres embaixo** (campo de resposta); 64 px dos lados. Nenhum texto, preço ou etiqueta fora delas (um teste confere).
- **Etiquetas `#publi` e `Feito com IA`** em **todos os quadros**, por cima de tudo, no canto superior esquerdo logo abaixo da zona de cima (regras 1 e 2).
- **Ordem:** foto real **inteira** (`contain`, nunca cortada, zoom lento ≤ 1,04) num cartão creme → **nome** do produto (até 2 linhas, `condensed`) → **selo DE/POR** carimbado em 0,8 s (DE só se existir e for maior que o POR, regra 4; desconto em % só com DE) → nos 2 s finais, o **fecho "Fuçô? Link na bio."** com "procura o nº N na vitrine" e o POR.
- **Sem data e sem hora no vídeo.** Story não tem legenda pela API, então a data não vai em lugar nenhum; o Core garante o preço: confere até 60 min antes de renderizar e de novo na hora de publicar, e só publica se o preço for igual ao do vídeo.
- **Animação leve:** só entrada da foto, do nome e do selo, listras do rabo descendo e o fecho subindo.
- Story não leva link (a API não publica adesivo): o caminho é a bio + o número da vitrine.

## Pendências

- Converter a palavra "FUÇÔ" em curvas (SVG) para o logo não depender da fonte.
- Refinar o quati com teste em tamanho pequeno (32px) e no avatar redondo do Instagram.
- Validar a paleta e os ganchos com 2 ou 3 peças reais antes de fixar.

## Usando este sistema

Tokens são variáveis CSS (`var(--amarelo)`, `var(--space-4)`), com tema claro (padrão) e escuro. Os componentes ficam em `components/bundle.js` como `window.Fuco` e esperam React 18 na página: `Logo`, `SeloDePor`, `Botao`, `Etiqueta`, `CardProduto` e `Fecho`. Preços entram **sempre em centavos** (inteiros), como no Core.
