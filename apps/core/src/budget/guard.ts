// Controlador de orçamento, flags e cota de LLM (Task P05).
// Toda decisão de gasto em reais passa por canSpend; toda chamada de LLM, por canCallLlm.
import { and, eq, sql } from 'drizzle-orm';
import type { Db, Exec } from '../db/client.js';
import { budgetMonths, llmRequests, llmUsage, revenueEntries, spendLedger, SPEND_FEATURES } from '../db/schema.js';
import { RuleError } from '../errors.js';
import { blockAtFor, dailyLimitFor, resolveModel, type LlmModels } from '../llm/models.js';
import { getFlags, type FlagKey } from '../services/flags.js';
import { BAHIA_TZ, bahiaDay, bahiaMonth, daysLeftInMonth, PACIFIC_TZ, pacificDay, prevMonth } from '../time.js';
import { computeMonthCap, dailyAllowance } from './cap.js';

export type SpendFeature = (typeof SPEND_FEATURES)[number];
export type SpendDecision = { allowed: boolean; reason?: 'flag_off' | 'zero_mode' | 'daily_cap' };
export type LlmDecision = { allowed: boolean; reason?: 'daily_requests' | 'zero_mode_flash_only' };

export type CoreEvent =
  | { type: 'budget.cap_reached'; day: string; feature: SpendFeature; estimateCents: number; remainingTodayCents: number }
  | { type: 'llm.quota_reached'; model: string; day: string; used: number; limit: number };

/** Recurso → flag que precisa estar ligada (llm_paid só depende do modo zero e do teto). */
const FEATURE_FLAG: Record<SpendFeature, FlagKey | null> = { v1: 'v1', v3: 'v3', openseo: 'openseo', llm_paid: null };

export interface BudgetToday {
  day: string;
  month: string;
  zeroMode: boolean;
  capCents: number;
  spentMonthCents: number;
  spentTodayCents: number;
  daysLeft: number;
  allowanceTodayCents: number;
  remainingTodayCents: number;
}

export interface LlmQuota {
  day: string;
  timezone: typeof PACIFIC_TZ;
  limit: number;
  blockAt: number;
  models: { model: string; used: number; remaining: number }[];
}

export interface ControllerDeps {
  db: Db;
  now: () => Date;
  llmModels: LlmModels;
  /** LLM_DAILY_REQUESTS: limite por modelo e dia do Pacífico (medido na P01: 20). */
  llmDailyRequests: number;
  onEvent: (e: CoreEvent) => void;
}

const SPEND_LOCK = sql`select pg_advisory_xact_lock(hashtextextended('fuco:spend', 0))`;
const sumCents = sql<string>`coalesce(sum(${spendLedger.amountCents}), 0)::int8`;

function assertPositiveInt(n: number, name: string): void {
  if (!Number.isSafeInteger(n) || n < 1) throw new RangeError(`${name} precisa ser inteiro ≥ 1`);
}

function assertName(s: string, name: string): void {
  if (typeof s !== 'string' || s.trim() === '' || s.length > 100) throw new RangeError(`${name} inválido`);
}

export function createBudgetController(deps: ControllerDeps) {
  const { db, now, llmModels } = deps;
  const limit = deps.llmDailyRequests;
  const blockAt = blockAtFor(limit);
  /** Bloqueio do modelo: o do próprio (Groq, 1000/dia) ou o padrão do Core. */
  const blockAtOf = (model: string): number => blockAtFor(dailyLimitFor(llmModels, model, limit));
  const emitted = new Set<string>();
  const emitOnce = (key: string, e: CoreEvent) => {
    if (emitted.has(key)) return;
    emitted.add(key);
    deps.onEvent(e);
  };

  /** Recalcula o teto do mês a partir da receita do mês anterior e grava em budget_months. */
  async function monthCap(exec: Exec, month: string): Promise<number> {
    const rows = await exec
      .select({ status: revenueEntries.status, total: sql<string>`coalesce(sum(${revenueEntries.amountCents}), 0)::int8` })
      .from(revenueEntries)
      .where(eq(revenueEntries.month, prevMonth(month)))
      .groupBy(revenueEntries.status);
    const total = (s: string) => Number(rows.find((r) => r.status === s)?.total ?? 0);
    const cap = computeMonthCap(total('confirmed'), total('reversed'));
    await exec
      .insert(budgetMonths)
      .values({ month, capCents: cap })
      .onConflictDoUpdate({ target: budgetMonths.month, set: { capCents: cap } });
    return cap;
  }

  async function budgetToday(exec: Exec = db): Promise<BudgetToday> {
    const t = now();
    const month = bahiaMonth(t);
    const day = bahiaDay(t);
    const capCents = await monthCap(exec, month);
    const [m] = await exec.select({ total: sumCents }).from(spendLedger).where(eq(spendLedger.month, month));
    const [d] = await exec
      .select({ total: sumCents })
      .from(spendLedger)
      .where(and(eq(spendLedger.month, month), sql`(${spendLedger.createdAt} at time zone ${BAHIA_TZ})::date = ${day}::date`));
    const spentMonthCents = Number(m?.total ?? 0);
    const spentTodayCents = Number(d?.total ?? 0);
    const daysLeft = daysLeftInMonth(t);
    const allowanceTodayCents = dailyAllowance(capCents, spentMonthCents - spentTodayCents, daysLeft);
    const flags = await getFlags(exec);
    return {
      day,
      month: month.slice(0, 7),
      zeroMode: flags.zero_mode,
      capCents,
      spentMonthCents,
      spentTodayCents,
      daysLeft,
      allowanceTodayCents,
      remainingTodayCents: Math.max(0, allowanceTodayCents - spentTodayCents),
    };
  }

  async function canSpend(feature: SpendFeature, estimateCents: number, exec: Exec = db): Promise<SpendDecision> {
    if (!SPEND_FEATURES.includes(feature)) throw new RangeError(`feature desconhecida: ${String(feature)}`);
    assertPositiveInt(estimateCents, 'estimateCents');
    const flags = await getFlags(exec);
    if (flags.zero_mode) return { allowed: false, reason: 'zero_mode' };
    const flag = FEATURE_FLAG[feature];
    if (flag && !flags[flag]) return { allowed: false, reason: 'flag_off' };
    const b = await budgetToday(exec);
    if (estimateCents > b.remainingTodayCents) {
      emitOnce(`cap:${b.day}`, {
        type: 'budget.cap_reached',
        day: b.day,
        feature,
        estimateCents,
        remainingTodayCents: b.remainingTodayCents,
      });
      return { allowed: false, reason: 'daily_cap' };
    }
    return { allowed: true };
  }

  /** Grava um gasto só se canSpend deixar; serializado para gastos simultâneos não furarem o teto. */
  async function recordSpend(input: { provider: string; feature: SpendFeature; amountCents: number; ref: string | null }) {
    return db.transaction(async (tx) => {
      await tx.execute(SPEND_LOCK);
      const d = await canSpend(input.feature, input.amountCents, tx);
      if (!d.allowed) throw new RuleError(422, d.reason ?? 'daily_cap');
      const t = now();
      const [row] = await tx
        .insert(spendLedger)
        .values({ month: bahiaMonth(t), provider: input.provider, feature: input.feature, amountCents: input.amountCents, ref: input.ref, createdAt: t })
        .returning();
      return row!;
    });
  }

  async function usedFor(day: string, quotaModel: string): Promise<number> {
    const [r] = await db
      .select({ used: llmUsage.used })
      .from(llmUsage)
      .where(and(eq(llmUsage.day, day), eq(llmUsage.quotaModel, quotaModel)));
    return r?.used ?? 0;
  }

  function quotaReached(day: string, model: string, used: number) {
    emitOnce(`llm:${day}:${model}`, { type: 'llm.quota_reached', model, day, used, limit });
  }

  /**
   * Autoriza uma chamada de LLM e já conta a requisição (reserva atômica no banco).
   * Negar não consome cota. Retry (inclusive depois de 503) precisa de outra autorização.
   */
  async function canCallLlm(agent: string, model: string): Promise<LlmDecision> {
    assertName(agent, 'agent');
    assertName(model, 'model');
    const { quotaModel, flash } = resolveModel(llmModels, model);
    if ((await getFlags(db)).zero_mode && !flash) return { allowed: false, reason: 'zero_mode_flash_only' };
    const day = pacificDay(now());
    const blockAt = blockAtOf(model);
    if (blockAt < 1) return { allowed: false, reason: 'daily_requests' };
    const authorized = await db.transaction(async (tx) => {
      const rows = await tx
        .insert(llmUsage)
        .values({ day, quotaModel, used: 1 })
        .onConflictDoUpdate({
          target: [llmUsage.day, llmUsage.quotaModel],
          set: { used: sql`${llmUsage.used} + 1` },
          setWhere: sql`${llmUsage.used} < ${blockAt}`,
        })
        .returning({ used: llmUsage.used });
      if (rows.length === 0) return false;
      await tx.insert(llmRequests).values({ day, agent, requestedModel: model, quotaModel, count: 1, kind: 'authorized' });
      return true;
    });
    if (!authorized) {
      quotaReached(day, quotaModel, await usedFor(day, quotaModel));
      return { allowed: false, reason: 'daily_requests' };
    }
    return { allowed: true };
  }

  /** Registra tentativas já feitas (retries do CLI, 503...). Todas contam, mesmo passando do bloqueio. */
  async function recordLlmRequests(agent: string, model: string, count: number, opts: { status?: number } = {}) {
    assertName(agent, 'agent');
    assertName(model, 'model');
    assertPositiveInt(count, 'count');
    const { quotaModel, flash } = resolveModel(llmModels, model);
    if ((await getFlags(db)).zero_mode && !flash) throw new RuleError(422, 'zero_mode_flash_only', 'no modo zero só modelos Flash');
    const day = pacificDay(now());
    const blockAt = blockAtOf(model);
    const used = await db.transaction(async (tx) => {
      const [r] = await tx
        .insert(llmUsage)
        .values({ day, quotaModel, used: count })
        .onConflictDoUpdate({ target: [llmUsage.day, llmUsage.quotaModel], set: { used: sql`${llmUsage.used} + ${count}` } })
        .returning({ used: llmUsage.used });
      await tx.insert(llmRequests).values({
        day,
        agent,
        requestedModel: model,
        quotaModel,
        count,
        kind: 'recorded',
        httpStatus: opts.status ?? null,
      });
      return r!.used;
    });
    if (used >= blockAt) quotaReached(day, quotaModel, used);
    return { day, quotaModel, used, remaining: Math.max(0, blockAt - used) };
  }

  async function llmQuota(): Promise<LlmQuota> {
    const day = pacificDay(now());
    const rows = await db.select().from(llmUsage).where(eq(llmUsage.day, day));
    const used = new Map(rows.map((r) => [r.quotaModel, r.used]));
    const names = [...new Set([...Object.keys(llmModels.models), ...used.keys()])].sort();
    return {
      day,
      timezone: PACIFIC_TZ,
      limit,
      blockAt,
      models: names.map((model) => {
        const u = used.get(model) ?? 0;
        const b = blockAtOf(model);
        return { model, used: u, remaining: Math.max(0, b - u) };
      }),
    };
  }

  return {
    monthCap: (month: string) => monthCap(db, month),
    budgetToday: () => budgetToday(db),
    canSpend: (feature: SpendFeature, estimateCents: number) => canSpend(feature, estimateCents),
    recordSpend,
    canCallLlm,
    recordLlmRequests,
    llmQuota,
    resetEventDedup: () => emitted.clear(),
  };
}

export type BudgetController = ReturnType<typeof createBudgetController>;
