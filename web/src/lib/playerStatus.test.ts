import { describe, expect, it } from 'vitest';
import { pausedMonthTest } from './playerStatus';

describe('pausedMonthTest: месяцы целиком на паузе не оплачиваются', () => {
  it('пауза с 30.09 без возвращения: октябрь и дальше без оплаты, сентябрь платный', () => {
    const t = pausedMonthTest([{ status: 'paused', on_date: '2026-09-30' }]);
    expect(t('2026-09-01')).toBe(false);
    expect(t('2026-10-01')).toBe(true);
    expect(t('2026-12-01')).toBe(true);
  });
  it('вернулся 01.11: октябрь без оплаты, ноябрь платный', () => {
    const t = pausedMonthTest([{ status: 'paused', on_date: '2026-09-30' }, { status: 'active', on_date: '2026-11-01' }]);
    expect(t('2026-10-01')).toBe(true);
    expect(t('2026-11-01')).toBe(false);
  });
  it('вернулся посреди ноября: ноябрь платный', () => {
    const t = pausedMonthTest([{ status: 'paused', on_date: '2026-09-30' }, { status: 'active', on_date: '2026-11-15' }]);
    expect(t('2026-10-01')).toBe(true);
    expect(t('2026-11-01')).toBe(false);
  });
  it('пауза началась посреди месяца: этот месяц платный', () => {
    const t = pausedMonthTest([{ status: 'paused', on_date: '2026-10-15' }]);
    expect(t('2026-10-01')).toBe(false);
    expect(t('2026-11-01')).toBe(true);
  });
  it('без журнала паузы нет', () => {
    expect(pausedMonthTest([])('2026-10-01')).toBe(false);
  });
});

import { afterLeftMonthTest } from './playerStatus';
describe('afterLeftMonthTest: после месяца ухода платить не нужно', () => {
  it('ушёл 30.09 по ends_on: октябрь без оплаты, сентябрь платный', () => {
    const t = afterLeftMonthTest('inactive', [], '2026-09-30');
    expect(t('2026-09-01')).toBe(false);
    expect(t('2026-10-01')).toBe(true);
  });
  it('журнал важнее ends_on', () => {
    const t = afterLeftMonthTest('inactive', [{ status: 'inactive', on_date: '2026-10-20' }], '2026-07-31');
    expect(t('2026-10-01')).toBe(false);
    expect(t('2026-11-01')).toBe(true);
  });
  it('не ушёл или даты нет: всегда платный', () => {
    expect(afterLeftMonthTest('active', [], '2026-07-31')('2026-10-01')).toBe(false);
    expect(afterLeftMonthTest('paused', [], '2026-07-31')('2026-10-01')).toBe(false);
    expect(afterLeftMonthTest('inactive', [], null)('2026-10-01')).toBe(false);
  });
});

import { wasActiveOn } from './playerStatus';
describe('wasActiveOn: кто занимался в день тренировки', () => {
  const back = [{ status: 'inactive', on_date: '2026-09-30' }, { status: 'active', on_date: '2026-11-06' }];
  it('вернулся 06.11: за 04.11 не занимался, с 06.11 занимается', () => {
    expect(wasActiveOn('active', back, '2026-11-04')).toBe(false);
    expect(wasActiveOn('active', back, '2026-09-29')).toBe(true);
    expect(wasActiveOn('active', back, '2026-11-06')).toBe(true);
  });
  it('в журнале только возврат: до него не занимался', () => {
    expect(wasActiveOn('active', [{ status: 'active', on_date: '2026-11-06' }], '2026-11-04')).toBe(false);
  });
  it('журнал начинается с ухода/паузы: до него занимался', () => {
    expect(wasActiveOn('paused', [{ status: 'paused', on_date: '2026-09-30' }], '2026-09-01')).toBe(true);
    expect(wasActiveOn('paused', [{ status: 'paused', on_date: '2026-09-30' }], '2026-10-05')).toBe(false);
  });
  it('без журнала: по текущему статусу', () => {
    expect(wasActiveOn('active', [], '2026-11-04')).toBe(true);
    expect(wasActiveOn('inactive', [], '2026-11-04')).toBe(false);
  });
});

describe('playerAddedDay / onRosterOn (0248: новый игрок не считается до даты добавления)', () => {
  it('день по Тбилиси; импорт (external_id) без ограничения', async () => {
    const { playerAddedDay } = await import('./playerStatus');
    expect(playerAddedDay('2026-11-29T21:30:00Z', null)).toBe('2026-11-30'); // 01:30 по Тбилиси
    expect(playerAddedDay('2026-11-29T10:00:00Z', null)).toBe('2026-11-29');
    expect(playerAddedDay('2026-11-29T10:00:00Z', 'KS-0001')).toBeNull();
    expect(playerAddedDay('2026-10-26T12:00:00Z', 'GUEST-RAK-DORIAN')).toBeNull(); // гость без даты вступления: ограничения нет (0254)
    expect(playerAddedDay('2026-10-26T12:00:00Z', 'GUEST-RAK-DORIAN', '2026-12-03')).toBe('2026-12-03'); // с датой вступления — от неё
    expect(playerAddedDay('2026-10-26T12:00:00Z', null, '2026-12-03')).toBe('2026-12-03');
    expect(playerAddedDay(null, null)).toBeNull();
  });
  it('не в списке отметок раньше даты добавления, в день добавления и позже — по журналу', async () => {
    const { onRosterOn } = await import('./playerStatus');
    const created = '2026-11-29T10:00:00Z';
    expect(onRosterOn('active', [], '2026-11-28', created, null)).toBe(false);
    expect(onRosterOn('active', [], '2026-11-29', created, null)).toBe(true);
    expect(onRosterOn('active', [], '2026-12-02', created, null)).toBe(true);
    expect(onRosterOn('paused', [{ status: 'paused', on_date: '2026-11-30' }], '2026-12-02', created, null)).toBe(false);
    expect(onRosterOn('active', [], '2026-10-01', created, 'KS-0001')).toBe(true); // импорт: ограничения нет
    expect(onRosterOn('active', [], '2026-10-01')).toBe(true);
  });
});

describe('playerAddedDay с датой вступления (0251, #895)', () => {
  it('joined_on имеет приоритет над created_at; у игроков с external_id ограничение только при заданной дате (0254)', async () => {
    const { playerAddedDay, onRosterOn } = await import('./playerStatus');
    expect(playerAddedDay('2026-11-29T10:00:00Z', null, '2026-11-01')).toBe('2026-11-01');
    expect(playerAddedDay('2026-11-29T10:00:00Z', null, '2026-12-10')).toBe('2026-12-10');
    expect(playerAddedDay('2026-11-29T10:00:00Z', null, null)).toBe('2026-11-29');
    expect(playerAddedDay('2026-11-29T10:00:00Z', 'KS-0001', null)).toBeNull();
    expect(playerAddedDay('2026-11-29T10:00:00Z', 'KS-0001', '2026-12-10')).toBe('2026-12-10');
    expect(onRosterOn('active', [], '2026-10-31', '2026-11-29T10:00:00Z', null, '2026-11-01')).toBe(false);
    expect(onRosterOn('active', [], '2026-11-01', '2026-11-29T10:00:00Z', null, '2026-11-01')).toBe(true);
    expect(onRosterOn('active', [], '2026-12-09', '2026-11-29T10:00:00Z', null, '2026-12-10')).toBe(false);
  });
});
