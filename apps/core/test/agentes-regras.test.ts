// Regras de busca e seleção (P12): produto personalizado, vendedor, categoria da MARCA, host da imagem, variedade.
import { describe, expect, test } from 'vitest';
import { loadAgentesConfig } from '../src/agentes/config.js';
import { isPersonalizado, proibidoPelaMarca, selecionar, type Candidato } from '../src/agentes/regras.js';

const cfg = loadAgentesConfig();
const HOSTS = ['cf.shopee.com.br'];
const c = (over: Partial<Candidato> & { itemId: string }): Candidato => ({
  shopId: 's1',
  title: 'Organizador de gaveta',
  aba: 'casa',
  sales: 100,
  imageUrls: ['https://cf.shopee.com.br/file/abc'],
  ...over,
});

describe('produto personalizado', () => {
  test.each([
    'Caneca Personalizada com Nome',
    'Topo de Bolo sob encomenda',
    'Quadro MDF com nome do bebê',
    'Camiseta CUSTOMIZADA envie a foto',
    'Lembrancinha de Maternidade',
  ])('%s é personalizado', (t) => expect(isPersonalizado(t, cfg)).toBe(true));

  test.each(['Spray Borrifador Azeite Vidro 100ml', 'Organizador de gaveta', 'Escova de dente com cerdas macias'])('%s não é', (t) =>
    expect(isPersonalizado(t, cfg)).toBe(false),
  );
});

describe('MARCA', () => {
  test('aba proibida e promessa de saúde no título', () => {
    expect(proibidoPelaMarca({ aba: 'saude', title: 'Vitamina C' }, cfg)).toBe('categoria_proibida');
    expect(proibidoPelaMarca({ aba: 'casa', title: 'Chá que emagrece rápido' }, cfg)).toBe('palavra_proibida');
    expect(proibidoPelaMarca({ aba: 'casa', title: 'Organizador de gaveta' }, cfg)).toBeNull();
  });
});

describe('selecionar', () => {
  const base = { limit: 8, hosts: HOSTS, doVendedorHoje: new Map<string, number>(), cfg };

  test('pula personalizado e registra o motivo', () => {
    const r = selecionar([c({ itemId: '1', title: 'Caneca personalizada' }), c({ itemId: '2', shopId: 's2' })], base);
    expect(r.escolhidos.map((x) => x.itemId)).toEqual(['2']);
    expect(r.pulados).toEqual([{ itemId: '1', motivo: 'personalizado' }]);
  });

  test('terceiro produto do mesmo vendedor no dia é pulado', () => {
    const lista = [c({ itemId: '1', aba: 'casa' }), c({ itemId: '2', aba: 'cozinha' }), c({ itemId: '3', aba: 'pets' })];
    const r = selecionar(lista, base);
    expect(r.escolhidos.map((x) => x.itemId)).toEqual(['1', '2']);
    expect(r.pulados).toEqual([{ itemId: '3', motivo: 'vendedor_no_limite' }]);
  });

  test('conta o que o vendedor já teve hoje', () => {
    const r = selecionar([c({ itemId: '1' })], { ...base, doVendedorHoje: new Map([['s1', 2]]) });
    expect(r.escolhidos).toEqual([]);
    expect(r.pulados[0]!.motivo).toBe('vendedor_no_limite');
  });

  test('host de imagem fora da lista é pulado', () => {
    const r = selecionar([c({ itemId: '1', imageUrls: ['https://evil.example.com/a.jpg'] }), c({ itemId: '2', imageUrls: [] })], base);
    expect(r.escolhidos).toEqual([]);
    expect(r.pulados.map((p) => p.motivo)).toEqual(['host_nao_permitido', 'host_nao_permitido']);
  });

  test('categoria da MARCA é pulada', () => {
    const r = selecionar([c({ itemId: '1', aba: 'saude' })], base);
    expect(r.pulados[0]!.motivo).toBe('categoria_proibida');
  });

  test('prioriza variedade de categoria (uma de cada antes de repetir) e respeita o limite', () => {
    const lista = [
      c({ itemId: 'a1', aba: 'casa', shopId: 'x1', sales: 900 }),
      c({ itemId: 'a2', aba: 'casa', shopId: 'x2', sales: 800 }),
      c({ itemId: 'b1', aba: 'pets', shopId: 'x3', sales: 10 }),
      c({ itemId: 'c1', aba: 'beleza', shopId: 'x4', sales: 5 }),
    ];
    const r = selecionar(lista, { ...base, limit: 3 });
    expect(r.escolhidos.map((x) => x.itemId)).toEqual(['a1', 'b1', 'c1']);
  });

  test('ordem dentro da categoria é por vendas', () => {
    const r = selecionar([c({ itemId: 'lento', shopId: 'x1', sales: 1 }), c({ itemId: 'rapido', shopId: 'x2', sales: 50 })], { ...base, limit: 1 });
    expect(r.escolhidos.map((x) => x.itemId)).toEqual(['rapido']);
  });
});
