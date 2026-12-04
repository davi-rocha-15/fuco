// Rotas da P05: orçamento, receita/estorno, gasto, flags e cota de LLM.
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { BudgetController } from '../budget/guard.js';
import type { Db } from '../db/client.js';
import { REVENUE_SOURCES, REVENUE_STATUSES, SPEND_FEATURES } from '../db/schema.js';
import { RuleError } from '../errors.js';
import { getFlags, isFlagKey, setFlag } from '../services/flags.js';
import { addRevenue, listRevenue } from '../services/revenue.js';
import { platform } from './schemas.js';
import { requireAdmin } from './v1.js';

const positiveCents = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
const yearMonth = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'use YYYY-MM');
const name = z.string().trim().min(1).max(100);

const revenueBody = z.strictObject({
  platform,
  month: yearMonth,
  amountCents: positiveCents,
  status: z.enum(REVENUE_STATUSES),
  source: z.enum(REVENUE_SOURCES),
  externalId: z.string().trim().min(1).max(200).nullable().optional(),
});
const spendBody = z.strictObject({
  provider: name,
  feature: z.enum(SPEND_FEATURES),
  amountCents: positiveCents,
  ref: z.string().trim().min(1).max(200).nullable().optional(),
});
const spendCheckBody = z.strictObject({ feature: z.enum(SPEND_FEATURES), estimateCents: positiveCents });
const flagBody = z.strictObject({ enabled: z.boolean() });
const llmBody = z.strictObject({ agent: name, model: name });
const llmRecordBody = z.strictObject({
  agent: name,
  model: name,
  count: z.number().int().min(1).max(1000),
  status: z.number().int().min(100).max(599).optional(),
});

export function registerBudgetRoutes(app: FastifyInstance, db: Db, budget: BudgetController): void {
  // --- leitura: qualquer chave válida ---
  app.get('/v1/budget/today', async () => ({ ...(await budget.budgetToday()), llm: await budget.llmQuota() }));
  app.get('/v1/flags', async () => ({ flags: await getFlags(db) }));
  app.get('/v1/llm/quota', async () => budget.llmQuota());
  app.post('/v1/spend/check', async (req) => {
    const b = spendCheckBody.parse(req.body);
    return budget.canSpend(b.feature, b.estimateCents);
  });

  // --- cota de LLM: agentes autorizam e registram tentativas ---
  app.post('/v1/llm/authorize', async (req) => {
    const b = llmBody.parse(req.body);
    return budget.canCallLlm(b.agent, b.model);
  });
  app.post('/v1/llm/requests', async (req, reply) => {
    const b = llmRecordBody.parse(req.body);
    const r = await budget.recordLlmRequests(b.agent, b.model, b.count, b.status === undefined ? {} : { status: b.status });
    return reply.code(201).send(r);
  });

  // --- escrita de dinheiro e flags: só admin ---
  app.put('/v1/flags/:key', async (req) => {
    requireAdmin(req.principal);
    const { key } = req.params as { key: string };
    if (!isFlagKey(key)) throw new RuleError(404, 'flag_not_found');
    const b = flagBody.parse(req.body);
    // P14: apontar o WhatsApp para o grupo real só pelo botão de aprovação no Telegram (depois do teste). Voltar pode.
    if (key === 'whatsapp_grupo_real' && b.enabled) throw new RuleError(403, 'so_pelo_telegram');
    // P15: o 1º Reel só sai pelo botão no Telegram; o canal de Reels só liga depois dele.
    if (key === 'instagram_1o_reel' && b.enabled) throw new RuleError(403, 'so_pelo_telegram');
    if (key === 'canal_instagram_reels' && b.enabled && !(await getFlags(db)).instagram_1o_reel) throw new RuleError(403, 'primeiro_reel_pelo_telegram');
    // P15b: idem para o 1º story.
    if (key === 'instagram_1o_story' && b.enabled) throw new RuleError(403, 'so_pelo_telegram');
    if (key === 'canal_instagram_stories' && b.enabled && !(await getFlags(db)).instagram_1o_story) throw new RuleError(403, 'primeiro_story_pelo_telegram');
    // P24: idem para o 1º Short.
    if (key === 'youtube_1o_short' && b.enabled) throw new RuleError(403, 'so_pelo_telegram');
    if (key === 'canal_youtube_shorts' && b.enabled && !(await getFlags(db)).youtube_1o_short) throw new RuleError(403, 'primeiro_short_pelo_telegram');
    const r = await setFlag(db, key, b.enabled);
    req.log.info({ flag: key, enabled: b.enabled }, 'flag alterada');
    return r;
  });

  app.post('/v1/revenue', async (req, reply) => {
    requireAdmin(req.principal);
    const b = revenueBody.parse(req.body);
    return reply.code(201).send(await addRevenue(db, { ...b, externalId: b.externalId ?? null }));
  });

  app.get('/v1/revenue', async (req) => {
    requireAdmin(req.principal);
    const { month } = z.strictObject({ month: yearMonth }).parse(req.query);
    return { month, entries: await listRevenue(db, month) };
  });

  app.post('/v1/spend', async (req, reply) => {
    requireAdmin(req.principal);
    const b = spendBody.parse(req.body);
    return reply.code(201).send(await budget.recordSpend({ ...b, ref: b.ref ?? null }));
  });
}
