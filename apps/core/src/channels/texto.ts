// Texto da publicação (P14), gerado na hora de publicar. A data/hora do preço não está no vídeo (o vídeo pode sair
// dias depois de renderizado): entra aqui, com a hora do último recheck (≤ 60 min antes, garantido pelo despacho).
import { nomeCurto } from '../agentes/aberturas.js';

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

/** P27a: canais por onde o vídeo animado pode sair. */
export type CanalAnimado = 'whatsapp' | 'instagram_reels' | 'youtube_shorts' | 'tiktok_manual' | 'tiktok';

export interface TextoAnimado {
  canal: CanalAnimado;
  /** Cabeçalho: a 1ª linha da legenda sugerida (já revisada na importação). */
  titulo: string;
  /** Na ordem do vídeo; preço de AGORA (conferido há ≤ 60 min). O 1º é o principal. */
  produtos: { nome: string; porCents: number; deCents: number | null }[];
  /** A conferência mais antiga entre os produtos. */
  conferidoEm: Date;
  /** WhatsApp: o link de afiliado do principal (o único do post). Shorts: a página do principal na vitrine. */
  link?: string | undefined;
  /** TikTok assistido: hashtags da categoria do principal. */
  hashtags?: string[] | undefined;
  /** P27f: vídeo que pede o palpite (modelo F, não revela o preço): "Acertou?" depois do preço conferido. */
  palpite?: boolean | undefined;
}

const ROTULO_IA = 'Feito com IA';
const TITULO_SHORTS_MAX = 100;

/**
 * P27a: legenda do vídeo animado, montada NA HORA de publicar. Nome e preço de cada produto (o vídeo não tem preço),
 * "Conferido hoje às HH:MM. Preço pode mudar.", "Link na bio" (WhatsApp: 1 link só, o do principal), #publi e
 * "Feito com IA".
 */
export function textoAnimado(p: TextoAnimado): { texto: string; titulo?: string } {
  if (p.produtos.length === 0) throw new RangeError('vídeo sem produto');
  const cab = semLinks(p.titulo).slice(0, 120);
  const linhas = p.produtos.map((x, i) => {
    const n = nomeCurto(semLinks(x.nome)) || semLinks(x.nome).slice(0, 60);
    const nome = n.charAt(0).toLocaleUpperCase('pt-BR') + n.slice(1);
    const preco = x.deCents !== null && x.deCents > x.porCents ? `De ${brl(x.deCents)} por ${brl(x.porCents)}` : `Por ${brl(x.porCents)}`;
    return `${i + 1}. ${nome}: ${preco}`;
  });
  const corpo = [cab, '', ...linhas, '', conferidoHoje(p.conferidoEm), ...(p.palpite ? ['Acertou?'] : [])];
  if (p.canal === 'whatsapp') {
    if (!p.link || !/^https:\/\/\S+$/.test(p.link)) throw new RangeError('link de afiliado inválido');
    return { texto: [...corpo, p.link, '#publi', ROTULO_IA].join('\n') };
  }
  if (p.canal === 'youtube_shorts') {
    if (!p.link || !/^https:\/\/\S+$/.test(p.link)) throw new RangeError('link da vitrine inválido');
    const titulo = cab.length > TITULO_SHORTS_MAX ? `${cab.slice(0, TITULO_SHORTS_MAX - 1).trimEnd()}…` : cab;
    return { titulo, texto: [...corpo, `Veja na vitrine: ${p.link}`, ROTULO_IA, '#publi #shorts'].join('\n') };
  }
  const tags = (p.hashtags ?? []).filter((h) => h.toLocaleLowerCase('pt-BR') !== '#publi');
  return { texto: [...corpo, 'Link na bio', '#publi', ROTULO_IA, ...(tags.length > 0 ? [tags.join(' ')] : [])].join('\n') };
}
