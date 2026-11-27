import tokens from '../../../../docs/marca/tokens.json';

type Theme = 'claro' | 'escuro';
type Raw = string | { claro: string; escuro: string };

/** Resolve os tokens de cor de um tema ({ref} incluídas) para hex. */
export function resolveTokens(theme: Theme): Record<string, string> {
  const raw: Record<string, Raw> = {};
  for (const t of tokens.color.tokens) raw[t.name] = t.value as Raw;
  // O selo DE/POR tem fundo creme fixo nos dois temas; seu DE usa o ink-muted do tema claro.
  raw['ink-muted-claro'] = (raw['ink-muted'] as { claro: string; escuro: string }).claro;
  const pick = (name: string, seen: string[] = []): string => {
    if (seen.includes(name)) throw new Error(`token circular: ${name}`);
    const v = raw[name];
    if (v === undefined) throw new Error(`token desconhecido: ${name}`);
    const s = typeof v === 'string' ? v : v[theme];
    const ref = /^\{(.+)\}$/.exec(s);
    return ref ? pick(ref[1]!, [...seen, name]) : s;
  };
  return Object.fromEntries(Object.keys(raw).map((n) => [n, pick(n)]));
}

function channel(v: number): number {
  const c = v / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}
function luminance(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  if (!m) throw new Error(`cor inválida: ${hex}`);
  const n = parseInt(m[1]!, 16);
  return 0.2126 * channel((n >> 16) & 255) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
}
export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

export type Pair = { fg: string; bg: string; kind: 'texto' | 'ui'; where: string; temas?: Theme[] };
/** Todo par fg/bg que o CSS da vitrine usa. Texto normal ≥ 4,5:1; UI e texto grande ≥ 3:1. */
export const PAIRS: Pair[] = [
  { fg: 'ink', bg: 'surface', kind: 'texto', where: 'corpo e links' },
  { fg: 'ink', bg: 'surface-raised', kind: 'texto', where: 'cartão, título do produto' },
  { fg: 'ink-muted', bg: 'surface', kind: 'texto', where: 'texto secundário' },
  { fg: 'ink-muted', bg: 'surface-raised', kind: 'texto', where: 'conferência no cartão' },
  { fg: 'ink', bg: 'amarelo-claro', kind: 'texto', where: 'faixa do aviso de comissão e foto' },
  { fg: 'ink-muted', bg: 'amarelo-claro', kind: 'texto', where: 'texto secundário sobre a faixa' },
  { fg: 'on-amarelo', bg: 'amarelo', kind: 'texto', where: 'topo, botão, aba ativa, fecho' },
  // Divergência do tokens.json: ink-muted sobre amarelo ("6:1 ou mais") só vale no tema claro; no escuro dá 1,4:1. Sobre amarelo, sempre on-amarelo.
  { fg: 'ink-muted', bg: 'amarelo', kind: 'texto', where: 'texto secundário sobre amarelo (só claro)', temas: ['claro'] },
  { fg: 'on-laranja', bg: 'laranja', kind: 'texto', where: 'POR do selo' },
  { fg: 'creme', bg: 'preto', kind: 'texto', where: 'etiqueta #publi' },
  { fg: 'preto', bg: 'creme', kind: 'texto', where: 'etiqueta Feito com IA e selo' },
  { fg: 'ink-muted-claro', bg: 'creme', kind: 'texto', where: 'DE riscado no selo (creme fixo)' },
  { fg: 'verde-ok', bg: 'surface-raised', kind: 'texto', where: 'estado "conferido"' },
  { fg: 'vermelho-alerta', bg: 'surface-raised', kind: 'texto', where: 'estado de erro' },
  { fg: 'focus', bg: 'surface', kind: 'ui', where: 'anel de foco' },
  { fg: 'focus', bg: 'surface-raised', kind: 'ui', where: 'anel de foco no cartão' },
  { fg: 'ink', bg: 'surface', kind: 'ui', where: 'bordas de cartão e controle' },
  { fg: 'preto', bg: 'amarelo', kind: 'ui', where: 'borda do botão e do número' },
];
