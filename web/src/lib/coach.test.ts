import { describe, expect, it } from 'vitest';
import { addDays, coachError, fmtDate, groupHasSubscription, groupPlaysMatches, hm, isoDow, matchGroupOf, plural, playerTeam, rosterGroups, teamPlaysMatches } from './coach';

describe('coachError', () => {
  it('переводит ошибки функций базы в понятный текст', () => {
    expect(coachError('goals exceed team score')).toBe('Голов у игроков больше, чем забила команда.');
    expect(coachError('only one best player')).toBe('Лучший игрок может быть только один.');
    expect(coachError('match has fees')).toBe('У матча есть взносы: удалить его нельзя.');
    expect(coachError('points must be between 1 and 5')).toBe('Баллы: от 1 до 5.');
  });
  it('сообщает, что функция не установлена в базе', () => {
    expect(coachError('Could not find the function public.save_match')).toContain('еще не установлена');
    expect(coachError('schema cache is stale')).toContain('еще не установлена');
  });
  it('неизвестную ошибку не показывает как есть, даже на русском', () => {
    expect(coachError('что-то новое')).toBe('Не удалось выполнить действие. Попробуйте еще раз.');
    expect(coachError('Ошибка запроса: отношение "players" не существует (SQLSTATE 42P01)')).toBe('Не удалось выполнить действие. Попробуйте еще раз.');
  });
});

describe('даты и числа', () => {
  it('день недели как в расписании: 1 — понедельник, 7 — воскресенье', () => {
    expect(isoDow('2026-10-19')).toBe(1);
    expect(isoDow('2026-10-25')).toBe(7);
  });
  it('сдвигает дату и форматирует', () => {
    expect(addDays('2026-10-31', 1)).toBe('2026-11-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(fmtDate('2026-10-05')).toBe('05.10.2026');
    expect(hm('18:00:00')).toBe('18:00');
    expect(hm(null)).toBe('');
  });
  it('склоняет «балл»', () => {
    expect([1, 2, 5, 11, 21, 22].map(plural)).toEqual(['балл', 'балла', 'баллов', 'баллов', 'балл', 'балла']);
  });
});

describe('playerTeam: команда для игрового номера (0279)', () => {
  it('U-группы как раньше', () => {
    expect(playerTeam('U10-A')).toBe('U10');
    expect(playerTeam('U7-B')).toBe('U7');
    expect(playerTeam('U13-A')).toBe('U13-A');
    expect(playerTeam('U13-B')).toBe('U13-B/C');
    expect(playerTeam('U13-C')).toBe('U13-B/C');
    expect(playerTeam('U9')).toBe('U9');
  });
  it('группы вне команд: командой становится сама группа в верхнем регистре', () => {
    expect(playerTeam('Isani')).toBe('ISANI');
    expect(playerTeam('Ortachala U9')).toBe('ORTACHALA U9');
    expect(playerTeam(' weekends ')).toBe('WEEKENDS');
  });
  it('индивидуальные, вратарские и пустое название: без команды', () => {
    expect(playerTeam('Индивидуальные / вратарские')).toBeNull();
    expect(playerTeam('индивидуальные')).toBeNull();
    expect(playerTeam('Вратарские')).toBeNull();
    expect(playerTeam('')).toBeNull();
    expect(playerTeam(null)).toBeNull();
    expect(playerTeam(undefined)).toBeNull();
  });
});

describe('groupHasSubscription: признак абонемента у группы (#1008, этап 2)', () => {
  it('признак не задан (null или колонку не прочитали): правило по названию, как раньше', () => {
    expect(groupHasSubscription({ name: 'U9-A', has_subscription: null })).toBe(true);
    expect(groupHasSubscription({ name: 'Индивидуальные / вратарские', has_subscription: null })).toBe(false);
    expect(groupHasSubscription({ name: 'U9-A' })).toBe(true);
    expect(groupHasSubscription({ name: ' индивидуальные' })).toBe(false);
  });
  it('признак сильнее названия в обе стороны', () => {
    expect(groupHasSubscription({ name: 'U9-A', has_subscription: false })).toBe(false);
    expect(groupHasSubscription({ name: 'Индивидуальные / вратарские', has_subscription: true })).toBe(true);
  });
  it('переименование группы с заданным признаком не меняет результат', () => {
    for (const name of ['U9-A', 'Индивидуальные / вратарские', 'индивидуальные новые', '']) {
      expect(groupHasSubscription({ name, has_subscription: true })).toBe(true);
      expect(groupHasSubscription({ name, has_subscription: false })).toBe(false);
    }
  });
  it('без группы: абонемент есть, как раньше у hasSubscription без названия', () => {
    expect(groupHasSubscription(null)).toBe(true);
    expect(groupHasSubscription(undefined)).toBe(true);
  });
});

describe('groupPlaysMatches и teamPlaysMatches: признак участия в матчах (#1008, этап 3)', () => {
  it('признак не задан: правило по названию, как раньше', () => {
    expect(groupPlaysMatches({ name: 'U9-A', plays_matches: null })).toBe(true);
    expect(groupPlaysMatches({ name: 'Isani', plays_matches: null })).toBe(false);
    expect(groupPlaysMatches({ name: 'U9-A' })).toBe(true);
    expect(groupPlaysMatches({ name: 'weekends' })).toBe(false);
  });
  it('признак сильнее названия в обе стороны, переименование ничего не меняет', () => {
    for (const name of ['U9-A', 'Isani', 'weekends', 'Индивидуальные / Вратарские']) {
      expect(groupPlaysMatches({ name, plays_matches: true })).toBe(true);
      expect(groupPlaysMatches({ name, plays_matches: false })).toBe(false);
    }
  });
  it('команда без буквы играет, если играет хоть одна ее группа; с буквой решает сама группа', () => {
    const groups = [{ name: 'U10-A', plays_matches: true }, { name: 'U10-B', plays_matches: false }, { name: 'U7-A', plays_matches: false }];
    expect(teamPlaysMatches('U10', groups)).toBe(true);
    expect(teamPlaysMatches('U10-A', groups)).toBe(true);
    expect(teamPlaysMatches('U10-B', groups)).toBe(false);
    expect(teamPlaysMatches('U7', groups)).toBe(false);
  });
  // #1656: у клуба есть и группа «U10», и «U10-A» с «U10-B». Признаки групп, состав U10, играет ли U10, от какой группы открыт сохраненный матч U10
  it.each<[boolean | null, boolean | null, boolean | null, string[], boolean, string]>([
    [false, true, null, ['U10-A', 'U10-B'], true, 'U10-A'],
    [false, false, true, ['U10-B'], true, 'U10-B'],
    [true, false, false, ['U10'], true, 'U10'],
    [true, true, false, ['U10', 'U10-A'], true, 'U10'],
    [null, null, null, ['U10', 'U10-A', 'U10-B'], true, 'U10'],
    [null, false, false, ['U10'], true, 'U10'],
    [false, false, false, [], false, 'U10'],
  ])('U10=%s, U10-A=%s, U10-B=%s: список команд, состав и результат выбирают одни и те же группы', (u10, a, b, roster, plays, opened) => {
    const all = [{ name: 'U10-A', plays_matches: a }, { name: 'U10', plays_matches: u10 }, { name: 'U10-B', plays_matches: b }, { name: 'U9', plays_matches: true }];
    expect(rosterGroups('U10', all).map(g => g.name).sort()).toEqual(roster);
    expect(teamPlaysMatches('U10', all)).toBe(plays);
    expect(matchGroupOf('U10', all)?.name).toBe(opened);
    // матч конкретной группы решает только ее признак
    expect(teamPlaysMatches('U10-A', all)).toBe(a !== false);
    expect(rosterGroups('U10-A', all).map(g => g.name)).toEqual(a === false ? [] : ['U10-A']);
    expect(matchGroupOf('U10-A', all)?.name).toBe('U10-A');
  });
  it('обычные U10-A и U10-B без группы «U10»; команда без группы не получает чужую', () => {
    const usual = [{ name: 'U10-A', plays_matches: false }, { name: 'U10-B', plays_matches: true }];
    expect(matchGroupOf('U10', usual)?.name).toBe('U10-B');
    expect(matchGroupOf('U12', usual)).toBeUndefined();
    expect(rosterGroups('U10/U11', usual)).toEqual([]);
  });
  it('команда без группы (турнир, объединенный состав): прежнее правило по названию', () => {
    expect(teamPlaysMatches('U10/U11', [{ name: 'U10', plays_matches: false }])).toBe(true);
    expect(teamPlaysMatches('Isani', [])).toBe(false);
  });
});
