// P29: pedidos simultâneos saem um por vez, com a espera do limite entre eles; travou → timeout.
import { expect, test } from 'vitest';
import { criarFila } from '../src/fila.js';
import { criarLimite } from '../src/limite.js';

test('dois pedidos juntos: o 2º espera a pausa aleatória (aqui 55 s) e sai depois do 1º', async () => {
  let t = 0;
  const dormidas: number[] = [];
  const ordem: string[] = [];
  const fila = criarFila({
    limite: criarLimite({ porHora: 20, esperaMinMs: 20_000, esperaMaxMs: 90_000, random: () => 0.5 }),
    agora: () => t,
    dormir: async (ms) => { dormidas.push(ms); t += ms; },
    gerar: async (u) => { ordem.push(u); t += 5_000; return { ok: true, url: `https://meli.la/${u}` }; },
    timeoutMs: 30_000,
  });
  const [a, b] = await Promise.all([fila.pedir('A1'), fila.pedir('B2')]);
  expect(a).toEqual({ ok: true, url: 'https://meli.la/A1' });
  expect(b).toEqual({ ok: true, url: 'https://meli.la/B2' });
  expect(ordem).toEqual(['A1', 'B2']);
  expect(dormidas).toEqual([50_000]); // 55 s desde o 1º, que levou 5 s
});

test('o portal travou: timeout; erro do navegador: timeout; a fila segue', async () => {
  const fila = criarFila({
    limite: criarLimite({ porHora: 20, esperaMinMs: 20_000, esperaMaxMs: 20_000 }),
    agora: () => 0,
    dormir: async () => {},
    gerar: async (u) => (u === 'trava' ? new Promise(() => {}) : u === 'erro' ? Promise.reject(new Error('chromium caiu')) : { ok: true, url: 'https://meli.la/ok1' }),
    timeoutMs: 50,
  });
  expect(await fila.pedir('trava')).toEqual({ ok: false, reason: 'timeout' });
  expect(await fila.pedir('erro')).toEqual({ ok: false, reason: 'timeout' });
  expect(await fila.pedir('x')).toEqual({ ok: true, url: 'https://meli.la/ok1' });
});
