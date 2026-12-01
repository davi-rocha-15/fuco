// P14: texto da publicação gerado na hora de publicar (a data saiu do vídeo).
import { describe, expect, test } from 'vitest';
import { conferidoHoje, textoComConferido, textoWhatsapp } from '../src/channels/texto.js';

const LINK = 'https://s.shopee.com.br/AbCdEf123';
const urls = (t: string) => t.match(/https?:\/\/\S+/g) ?? [];

describe('texto da publicação', () => {
  test('"Conferido hoje às HH:MM. Preço pode mudar." com a hora do recheck no fuso da Bahia', () => {
    expect(conferidoHoje(new Date('2026-11-26T17:02:00.000Z'))).toBe('Conferido hoje às 14:02. Preço pode mudar.');
    expect(conferidoHoje(new Date('2026-01-05T11:05:00.000Z'))).toBe('Conferido hoje às 08:05. Preço pode mudar.');
  });

  test('WhatsApp: nome, POR, linha do conferido, 1 link só e #publi', () => {
    const t = textoWhatsapp({ produto: 'Organizador de Gaveta', porCents: 1099, deCents: null, link: LINK, conferidoEm: new Date('2026-11-26T17:02:00.000Z') });
    expect(t).toBe(['Organizador de Gaveta', 'Por R$ 10,99', 'Conferido hoje às 14:02. Preço pode mudar.', LINK, '#publi'].join('\n'));
    expect(urls(t)).toEqual([LINK]);
  });

  test('DE só aparece quando existe de verdade (maior que o POR)', () => {
    const base = { produto: 'Cabide', porCents: 1099, link: LINK, conferidoEm: new Date('2026-11-26T17:02:00.000Z') };
    expect(textoWhatsapp({ ...base, deCents: 1990 })).toContain('De R$ 19,90 por R$ 10,99');
    expect(textoWhatsapp({ ...base, deCents: 1099 })).not.toMatch(/De R\$/);
    expect(textoWhatsapp({ ...base, deCents: 500 })).not.toMatch(/De R\$/);
    expect(textoWhatsapp({ ...base, deCents: null })).not.toMatch(/De R\$/);
  });

  test('1 link só, mesmo se o nome do produto trouxer URL ou domínio', () => {
    const t = textoWhatsapp({ produto: 'Kit www.loja.com https://outra.com/x Fone', porCents: 1099, deCents: null, link: LINK, conferidoEm: new Date() });
    expect(urls(t)).toEqual([LINK]);
    expect(t).not.toContain('www.loja.com');
    expect(t.split('\n')[0]).toBe('Kit Fone');
  });

  test('link fora do padrão (não https) é recusado', () => {
    expect(() => textoWhatsapp({ produto: 'X', porCents: 1, deCents: null, link: 'http://s.shopee.com.br/x', conferidoEm: new Date() })).toThrow();
  });

  test('outros canais: a legenda ganha a linha do conferido na hora de publicar (uma vez só)', () => {
    const at = new Date('2026-11-26T17:02:00.000Z');
    const t = textoComConferido('Organizador. Link na bio. #publi', at);
    expect(t).toBe('Organizador. Link na bio. #publi\nConferido hoje às 14:02. Preço pode mudar.');
    expect(textoComConferido(t, at)).toBe(t);
  });
});
