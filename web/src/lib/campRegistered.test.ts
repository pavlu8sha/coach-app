import { describe, expect, it } from 'vitest';
import { firstRegistered, registeredLabel, registeredMs, sortByRegistered } from './campRegistered';

describe('дата записи на сборы (#989)', () => {
  it('Д1: время из журнала по Тбилиси, иначе дата, иначе ничего', () => {
    expect(registeredLabel('2026-12-05T10:30:00Z', '2026-12-04')).toBe('запись 05.12.2026 14:30');
    expect(registeredLabel(undefined, '2026-12-04')).toBe('запись 04.12.2026');
    expect(registeredLabel(undefined, null)).toBeNull();
    expect(registeredLabel('мусор', null)).toBeNull();
    expect(registeredLabel(undefined, '')).toBeNull();
  });

  it('Д3: берется самое раннее событие создания по каждому участнику', () => {
    const m = firstRegistered([
      { participant_id: 'a', at: '2026-12-06T09:00:00Z' },
      { participant_id: 'a', at: '2026-12-05T09:00:00Z' },
      { participant_id: 'b', at: 'bad' },
    ]);
    expect(m.get('a')).toBe('2026-12-05T09:00:00Z');
    expect(m.has('b')).toBe(false);
  });

  it('Д4: сначала новые / старые, без даты в конце по имени', () => {
    const rows = [
      { n: 'Борис', at: undefined, d: null },
      { n: 'Анна', at: undefined, d: null },
      { n: 'Вера', at: '2026-12-05T10:00:00Z', d: '2026-12-05' },
      { n: 'Глеб', at: undefined, d: '2026-12-06' },
      { n: 'Дина', at: '2026-12-01T10:00:00Z', d: '2026-12-01' },
    ];
    const ms = (r: typeof rows[number]) => registeredMs(r.at, r.d);
    const nm = (r: typeof rows[number]) => r.n;
    expect(sortByRegistered(rows, 'new', ms, nm).map(nm)).toEqual(['Глеб', 'Вера', 'Дина', 'Анна', 'Борис']);
    expect(sortByRegistered(rows, 'old', ms, nm).map(nm)).toEqual(['Дина', 'Вера', 'Глеб', 'Анна', 'Борис']);
  });
});
