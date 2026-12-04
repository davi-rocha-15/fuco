import { describe, expect, test } from 'vitest';
import { parseVideo2Props, showDe } from '../src/schema.js';
import { baseProps } from './fixtures.js';

describe('schema do Video2Produto', () => {
  test('aceita as props mínimas e preenche os padrões', () => {
    const p = parseVideo2Props(baseProps());
    expect(p.hook).toBe('ACHADINHO DO DIA');
    expect(p.benefits).toEqual([]);
  });

  test('recusa benefits com 4 itens', () => {
    expect(() => parseVideo2Props(baseProps({ benefits: ['a', 'b', 'c', 'd'] }))).toThrow();
  });

  test('preço só em centavos inteiros', () => {
    expect(() => parseVideo2Props(baseProps({ priceCents: 79.9 }))).toThrow();
    expect(() => parseVideo2Props(baseProps({ priceCents: -1 }))).toThrow();
  });

  test('imagem e áudio só de 127.0.0.1 (servidor do worker) ou da pasta public: render sem rede', () => {
    expect(() => parseVideo2Props(baseProps({ imageSrc: 'https://cf.shopee.com.br/file/x.jpg' }))).toThrow();
    expect(() => parseVideo2Props(baseProps({ imageSrc: 'http://evil.example/x.jpg' }))).toThrow();
    expect(() => parseVideo2Props(baseProps({ audioSrc: 'https://fonts.googleapis.com/x' }))).toThrow();
    expect(() => parseVideo2Props(baseProps({ imageSrc: 'http://127.0.0.1:4100/a/img.jpg' }))).not.toThrow();
  });

  test('conferidoEm precisa ser data ISO com fuso', () => {
    expect(() => parseVideo2Props(baseProps({ checkedAt: 'ontem' }))).toThrow();
  });

  test('DE só quando DE > POR', () => {
    expect(showDe({ priceCents: 7990, originalPriceCents: 12990 })).toBe(true);
    expect(showDe({ priceCents: 7990, originalPriceCents: 7990 })).toBe(false);
    expect(showDe({ priceCents: 7990, originalPriceCents: 5000 })).toBe(false);
    expect(showDe({ priceCents: 7990, originalPriceCents: null })).toBe(false);
  });
});
