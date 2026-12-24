import { describe, expect, it, vi } from 'vitest';
import { fake, supabase } from '../test/fakeSupabase';
import { loadScheduleDetails, type GroupView } from './scheduleDetails';

const group = (id: string, name = id): GroupView => ({ id, name, kids: [], slots: [], upcoming: [], results: [] });
const slot = (id: string, group_id: string, weekday = 2, starts_at = '17:00') =>
  ({ id, group_id, weekday, starts_at, ends_at: null, location: null, kind: 'Групповая', coaches: null });
const match = (id: string, team: string, played_on: string, played = false) =>
  ({ id, team, played_on, opponent: id, goals_for: played ? 1 : null, goals_against: played ? 0 : null });

describe('пакетная загрузка расписания (#1516)', () => {
  it('слоты распределяются по группам с прежним порядком, матчи имеют отдельный лимит 40 для каждого набора команд', async () => {
    const list = [group('a', 'U10-A'), group('b', 'U10-B'), group('c', 'U11'), group('d', 'U11'), group('e', '')];
    fake.db.weekly_schedule = [slot('s2', 'a', 2, '19:00'), slot('s1', 'a'), slot('s3', 'b'), slot('s4', 'c'), slot('s5', 'e'), slot('s6', 'other')];
    fake.db.matches = [
      ...Array.from({ length: 45 }, (_, i) => match('a-' + i, 'U10-A', '2026-12-31', true)),
      match('shared', 'U10', '2026-12-30'),
      match('b', 'U10-B', '2026-12-29'),
      match('c', 'U11', '2026-12-28'),
      match('other', 'U12', '2026-12-27'),
    ];
    const from = vi.spyOn(supabase, 'from');
    await loadScheduleDetails(list, () => true, () => '2026-12-24');
    expect(from.mock.calls.filter(c => c[0] === 'weekly_schedule')).toHaveLength(1);
    expect(from.mock.calls.filter(c => c[0] === 'matches')).toHaveLength(3); // U11 read once, unnamed group has no match query
    expect(list.map(g => g.slots.map(s => s.id))).toEqual([['s1', 's2'], ['s3'], ['s4'], [], ['s5']]);
    expect(list[0].upcoming).toEqual([]); // preserve the per-query limit; don't introduce a different selection
    expect(list[0].results.map(m => m.id)).toEqual(['a-0', 'a-1', 'a-2']);
    expect(list[1].upcoming.map(m => m.id)).toEqual(['b', 'shared']);
    expect(list[2].upcoming.map(m => m.id)).toEqual(['c']);
    expect(list[3].upcoming.map(m => m.id)).toEqual(['c']);
    expect(list[4].upcoming).toEqual([]);
  });

  it('пакеты групп и страницы ограничены; при более 500 слотах не теряется ни одна строка', async () => {
    const list = Array.from({ length: 21 }, (_, i) => group('g-' + i, ''));
    fake.db.weekly_schedule = Array.from({ length: 501 }, (_, i) => slot('s-' + String(i).padStart(3, '0'), 'g-0'))
      .concat(slot('later', 'g-20'));
    const from = vi.spyOn(supabase, 'from');
    await loadScheduleDetails(list, () => true, () => '2026-12-24');
    expect(from.mock.calls.filter(c => c[0] === 'weekly_schedule')).toHaveLength(3);
    expect(list[0].slots).toHaveLength(501);
    expect(list[20].slots.map(s => s.id)).toEqual(['later']);
    expect(new Set(list[0].slots.map(s => s.id)).size).toBe(501);
  });

  it('неполная страница не становится завершенным расписанием', async () => {
    const list = [group('g')];
    fake.db.weekly_schedule = [slot('s1', 'g')];
    const original = supabase.from.bind(supabase);
    vi.spyOn(supabase, 'from').mockImplementation((table: unknown) => {
      const q = original(String(table));
      if (table === 'weekly_schedule') q.then = (resolve: (r: unknown) => void) => Promise.resolve({ data: [], count: 1, error: null }).then(resolve);
      return q;
    });
    await expect(loadScheduleDetails(list, () => true, () => '2026-12-24')).rejects.toThrow('Schedule read incomplete');
  });
});
