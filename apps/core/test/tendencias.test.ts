// P21: tendências semanais (docs/tendencias/AAAA-SS.md), GET /v1/tendencias e POST /v1/alerts (o alerta do job).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { alerts } from '../src/db/schema.js';
import { readLatestTrends, semanaIso } from '../src/tendencias/read.js';
import { setupTestApp, type TestCtx } from './support/app.js';

const MD = '# Tendências 2026-49\n\n## Fontes\n- hackernews: ok\n';

function dir(files: Record<string, string> = {}): string {
  const d = mkdtempSync(join(tmpdir(), 'tend-'));
  for (const [n, c] of Object.entries(files)) writeFileSync(join(d, n), c);
  return d;
}

describe('semanaIso', () => {
  test('domingo 2026-12-06 é a semana 49; 2027-01-01 (sexta) é a 53 de 2026', () => {
    expect(semanaIso(new Date('2026-12-06T09:00:00Z'))).toBe('2026-49');
    expect(semanaIso(new Date('2027-01-01T12:00:00Z'))).toBe('2026-53');
    expect(semanaIso(new Date('2027-01-04T12:00:00Z'))).toBe('2027-01');
  });
});

describe('readLatestTrends', () => {
  // A semana 2026-49 termina no domingo 2026-12-06; a idade conta a partir desse domingo.
  test('arquivo de 10 dias → devolvido (o mais recente, ignorando README e nomes fora do padrão)', () => {
    const d = dir({ '2026-48.md': '# velho', '2026-49.md': MD, 'README.md': 'x', 'rascunho.md': 'y' });
    expect(readLatestTrends(new Date('2026-12-16T12:00:00Z'), d)).toEqual({ semana: '2026-49', markdown: MD });
    rmSync(d, { recursive: true });
  });

  test('arquivo de 15 dias → null', () => {
    const d = dir({ '2026-49.md': MD });
    expect(readLatestTrends(new Date('2026-12-21T12:00:00Z'), d)).toBeNull();
    rmSync(d, { recursive: true });
  });

  test('diretório vazio ou inexistente → null', () => {
    const d = dir();
    expect(readLatestTrends(new Date('2026-12-16T12:00:00Z'), d)).toBeNull();
    expect(readLatestTrends(new Date('2026-12-16T12:00:00Z'), join(d, 'nao-existe'))).toBeNull();
    rmSync(d, { recursive: true });
  });
});

describe('rotas', () => {
  let ctx: TestCtx;
  let avisos: string[];
  const d = dir({ '2026-49.md': MD });
  beforeAll(async () => {
    avisos = [];
    ctx = await setupTestApp({ tendenciasDir: d, agentesNotify: () => async (t: string) => void avisos.push(t) });
  });
  afterAll(async () => {
    await ctx.close();
    rmSync(d, { recursive: true });
  });
  beforeEach(async () => {
    await ctx.reset();
    avisos.length = 0;
  });

  test('GET /v1/tendencias devolve a semana mais recente; velha demais → 404 sem_tendencias', async () => {
    ctx.clock.set(new Date('2026-12-10T12:00:00Z'));
    expect(await ctx.get('/v1/tendencias')).toEqual({ status: 200, body: { semana: '2026-49', markdown: MD } });
    ctx.clock.set(new Date('2026-12-25T12:00:00Z'));
    expect(await ctx.get('/v1/tendencias')).toEqual({ status: 404, body: { reason: 'sem_tendencias' } });
  });

  test('GET /v1/tendencias exige chave', async () => {
    expect((await ctx.get('/v1/tendencias', null)).status).toBe(401);
  });

  test('POST /v1/alerts (admin): grava, avisa no Telegram 1 vez por dedupeKey', async () => {
    const body = { kind: 'tendencias.falhou', message: 'Tendências 2026-49: faltou ## Fontes', dedupeKey: 'tendencias:2026-49' };
    expect(await ctx.post('/v1/alerts', body)).toEqual({ status: 200, body: { enviado: true } });
    expect(await ctx.post('/v1/alerts', body)).toEqual({ status: 200, body: { enviado: false } });
    expect(avisos).toEqual(['⚠️ Tendências 2026-49: faltou ## Fontes']);
    expect(await ctx.db.select().from(alerts)).toHaveLength(1);
  });

  test('POST /v1/alerts: corpo inválido → 400; chave do render-worker → 403', async () => {
    expect((await ctx.post('/v1/alerts', { kind: 'x' })).status).toBe(400);
    expect((await ctx.post('/v1/alerts', { kind: 'x', message: 'm', dedupeKey: 'k' }, ctx.KEY.renderWorker)).status).toBe(403);
  });
});
