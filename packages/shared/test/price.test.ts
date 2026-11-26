import { expect, test } from 'vitest';
import { parseBrlToCents } from '../src/price.js';

test.each([
  ['R$ 1.299,90', 129990],
  ['1299,9', 129990],
  ['79', 7900],
  ['R$79,90', 7990],
  // Review Focus 2 do plano
  ['R$49', 4900],
  ['R$ 0,99', 99],
  ['1.299', 129900],
  // variações reais de digitação/formatação
  ['  R$ 1.299,90\n', 129990],
  ['R$ 1.299,90', 129990], // espaço não separável (Intl pt-BR)
  ['r$ 10', 1000],
  ['1.234.567,89', 123456789],
  ['0,9', 90],
])('preço %j → %i centavos', (s, c) => expect(parseBrlToCents(s)).toEqual({ ok: true, cents: c }));

test.each(['', '   ', 'R$', 'R$ '])('vazio %j → erro empty', (s) =>
  expect(parseBrlToCents(s)).toEqual({ ok: false, error: 'empty' }));

test.each([
  'grátis',
  'abc',
  'R$ abc',
  '1,2,3',
  '12,345', // 3 casas decimais
  '1.29', // ponto com 2 dígitos: ambíguo, não adivinha
  '1.2345,00', // agrupamento errado
  '12.34.567',
  '-5',
  '1e3',
  'NaN',
  'Infinity',
  '1 299,90',
  'R$ 10 reais',
  'US$ 10',
  '99999999999999999999',
])('lixo %j → erro invalid, nunca NaN', (s) => {
  const r = parseBrlToCents(s);
  expect(r).toEqual({ ok: false, error: 'invalid' });
});
