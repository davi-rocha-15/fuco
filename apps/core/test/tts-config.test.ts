import { describe, expect, test } from 'vitest';
import { loadConfig } from '../src/config.js';

const base = { DATABASE_URL: 'postgres://x@127.0.0.1/y' };

describe('TTS no .env', () => {
  test('padrão: Kokoro pf_dora principal, Piper cadu reserva, 60 s, rede interna', () => {
    const c = loadConfig(base);
    expect(c.TTS_PRIMARY).toEqual({ engine: 'kokoro', voice: 'pf_dora' });
    expect(c.TTS_FALLBACK).toEqual({ engine: 'piper', voice: 'pt_BR-cadu-medium' });
    expect(c.TTS_TIMEOUT_MS).toBe(60_000);
    expect(c.TTS_URL).toBe('http://tts:8000');
  });

  test('trocar os papéis é só mudar o .env', () => {
    const c = loadConfig({ ...base, TTS_PRIMARY: 'piper:pt_BR-cadu-medium', TTS_FALLBACK: 'kokoro:pf_dora' });
    expect(c.TTS_PRIMARY.engine).toBe('piper');
    expect(c.TTS_FALLBACK?.engine).toBe('kokoro');
  });

  test('reserva vazia = sem reserva', () => expect(loadConfig({ ...base, TTS_FALLBACK: '' }).TTS_FALLBACK).toBeNull());

  test.each([
    ['TTS_PRIMARY', 'voicestudio:x'],
    ['TTS_PRIMARY', 'kokoro'],
    ['TTS_FALLBACK', 'piper:../../x'],
  ])('%s=%s é recusado', (k, v) => expect(() => loadConfig({ ...base, [k]: v })).toThrow(new RegExp(k)));
});
