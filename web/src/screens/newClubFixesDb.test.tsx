import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { settingDef } from '../lib/clubSettings';
import { setCurrency } from '../lib/currency';
import { coachError } from '../lib/coach';
import { fake } from '../test/fakeSupabase';
import FamilyUpcoming from './FamilyUpcoming';
import ParentCalendar from './ParentCalendar';

// Условия: docs/NEW_CLUB_FIXES_ACCEPTANCE.md, НК10 и НК11. 12.01.2027, 19:30 по Тбилиси.
const DAY = '2027-01-12';
const event = (title: string, time: string | null, extra = {}) => ({
  event_id: `session:${title}`, title, event_date: DAY, event_type: 'training', event_time: time, location: null, event_status: 'upcoming', attendance_status: null, ...extra,
});
const status = (title: string) => screen.getByText(title).closest('article')!.querySelector('.family-calendar-status')!.textContent;

describe('НК10: сегодняшняя тренировка, которая уже началась', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(`${DAY}T15:30:00Z`));
    fake.reset();
    fake.db.player_guardians = [{ user_id: 'u', player_id: 'p1', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня', groups: { name: 'U9' } } }];
    fake.rpc.parent_calendar = () => [
      event('Прошедшая', '18:00:00'), event('Отмеченная', '17:00:00', { attendance_status: 'present' }), event('Будущая', '20:00:00'), event('Без времени', null),
      event('Отмененная', '16:00:00', { event_status: 'cancelled' }), event('Завтра', '18:00:00', { event_date: '2027-01-13' }),
    ];
    fake.rpc.parent_calendar_additions = () => [];
  });
  afterEach(() => { vi.useRealTimers(); });

  it('календарь: началась, отметка тренера видна, остальное как раньше', async () => {
    render(<ParentCalendar />);
    await screen.findByText('Прошедшая');
    expect(status('Прошедшая')).toBe('Уже началась');
    expect(status('Отмеченная')).toBe('Был');
    expect(status('Будущая')).toBe('Предстоит');
    expect(status('Без времени')).toBe('Предстоит');
    expect(status('Отмененная')).toBe('Отменена');
  });

  it('«Ближайшие события»: начавшейся нет, будущая и без времени остались', async () => {
    render(<FamilyUpcoming kids={[{ id: 'p1', name: 'Аня' }]} />);
    await screen.findByText(/Будущая/);
    expect(screen.queryByText(/Прошедшая|Отмеченная/)).toBeNull();
    expect(screen.getByText(/Без времени/)).toBeInTheDocument();
    expect(screen.getByText(/Завтра/)).toBeInTheDocument();
  });
});

describe('НК11: цена визита в другой валюте', () => {
  afterEach(() => setCurrency('GEL'));

  it('стандартные 15, 20 и 25 только в лари', () => {
    const defs = () => ['visit.fee', 'own_visit.fee', 'matches.guestFee'].map(k => settingDef(k)!.def);
    expect(defs()).toEqual(['15', '20', '25']);
    setCurrency('PLN');
    expect(defs()).toEqual(['', '', '']);
    expect(settingDef('visit.fee')!.emptyLabel).toBe('не задана');
    expect(settingDef('matches.guestFee')!.hint).not.toContain('25');
  });

  it('отказ базы понятен тренеру', () => {
    expect(coachError('visit price not set')).toContain('не задана цена разового визита');
  });
});
