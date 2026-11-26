import { describe, expect, test } from 'vitest';
import { bahiaDay, bahiaMonth, daysLeftInMonth, pacificDay, prevMonth } from '../src/time.js';

describe('pacificDay: a cota do Gemini zera à meia-noite do Pacífico', () => {
  // [instante UTC, dia no Pacífico]
  test.each([
    // inverno (PST, UTC-8)
    ['2026-11-26T07:59:59.999Z', '2026-11-25'],
    ['2026-11-26T08:00:00.000Z', '2026-11-26'],
    // verão (PDT, UTC-7)
    ['2026-07-15T06:59:59.999Z', '2026-07-14'],
    ['2026-07-15T07:00:00.000Z', '2026-07-15'],
    // dia em que começa o horário de verão (08/03/2026): meia-noite ainda em PST
    ['2026-03-08T07:59:59.999Z', '2026-03-07'],
    ['2026-03-08T08:00:00.000Z', '2026-03-08'],
    // ...e a meia-noite seguinte já em PDT (dia de 23 h)
    ['2026-03-09T06:59:59.999Z', '2026-03-08'],
    ['2026-03-09T07:00:00.000Z', '2026-03-09'],
    // dia em que termina o horário de verão (01/11/2026): meia-noite ainda em PDT
    ['2026-11-01T06:59:59.999Z', '2026-10-31'],
    ['2026-11-01T07:00:00.000Z', '2026-11-01'],
    // ...e a meia-noite seguinte já em PST (dia de 25 h)
    ['2026-11-02T07:59:59.999Z', '2026-11-01'],
    ['2026-11-02T08:00:00.000Z', '2026-11-02'],
  ])('%s → %s', (iso, day) => {
    expect(pacificDay(new Date(iso))).toBe(day);
  });
});

describe('datas em America/Bahia (UTC-3)', () => {
  test('dia e mês', () => {
    expect(bahiaDay(new Date('2026-12-01T02:59:59Z'))).toBe('2026-11-30');
    expect(bahiaDay(new Date('2026-12-01T03:00:00Z'))).toBe('2026-12-01');
    expect(bahiaMonth(new Date('2026-12-01T02:59:59Z'))).toBe('2026-11-01');
    expect(bahiaMonth(new Date('2026-12-01T03:00:00Z'))).toBe('2026-12-01');
  });

  test('mês anterior, inclusive virada de ano', () => {
    expect(prevMonth('2026-11-01')).toBe('2026-10-01');
    expect(prevMonth('2027-01-01')).toBe('2026-12-01');
  });

  test('dias restantes no mês contam hoje', () => {
    expect(daysLeftInMonth(new Date('2026-11-30T15:00:00Z'))).toBe(1);
    expect(daysLeftInMonth(new Date('2026-11-01T15:00:00Z'))).toBe(30);
    expect(daysLeftInMonth(new Date('2028-02-01T15:00:00Z'))).toBe(29);
  });
});
