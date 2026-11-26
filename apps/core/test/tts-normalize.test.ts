import { describe, expect, test } from 'vitest';
import { loadPronuncia, normalizeForSpeech, numberToWords } from '../src/tts/normalize.js';

const P = loadPronuncia();
const n = (s: string) => normalizeForSpeech(s, P);

describe('numberToWords', () => {
  test.each([
    [0, 'zero'],
    [1, 'um'],
    [14, 'catorze'],
    [16, 'dezesseis'],
    [21, 'vinte e um'],
    [79, 'setenta e nove'],
    [100, 'cem'],
    [101, 'cento e um'],
    [129, 'cento e vinte e nove'],
    [200, 'duzentos'],
    [999, 'novecentos e noventa e nove'],
    [1000, 'mil'],
    [1001, 'mil e um'],
    [1050, 'mil e cinquenta'],
    [1100, 'mil e cem'],
    [1299, 'mil duzentos e noventa e nove'],
    [1500, 'mil e quinhentos'],
    [2345, 'dois mil trezentos e quarenta e cinco'],
    [21000, 'vinte e um mil'],
    [100000, 'cem mil'],
    [1000000, 'um milhão'],
    [1000001, 'um milhão e um'],
    [1200300, 'um milhão duzentos mil e trezentos'],
    [2000000, 'dois milhões'],
    [3000000000, 'três bilhões'],
  ])('%i → %s', (v, w) => expect(numberToWords(v)).toBe(w));

  test.each([
    [1, 'uma'],
    [2, 'duas'],
    [22, 'vinte e duas'],
    [200, 'duzentas'],
    [2202, 'duas mil duzentas e duas'],
    [2000000, 'dois milhões'],
  ])('feminino %i → %s', (v, w) => expect(numberToWords(v, 'f')).toBe(w));

  test('fora do intervalo → null', () => {
    expect(numberToWords(-1)).toBeNull();
    expect(numberToWords(1.5)).toBeNull();
    expect(numberToWords(1e12)).toBeNull();
  });
});

describe('preços', () => {
  test.each([
    ['R$ 1.299,90', 'mil duzentos e noventa e nove reais e noventa centavos'],
    ['R$ 79,00', 'setenta e nove reais'],
    ['R$ 79,90', 'setenta e nove reais e noventa centavos'],
    ['R$ 129,90', 'cento e vinte e nove reais e noventa centavos'],
    ['R$49', 'quarenta e nove reais'],
    ['R$ 1,00', 'um real'],
    ['R$ 1,01', 'um real e um centavo'],
    ['R$ 0,99', 'noventa e nove centavos'],
    ['R$ 0,01', 'um centavo'],
    ['R$ 0,00', 'zero reais'],
    ['R$ 2.000.000,00', 'dois milhões de reais'],
    ['R$ 1.500.000', 'um milhão e quinhentos mil reais'],
  ])('%s → %s', (raw, spoken) => expect(n(raw)).toBe(spoken));

  test('preço no meio da frase', () =>
    expect(n('De R$ 129,90 por R$ 79,90.')).toBe(
      'De cento e vinte e nove reais e noventa centavos por setenta e nove reais e noventa centavos.',
    ));

  test.each(['R$ 1.29,90', 'R$ 79,9', 'R$ 79,999', 'R$ 12.34', 'R$', 'R$ abc'])('%s não é preço válido → passa como está', (raw) =>
    expect(n(raw)).toBe(raw),
  );
});

describe('percentuais', () => {
  test.each([
    ['-38%', 'menos trinta e oito por cento'],
    ['−38%', 'menos trinta e oito por cento'],
    ['38%', 'trinta e oito por cento'],
    ['38 %', 'trinta e oito por cento'],
    ['+20%', 'mais vinte por cento'],
    ['100%', 'cem por cento'],
    ['12,5%', 'doze vírgula cinco por cento'],
    ['Até -38% hoje', 'Até menos trinta e oito por cento hoje'],
    ['(-38%)', '(menos trinta e oito por cento)'],
  ])('%s → %s', (raw, spoken) => expect(n(raw)).toBe(spoken));

  test('% solto ou com número estranho passa como está', () => {
    expect(n('% off')).toBe('% off');
    expect(n('1.000.000.000.000%')).toBe('1.000.000.000.000%');
  });
});

describe('números', () => {
  test.each([
    ['79', 'setenta e nove'],
    ['1.299', 'mil duzentos e noventa e nove'],
    ['1299', 'mil duzentos e noventa e nove'],
    ['4,8 estrelas', 'quatro vírgula oito estrelas'],
    ['1,05', 'um vírgula zero cinco'],
    ['2 peças', 'duas peças'],
    ['1 unidade', 'uma unidade'],
    ['200 unidades', 'duzentas unidades'],
    ['2 cabos', 'dois cabos'],
    ['12x de R$ 10,00', 'doze vezes de dez reais'],
    ['2x sem juros', 'duas vezes sem juros'],
    ['1x', 'uma vez'],
    ['Mais de 10 mil vendidos', 'Mais de dez mil vendidos'],
  ])('%s → %s', (raw, spoken) => expect(n(raw)).toBe(spoken));

  test.each([
    '128GB',
    '5G',
    'USB 3.0',
    '4.8',
    '10/12',
    '14h30',
    '14:30',
    '007',
    '1º lugar',
    '10-20',
    'iPhone15',
    '2x1',
    '1.000.000.000.000',
  ])('não sabe normalizar %s → passa como está', (raw) => expect(n(raw)).toBe(raw));
});

describe('marca, hashtag, siglas', () => {
  test.each([
    ['Fuçô? Link na bio.', 'Fuçô? Link na bio.'],
    ['FUÇÔ', 'Fuçô'],
    ['fuçô', 'Fuçô'],
    ['#Fuçô', 'Fuçô'],
    ['#publi', 'publi'],
    ['Achadinho #publi #achadinhos', 'Achadinho publi achadinhos'],
    ['no ML e na Shopee', 'no Mercado Livre e na Shopee'],
    ['ML.', 'Mercado Livre.'],
  ])('%s → %s', (raw, spoken) => expect(n(raw)).toBe(spoken));

  test.each([
    'HTML',
    'MLB',
    'ml',
    'Fuçôzinho',
    '# solto',
    'C#',
  ])('%s fica como está', (raw) => expect(n(raw)).toBe(raw));

  test('sigla depois de número não vira o nome (500 ML é medida)', () => expect(n('500 ML')).toBe('quinhentos ML'));
});

describe('texto geral', () => {
  test('emoji sai, espaços colapsam', () => expect(n('  Oferta 🔥🔥  do   dia! 👇 ')).toBe('Oferta do dia!'));

  test('frase de amostra da P08', () =>
    expect(
      n('Achadinho do dia! De mil duzentos e noventa e nove por setenta e nove e noventa? Não: de R$ 129,90 por R$ 79,90. Fuçô? Link na bio.'),
    ).toBe(
      'Achadinho do dia! De mil duzentos e noventa e nove por setenta e nove e noventa? Não: de cento e vinte e nove reais e noventa centavos por setenta e nove reais e noventa centavos. Fuçô? Link na bio.',
    ));

  test('texto sem nada a normalizar não muda', () => {
    const t = 'Garrafa térmica de inox, mantém gelado o dia todo. Corre!';
    expect(n(t)).toBe(t);
  });

  test('texto só com emoji/espaço vira vazio', () => expect(n(' 🔥 ')).toBe(''));
});
