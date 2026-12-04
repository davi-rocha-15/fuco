// P13: relógio do despacho. Uma rodada por vez; falha vira aviso e nunca derruba o Core.
import { describe, expect, test } from 'vitest';
import { startDespacho } from '../src/agenda/tick.js';

const vazio = { published: 0, skipped: 0, changed: 0, cancelled: 0, failed: 0 };

describe('startDespacho', () => {
  test('loga só quando algo aconteceu; erro vira aviso', async () => {
    const logs: any[] = [];
    const warns: any[] = [];
    let r: any = vazio;
    const t = startDespacho({ svc: { despachar: async () => { if (r instanceof Error) throw r; return r; } }, everyMs: 60_000, log: (e) => logs.push(e), warn: (e) => warns.push(e) });
    await t.runOnce();
    expect(logs).toEqual([]);
    r = { ...vazio, published: 2 };
    await t.runOnce();
    expect(logs).toEqual([{ type: 'agenda.despacho', ...vazio, published: 2 }]);
    r = new Error('banco fora');
    await t.runOnce();
    expect(warns).toEqual([{ type: 'agenda.despacho_falhou', err: 'banco fora' }]);
    t.stop();
  });

  test('não sobrepõe rodadas', async () => {
    let calls = 0;
    let solta!: () => void;
    const t = startDespacho({ svc: { despachar: () => { calls++; return new Promise((ok) => { solta = () => ok(vazio); }); } }, everyMs: 60_000, log: () => {}, warn: () => {} });
    const a = t.runOnce();
    await t.runOnce();
    expect(calls).toBe(1);
    solta();
    await a;
    t.stop();
  });
});
