// P29: no máximo 20 links por hora, com espera aleatória de 20 a 90 s entre um e outro.
import { expect, test } from 'vitest';
import { criarLimite } from '../src/limite.js';

test('1º sai já; depois espera 20–90 s (aleatório) desde o anterior', () => {
  const l = criarLimite({ porHora: 20, esperaMinMs: 20_000, esperaMaxMs: 90_000, random: () => 0.5 });
  expect(l.espera(0)).toBe(0);
  l.registrar(0);
  expect(l.espera(10_000)).toBe(45_000);
});

test('21º na mesma hora espera o 1º sair da janela de 1 h', () => {
  const l = criarLimite({ porHora: 20, esperaMinMs: 0, esperaMaxMs: 0, random: () => 0 });
  for (let i = 0; i < 20; i++) l.registrar(i * 60_000);
  expect(l.espera(20 * 60_000)).toBe(40 * 60_000); // o 1º (t=0) sai da janela em t=60 min
  expect(l.espera(60 * 60_000 + 1)).toBe(0);
});

test('random nos extremos: 20 s e 90 s', () => {
  const lo = criarLimite({ porHora: 20, esperaMinMs: 20_000, esperaMaxMs: 90_000, random: () => 0 });
  lo.registrar(0);
  expect(lo.espera(0)).toBe(20_000);
  const hi = criarLimite({ porHora: 20, esperaMinMs: 20_000, esperaMaxMs: 90_000, random: () => 0.999999 });
  hi.registrar(0);
  expect(hi.espera(0)).toBeLessThanOrEqual(90_000);
  expect(hi.espera(0)).toBeGreaterThan(89_000);
});
