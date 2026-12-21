import { afterEach, describe, expect, it } from 'vitest';
import { extraPhase, isExtraPast, tbilisiNow } from './extraSessionPhase';

// Тбилиси UTC+4 без перехода на летнее время: 14:00 по Тбилиси = 10:00 UTC.
// Часовой пояс «телефона» в тестах: переменная TZ процесса Node (типов node в проекте нет).
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
const at = (tbilisi: string) => new Date(`${tbilisi}+04:00`);
const s = (starts_on: string, starts_time: string | null, ends_time: string | null) => ({ starts_on, starts_time, ends_time });

describe('#1303: доп. тренировка в «Предстоящих» или «Прошедших» по времени Тбилиси', () => {
  const today = s('2026-12-19', '18:00:00', '19:30:00');

  it('до начала: предстоит (дефект: раньше сегодняшнее уходило в «Прошедшие» с утра)', () => {
    expect(extraPhase(today, at('2026-12-19T09:00:00'))).toBe('upcoming');
    expect(extraPhase(today, at('2026-12-19T17:59:59'))).toBe('upcoming');
  });

  it('во время занятия: «Идет», не прошедшее', () => {
    expect(extraPhase(today, at('2026-12-19T18:00:00'))).toBe('running');
    expect(extraPhase(today, at('2026-12-19T19:29:59'))).toBe('running');
    expect(isExtraPast(today, at('2026-12-19T19:00:00'))).toBe(false);
  });

  it('с момента окончания: прошло', () => {
    expect(extraPhase(today, at('2026-12-19T19:30:00'))).toBe('past');
    expect(extraPhase(today, at('2026-12-19T23:59:59'))).toBe('past');
  });

  it('вчерашнее прошло, завтрашнее предстоит, независимо от времени', () => {
    expect(extraPhase(s('2026-12-18', '18:00', '23:59'), at('2026-12-19T00:00:01'))).toBe('past');
    expect(extraPhase(s('2026-12-20', '08:00', '09:00'), at('2026-12-19T23:59:59'))).toBe('upcoming');
    expect(extraPhase(s('2026-12-18', null, null), at('2026-12-19T00:00:00'))).toBe('past');
  });

  it('без окончания: предстоит до конца дня, «Идет» не ставится; со следующего дня прошло', () => {
    expect(extraPhase(s('2026-12-19', '18:00:00', null), at('2026-12-19T20:00:00'))).toBe('upcoming');
    expect(extraPhase(s('2026-12-19', null, null), at('2026-12-19T23:59:59'))).toBe('upcoming');
    expect(extraPhase(s('2026-12-19', null, null), at('2026-12-20T00:00:00'))).toBe('past');
  });

  it('окончание без начала: предстоит до окончания, потом прошло', () => {
    expect(extraPhase(s('2026-12-19', null, '19:30'), at('2026-12-19T19:00:00'))).toBe('upcoming');
    expect(extraPhase(s('2026-12-19', null, '19:30'), at('2026-12-19T19:30:00'))).toBe('past');
  });

  it('две тренировки в один день делятся каждая по своему окончанию', () => {
    const morning = s('2026-12-19', '10:00', '11:00');
    const evening = s('2026-12-19', '18:00', '19:30');
    const now = at('2026-12-19T12:00:00');
    expect(extraPhase(morning, now)).toBe('past');
    expect(extraPhase(evening, now)).toBe('upcoming');
  });

  it('время «ЧЧ:ММ» и «ЧЧ:ММ:СС» сравниваются одинаково', () => {
    expect(extraPhase(s('2026-12-19', '18:00', '19:30'), at('2026-12-19T19:29:00'))).toBe('running');
    expect(extraPhase(s('2026-12-19', '18:00', '19:30'), at('2026-12-19T19:30:00'))).toBe('past');
  });
});

describe('#1303: часовой пояс телефона не влияет', () => {
  const original = env.TZ;
  afterEach(() => { env.TZ = original; });

  for (const tz of ['UTC', 'America/New_York', 'Asia/Tokyo', 'Pacific/Kiritimati', 'Pacific/Pago_Pago']) {
    it(`телефон в ${tz}: та же граница, что в Тбилиси`, () => {
      env.TZ = tz;
      // 19.12 23:30 по Тбилиси: в Нью-Йорке еще 19.12 14:30, в Киритимати уже 20.12
      expect(tbilisiNow(at('2026-12-19T23:30:00'))).toEqual({ day: '2026-12-19', time: '23:30:00' });
      // 19.12 01:00 по Тбилиси: в Нью-Йорке еще 18.12
      expect(tbilisiNow(at('2026-12-19T01:00:00'))).toEqual({ day: '2026-12-19', time: '01:00:00' });
      const t = s('2026-12-19', '18:00', '19:30');
      expect(extraPhase(t, at('2026-12-19T17:00:00'))).toBe('upcoming');
      expect(extraPhase(t, at('2026-12-19T18:30:00'))).toBe('running');
      expect(extraPhase(t, at('2026-12-19T19:30:00'))).toBe('past');
      expect(extraPhase(s('2026-12-19', null, null), at('2026-12-19T23:30:00'))).toBe('upcoming');
      expect(extraPhase(s('2026-12-19', null, null), at('2026-12-20T00:30:00'))).toBe('past');
    });
  }
});
