// Segunda opinião do Revisor (P10): sempre pelo contador do Core; aqui só com juiz falso (mock).
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { loadReviewRules } from '../src/review/rules.js';
import { buildJudgePrompt, parseGeminiStream, parseJudgeReply, REVIEW_AGENT, secondOpinion, type LlmGate, type LlmJudge } from '../src/review/llm.js';
import { setupTestApp, type TestCtx } from './support/app.js';

const RULES = loadReviewRules();
const INPUT = {
  hooks: ['TÁ BARATO, HEIN?'],
  scripts: ['Fucei e achei. Nunca mais falha.'],
  captions: [{ network: 'whatsapp', text: 'Acendedor que nunca falha https://s.shopee.com.br/AbC123 #publi' }],
};

function fakeGate(allowed = true) {
  const calls: string[] = [];
  const gate: LlmGate = {
    async authorize(agent, model) {
      calls.push(`authorize ${agent} ${model}`);
      return allowed ? { allowed } : { allowed, reason: 'daily_requests' };
    },
    async record(agent, model, count, status) {
      calls.push(`record ${agent} ${model} ${count} ${status ?? '-'}`);
    },
  };
  return { gate, calls };
}
function fakeJudge(reply: { text: string; requests?: number } | Error) {
  const prompts: string[] = [];
  const judge: LlmJudge = {
    async ask(_model, prompt) {
      prompts.push(prompt);
      if (reply instanceof Error) throw Object.assign(reply, { requests: 2, status: 503 });
      return { text: reply.text, requests: reply.requests ?? 1 };
    },
  };
  return { judge, prompts };
}
const M = 'gemini-3.8-flash';

describe('secondOpinion', () => {
  test('autoriza no contador, pergunta 1 vez e devolve os conselhos', async () => {
    const g = fakeGate();
    const j = fakeJudge({ text: '```json\n{"flags":[{"trecho":"nunca mais falha","motivo":"promessa de resultado"}]}\n```' });
    const r = await secondOpinion({ gate: g.gate, judge: j.judge, model: M }, INPUT, RULES);
    expect(r).toMatchObject({ status: 'done', model: M, requests: 1, advice: [{ trecho: 'nunca mais falha', motivo: 'promessa de resultado' }] });
    expect(g.calls).toEqual([`authorize ${REVIEW_AGENT} ${M}`]);
    expect(j.prompts).toHaveLength(1);
  });

  test('sem autorização (cota do dia), não chama o LLM', async () => {
    const g = fakeGate(false);
    const j = fakeJudge({ text: '{"flags":[]}' });
    expect(await secondOpinion({ gate: g.gate, judge: j.judge, model: M }, INPUT, RULES)).toEqual({ status: 'skipped', reason: 'daily_requests' });
    expect(j.prompts).toHaveLength(0);
  });

  test('requisições extras do cliente entram no contador', async () => {
    const g = fakeGate();
    const j = fakeJudge({ text: '{"flags":[]}', requests: 3 });
    expect(await secondOpinion({ gate: g.gate, judge: j.judge, model: M }, INPUT, RULES)).toMatchObject({ status: 'done', advice: [], requests: 3 });
    expect(g.calls).toEqual([`authorize ${REVIEW_AGENT} ${M}`, `record ${REVIEW_AGENT} ${M} 2 -`]);
  });

  test('erro do LLM: não repete, registra as tentativas e devolve failed', async () => {
    const g = fakeGate();
    const j = fakeJudge(new Error('503'));
    expect(await secondOpinion({ gate: g.gate, judge: j.judge, model: M }, INPUT, RULES)).toEqual({ status: 'failed', reason: 'llm_error', requests: 2 });
    expect(j.prompts).toHaveLength(1);
    expect(g.calls).toEqual([`authorize ${REVIEW_AGENT} ${M}`, `record ${REVIEW_AGENT} ${M} 1 503`]);
  });

  test('resposta fora do formato → invalid_reply', async () => {
    const g = fakeGate();
    const j = fakeJudge({ text: 'Achei tudo certo!' });
    expect(await secondOpinion({ gate: g.gate, judge: j.judge, model: M }, INPUT, RULES)).toMatchObject({ status: 'failed', reason: 'invalid_reply' });
  });

  test('nada para revisar → nem pede autorização', async () => {
    const g = fakeGate();
    const j = fakeJudge({ text: '{"flags":[]}' });
    expect(await secondOpinion({ gate: g.gate, judge: j.judge, model: M }, { hooks: [], scripts: [], captions: [] }, RULES)).toEqual({ status: 'skipped', reason: 'nothing_to_review' });
    expect(g.calls).toEqual([]);
  });
});

describe('prompt e resposta', () => {
  test('o prompt não leva link (só [link]) e cita as promessas proibidas', () => {
    const p = buildJudgePrompt(INPUT, RULES);
    expect(p).not.toContain('shopee.com.br');
    expect(p).toContain('[link]');
    expect(p).toContain('"últimas unidades" (urgência falsa)');
    expect(p).toContain('ROTEIRO FALADO: Fucei e achei. Nunca mais falha.');
  });
  test.each([
    ['{"flags":[]}', []],
    ['texto antes {"flags":[{"trecho":"a","motivo":"b"}]} depois', [{ trecho: 'a', motivo: 'b' }]],
    ['{"flags":"nada"}', null],
    ['sem json', null],
  ])('parseJudgeReply(%j)', (t, want) => expect(parseJudgeReply(t)).toEqual(want));
});

describe('com o contador real do Core (banco de teste)', () => {
  let ctx: TestCtx;
  beforeAll(async () => {
    ctx = await setupTestApp();
  });
  afterAll(async () => {
    await ctx.close();
  });
  beforeEach(async () => {
    await ctx.reset();
  });

  test('cada revisão gasta 1 da cota do modelo; na trava (18 de 20) para de chamar', async () => {
    const gate: LlmGate = {
      authorize: (a, m) => ctx.controller.canCallLlm(a, m),
      record: async (a, m, n, status) => void (await ctx.controller.recordLlmRequests(a, m, n, status === undefined ? {} : { status })),
    };
    const j = fakeJudge({ text: '{"flags":[]}' });
    const results = [];
    for (let i = 0; i < 19; i++) results.push((await secondOpinion({ gate, judge: j.judge, model: M }, INPUT, RULES)).status);
    expect(results.filter((s) => s === 'done')).toHaveLength(18);
    expect(results.at(-1)).toBe('skipped');
    expect(j.prompts).toHaveLength(18);
    const q = await ctx.get('/v1/llm/quota');
    expect(q.body.models).toContainEqual(expect.objectContaining({ model: M, used: 18 }));
  });
});

describe('parseGeminiStream (formato visto no Gemini CLI 0.68.0)', () => {
  const OK = [
    '{"type":"init","session_id":"x","model":"gemini-3.5-flash-lite"}',
    '{"type":"message","role":"user","content":"prompt"}',
    '{"type":"message","role":"assistant","content":"{\\"flags\\":[{\\"trecho","delta":true}',
    '{"type":"message","role":"assistant","content":"\\":\\"a\\",\\"motivo\\":\\"b\\"}]}","delta":true}',
    '{"type":"result","status":"success","stats":{"total_tokens":11557,"input_tokens":8998,"output_tokens":85}}',
  ].join('\n');
  test('junta os pedaços da resposta e lê os tokens', () => {
    expect(parseGeminiStream(OK)).toEqual({ text: '{"flags":[{"trecho":"a","motivo":"b"}]}', tokens: { input: 8998, output: 85 } });
  });
  test('sem result de sucesso → null', () => {
    expect(parseGeminiStream(OK.replace('"status":"success"', '"status":"error"'))).toBeNull();
    expect(parseGeminiStream('Warning: 256-color support not detected.\n')).toBeNull();
  });
});
