// P27a: legenda do vídeo animado, montada na hora de publicar (nome e preço de cada produto, conferido, link/bio).
import { expect, test } from 'vitest';
import { textoAnimado } from '../src/channels/texto.js';

const at = new Date('2026-12-04T17:02:00.000Z'); // 14:02 em America/Bahia
const produtos = [
  { nome: 'Borrifador de azeite em vidro 100ml', porCents: 1099, deCents: 1599 },
  { nome: 'Hamburgueira de isopor kit 10', porCents: 2490, deCents: null },
];
const LINK = 'https://s.shopee.com.br/abc123';

test('Reels: cabeçalho, cada produto com preço, conferido, Link na bio, #publi e Feito com IA; nenhum link', () => {
  const { texto } = textoAnimado({ canal: 'instagram_reels', titulo: 'Achadinho do dia', produtos, conferidoEm: at });
  expect(texto).toContain('Achadinho do dia');
  expect(texto).toMatch(/1\. Borrifador.*De R\$ 15,99 por R\$ 10,99/);
  expect(texto).toMatch(/2\. Hamburgueira.*Por R\$ 24,90/);
  expect(texto).toContain('Conferido hoje às 14:02. Preço pode mudar.');
  expect(texto).toContain('Link na bio');
  expect(texto).toContain('#publi');
  expect(texto).toContain('Feito com IA');
  expect(texto).not.toMatch(/https?:\/\//);
});

test('WhatsApp: 1 link só, o do produto principal', () => {
  const { texto } = textoAnimado({ canal: 'whatsapp', titulo: 'Achados da semana', produtos, conferidoEm: at, link: LINK });
  expect(texto.match(/https?:\/\/\S+/g)).toEqual([LINK]);
  expect(texto).not.toContain('Link na bio');
  expect(texto).toContain('#publi');
  expect(texto).toContain('Feito com IA');
  expect(() => textoAnimado({ canal: 'whatsapp', titulo: 'x', produtos, conferidoEm: at })).toThrow(/link/);
});

test('Shorts: título curto e descrição com a vitrine do principal', () => {
  const r = textoAnimado({ canal: 'youtube_shorts', titulo: 'O quati fuçou: 3 achadinhos', produtos, conferidoEm: at, link: 'https://v.exemplo.dev/p/x-1' });
  expect(r.titulo).toBe('O quati fuçou: 3 achadinhos');
  expect(r.texto).toContain('https://v.exemplo.dev/p/x-1');
  expect(r.texto).toContain('#shorts');
  expect(r.texto).toContain('Conferido hoje às 14:02');
});

test('TikTok: hashtags no fim (sem repetir #publi)', () => {
  const { texto } = textoAnimado({ canal: 'tiktok_manual', titulo: 'x', produtos, conferidoEm: at, hashtags: ['#achadinhos', '#casa', '#shopee'] });
  expect(texto.split('\n').at(-1)).toBe('#achadinhos #casa #shopee');
  expect(texto.match(/#publi/g)).toHaveLength(1);
  expect(texto).toContain('Link na bio');
});

test('P27f: F (palpite): depois do preço conferido vem "Acertou?"; sem palpite, não', () => {
  const { texto } = textoAnimado({ canal: 'instagram_reels', titulo: 'Quanto custa?', produtos: produtos.slice(0, 1), conferidoEm: at, palpite: true });
  expect(texto).toContain('De R$ 15,99 por R$ 10,99\n\nConferido hoje às 14:02. Preço pode mudar.\nAcertou?\nLink na bio');
  expect(textoAnimado({ canal: 'instagram_reels', titulo: 'x', produtos, conferidoEm: at }).texto).not.toContain('Acertou?');
});
