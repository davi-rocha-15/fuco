export type PriceParseError = 'empty' | 'invalid';
export type PriceParse = { ok: true; cents: number } | { ok: false; error: PriceParseError };

// Inteiro sem separador ("1299") ou com milhar em ponto ("1.299", "1.234.567"),
// e centavos opcionais com vírgula e 1 ou 2 dígitos.
const BRL = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?$/;

/** "R$ 1.299,90" → {ok:true, cents:129990}. Nunca devolve NaN nem chuta formato ambíguo. */
export function parseBrlToCents(raw: string): PriceParse {
  const s = raw.replace(/ /g, ' ').trim().replace(/^r\$\s*/i, '');
  if (s === '') return { ok: false, error: 'empty' };
  const m = BRL.exec(s);
  if (!m) return { ok: false, error: 'invalid' };
  const reais = Number(m[1]!.replace(/\./g, ''));
  const cents = reais * 100 + Number((m[2] ?? '0').padEnd(2, '0'));
  if (!Number.isSafeInteger(cents)) return { ok: false, error: 'invalid' };
  return { ok: true, cents };
}
