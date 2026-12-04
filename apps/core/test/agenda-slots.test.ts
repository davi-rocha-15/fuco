// P13: agenda por canal (config/agenda.json), parte pura: horários do dia, janela de silêncio e validação.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { CHANNELS } from '../src/db/schema.js';
import { capacidadeDiaria, diaDaAgenda, emSilencio, loadAgendaConfig, loadStoriesConfig, proximoDia, slotsDoDia, type AgendaConfig } from '../src/agenda/config.js';

const cfg = loadAgendaConfig();
const hhmm = (d: Date) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Bahia', hour: '2-digit', minute: '2-digit' }).format(d);

function comArquivo(o: unknown): string {
  const dir = mkdtempSync(join(tmpdir(), 'agenda-'));
  const p = join(dir, 'agenda.json');
  writeFileSync(p, JSON.stringify(o));
  return p;
}
const raw = (): any => JSON.parse(JSON.stringify(cfg));

describe('config/agenda.json', () => {
  test('tem os 4 canais com os padrões propostos', () => {
    expect(Object.keys(cfg.canais).sort()).toEqual([...CHANNELS].sort());
    expect(cfg.canais.whatsapp).toMatchObject({ rede: 'whatsapp', tetoDiario: 6, silencio: { inicio: '22:00', fim: '08:00' } });
    expect(cfg.canais.whatsapp.slots).toHaveLength(6);
    expect(cfg.canais.whatsapp.slots[0]).toBe('08:00');
    expect(cfg.canais.whatsapp.slots.at(-1)).toBe('21:30');
    expect(cfg.canais.instagram_reels).toMatchObject({ tetoDiario: 3, slots: ['12:00', '17:00', '20:30'] }); // P13c: 3 Reels por dia
    expect(cfg.canais.instagram_stories).toMatchObject({ tetoDiario: 4, slots: ['09:00', '12:30', '18:00', '21:00'] });
    expect(cfg.canais.tiktok.tetoDiario).toBe(2);
    expect(cfg.repeticaoDias).toBe(7);
    expect(cfg.maxPorVendedorPorCanalPorDia).toBe(2);
    expect(cfg.recheckMaxMin).toBe(60);
    expect(cfg.tetosCompartilhados[0]).toMatchObject({ nome: 'instagram', canais: ['instagram_reels', 'instagram_stories'] });
  });

  test('P15b: os horários dos stories vêm de config/stories.json (e passam pela mesma validação)', () => {
    expect(loadStoriesConfig()).toMatchObject({ slots: ['09:00', '12:30', '18:00', '21:00'], renderAntecedenciaMin: 40 });
    const o = raw();
    delete o.canais.instagram_stories.slots;
    o.canais.instagram_stories.slotsEm = 'config/stories.json';
    const dir = mkdtempSync(join(tmpdir(), 'stories-'));
    const sp = join(dir, 'stories.json');
    writeFileSync(sp, JSON.stringify({ slots: ['10:00', '20:00'], renderAntecedenciaMin: 30 }));
    expect(loadAgendaConfig(comArquivo(o), sp).canais.instagram_stories.slots).toEqual(['10:00', '20:00']);
    writeFileSync(sp, JSON.stringify({ slots: ['23:00'], renderAntecedenciaMin: 30 }));
    expect(() => loadAgendaConfig(comArquivo(o), sp)).toThrow(/silêncio/);
    writeFileSync(sp, JSON.stringify({ slots: ['10:00'], renderAntecedenciaMin: 90 }));
    expect(() => loadStoriesConfig(sp)).toThrow();
  });

  test('horário dentro da janela de silêncio é recusado ao carregar', () => {
    const o = raw();
    o.canais.whatsapp.slots = ['07:30', '10:30'];
    expect(() => loadAgendaConfig(comArquivo(o))).toThrow(/silêncio/);
    o.canais.whatsapp.slots = ['10:30', '22:15'];
    expect(() => loadAgendaConfig(comArquivo(o))).toThrow(/silêncio/);
  });

  test('horário inválido, fora de ordem ou canal faltando é recusado', () => {
    const o = raw();
    o.canais.tiktok.slots = ['25:00'];
    expect(() => loadAgendaConfig(comArquivo(o))).toThrow();
    const o2 = raw();
    o2.canais.tiktok.slots = ['19:30', '12:30'];
    expect(() => loadAgendaConfig(comArquivo(o2))).toThrow(/ordem/);
    const o3 = raw();
    delete o3.canais.tiktok;
    expect(() => loadAgendaConfig(comArquivo(o3))).toThrow();
  });
});

describe('horários do dia', () => {
  test('slotsDoDia converte para UTC em America/Bahia (UTC-3, sem horário de verão)', () => {
    const s = slotsDoDia(cfg, 'instagram_reels', '2026-12-02');
    expect(s.map((d) => d.toISOString())).toEqual(['2026-12-02T15:00:00.000Z', '2026-12-02T20:00:00.000Z', '2026-12-02T23:30:00.000Z']);
    expect(s.map(hhmm)).toEqual(['12:00', '17:00', '20:30']);
  });

  test('janela de silêncio que cruza a meia-noite: 22:00 até 08:00', () => {
    const at = (iso: string) => emSilencio(cfg, 'whatsapp', new Date(iso));
    expect(at('2026-12-02T01:00:00.000Z')).toBe(true); // 22:00 Bahia
    expect(at('2026-12-02T00:59:00.000Z')).toBe(false); // 21:59
    expect(at('2026-12-02T06:00:00.000Z')).toBe(true); // 03:00
    expect(at('2026-12-02T10:59:00.000Z')).toBe(true); // 07:59
    expect(at('2026-12-02T11:00:00.000Z')).toBe(false); // 08:00
  });

  test('nenhum horário configurado cai na janela de silêncio', () => {
    for (const c of CHANNELS) for (const d of slotsDoDia(cfg, c, '2026-12-02')) expect(emSilencio(cfg, c, d)).toBe(false);
  });

  test('janela de silêncio que não cruza a meia-noite', () => {
    const o = raw() as AgendaConfig;
    o.canais.tiktok = { ...o.canais.tiktok, slots: ['08:00', '18:00'], silencio: { inicio: '12:00', fim: '14:00' } };
    const c = loadAgendaConfig(comArquivo(o));
    expect(emSilencio(c, 'tiktok', new Date('2026-12-02T16:00:00.000Z'))).toBe(true); // 13:00
    expect(emSilencio(c, 'tiktok', new Date('2026-12-02T18:00:00.000Z'))).toBe(false); // 15:00
  });

  test('dia da agenda: hoje se ainda há horário do canal; senão amanhã', () => {
    // 18:00 Bahia: reels ainda tem 19:00 hoje
    expect(diaDaAgenda(cfg, 'instagram_reels', new Date('2026-12-02T21:00:00.000Z'))).toBe('2026-12-02');
    // 20:30 Bahia: reels já passou → amanhã
    expect(diaDaAgenda(cfg, 'instagram_reels', new Date('2026-12-02T23:30:00.000Z'))).toBe('2026-12-03');
    // 23:00 Bahia (já é dia 3 em UTC) → dia seguinte em Bahia
    expect(diaDaAgenda(cfg, 'whatsapp', new Date('2026-12-03T02:00:00.000Z'))).toBe('2026-12-03');
    expect(proximoDia('2026-12-31')).toBe('2027-01-01');
  });
});

describe('P14: capacidade dos canais', () => {
  test('soma o teto de cada canal ligado (limitado pelo número de horários)', () => {
    const cfg = loadAgendaConfig();
    expect(capacidadeDiaria(cfg, [])).toBe(0);
    expect(capacidadeDiaria(cfg, ['whatsapp'])).toBe(6);
    expect(capacidadeDiaria(cfg, ['whatsapp', 'tiktok'])).toBe(8);
    const menos = structuredClone(cfg);
    menos.canais.tiktok.tetoDiario = 10; // 2 horários: não passa de 2
    expect(capacidadeDiaria(menos, ['tiktok'])).toBe(2);
  });
});
