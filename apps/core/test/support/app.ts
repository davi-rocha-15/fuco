import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Writable } from 'node:stream';
import type { FastifyInstance } from 'fastify';
import type { LinkRules, Platform } from '@fuco/shared';
import { createDb, type Db } from '../../src/db/client.js';
import type { BudgetController, CoreEvent } from '../../src/budget/guard.js';
import { DEFAULT_LLM_MODELS_PATH, loadLlmModels } from '../../src/llm/models.js';
import { createEsteiraKey } from '../../src/services/keys.js';
import { ensureDefaultFlags } from '../../src/services/flags.js';
import { buildServer, type ServerDeps } from '../../src/server.js';
import { testDatabaseUrl } from './db-url.js';

export const FIX = JSON.parse(
  readFileSync(new URL('../../../../packages/shared/test/fixtures/links.json', import.meta.url), 'utf8'),
) as { shopee: string[]; ml: string[]; shopeeProduct: string };

export const RULES = JSON.parse(
  readFileSync(new URL('../../../../config/link-rules.json', import.meta.url), 'utf8'),
) as LinkRules;

export interface Res {
  status: number;
  body: any;
}

export interface TestCtx {
  app: FastifyInstance;
  db: Db;
  logs: string[];
  events: CoreEvent[];
  clock: { set(d: Date): void; now(): Date };
  controller: BudgetController;
  KEY: { admin: string; renderWorker: string } & Record<Platform, string>;
  get(url: string, key?: string | null): Promise<Res>;
  post(url: string, body: unknown, key?: string | null): Promise<Res>;
  patch(url: string, body: unknown, key?: string | null): Promise<Res>;
  put(url: string, body: unknown, key?: string | null): Promise<Res>;
  reset(): Promise<void>;
  close(): Promise<void>;
}

const TABLES_SQL = `
  select string_agg(format('%I.%I', schemaname, tablename), ', ') as list
  from pg_tables where schemaname = 'public'`;

export async function setupTestApp(extra: Pick<ServerDeps, 'shopee' | 'categorias' | 'media' | 'tts' | 'evolution' | 'whatsappGrupos' | 'agentesNotify' | 'instagram' | 'notifyVideo' | 'alcanceHoje' | 'linkDaPublicacao' | 'tendenciasDir' | 'youtube' | 'vitrineUrl' | 'agentesPassos' | 'agendaCfg' | 'mlLinker'> = {}): Promise<TestCtx> {
  const { db, sql } = createDb(testDatabaseUrl());
  const logs: string[] = [];
  const stream = new Writable({
    write(chunk, _enc, cb) {
      logs.push(String(chunk));
      cb();
    },
  });
  const adminKey = randomBytes(32).toString('hex');
  const renderWorkerKey = randomBytes(32).toString('hex');
  const events: CoreEvent[] = [];
  let now = new Date();
  const app = buildServer({
    db,
    adminKey,
    renderWorkerKey,
    linkRules: RULES,
    llmModels: loadLlmModels(DEFAULT_LLM_MODELS_PATH),
    llmDailyRequests: 20,
    now: () => now,
    onEvent: (e) => events.push(e),
    logger: { level: 'info', stream },
    ...extra,
  });
  await app.ready();

  const KEY = { admin: adminKey, renderWorker: renderWorkerKey, shopee: '', ml: '', tiktok: '' };

  const call = async (method: 'GET' | 'POST' | 'PATCH' | 'PUT', url: string, body: unknown, key: string | null): Promise<Res> => {
    const headers: Record<string, string> = {};
    if (key !== null) headers.authorization = `Bearer ${key}`;
    const res = await app.inject({ method, url, headers, ...(body === undefined ? {} : { payload: body as object }) });
    let parsed: unknown = null;
    try {
      parsed = res.json();
    } catch {
      parsed = res.body;
    }
    return { status: res.statusCode, body: parsed };
  };

  const ctx: TestCtx = {
    app,
    db,
    logs,
    events,
    clock: {
      set(d) {
        now = d;
      },
      now: () => now,
    },
    controller: app.budget,
    KEY,
    get: (url, key = KEY.admin) => call('GET', url, undefined, key),
    post: (url, body, key = KEY.admin) => call('POST', url, body, key),
    patch: (url, body, key = KEY.admin) => call('PATCH', url, body, key),
    put: (url, body, key = KEY.admin) => call('PUT', url, body, key),
    async reset() {
      const [row] = await sql.unsafe<{ list: string | null }[]>(TABLES_SQL);
      if (row?.list) await sql.unsafe(`truncate ${row.list} restart identity cascade`);
      await ensureDefaultFlags(db);
      app.budget.resetEventDedup();
      events.length = 0;
      now = new Date();
      KEY.shopee = (await createEsteiraKey(db, 'shopee', 'teste shopee')).key;
      KEY.ml = (await createEsteiraKey(db, 'ml', 'teste ml')).key;
      KEY.tiktok = (await createEsteiraKey(db, 'tiktok', 'teste tiktok')).key;
      logs.length = 0;
    },
    async close() {
      await app.close();
      await sql.end();
    },
  };
  return ctx;
}

/** Cria um produto e devolve o id. */
export async function newProduct(ctx: TestCtx, title = `Produto ${randomBytes(4).toString('hex')}`): Promise<string> {
  const r = await ctx.post('/v1/products', { title, category: 'casa', researchReason: 'teste' });
  if (r.status !== 201) throw new Error(`produto não criado: ${r.status} ${JSON.stringify(r.body)}`);
  return r.body.id as string;
}
