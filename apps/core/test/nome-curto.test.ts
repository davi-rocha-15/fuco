// Nome curto do produto na abertura (P12b): regras determinísticas e, se sobrar menos de 2 palavras, o Groq
// escolhe — mas só vale se todas as palavras vierem do título original.
import { describe, expect, test } from 'vitest';
import { nomeCurto, nomeCurtoFinal } from '../src/agentes/aberturas.js';

describe('nomeCurto (regras)', () => {
  test.each([
    ['Mimo para o seu Cabelo - Exclusivo da Nevita :)', 'mimo Cabelo'],
    ['Óculos de Sol Valencia Gatinho Armação Premium Modelo Vintage Clássico Blogueira uv400 Feminino', 'óculos de Sol Valencia Gatinho'],
    ['Hamburgueira Isopor H1, H2, H3 | 100 e 400 Unidades | Lanche, Hamburguer', 'hamburgueira Isopor H1'],
    ['Organizador de gaveta (kit com 6 peças)', 'organizador de gaveta'],
    ['Garrafa Térmica Stanley Classic 1,4L Original', 'garrafa Térmica Stanley Classic 1,4L'],
    ['Escova para a sua Casa [Promoção]', 'escova Casa'],
    ['Fone Bluetooth JBL Tune 510BT – Preto', 'fone Bluetooth JBL Tune 510BT'],
    ['Creme Anti-idade Nivea Q10 Plus', 'creme Anti-idade Nivea Q10 Plus'],
  ])('%s → %s', (titulo, esperado) => {
    expect(nomeCurto(titulo)).toBe(esperado);
  });

  test('no máximo 5 palavras e nunca termina em "de", "para", "com"', () => {
    expect(nomeCurto('Suporte de Celular para Carro com Ventosa Universal').split(' ').length).toBeLessThanOrEqual(5);
    expect(nomeCurto('Kit de Panelas com Tampa e Cabo')).not.toMatch(/\b(de|com|e|para)$/i);
  });

  test('tira "para o seu", "para a sua", "para seus", "do seu" e variações, mas mantém "para gato"', () => {
    expect(nomeCurto('Shampoo para os seus Cabelos Lisos')).toBe('shampoo Cabelos Lisos');
    expect(nomeCurto('Comedouro para gato Automático')).toBe('comedouro para gato Automático');
  });
});

describe('nomeCurtoFinal (Groq só quando sobra menos de 2 palavras)', () => {
  test('2 palavras ou mais: não pergunta nada', async () => {
    let chamou = 0;
    const r = await nomeCurtoFinal('Mimo para o seu Cabelo - Exclusivo da Nevita :)', async () => (chamou++, 'x'));
    expect(r).toBe('mimo Cabelo');
    expect(chamou).toBe(0);
  });

  test('menos de 2 palavras: pede ao Groq e aceita se todas as palavras vierem do título', async () => {
    const r = await nomeCurtoFinal('Kit, 3 peças de organizador de gaveta resistente', async () => '"Organizador de gaveta"');
    expect(r).toBe('organizador de gaveta');
  });

  test('resposta com palavra inventada é recusada: cai nas primeiras palavras do título', async () => {
    const r = await nomeCurtoFinal('Kit, 3 peças de organizador de gaveta resistente', async () => 'Caixa mágica de gaveta');
    expect(r).toBe('kit 3 peças de organizador');
  });

  test('sem resposta do Groq (cota/erro): cai nas primeiras palavras do título', async () => {
    expect(await nomeCurtoFinal('Kit, 3 peças de organizador de gaveta resistente', async () => null)).toBe('kit 3 peças de organizador');
    expect(await nomeCurtoFinal('Kit, 3 peças de organizador de gaveta resistente')).toBe('kit 3 peças de organizador');
  });

  test('resposta com 1 palavra ou mais de 5 é recusada', async () => {
    expect(await nomeCurtoFinal('Kit, 3 peças de organizador de gaveta resistente', async () => 'Kit')).toBe('kit 3 peças de organizador');
    expect(await nomeCurtoFinal('Kit, 3 peças de organizador de gaveta resistente', async () => 'peças de organizador de gaveta resistente')).toBe('kit 3 peças de organizador');
  });
});
