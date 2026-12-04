import { describe, expect, test } from 'vitest';
import { loadCategorias, resolveAba } from '../../src/integrations/shopee/categorias.js';
import { RuleError } from '../../src/errors.js';

const cat = loadCategorias();

describe('config/categorias.json', () => {
  test('slugs únicos, cada aba com fonte e status coerente', () => {
    const slugs = cat.abas.map((a) => a.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const a of cat.abas) {
      expect(a.shopee.fonte.length).toBeGreaterThan(10);
      if (a.shopee.status === 'sem_id') expect(a.shopee.productCatId).toBeNull();
      else if (a.shopee.geral) expect(a.shopee.productCatId).toBeNull();
      else expect(Number.isInteger(a.shopee.productCatId)).toBe(true);
    }
  });

  test('há a aba geral "achadinhos" e só ela usa a lista sem filtro', () => {
    expect(cat.abas.filter((a) => a.shopee.geral).map((a) => a.slug)).toEqual(['achadinhos']);
  });

  test('resolveAba devolve o productCatId ou a lista geral', () => {
    expect(resolveAba(cat, 'casa')).toMatchObject({ slug: 'casa', productCatId: 100636 });
    expect(resolveAba(cat, 'achadinhos')).toMatchObject({ slug: 'achadinhos', productCatId: undefined });
  });

  test('aba desconhecida → 404; aba sem id → 422', () => {
    expect(() => resolveAba(cat, 'nao-existe')).toThrow(RuleError);
    const semId = cat.abas.find((a) => a.shopee.status === 'sem_id');
    if (semId) expect(() => resolveAba(cat, semId.slug)).toThrow(expect.objectContaining({ status: 422, reason: 'aba_unmapped' }));
  });

  test('arquivo inválido falha no boot', () => {
    expect(() => loadCategorias('/nao/existe.json')).toThrow();
  });
});
