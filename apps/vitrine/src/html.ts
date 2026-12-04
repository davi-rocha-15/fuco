/** Template HTML que escapa por padrão: tudo interpolado é texto, salvo o que passou por raw()/html``. */
export class Raw {
  constructor(readonly s: string) {}
  toString(): string { return this.s; }
}
export const raw = (s: string): Raw => new Raw(s);

const MAP: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function esc(v: unknown): string {
  return String(v).replace(/[&<>"']/g, (c) => MAP[c]!);
}

type Val = Raw | string | number | boolean | null | undefined | Val[];
function part(v: Val): string {
  if (v === null || v === undefined || v === false || v === true) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(part).join('');
  return esc(v);
}
export function html(strings: TemplateStringsArray, ...vals: Val[]): Raw {
  let out = strings[0]!;
  vals.forEach((v, i) => { out += part(v) + strings[i + 1]!; });
  return new Raw(out);
}
