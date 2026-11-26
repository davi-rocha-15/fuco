import { describe, expect, test } from 'vitest';
import { loadPronuncia, normalizeForSpeech } from '../src/tts/normalize.js';
import { loadRoteiroRules, prepareSpokenScript } from '../src/tts/roteiro.js';

const R = loadRoteiroRules();
const s = (t: string) => prepareSpokenScript(t, R);

// Roteiros reais dos 2 produtos de amostra (render_jobs da P09).
const BORRIFADOR =
  'Tá jogando azeite demais na salada sem perceber? Fucei e achei. Borrifador de vidro de 100ml, para azeite ou vinagre. Em vez de virar a garrafa, você aperta e sai uma névoa fina, que espalha por igual. Serve na salada, na frigideira, na cesta da air fryer, no pão antes de ir para o forno. Você usa só o que precisa, e a comida não fica encharcada. Como é de vidro, não pega o cheiro do tempero. Tá por R$ 10,99 na Shopee. Preço conferido agora, pode mudar. Fuçô? Link na bio.';
const ACENDEDOR =
  'Fósforo acabou e o isqueiro falhou de novo? Fucei e achei. Kit com quatro acendedores elétricos, que carregam no USB. A haste dobra em 360°, então alcança o fogão, a vela no pote fundo e a churrasqueira sem queimar o dedo. Nada de gás, nada de pedra. São quatro, dá um para cada canto da casa. Tá por R$ 39,88 na Shopee. Preço conferido agora, pode mudar. Fuçô? Link na bio.';

describe('roteiro falado: casos reais', () => {
  test('borrifador: unidade por extenso e preço no fim da frase', () => {
    const r = s(BORRIFADOR);
    expect(r.text).toContain('Borrifador de vidro de 100 mililitros, para azeite ou vinagre.');
    expect(r.text).toContain('Na Shopee, tá por R$ 10,99.');
    expect(r.text).not.toMatch(/ml\b/i);
    // O resto passa como está.
    expect(r.text).toContain('Serve na salada, na frigideira, na cesta da air fryer, no pão antes de ir para o forno.');
    // Frase longa sem ponto de quebra seguro: não inventa, avisa o agente.
    expect(r.warnings).toEqual([
      { code: 'frase_longa', sentence: 'Em vez de virar a garrafa, você aperta e sai uma névoa fina, que espalha por igual.', words: 17 },
      { code: 'frase_longa', sentence: 'Serve na salada, na frigideira, na cesta da air fryer, no pão antes de ir para o forno.', words: 18 },
    ]);
    // Depois da normalização do TTS: nada de "R$", "ml" ou número.
    const fala = normalizeForSpeech(r.text, loadPronuncia());
    expect(fala).toContain('cem mililitros');
    expect(fala).toContain('Na Shopee, tá por dez reais e noventa e nove centavos.');
  });

  test('acendedor: grau por extenso, frase longa quebrada no "então", preço no fim', () => {
    const r = s(ACENDEDOR);
    expect(r.text).toContain('A haste dobra em 360 graus. Então alcança o fogão, a vela no pote fundo e a churrasqueira sem queimar o dedo.');
    expect(r.text).toContain('Na Shopee, tá por R$ 39,88. Preço conferido agora, pode mudar.');
    // 24 palavras viraram 6 + 16: a segunda ainda passa do limite (15) e fica como aviso.
    expect(r.warnings).toEqual([
      { code: 'frase_longa', sentence: 'Então alcança o fogão, a vela no pote fundo e a churrasqueira sem queimar o dedo.', words: 16 },
    ]);
    expect(normalizeForSpeech(r.text, loadPronuncia())).toContain('trezentos e sessenta graus');
  });
});

describe('roteiro falado: regras', () => {
  test.each([
    ['Frasco de 1 l.', 'Frasco de 1 litro.'],
    ['Pote de 500 ML.', 'Pote de 500 mililitros.'],
    ['Pacote 1,5kg.', 'Pacote 1,5 quilos.'],
    ['Bateria de 1200mAh.', 'Bateria de 1200 miliampères-hora.'],
    ['Cabo de 2 m.', 'Cabo de 2 metros.'],
    ['Gira 90°.', 'Gira 90 graus.'],
  ])('unidade: %s → %s', (a, b) => expect(s(a).text).toBe(b));

  test('unidade grudada em palavra não muda', () => {
    expect(s('Modelo 100mlx.').text).toBe('Modelo 100mlx.');
    expect(s('Dura 2 min.').text).toBe('Dura 2 min.');
  });

  test('vírgula antes de "mas" / "então" quando falta', () => {
    expect(s('É pequeno mas aguenta muito peso.').text).toBe('É pequeno, mas aguenta muito peso.');
    expect(s('É pequeno, mas aguenta.').text).toBe('É pequeno, mas aguenta.');
    expect(s('Mas aguenta.').text).toBe('Mas aguenta.');
  });

  test('preço: com muita coisa depois, fica como está e avisa', () => {
    const r = s('Tá por R$ 9,90 na Shopee hoje para quem chegar primeiro.');
    expect(r.text).toBe('Tá por R$ 9,90 na Shopee hoje para quem chegar primeiro.');
    expect(r.warnings).toContainEqual({ code: 'preco_no_meio', sentence: r.text });
  });

  test('preço já no fim não muda', () => {
    expect(s('Na Shopee, tá por R$ 9,90.').text).toBe('Na Shopee, tá por R$ 9,90.');
  });

  test('sigla solta desconhecida vira aviso (não inventa pronúncia)', () => {
    const r = s('Tem NFC e USB.');
    expect(r.text).toBe('Tem NFC e USB.');
    expect(r.warnings).toEqual([{ code: 'sigla_solta', sigla: 'NFC' }]);
  });

  test('ML sozinho (Mercado Livre) não é unidade', () => {
    expect(s('Achei no ML.').text).toBe('Achei no ML.');
  });

  test('texto vazio', () => {
    expect(s('   ')).toEqual({ text: '', warnings: [] });
  });
});
