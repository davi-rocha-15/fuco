// Bot de aprovação (P11) com um Telegram falso: envio do pacote, chat não permitido, clique duplo,
// expiração, prévia grande, queda do Telegram.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi, type Mock } from 'vitest';
import { createApprovalBot, type ApprovalBot } from '../src/approval/bot.js';
import { TelegramError, type TelegramClient, type TgUpdate } from '../src/approval/telegram.js';
import { approvalPackages, listings, media } from '../src/db/schema.js';
import { loadReviewRules } from '../src/review/rules.js';
import { RULES, setupTestApp, type TestCtx } from './support/app.js';
import { NOW, produtoPronto, type Pronto } from './support/package.js';

const DAVI = 1001;
const INTRUSO = 666;
let ctx: TestCtx;
let root: string;

beforeAll(async () => {
  ctx = await setupTestApp();
  root = mkdtempSync(join(tmpdir(), 'midia-'));
});
afterAll(async () => {
  await ctx.close();
});
beforeEach(async () => {
  await ctx.reset();
  ctx.clock.set(NOW);
});

type Fake = { [K in keyof TelegramClient]: Mock<TelegramClient[K]> };

function fakeTg(over: Partial<Record<keyof TelegramClient, (...a: any[]) => any>> = {}): Fake {
  let id = 100;
  const tg = {
    sendVideo: vi.fn(async () => ({ message_id: ++id, chat: { id: DAVI } })),
    sendMessage: vi.fn(async () => ({ message_id: ++id, chat: { id: DAVI } })),
    editMessageText: vi.fn(async () => true),
    answerCallbackQuery: vi.fn(async () => true as const),
    getUpdates: vi.fn(async () => [] as TgUpdate[]),
    deleteWebhook: vi.fn(async () => true as const),
    ...over,
  };
  return tg as unknown as Fake;
}

function bot(tg: Fake, extra: { maxSendAttempts?: number; extraCallback?: (data: string) => Promise<string | null> } = {}) {
  const logs: { level: string; msg: string; obj: any }[] = [];
  const b = createApprovalBot({
    db: ctx.db,
    approval: ctx.app.approval,
    tg: tg as unknown as TelegramClient,
    rules: { ...loadReviewRules(), links: RULES },
    allowedChatIds: [DAVI],
    mediaRoot: root,
    now: () => ctx.clock.now(),
    log: (level, obj, msg) => logs.push({ level, msg, obj }),
    sendBackoffMs: () => 1000,
    ...extra,
  });
  return { b, logs };
}

/** Produto pronto com um arquivo de prévia de verdade no disco de mídia de teste. */
async function pronto(over: { bytes?: number; title?: string } = {}): Promise<Pronto & { pkgId: string }> {
  const p = await produtoPronto(ctx, { ...(over.bytes ? { previewBytes: over.bytes } : {}), ...(over.title ? { title: over.title } : {}) });
  const [m] = await ctx.db.select().from(media).where(eq(media.id, p.previewMediaId));
  mkdirSync(join(root, dirname(m!.path)), { recursive: true });
  writeFileSync(join(root, m!.path), Buffer.from('mp4-de-teste'));
  const r = await ctx.post('/v1/packages', { productId: p.productId });
  expect(r.status).toBe(201);
  return { ...p, pkgId: r.body.id };
}

const click = (pkgId: string, action: 'a' | 'r' | 'g', from = DAVI, chat = from): TgUpdate => ({
  update_id: Math.floor(Math.random() * 1e6),
  callback_query: { id: `cb${Math.random()}`, from: { id: from }, data: `ap:${pkgId}:${action}`, message: { message_id: 55, chat: { id: chat } } },
});
const statusOf = async (id: string) => (await ctx.db.select().from(approvalPackages).where(eq(approvalPackages.id, id)))[0]!;

describe('envio do pacote', () => {
  test('manda a prévia e, logo depois, o texto com 3 botões que carregam o id do pacote', async () => {
    const { pkgId } = await pronto();
    const tg = fakeTg();
    const { b } = bot(tg);
    expect(await b.sendDue()).toBe(1);

    expect(tg.sendVideo).toHaveBeenCalledTimes(1);
    expect(tg.sendVideo.mock.calls[0]![0]).toBe(DAVI);
    expect(tg.sendMessage).toHaveBeenCalledTimes(1);
    const [chat, text, markup] = tg.sendMessage.mock.calls[0]! as unknown as [number, string, any];
    expect(chat).toBe(DAVI);
    expect(text).toContain('R$ 10,99');
    expect(text).toMatch(/recheck \d\d\/\d\d \d\d:\d\d \(há 30 min\)/);
    expect(text).toContain('(validado)');
    expect(text).toContain('Revisor: ✅');
    expect(text).toContain('Instagram:');
    const btns = markup.inline_keyboard.flat();
    expect(btns.map((x: any) => x.text)).toEqual(['✅ Aprovar', '❌ Reprovar', '🔁 Pedir outro']);
    for (const x of btns) {
      expect(Buffer.byteLength(x.callback_data)).toBeLessThanOrEqual(64);
      expect(x.callback_data).toContain(pkgId);
    }
    const row = await statusOf(pkgId);
    expect(row.sentAt).not.toBeNull();
    expect(row.tgControlMessageId).not.toBeNull();
    expect(row.tgChatId).toBe(DAVI);

    expect(await b.sendDue()).toBe(0); // não manda de novo
    expect(tg.sendVideo).toHaveBeenCalledTimes(1);
  });

  test('prévia de 50 MB ou mais: bloqueia o envio, nada sai e não repete', async () => {
    const { pkgId } = await pronto({ bytes: 50 * 1024 * 1024 });
    const tg = fakeTg();
    const { b, logs } = bot(tg);
    expect(await b.sendDue()).toBe(0);
    expect(tg.sendVideo).not.toHaveBeenCalled();
    expect(tg.sendMessage).not.toHaveBeenCalled();
    const row = await statusOf(pkgId);
    expect(row).toMatchObject({ status: 'pending', sendError: 'preview_too_large', sentAt: null });
    expect(logs.some((l) => l.msg === 'approval.send_failed')).toBe(true);
    await b.sendDue();
    expect(tg.sendVideo).not.toHaveBeenCalled();
  });

  test('queda do Telegram: repete com espera, no máximo N vezes, e o pacote não se perde', async () => {
    const { pkgId } = await pronto();
    const down = new TelegramError('network', 'sendVideo: fetch failed');
    const tg = fakeTg({ sendVideo: vi.fn(async () => Promise.reject(down)) });
    const { b } = bot(tg, { maxSendAttempts: 3 });

    expect(await b.sendDue()).toBe(0);
    let row = await statusOf(pkgId);
    expect(row).toMatchObject({ status: 'pending', sendAttempts: 1, sendError: null });
    expect(row.nextSendAt!.getTime()).toBe(NOW.getTime() + 1000);

    expect(await b.sendDue()).toBe(0); // ainda na espera: nem tenta
    expect(tg.sendVideo).toHaveBeenCalledTimes(1);

    ctx.clock.set(new Date(NOW.getTime() + 2000));
    await b.sendDue();
    ctx.clock.set(new Date(NOW.getTime() + 4000));
    await b.sendDue();
    row = await statusOf(pkgId);
    expect(tg.sendVideo).toHaveBeenCalledTimes(3);
    expect(row).toMatchObject({ status: 'pending', sendAttempts: 3 });
    expect(row.sendError).toContain('fetch failed'); // desistiu, mas o pacote continua lá

    ctx.clock.set(new Date(NOW.getTime() + 60_000));
    await b.sendDue();
    expect(tg.sendVideo).toHaveBeenCalledTimes(3);
  });

  test('Telegram volta: o pacote pendente sai na tentativa seguinte; falha só nos botões não repete o vídeo', async () => {
    const { pkgId } = await pronto();
    let falhas = 1;
    const tg = fakeTg({
      sendMessage: vi.fn(async () => {
        if (falhas-- > 0) throw new TelegramError('network', 'sendMessage: timeout');
        return { message_id: 900, chat: { id: DAVI } };
      }),
    });
    const { b } = bot(tg);
    expect(await b.sendDue()).toBe(0);
    ctx.clock.set(new Date(NOW.getTime() + 2000));
    expect(await b.sendDue()).toBe(1);
    expect(tg.sendVideo).toHaveBeenCalledTimes(1);
    expect(tg.sendMessage).toHaveBeenCalledTimes(2);
    expect((await statusOf(pkgId)).tgControlMessageId).toBe(900);
  });
});

describe('botões', () => {
  test('aprovar pelo Telegram decide, responde e tira os botões', async () => {
    const { pkgId } = await pronto();
    const tg = fakeTg();
    const { b } = bot(tg);
    await b.sendDue();
    await b.handleUpdate(click(pkgId, 'a'));
    expect((await statusOf(pkgId)).status).toBe('approved');
    expect((await statusOf(pkgId)).decidedVia).toBe('telegram');
    expect(tg.answerCallbackQuery.mock.calls[0]![1]).toBe('Aprovado ✅');
    const edit = tg.editMessageText.mock.calls[0]! as unknown[];
    expect(String(edit[2])).toContain('✅ APROVADO');
    expect(edit[3]).toBeUndefined(); // sem botões
  });

  test('reprovar e pedir outro', async () => {
    const a = await pronto();
    const c = await pronto({ title: 'Acendedor USB recarregável' });
    const { b } = bot(fakeTg());
    await b.handleUpdate(click(a.pkgId, 'r'));
    await b.handleUpdate(click(c.pkgId, 'g'));
    expect((await statusOf(a.pkgId)).status).toBe('rejected');
    expect((await statusOf(c.pkgId)).status).toBe('regenerate');
  });

  test('chat não permitido: ignorado, registrado, nada muda e nada é respondido', async () => {
    const { pkgId } = await pronto();
    const tg = fakeTg();
    const { b, logs } = bot(tg);
    await b.sendDue();
    await b.handleUpdate(click(pkgId, 'a', INTRUSO));
    await b.handleUpdate(click(pkgId, 'a', DAVI, INTRUSO)); // usuário certo, mas em outro chat
    await b.handleUpdate({ update_id: 1, message: { message_id: 1, chat: { id: INTRUSO }, from: { id: INTRUSO }, text: '/start' } });
    expect((await statusOf(pkgId)).status).toBe('pending');
    expect(tg.answerCallbackQuery).not.toHaveBeenCalled();
    expect(tg.editMessageText).not.toHaveBeenCalled();
    const ign = logs.filter((l) => l.msg === 'telegram.ignored');
    expect(ign).toHaveLength(3);
    expect(ign[0]!.obj).toMatchObject({ fromId: INTRUSO, chatId: INTRUSO });
  });

  test('clique duplo: o segundo não duplica e avisa que já foi decidido', async () => {
    const { pkgId } = await pronto();
    const tg = fakeTg();
    const { b } = bot(tg);
    await b.sendDue();
    await Promise.all([b.handleUpdate(click(pkgId, 'a')), b.handleUpdate(click(pkgId, 'a'))]);
    const textos = tg.answerCallbackQuery.mock.calls.map((c) => c[1]);
    expect(textos.filter((t) => t === 'Aprovado ✅')).toHaveLength(1);
    expect(textos).toContain('Já decidido: aprovado');
    await b.handleUpdate(click(pkgId, 'r')); // outro botão depois: também não vale
    expect((await statusOf(pkgId)).status).toBe('approved');
  });

  test('pacote expirado: clique recusado, vira expired e a mensagem é atualizada', async () => {
    const { pkgId } = await pronto();
    const tg = fakeTg();
    const { b } = bot(tg);
    await b.sendDue();
    ctx.clock.set(new Date(NOW.getTime() + 24 * 3_600_000 + 1));
    await b.handleUpdate(click(pkgId, 'a'));
    expect((await statusOf(pkgId)).status).toBe('expired');
    expect(tg.answerCallbackQuery.mock.calls[0]![1]).toBe('Pacote expirado');
  });

  test('expireDue avisa no chat os pacotes que venceram sem resposta', async () => {
    const { pkgId } = await pronto();
    const tg = fakeTg();
    const { b } = bot(tg);
    await b.sendDue();
    ctx.clock.set(new Date(NOW.getTime() + 25 * 3_600_000));
    expect(await b.expireDue()).toBe(1);
    expect((await statusOf(pkgId)).status).toBe('expired');
    expect(String((tg.editMessageText.mock.calls[0]! as unknown[])[2])).toContain('⏰ EXPIRADO');
  });

  test('preço mudou: responde "preço mudou, reaprove" e mantém os botões', async () => {
    const { pkgId, listingId } = await pronto();
    const tg = fakeTg();
    const { b } = bot(tg);
    await b.sendDue();
    await ctx.db.update(listings).set({ priceCents: 1299, priceCheckedAt: NOW }).where(eq(listings.id, listingId));
    await b.handleUpdate(click(pkgId, 'a'));
    expect(tg.answerCallbackQuery.mock.calls[0]![1]).toBe('Preço mudou, reaprove');
    const edit = tg.editMessageText.mock.calls[0]! as unknown[];
    expect(String(edit[2])).toContain('Preço mudou (shopee: R$ 10,99 → R$ 12,99). Reaprove.');
    expect(edit[3]).toBeDefined();
    expect((await statusOf(pkgId)).status).toBe('pending');
  });

  test('aprovar não pula o recheck: preço com mais de 60 min é barrado', async () => {
    const { pkgId } = await pronto();
    const tg = fakeTg();
    const { b } = bot(tg);
    await b.sendDue();
    ctx.clock.set(new Date(NOW.getTime() + 40 * 60_000));
    await b.handleUpdate(click(pkgId, 'a'));
    expect(String(tg.answerCallbackQuery.mock.calls[0]![1])).toMatch(/^Revisor barrou: .*60 min/);
    expect((await statusOf(pkgId)).status).toBe('pending');
  });

  test('botão com dado estranho é recusado sem mexer em nada', async () => {
    const tg = fakeTg();
    const { b } = bot(tg);
    await b.handleUpdate({ update_id: 2, callback_query: { id: 'x', from: { id: DAVI }, data: 'ap:nao-e-id:a', message: { message_id: 1, chat: { id: DAVI } } } });
    expect(tg.answerCallbackQuery).toHaveBeenCalledWith('x', 'Botão inválido');
  });

  test('P14: botões dos canais vão para o extraCallback; a mensagem perde os botões e mostra a resposta; de fora é ignorado', async () => {
    const tg = fakeTg();
    const vistos: string[] = [];
    const { b } = bot(tg, { extraCallback: async (d) => (d.startsWith('wa:') ? (vistos.push(d), 'Pronto ✅') : null) });
    await b.handleUpdate({ update_id: 3, callback_query: { id: 'w', from: { id: DAVI }, data: 'wa:real:sim', message: { message_id: 9, chat: { id: DAVI }, text: 'Teste ok?' } } });
    expect(vistos).toEqual(['wa:real:sim']);
    expect(tg.answerCallbackQuery).toHaveBeenCalledWith('w', 'Pronto ✅');
    expect(tg.editMessageText).toHaveBeenCalledWith(DAVI, 9, 'Teste ok?\n\n→ Pronto ✅');
    // outra pessoa apertando o botão: ignorado
    await b.handleUpdate({ update_id: 4, callback_query: { id: 'z', from: { id: 999 }, data: 'wa:real:sim', message: { message_id: 9, chat: { id: 999 } } } });
    expect(vistos).toHaveLength(1);
  });
});

describe('long polling', () => {
  test('pollOnce confirma o offset (último update + 1) e trata cada update, mesmo se um falhar', async () => {
    const { pkgId } = await pronto();
    const calls: unknown[] = [];
    const tg = fakeTg({
      getUpdates: vi.fn(async (o: unknown) => {
        calls.push(o);
        return calls.length === 1 ? [{ ...click('00000000-0000-0000-0000-000000000000', 'a'), update_id: 10 }, { ...click(pkgId, 'a'), update_id: 11 }] : [];
      }),
    });
    const { b, logs } = bot(tg);
    expect(await b.pollOnce(25)).toBe(2);
    await b.pollOnce(25);
    expect(calls[0]).toEqual({ timeoutSec: 25 });
    expect(calls[1]).toEqual({ offset: 12, timeoutSec: 25 });
    expect(logs.some((l) => l.msg === 'telegram.update_failed')).toBe(true); // pacote inexistente
    expect((await statusOf(pkgId)).status).toBe('approved');
  });

  test('start() tira o webhook antes de ler e para limpo', async () => {
    const tg = fakeTg({ getUpdates: vi.fn(async () => new Promise<TgUpdate[]>((r) => setTimeout(() => r([]), 20))) });
    const { b } = bot(tg);
    const h = b.start({ pollTimeoutSec: 1, tickMs: 10_000 });
    await new Promise((r) => setTimeout(r, 80));
    await h.stop();
    expect(tg.deleteWebhook).toHaveBeenCalledTimes(1);
    expect(tg.deleteWebhook.mock.invocationCallOrder[0]).toBeLessThan(tg.getUpdates.mock.invocationCallOrder[0]!);
  });
});

export type { ApprovalBot };

describe('aprovação automática (P12): resumo e botão para reprovar depois', () => {
  const clickAuto = (pkgId: string, from = DAVI): TgUpdate => ({
    update_id: Math.floor(Math.random() * 1e6),
    callback_query: { id: `cb${Math.random()}`, from: { id: from }, data: `au:${pkgId}:r`, message: { message_id: 56, chat: { id: from } } },
  });

  test('notify manda texto com botões inline para o chat do Davi', async () => {
    const tg = fakeTg();
    const { b } = bot(tg);
    await b.notify('resumo', [[{ text: '❌ Reprovar #3', data: 'au:x:r' }]]);
    const call = tg.sendMessage.mock.calls[0]! as unknown[];
    expect(call[0]).toBe(DAVI);
    expect(call[2]).toEqual({ inline_keyboard: [[{ text: '❌ Reprovar #3', callback_data: 'au:x:r' }]] });
  });

  test('botão do resumo reprova o aprovado automático (e só ele)', async () => {
    const auto = await pronto();
    const humano = await pronto({ title: 'Acendedor USB recarregável' });
    await ctx.app.approval.decide(auto.pkgId, { decision: 'approve', via: 'auto' });
    await ctx.app.approval.decide(humano.pkgId, { decision: 'approve', via: 'telegram' });
    const tg = fakeTg();
    const { b } = bot(tg);
    await b.handleUpdate(clickAuto(auto.pkgId));
    expect(await statusOf(auto.pkgId)).toMatchObject({ status: 'rejected', decidedVia: 'telegram' });
    expect(String(tg.answerCallbackQuery.mock.calls[0]![1])).toContain('Reprovado');
    await b.handleUpdate(clickAuto(humano.pkgId));
    expect((await statusOf(humano.pkgId)).status).toBe('approved'); // aprovado por mim não é desfeito por este botão
    expect(String(tg.answerCallbackQuery.mock.calls[1]![1])).toContain('Já mudou');
  });

  test('chat não permitido não reprova', async () => {
    const auto = await pronto();
    await ctx.app.approval.decide(auto.pkgId, { decision: 'approve', via: 'auto' });
    const { b } = bot(fakeTg());
    await b.handleUpdate(clickAuto(auto.pkgId, INTRUSO));
    expect((await statusOf(auto.pkgId)).status).toBe('approved');
  });
});

describe('P15b (item da P11b): reprovar depois um pacote aprovado por mim', () => {
  const msg = (text: string, from = DAVI): TgUpdate => ({ update_id: Math.floor(Math.random() * 1e6), message: { message_id: 77, chat: { id: from }, from: { id: from }, text } });
  const clickRp = (pkgId: string, from = DAVI): TgUpdate => ({
    update_id: Math.floor(Math.random() * 1e6),
    callback_query: { id: `cb${Math.random()}`, from: { id: from }, data: `rp:${pkgId}`, message: { message_id: 57, chat: { id: from } } },
  });
  const vitrineDe = async (pkgId: string) => {
    const [r] = await ctx.db.execute<{ n: number }>(sql`select p.vitrine_number as n from approval_packages a join products p on p.id = a.product_id where a.id = ${pkgId}`);
    return Number(r!.n);
  };

  test('/reprovar <nº da vitrine> reprova o aprovado manualmente (mesmo efeito da P11b) e responde no chat', async () => {
    const p = await pronto();
    await ctx.app.approval.decide(p.pkgId, { decision: 'approve', via: 'telegram' });
    const tg = fakeTg();
    const { b } = bot(tg);
    await b.handleUpdate(msg(`/reprovar ${await vitrineDe(p.pkgId)}`));
    expect(await statusOf(p.pkgId)).toMatchObject({ status: 'rejected', decidedVia: 'telegram' });
    const resp = tg.sendMessage.mock.calls.at(-1)! as unknown[];
    expect(resp[0]).toBe(DAVI);
    expect(String(resp[1])).toMatch(/Reprovado/);
    // de novo: nada a fazer
    await b.handleUpdate(msg(`/reprovar #${await vitrineDe(p.pkgId)}`));
    expect(String((tg.sendMessage.mock.calls.at(-1)! as unknown[])[1])).toMatch(/Nada a reprovar/);
  });

  test('/reprovar <id do pacote> também vale; texto sem id explica o uso', async () => {
    const p = await pronto();
    await ctx.app.approval.decide(p.pkgId, { decision: 'approve', via: 'api' });
    const tg = fakeTg();
    const { b } = bot(tg);
    await b.handleUpdate(msg(`/reprovar ${p.pkgId}`));
    expect((await statusOf(p.pkgId)).status).toBe('rejected');
    await b.handleUpdate(msg('/reprovar'));
    expect(String((tg.sendMessage.mock.calls.at(-1)! as unknown[])[1])).toMatch(/Uso: \/reprovar/);
  });

  test('/reprovar de chat não permitido é ignorado (sem resposta)', async () => {
    const p = await pronto();
    await ctx.app.approval.decide(p.pkgId, { decision: 'approve', via: 'telegram' });
    const tg = fakeTg();
    const { b } = bot(tg);
    await b.handleUpdate(msg(`/reprovar ${p.pkgId}`, INTRUSO));
    expect((await statusOf(p.pkgId)).status).toBe('approved');
    expect(tg.sendMessage).not.toHaveBeenCalled();
  });

  test('botão Reprovar (rp:) do resumo reprova o aprovado por mim', async () => {
    const p = await pronto();
    await ctx.app.approval.decide(p.pkgId, { decision: 'approve', via: 'telegram' });
    const tg = fakeTg();
    const { b } = bot(tg);
    await b.handleUpdate(clickRp(p.pkgId));
    expect((await statusOf(p.pkgId)).status).toBe('rejected');
    expect(String(tg.answerCallbackQuery.mock.calls[0]![1])).toContain('Reprovado');
    await b.handleUpdate(clickRp(p.pkgId, INTRUSO));
    expect(tg.answerCallbackQuery).toHaveBeenCalledTimes(1);
  });
});
