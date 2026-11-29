// P11b: a última decisão vale. Na vitrine entra só quem tem a decisão mais recente "aprovado", ou "pedir outro"
// com alguma aprovação anterior na janela; "reprovado" na última tira o produto do D1 na próxima sincronização.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { approvalPackages, products } from '../src/db/schema.js';
import { collectWindow } from '../src/vitrine/sync.js';
import { setupTestApp, type TestCtx } from './support/app.js';

const NOW = new Date('2026-11-27T15:00:00Z');
const DAY = 24 * 3_600_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);

let ctx: TestCtx;
beforeAll(async () => { ctx = await setupTestApp(); });
afterAll(async () => { await ctx.close(); });
beforeEach(async () => { await ctx.reset(); });

type Dec = 'approved' | 'rejected' | 'regenerate' | 'pending' | 'expired';
let seq = 0;
/** Produto com um pacote por decisão, na ordem (v1, v2, …), cada um decidido `days` dias atrás. */
async function seed(decisions: [Dec, number][]) {
  const n = ++seq;
  const [p] = await ctx.db.insert(products).values({ title: `Produto ${n}`, normalizedTitle: `produto ${n} ${Math.random()}`, category: 'casa', researchReason: 't', status: 'published' }).returning();
  let v = 0;
  for (const [status, days] of decisions) {
    await ctx.db.insert(approvalPackages).values({ productId: p!.id, version: ++v, status, decidedAt: status === 'pending' ? null : ago(days) });
  }
  return p!.id;
}
const ids = async () => (await collectWindow(ctx.db, NOW, { windowDays: 7, max: 50 })).map((x) => x.id);

describe('última decisão manda na janela da vitrine', () => {
  test('v1 aprovado + v2 reprovado → sai da vitrine', async () => {
    await seed([['approved', 3], ['rejected', 1]]);
    expect(await ids()).toEqual([]);
  });

  test('v1 aprovado + v2 pedir outro → fica', async () => {
    const id = await seed([['approved', 3], ['regenerate', 1]]);
    expect(await ids()).toEqual([id]);
  });

  test('pedir outro cuja aprovação anterior é de mais de 7 dias → não entra', async () => {
    await seed([['approved', 9], ['regenerate', 1]]);
    expect(await ids()).toEqual([]);
  });

  test('só reprovado → nunca entra; só pedir outro, sem aprovação antes → não entra', async () => {
    await seed([['rejected', 1]]);
    await seed([['regenerate', 1]]);
    expect(await ids()).toEqual([]);
  });

  test('v1 reprovado + v2 aprovado → entra (a mais recente é a que vale)', async () => {
    const id = await seed([['rejected', 3], ['approved', 1]]);
    expect(await ids()).toEqual([id]);
  });

  test('pendente ou expirado depois da aprovação não é decisão: a aprovação segue valendo', async () => {
    const a = await seed([['approved', 3], ['pending', 0]]);
    const b = await seed([['approved', 2], ['expired', 1]]);
    expect((await ids()).sort()).toEqual([a, b].sort());
  });
});
