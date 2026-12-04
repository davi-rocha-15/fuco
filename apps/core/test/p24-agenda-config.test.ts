// P24: agenda dos canais youtube_shorts (2/dia) e tiktok_manual (horários do TikTok, 2/dia).
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { capacidadeDoCanal, loadAgendaConfig } from '../src/agenda/config.js';

describe('P24: agenda de Shorts e TikTok assistido', () => {
  const cfg = loadAgendaConfig();

  test('youtube_shorts: rede youtube, 4 por dia (P27b)', () => {
    expect(cfg.canais.youtube_shorts.rede).toBe('youtube');
    expect(capacidadeDoCanal(cfg, 'youtube_shorts')).toBe(4);
  });

  test('P27b: tiktok_manual 4 por dia (11:00, 14:00, 18:00, 21:00); Reels 3, WhatsApp 6, stories 4', () => {
    expect(cfg.canais.tiktok_manual.rede).toBe('tiktok');
    expect(cfg.canais.tiktok_manual.slots).toEqual(['11:00', '14:00', '18:00', '21:00']);
    expect(capacidadeDoCanal(cfg, 'tiktok_manual')).toBe(4);
    expect(capacidadeDoCanal(cfg, 'instagram_reels')).toBe(3);
    expect(capacidadeDoCanal(cfg, 'whatsapp')).toBe(6);
    expect(capacidadeDoCanal(cfg, 'instagram_stories')).toBe(4);
  });

  test('TikTok (API) e TikTok assistido dividem o teto da conta', () => {
    const t = cfg.tetosCompartilhados.find((x) => x.nome === 'tiktok');
    expect(t?.canais).toEqual(expect.arrayContaining(['tiktok', 'tiktok_manual']));
    expect(t?.tetoDiario).toBe(4);
  });

  test('slotsDe copia os horários de outro canal; canal inexistente é erro', () => {
    const raw = JSON.parse(JSON.stringify(cfg)) as Record<string, any>;
    delete raw.canais.tiktok_manual.slots;
    raw.canais.tiktok_manual.slotsDe = 'tiktok';
    raw.canais.tiktok.slots = ['09:00', '17:00'];
    raw.animados.porDia.tiktok_manual = 1;
    raw.canais.instagram_stories.slots = cfg.canais.instagram_stories.slots;
    const dir = mkdtempSync(join(tmpdir(), 'fuco-agenda-'));
    writeFileSync(join(dir, 'a.json'), JSON.stringify(raw));
    expect(loadAgendaConfig(join(dir, 'a.json')).canais.tiktok_manual.slots).toEqual(['09:00', '17:00']);
    raw.canais.tiktok_manual.slotsDe = 'nao_existe';
    writeFileSync(join(dir, 'b.json'), JSON.stringify(raw));
    expect(() => loadAgendaConfig(join(dir, 'b.json'))).toThrow(/slotsDe/);
  });
});
