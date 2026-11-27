import { describe, expect, test } from 'vitest';
import { loadConfig } from '../src/config.js';

const base = { DATABASE_URL: 'postgres://x' };

describe('config do Telegram (P11)', () => {
  test('sem nada: bot desligado, prazo de 24 h', () => {
    const c = loadConfig(base);
    expect(c.TELEGRAM_BOT_TOKEN).toBeUndefined();
    expect(c.TELEGRAM_ADMIN_ID).toEqual([]);
    expect(c.APPROVAL_TTL_HOURS).toBe(24);
  });
  test('lista de chats e prazo; vazio do .env vale como ausente', () => {
    expect(loadConfig({ ...base, TELEGRAM_BOT_TOKEN: 't', TELEGRAM_ADMIN_ID: '12, -34', APPROVAL_TTL_HOURS: '6' })).toMatchObject({
      TELEGRAM_BOT_TOKEN: 't',
      TELEGRAM_ADMIN_ID: [12, -34],
      APPROVAL_TTL_HOURS: 6,
    });
    expect(loadConfig({ ...base, TELEGRAM_BOT_TOKEN: '', TELEGRAM_ADMIN_ID: '', APPROVAL_TTL_HOURS: '' })).toMatchObject({ TELEGRAM_ADMIN_ID: [], APPROVAL_TTL_HOURS: 24 });
  });
  test('chat_id inválido falha sem mostrar o valor', () => {
    expect(() => loadConfig({ ...base, TELEGRAM_ADMIN_ID: 'abc' })).toThrow(/TELEGRAM_ADMIN_ID precisa ser número/);
    expect(() => loadConfig({ ...base, TELEGRAM_ADMIN_ID: 'abc' })).not.toThrow(/abc/);
  });
});
