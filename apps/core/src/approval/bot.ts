// Bot de aprovação (P11): envia o pacote ao chat do Davi e recebe os botões por long polling.
//
// - Só saída: getUpdates e sendX chamam api.telegram.org. Nenhum webhook, nenhuma porta nova.
// - Só chat_id/usuário da lista de permitidos age; o resto é ignorado e registrado (sem resposta).
// - O pacote fica no banco. Queda do Telegram: tentativas com espera crescente, no máximo `maxSendAttempts`;
//   passou disso, `send_error` marca e o pacote continua lá (nunca é apagado nem decidido).
// - Prévia ≥ 50 MB não é enviada (limite do bot): `send_error = preview_too_large`.
import { stat } from 'node:fs/promises';
import { join } from 'node:path';
import { and, asc, desc, eq, isNull, lte } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { approvalPackages, captions, listings, media, mlLinks, products } from '../db/schema.js';
import { reviewPackage } from '../review/index.js';
import type { ReviewRules } from '../review/rules.js';
import { brl } from '../review/rules.js';
import { controlText, MAX_TEXT, videoCaption, type PackageView } from './message.js';
import type { ApprovalService, DecideOutcome, PackageRow } from './service.js';
import { TelegramError, type InlineKeyboard, type TelegramClient, type TgCallbackQuery, type TgUpdate } from './telegram.js';

/** Limite de upload do bot (docs/integrations/telegram.md) e de render_jobs (PREVIEW_MAX_BYTES). */
export const TG_MAX_VIDEO_BYTES = 50 * 1024 * 1024;
export const DEFAULT_MAX_SEND_ATTEMPTS = 5;
const CALLBACK = /^ap:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):([arg])$/;
/** Botão do resumo diário dos aprovados automáticos (P12): reprova depois. */
const CALLBACK_AUTO = /^au:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}):r$/;
/** P15b: botão Reprovar do resumo das 20h para os aprovados por mim (reprova depois qualquer aprovado). */
const CALLBACK_REPROVAR = /^rp:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
/** P15b: `/reprovar <nº da vitrine | id do pacote>` (também `/reprovar@bot`, `#12`). */
const CMD_REPROVAR = /^\/reprovar(?:@\w+)?(?:\s+(.*))?$/i;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ACTION = { a: 'approve', r: 'reject', g: 'regenerate' } as const;

export type BotLog = (level: 'info' | 'warn' | 'error', obj: Record<string, unknown>, msg: string) => void;

export interface BotDeps {
  db: Db;
  approval: ApprovalService;
  tg: TelegramClient;
  rules: ReviewRules;
  /** chat_id permitidos (TELEGRAM_ADMIN_ID). O pacote vai para o primeiro. */
  allowedChatIds: number[];
  /** MEDIA_ROOT: o caminho da mídia no banco é relativo a ele. */
  mediaRoot: string;
  now: () => Date;
  log: BotLog;
  maxSendAttempts?: number;
  /** Espera entre tentativas de envio, em ms (cresce com a tentativa). */
  sendBackoffMs?: (attempt: number) => number;
  /** Outros botões (P14: canais). Devolve o texto da resposta, ou null se o dado não é dele. */
  extraCallback?: ((data: string) => Promise<string | null>) | undefined;
  /** P29: outras mensagens de texto (links do Mercado Livre, /ml). Devolve a resposta, ou null se não é dele. */
  textoLivre?: ((text: string) => Promise<string | null>) | undefined;
}

export interface ApprovalBot {
  /** Envia os pacotes pendentes que ainda não saíram e vencem a espera. Devolve quantos enviou. */
  sendDue(): Promise<number>;
  /** Expira os vencidos e avisa no chat. */
  expireDue(): Promise<number>;
  /** Texto (com botões opcionais) para o chat do Davi: resumo diário da aprovação automática (P12). */
  notify(text: string, buttons?: { text: string; data: string }[][]): Promise<void>;
  /** Vídeo com legenda para o chat do Davi (P15: prévia do 1º Reel). */
  notifyVideo(filePath: string, caption: string): Promise<void>;
  handleUpdate(u: TgUpdate): Promise<void>;
  /** Uma chamada de getUpdates (long polling) e o tratamento do que veio. */
  pollOnce(timeoutSec: number): Promise<number>;
  start(opts?: { pollTimeoutSec?: number; tickMs?: number }): { stop(): Promise<void> };
}

const keyboard = (id: string): InlineKeyboard => ({
  inline_keyboard: [
    [
      { text: '✅ Aprovar', callback_data: `ap:${id}:a` },
      { text: '❌ Reprovar', callback_data: `ap:${id}:r` },
      { text: '🔁 Pedir outro', callback_data: `ap:${id}:g` },
    ],
  ],
});

export function createApprovalBot(deps: BotDeps): ApprovalBot {
  const { db, tg, approval, now, log } = deps;
  const allowed = new Set(deps.allowedChatIds);
  const maxAttempts = deps.maxSendAttempts ?? DEFAULT_MAX_SEND_ATTEMPTS;
  const backoff = deps.sendBackoffMs ?? ((n) => Math.min(30_000 * 2 ** (n - 1), 3_600_000));
  const home = deps.allowedChatIds[0];
  let offset: number | undefined;

  async function view(pkg: PackageRow): Promise<PackageView> {
    const [prod] = await db.select({ title: products.title }).from(products).where(eq(products.id, pkg.productId));
    const ls = await db.select().from(listings).where(eq(listings.productId, pkg.productId)).orderBy(asc(listings.platform));
    const cs = await db.select().from(captions).where(eq(captions.productId, pkg.productId)).orderBy(desc(captions.createdAt), desc(captions.id));
    const seen = new Set<string>();
    const latest = cs.filter((c) => !seen.has(c.network) && seen.add(c.network));
    const review = await reviewPackage({ db, rules: deps.rules, now }, pkg.productId);
    return {
      id: pkg.id,
      version: pkg.version,
      title: prod?.title ?? '(produto)',
      expiresAt: pkg.expiresAt,
      listings: ls.map((l) => ({ platform: l.platform, priceCents: l.priceCents, priceCheckedAt: l.priceCheckedAt, affiliateUrl: l.affiliateUrl })),
      captions: latest.map((c) => ({ network: c.network, text: c.text })),
      review: { ok: review.ok, problems: review.problems },
      mlPendente: (await db.select({ id: mlLinks.id, reason: mlLinks.reason }).from(mlLinks).where(and(eq(mlLinks.productId, pkg.productId), eq(mlLinks.status, 'manual_pending'))))[0] ?? null,
    };
  }

  async function failSend(pkg: PackageRow, error: string, permanent: boolean): Promise<void> {
    const attempts = pkg.sendAttempts + 1;
    const giveUp = permanent || attempts >= maxAttempts;
    await db
      .update(approvalPackages)
      .set({ sendAttempts: attempts, sendError: giveUp ? error : null, nextSendAt: giveUp ? null : new Date(now().getTime() + backoff(attempts)) })
      .where(eq(approvalPackages.id, pkg.id));
    log(giveUp ? 'error' : 'warn', { packageId: pkg.id, attempts, error, giveUp }, giveUp ? 'approval.send_failed' : 'approval.send_retry');
  }

  async function sendOne(pkg: PackageRow): Promise<boolean> {
    if (home === undefined) return false;
    const [pv] = pkg.previewMediaId ? await db.select().from(media).where(eq(media.id, pkg.previewMediaId)) : [];
    if (!pv || pv.deletedAt) return failSend(pkg, 'preview_missing', true).then(() => false);
    const file = join(deps.mediaRoot, pv.path);
    let size = pv.sizeBytes ?? 0;
    try {
      size = Math.max(size, (await stat(file)).size);
    } catch {
      return failSend(pkg, 'preview_missing', true).then(() => false);
    }
    // Bloqueia ANTES de qualquer chamada ao Telegram: nada sai, nem a mensagem com os botões.
    if (size >= TG_MAX_VIDEO_BYTES) return failSend(pkg, 'preview_too_large', true).then(() => false);

    try {
      let videoId = pkg.tgVideoMessageId;
      if (videoId === null) {
        const m = await tg.sendVideo(home, file, { caption: videoCaption({ version: pkg.version, title: (await view(pkg)).title }) });
        videoId = m.message_id;
        // Guarda já: se a mensagem dos botões falhar, a tentativa seguinte não manda o vídeo de novo.
        await db.update(approvalPackages).set({ tgVideoMessageId: videoId, tgChatId: home }).where(eq(approvalPackages.id, pkg.id));
      }
      const v = await view(pkg);
      const c = await tg.sendMessage(home, controlText(v, now()), keyboard(pkg.id));
      await db
        .update(approvalPackages)
        .set({ tgControlMessageId: c.message_id, tgChatId: home, sentAt: now(), sendError: null, nextSendAt: null, sendAttempts: pkg.sendAttempts + 1 })
        .where(eq(approvalPackages.id, pkg.id));
      log('info', { packageId: pkg.id }, 'approval.sent');
      return true;
    } catch (e) {
      const permanent = e instanceof TelegramError && e.kind === 'api' && e.code !== 429 && (e.code ?? 0) < 500;
      await failSend(await reload(pkg.id), e instanceof Error ? e.message : String(e), permanent);
      return false;
    }
  }

  async function reload(id: string): Promise<PackageRow> {
    const [r] = await db.select().from(approvalPackages).where(eq(approvalPackages.id, id));
    return r!;
  }

  const outcomeText = (r: DecideOutcome, d: 'approve' | 'reject' | 'regenerate'): string => {
    switch (r.outcome) {
      case 'applied':
        return d === 'approve' ? 'Aprovado ✅' : d === 'reject' ? 'Reprovado ❌' : 'Beleza, vou gerar outro 🔁';
      case 'already': {
        const nome = { approved: 'aprovado', rejected: 'reprovado', expired: 'expirado', regenerate: 'pedido outro', pending: 'pendente' }[r.status];
        return `Já decidido: ${nome}`;
      }
      case 'stale':
        return 'Pacote desatualizado';
      case 'expired':
        return 'Pacote expirado';
      case 'price_changed':
        return 'Preço mudou, reaprove';
      case 'review_failed':
        return `Revisor barrou: ${r.problems[0]?.message ?? 'veja o pacote'}`;
    }
  };

  async function onAutoCallback(q: TgCallbackQuery, id: string): Promise<void> {
    const row = await approval.revertAuto(id, 'telegram');
    log('info', { packageId: id, reverted: row !== null }, 'approval.auto_reverted');
    await tg.answerCallbackQuery(q.id, row ? 'Reprovado ❌ — sai da vitrine na próxima sincronização' : 'Já mudou: nada a fazer').catch((e) => log('warn', { err: String(e) }, 'approval.answer_failed'));
  }

  async function onReprovarCallback(q: TgCallbackQuery, id: string): Promise<void> {
    const row = await approval.reprovarDepois(id, 'telegram');
    log('info', { packageId: id, reverted: row !== null }, 'approval.reprovado_depois');
    await tg.answerCallbackQuery(q.id, row ? 'Reprovado ❌ — sai da vitrine na próxima sincronização' : 'Já mudou: nada a fazer').catch((e) => log('warn', { err: String(e) }, 'approval.answer_failed'));
  }

  /** `/reprovar <nº | id>`: só chega aqui do chat permitido (handleUpdate filtra). Responde no mesmo chat. */
  async function onMessage(chatId: number, text: string): Promise<void> {
    const m = CMD_REPROVAR.exec(text.trim());
    if (!m) {
      const r = deps.textoLivre ? await deps.textoLivre(text) : null;
      if (r) await tg.sendMessage(chatId, r.slice(0, MAX_TEXT));
      return;
    }
    const arg = (m[1] ?? '').trim().replace(/^#/, '');
    let row: PackageRow | null = null;
    let resposta: string;
    if (UUID_RE.test(arg)) {
      row = await approval.reprovarDepois(arg, 'telegram').catch(() => null);
    } else if (/^\d{1,9}$/.test(arg)) {
      row = await approval.reprovarPorVitrine(Number(arg), 'telegram');
    } else {
      await tg.sendMessage(chatId, 'Uso: /reprovar <nº da vitrine> ou /reprovar <id do pacote>. Ex.: /reprovar 12');
      return;
    }
    log('info', { arg, reverted: row !== null }, 'approval.reprovado_depois');
    if (row) {
      const [p] = await db.select({ n: products.vitrineNumber, t: products.title }).from(products).where(eq(products.id, row.productId));
      resposta = `Reprovado ❌ #${p?.n} ${p?.t.slice(0, 60) ?? ''}\nSai da vitrine na próxima sincronização; o que não saiu da agenda foi cancelado.`;
    } else {
      resposta = `Nada a reprovar: não achei pacote aprovado para "${arg.slice(0, 40)}".`;
    }
    await tg.sendMessage(chatId, resposta);
  }

  async function onCallback(q: TgCallbackQuery): Promise<void> {
    const auto = CALLBACK_AUTO.exec(q.data ?? '');
    if (auto) return onAutoCallback(q, auto[1]!);
    const rp = CALLBACK_REPROVAR.exec(q.data ?? '');
    if (rp) return onReprovarCallback(q, rp[1]!);
    if (deps.extraCallback && q.data) {
      const txt = await deps.extraCallback(q.data);
      if (txt !== null) {
        log('info', { data: q.data, txt }, 'telegram.extra_callback');
        await tg.answerCallbackQuery(q.id, txt).catch((e) => log('warn', { err: String(e) }, 'approval.answer_failed'));
        const chat = q.message?.chat.id;
        const msgId = q.message?.message_id;
        if (chat !== undefined && msgId !== undefined) {
          await tg.editMessageText(chat, msgId, `${q.message?.text ?? ''}\n\n→ ${txt}`.slice(0, 4000)).catch((e) => log('warn', { err: String(e) }, 'approval.edit_failed'));
        }
        return;
      }
    }
    const m = CALLBACK.exec(q.data ?? '');
    if (!m) {
      await tg.answerCallbackQuery(q.id, 'Botão inválido');
      return;
    }
    const decision = ACTION[m[2] as 'a' | 'r' | 'g'];
    const r = await approval.decide(m[1]!, { decision, via: 'telegram' });
    log('info', { packageId: m[1], decision, outcome: r.outcome }, 'approval.callback');
    await tg.answerCallbackQuery(q.id, outcomeText(r, decision)).catch((e) => log('warn', { err: String(e) }, 'approval.answer_failed'));

    const chat = q.message?.chat.id;
    const msgId = q.message?.message_id;
    if (chat === undefined || msgId === undefined) return;
    try {
      if (r.outcome === 'applied') {
        const v = await view(r.pkg);
        const tag = { approve: '✅ APROVADO', reject: '❌ REPROVADO', regenerate: '🔁 PEDIU OUTRO' }[decision];
        await tg.editMessageText(chat, msgId, controlText(v, now(), tag));
      } else if (r.outcome === 'expired') {
        await tg.editMessageText(chat, msgId, controlText(await view(r.pkg), now(), '⏰ EXPIRADO'));
      } else if (r.outcome === 'price_changed') {
        const txt = r.changes.map((c) => `${c.platform}: ${c.fromCents === null ? '?' : brl(c.fromCents)} → ${c.toCents === null ? '?' : brl(c.toCents)}`).join('; ');
        await tg.editMessageText(chat, msgId, controlText(await view(r.pkg), now(), `⚠️ Preço mudou (${txt}). Reaprove.`), keyboard(r.pkg.id));
      } else if (r.outcome === 'review_failed') {
        await tg.editMessageText(chat, msgId, controlText(await view(r.pkg), now(), '⚠️ O Revisor barrou. Corrija e reaprove.'), keyboard(r.pkg.id));
      }
    } catch (e) {
      // "message is not modified" e quedas aqui não mudam a decisão já gravada.
      log('warn', { packageId: m[1], err: e instanceof Error ? e.message : String(e) }, 'approval.edit_failed');
    }
  }

  const bot: ApprovalBot = {
    async notify(text, buttons) {
      if (home === undefined) return;
      await tg.sendMessage(home, text.slice(0, MAX_TEXT), buttons ? { inline_keyboard: buttons.map((row) => row.map((b) => ({ text: b.text, callback_data: b.data }))) } : undefined);
    },

    async notifyVideo(filePath, caption) {
      if (home === undefined) return;
      await tg.sendVideo(home, filePath, { caption: caption.slice(0, 1024) });
    },

    async sendDue() {
      const due = await db
        .select()
        .from(approvalPackages)
        .where(and(eq(approvalPackages.status, 'pending'), isNull(approvalPackages.sentAt), isNull(approvalPackages.sendError), lte(approvalPackages.nextSendAt, now())))
        .orderBy(asc(approvalPackages.createdAt));
      let n = 0;
      for (const p of due) if (await sendOne(p)) n++;
      return n;
    },

    async expireDue() {
      const rows = await approval.sweepExpired();
      for (const p of rows) {
        log('info', { packageId: p.id }, 'approval.expired');
        if (p.tgChatId !== null && p.tgControlMessageId !== null) {
          await tg
            .editMessageText(p.tgChatId, p.tgControlMessageId, controlText(await view(p), now(), '⏰ EXPIRADO'))
            .catch((e) => log('warn', { packageId: p.id, err: String(e) }, 'approval.edit_failed'));
        }
      }
      return rows.length;
    },

    async handleUpdate(u) {
      const q = u.callback_query;
      const m = u.message;
      const fromId = q?.from.id ?? m?.from?.id;
      const chatId = q?.message?.chat.id ?? m?.chat.id;
      // Callback de mensagem antiga pode vir sem `message`: nesse caso vale o usuário (chat privado: id igual).
      const okChat = chatId === undefined ? fromId !== undefined && allowed.has(fromId) : allowed.has(chatId);
      if (fromId === undefined || !allowed.has(fromId) || !okChat) {
        log('warn', { fromId, chatId, kind: q ? 'callback' : 'message' }, 'telegram.ignored');
        return;
      }
      if (q) await onCallback(q);
      else if (m?.text && chatId !== undefined) await onMessage(chatId, m.text);
    },

    async pollOnce(timeoutSec) {
      const updates = await tg.getUpdates({ ...(offset !== undefined ? { offset } : {}), timeoutSec });
      for (const u of updates) {
        offset = u.update_id + 1;
        try {
          await bot.handleUpdate(u);
        } catch (e) {
          log('error', { updateId: u.update_id, err: e instanceof Error ? e.message : String(e) }, 'telegram.update_failed');
        }
      }
      return updates.length;
    },

    start(opts = {}) {
      let stopped = false;
      const timeoutSec = opts.pollTimeoutSec ?? 25;
      const tickMs = opts.tickMs ?? 5000;
      let ticking = false;
      const tick = async () => {
        if (ticking || stopped) return;
        ticking = true;
        try {
          await bot.expireDue();
          await bot.sendDue();
        } catch (e) {
          log('error', { err: e instanceof Error ? e.message : String(e) }, 'approval.tick_failed');
        } finally {
          ticking = false;
        }
      };
      const timer = setInterval(() => void tick(), tickMs);
      const loop = (async () => {
        // getUpdates não funciona com webhook ativo (docs/integrations/telegram.md): tira o webhook, se houver.
        for (let ok = false; !ok && !stopped; ) {
          try {
            await tg.deleteWebhook();
            ok = true;
          } catch (e) {
            log('warn', { err: e instanceof Error ? e.message : String(e) }, 'telegram.delete_webhook_failed');
            await new Promise((r) => setTimeout(r, 5000));
          }
        }
        void tick();
        let fails = 0;
        while (!stopped) {
          try {
            await bot.pollOnce(timeoutSec);
            fails = 0;
          } catch (e) {
            fails++;
            log('warn', { fails, err: e instanceof Error ? e.message : String(e) }, 'telegram.poll_failed');
            await new Promise((r) => setTimeout(r, Math.min(1000 * 2 ** fails, 60_000)));
          }
        }
      })();
      return {
        async stop() {
          stopped = true;
          clearInterval(timer);
          await Promise.race([loop, new Promise((r) => setTimeout(r, (timeoutSec + 5) * 1000))]);
        },
      };
    },
  };
  return bot;
}

