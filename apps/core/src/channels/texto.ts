// Texto da publicação (P14), gerado na hora de publicar. A data/hora do preço não está no vídeo (o vídeo pode sair
// dias depois de renderizado): entra aqui, com a hora do último recheck (≤ 60 min antes, garantido pelo despacho).

/** Centavos → "R$ 10,99" (sem preço: "s/ preço"). */
export const brl = (cents: number | null): string =>
  cents === null ? 's/ preço' : `R$ ${(cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const HM = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Bahia', hour: '2-digit', minute: '2-digit', hour12: false });

/** "Conferido hoje às 14:02. Preço pode mudar." (America/Bahia). */
export function conferidoHoje(at: Date): string {
  if (Number.isNaN(at.getTime())) throw new RangeError('data inválida');
  return `Conferido hoje às ${HM.format(at).replace(/^24/, '00')}. Preço pode mudar.`;
}

/** Tira URL e domínio do nome: o post leva 1 link só, o de afiliado. */
const semLinks = (s: string): string =>
  s
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\bwww\.\S+/gi, ' ')
    .replace(/\b[a-z0-9-]+\.(com|com\.br|net|org|br|io|shop|store)\b\S*/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

export interface TextoWhatsapp {
  produto: string;
  porCents: number;
  /** Preço DE: só aparece quando existe e é maior que o POR. */
  deCents: number | null;
  /** Link de afiliado validado (o único do post). */
  link: string;
  /** Hora do último recheck do preço. */
  conferidoEm: Date;
}

/** Post do grupo: nome, preço (DE só se real), conferido, 1 link e #publi. */
export function textoWhatsapp(p: TextoWhatsapp): string {
  if (!/^https:\/\/\S+$/.test(p.link)) throw new RangeError('link de afiliado inválido');
  const nome = semLinks(p.produto).slice(0, 120);
  const preco = p.deCents !== null && p.deCents > p.porCents ? `De ${brl(p.deCents)} por ${brl(p.porCents)}` : `Por ${brl(p.porCents)}`;
  return [nome, preco, conferidoHoje(p.conferidoEm), p.link, '#publi'].join('\n');
}

/** Outros canais: a legenda aprovada + a linha do conferido (uma vez só). */
export function textoComConferido(legenda: string, at: Date): string {
  const sem = legenda.replace(/\n?Conferido hoje às \d{2}:\d{2}\. Preço pode mudar\.$/, '');
  return `${sem}\n${conferidoHoje(at)}`;
}
