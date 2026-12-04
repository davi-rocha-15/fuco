import { describe, expect, test } from 'vitest';
import { blockAtFor, DEFAULT_LLM_MODELS_PATH, loadLlmModels, resolveModel } from '../src/llm/models.js';

const cfg = loadLlmModels(DEFAULT_LLM_MODELS_PATH);

describe('config/llm-models.json', () => {
  test('aliases contam na cota do modelo servido', () => {
    expect(resolveModel(cfg, 'gemini-3.7-flash')).toEqual({ quotaModel: 'gemini-3.8-flash', flash: true });
    expect(resolveModel(cfg, 'gemini-flash-latest')).toEqual({ quotaModel: 'gemini-3.8-flash', flash: true });
    expect(resolveModel(cfg, 'gemini-3.5-flash')).toEqual({ quotaModel: 'gemini-3.6-flash', flash: true });
    expect(resolveModel(cfg, 'gemini-3.8-flash')).toEqual({ quotaModel: 'gemini-3.8-flash', flash: true });
  });
  test('modelo desconhecido conta sozinho e não é Flash', () => {
    expect(resolveModel(cfg, 'gemini-pro')).toEqual({ quotaModel: 'gemini-pro', flash: false });
    expect(resolveModel(cfg, 'gemini-4-carbon').flash).toBe(false);
  });
  test('alias que aponta para modelo inexistente falha no boot', () => {
    expect(() => loadLlmModels(undefined, { models: { a: { flash: true } }, aliases: { b: 'c' } })).toThrow(/alias/);
  });
});

describe('bloqueio com 10% de folga', () => {
  test.each([[20, 18], [10, 9], [250, 225], [1, 0]])('limite %i → bloqueia em %i', (limit, blockAt) => {
    expect(blockAtFor(limit)).toBe(blockAt);
  });
});
