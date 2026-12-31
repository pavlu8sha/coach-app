import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { setLangForTests } from '../i18n';
// @ts-expect-error в проекте нет типов node; vitest читает файл напрямую (CSS через ?raw в тестах пустой)
import { readFileSync } from 'node:fs';
import ParentCalendar from './ParentCalendar';

const tokens: string = readFileSync('src/ui/tokens.css', 'utf8');

// At this instant Tbilisi is already on January 1, while UTC is on December 31.
// Fixtures must use the stated civil date, not the Node runner's local date.
const TBILISI_DAY = '2027-01-01';
const TBILISI_MONTH_END = '2027-01-31';
const fixtureCivilDate = new Date(2027, 0, 1);
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-31T21:30:00Z'));
});
afterEach(() => { vi.useRealTimers(); });

describe('календарь родителя', () => {
  beforeEach(() => {
    fake.reset();
    fake.db.player_guardians = [{
      user_id: 'u',
      player_id: 'p1',
      consent_revoked_at: null,
      players: { id: 'p1', full_name: 'Аня', groups: { name: 'U9' } },
    }];
  });

  it('загружает календарь выбранного ребенка и показывает событие на текущую дату', async () => {
    const eventDate = TBILISI_DAY;
    fake.rpc.parent_calendar = () => [{
      event_id: 'match:m1',
      event_date: eventDate,
      event_time: null,
      event_type: 'match',
      title: 'Матч с Динамо',
      location: null,
      event_status: 'upcoming',
      attendance_status: null,
    }];

    render(<ParentCalendar />);
    expect(await screen.findByText('Календарь ребенка')).toBeInTheDocument();
    expect(await screen.findByText('Матч с Динамо')).toBeInTheDocument();
    await waitFor(() => expect(fake.rpcCalls('parent_calendar')).toEqual([{
      p_player: 'p1',
      p_from: TBILISI_DAY,
      p_to: TBILISI_MONTH_END,
    }]));
  });

  it('скриншот 24.11: локация в одном написании, заголовки с заглавной только первой буквой', async () => {
    const eventDate = TBILISI_DAY;
    fake.rpc.parent_calendar = () => [{
      event_id: 'training:t1', event_date: eventDate, event_time: '17:00:00', event_type: 'training',
      title: 'Тренировка по расписанию', location: 'Красный парк', event_status: 'upcoming', attendance_status: null,
    }];
    render(<ParentCalendar />);
    expect(await screen.findByText('17:00 · Red Garden')).toBeInTheDocument();
    const month = fixtureCivilDate.toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' });
    expect(screen.getByRole('heading', { name: month.charAt(0).toUpperCase() + month.slice(1) })).toBeInTheDocument();
    const day = fixtureCivilDate.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
    expect(screen.getByRole('heading', { name: day })).toBeInTheDocument();
    expect(screen.queryByText(/ Г\./)).toBeNull();
  });

  it('ДС-05, ДС-07: измененное время и отмена дня видны родителю подписью, а не обычным «По расписанию»', async () => {
    fake.rpc.parent_calendar = (a: { p_from: string }) => [
      { event_id: 'schedule:s1:a', event_date: TBILISI_DAY, event_time: '18:30:00', event_type: 'training', title: 'Тренировка по расписанию, время изменено (обычно 17:00)', location: null, event_status: 'upcoming', attendance_status: null },
      { event_id: 'schedule:s1:b', event_date: TBILISI_DAY, event_time: '17:00:00', event_type: 'training', title: 'Тренировка отменена', location: null, event_status: 'cancelled', attendance_status: null },
    ].filter(() => !!a.p_from);
    render(<ParentCalendar />);
    expect(await screen.findByText('Тренировка по расписанию, время изменено (обычно 17:00)')).toBeInTheDocument();
    expect(screen.getByText('Время изменено')).toBeInTheDocument();
    expect(screen.getByText('Отменена')).toBeInTheDocument();
    expect(screen.queryByText('По расписанию')).toBeNull();
    expect(screen.getByText('18:30')).toBeInTheDocument();
  });

  it('изменено только место (в том числе у открытой сессии): подпись «Место изменено», не «Время изменено»', async () => {
    const key = TBILISI_DAY;
    fake.rpc.parent_calendar = (a: { p_from: string }) => [
      { event_id: 'session:x1', event_date: key, event_time: '17:00:00', event_type: 'training', title: 'Групповая тренировка, место изменено', location: 'Арена', event_status: 'upcoming', attendance_status: null },
    ].filter(() => !!a.p_from);
    render(<ParentCalendar />);
    expect(await screen.findByText('Групповая тренировка, место изменено')).toBeInTheDocument();
    expect(screen.getByText('Место изменено')).toBeInTheDocument();
    expect(screen.queryByText('Время изменено')).toBeNull();
  });

  it('показывает мероприятие и сбор выбранного ребенка, а при ошибке дополнений оставляет тренировки', async () => {
    const eventDate = TBILISI_DAY;
    const event = { event_id: 'club_event:e1', event_date: eventDate, event_time: '14:00:00', event_type: 'club_event',
      title: 'Праздник клуба', location: null, event_status: 'cancelled', attendance_status: null };
    fake.db.player_guardians.push({ user_id: 'u', player_id: 'p2', consent_revoked_at: null,
      players: { id: 'p2', full_name: 'Борис', groups: { name: 'U9' } } });
    fake.rpc.parent_calendar = () => [{ ...event, event_id: 'training:t1', event_type: 'training', title: 'Тренировка ребенка', event_status: 'upcoming' }];
    fake.rpc.parent_calendar_additions = ({ p_player }) => p_player === 'p1' ? [
      event, { ...event, event_id: `camp:c1:${eventDate}`, event_type: 'camp', title: 'Зимний сбор', event_time: null, event_status: 'upcoming' },
    ] : { data: null, error: { message: 'network' } };
    render(<ParentCalendar />);
    expect(await screen.findByText('Праздник клуба')).toBeInTheDocument();
    expect(screen.getByText('Отменено')).toBeInTheDocument();
    expect(screen.getByText('Зимний сбор')).toBeInTheDocument();
    expect(screen.getByText('Сбор')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'Ребенок' }), { target: { value: 'p2' } });
    expect(screen.queryByText('Праздник клуба')).toBeNull();
    expect(await screen.findByText('Не удалось загрузить мероприятия и сборы')).toBeInTheDocument();
    expect(await screen.findByText('Тренировка ребенка')).toBeInTheDocument();
  });

  it('различает историческую уважительную причину, отсутствие и отсутствие отметки', async () => {
    const row = (id: string, title: string, attendance_status: string | null) => ({
      event_id: 'training:' + id, event_date: TBILISI_DAY, event_time: null, event_type: 'training',
      title, location: null, event_status: 'past', attendance_status,
    });
    fake.rpc.parent_calendar = () => [
      row('excused', 'Историческая отметка', 'excused'),
      row('absent', 'Обычный пропуск', 'absent'),
      row('none', 'Без отметки', null),
    ];
    render(<ParentCalendar />);
    const historical = (await screen.findByText('Историческая отметка')).closest('article')!;
    const absent = screen.getByText('Обычный пропуск').closest('article')!;
    const unmarked = screen.getByText('Без отметки').closest('article')!;
    expect(within(historical).getByText('Уважительная причина')).toBeInTheDocument();
    expect(within(absent).getByText('Не был')).toBeInTheDocument();
    expect(within(unmarked).getByText('Прошло')).toBeInTheDocument();
  });

  it('не подменяет ошибку загрузки пустым календарем', async () => {
    fake.rpc.parent_calendar = () => ({ data: null, error: { message: 'permission denied' } });
    render(<ParentCalendar />);
    expect(await screen.findByText('События не загрузились')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Повторить' })).toBeInTheDocument();
  });

  it('дни месяца — обычные кнопки в группе, без недопустимых ролей таблицы', async () => {
    fake.rpc.parent_calendar = () => [];
    const { container } = render(<ParentCalendar />);
    await screen.findByText('Календарь ребенка');
    expect(container.querySelector('[role="grid"], [role="gridcell"], [role="columnheader"]')).toBeNull();
    const days = container.querySelectorAll('button[aria-pressed]');
    expect(days.length).toBeGreaterThanOrEqual(28);
    expect(screen.getByRole('group', { name: /^Дни / })).toBeInTheDocument();
  });
  it('подпись матча по настоящему виду', async () => {
    const eventDate = TBILISI_DAY;
    const ev = (id: string) => ({ event_id: `match:${id}`, event_date: eventDate, event_time: null, event_type: 'match', title: 'Матч', location: null, event_status: 'past', attendance_status: null });
    fake.rpc.parent_calendar = () => [ev('f1'), ev('c1'), ev('k1')];
    fake.rpc.match_tournaments = () => [
      { match_id: 'f1', tournament_id: null, tournament_name: null, tournament_kind: null, match_kind: 'friendly' },
      { match_id: 'c1', tournament_id: 't1', tournament_name: 'Tbilisi Challenge Cup', tournament_kind: 'championship', match_kind: null },
      { match_id: 'k1', tournament_id: 't2', tournament_name: 'Newton Cup', tournament_kind: 'cup', match_kind: null },
    ];
    render(<ParentCalendar />);
    expect(await screen.findByText('Товарищеский матч')).toBeInTheDocument();
    expect(await screen.findByText('Матч чемпионата')).toBeInTheDocument();
    expect(await screen.findByText('Матч кубка')).toBeInTheDocument();
    const calls = fake.rpcCalls('match_tournaments');
    expect(calls).toHaveLength(1);
    expect([...calls[0].p_match_ids].sort()).toEqual(['c1', 'f1', 'k1']);
    expect(screen.queryByText('Футбольный матч')).toBeNull();
  });

  // листаем назад, пока кнопка доступна, и возвращаем заголовок месяца, на котором остановились
  async function earliestMonth() {
    fake.rpc.parent_calendar = () => [];
    render(<ParentCalendar />);
    await screen.findByText('Календарь ребенка');
    expect(fake.rpcCalls('match_tournaments')).toHaveLength(0);
    await new Promise(r => setTimeout(r, 50)); // дать загрузиться первой отметке
    const prev = screen.getByRole('button', { name: 'Предыдущий месяц' });
    for (let i = 0; i < 24 && !(prev as HTMLButtonElement).disabled; i++) fireEvent.click(prev);
    return screen.getAllByRole('heading', { level: 2 })[0].textContent?.toLowerCase();
  }

  it('назад листается до месяца первой отметки ребенка', async () => {
    fake.rpc.parent_first_attendance = () => '2026-08-20';
    expect(await earliestMonth()).toContain('август');
  });

  it('без отметок календарь начинается с сентября', async () => {
    fake.rpc.parent_first_attendance = () => null;
    expect(await earliestMonth()).toContain('сентябрь');
  });
  it('у матча показывает время начала из самого матча (Тбилиси)', async () => {
    const eventDate = TBILISI_DAY;
    fake.db.matches = [{ id: 'm1', starts_at: `${eventDate}T14:30:00+04:00` }];
    fake.rpc.parent_calendar = () => [{
      event_id: 'match:m1', event_date: eventDate, event_time: null, event_type: 'match',
      title: 'Матч с Динамо', location: null, event_status: 'upcoming', attendance_status: null,
    }];
    render(<ParentCalendar />);
    expect(await screen.findByText('14:30')).toBeInTheDocument();
  });

  describe('маркеры событий: контраст и доступность (#734)', () => {
    const key = TBILISI_DAY;
    const ev = (id: string, type: 'match' | 'training') => ({ event_id: `${type}:${id}`, event_date: key, event_time: null, event_type: type, title: `Событие ${id}`, location: null, event_status: 'upcoming', attendance_status: null });
    const dateLabel = fixtureCivilDate.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
    const dayName = () => new RegExp(`^${dateLabel.replace(/\./g, '\\.')}`);
    const day = async () => {
      render(<ParentCalendar />);
      return await screen.findByRole('button', { name: dayName() });
    };
    const suffix = (name: string) => name.replace(dayName(), '');

    it('имя дня сообщает типы: матч и тренировка', async () => {
      fake.rpc.parent_calendar = () => [ev('t1', 'training'), ev('m1', 'match')];
      expect(suffix((await day()).getAttribute('aria-label')!)).toBe(', 1 матч, 1 тренировка');
    });

    it.each([
      [[1, 0], ', 1 матч'],
      [[2, 0], ', 2 матча'],
      [[5, 0], ', 5 матчей'],
      [[0, 1], ', 1 тренировка'],
      [[0, 3], ', 3 тренировки'],
      [[0, 11], ', 11 тренировок'],
      [[21, 22], ', 21 матч, 22 тренировки'],
    ] as [number[], string][])('склонение %j: «%s»', async ([m, t], expected) => {
      fake.rpc.parent_calendar = () => [...Array.from({ length: m }, (_, i) => ev(`m${i}`, 'match')), ...Array.from({ length: t }, (_, i) => ev(`t${i}`, 'training'))];
      expect(suffix((await day()).getAttribute('aria-label')!)).toBe(expected);
    });

    it('день без событий: только дата, без «событий:»', async () => {
      fake.rpc.parent_calendar = () => [];
      const name = (await day()).getAttribute('aria-label')!;
      expect(suffix(name)).toBe('');
      expect(name).not.toMatch(/событий:/);
    });

    it('один маркер на тип, форма разная, цвета из токенов, в ячейке скрыты от AT', async () => {
      fake.rpc.parent_calendar = () => [ev('m1', 'match'), ev('m2', 'match'), ev('m3', 'match'), ev('m4', 'match'), ev('t1', 'training')];
      const cell = await day();
      const marks = cell.querySelectorAll<HTMLElement>('[data-marker]');
      expect([...marks].map(m => m.dataset.marker)).toEqual(['match', 'training']); // 4 матча и тренировка: оба типа видны
      const [match, training] = [...marks];
      expect(match.style.background).toBe('var(--ks-primary)');
      expect(training.style.background).toBe('var(--ks-success)');
      expect(match.style.transform).toContain('rotate(45deg)'); // ромб
      expect(training.style.borderRadius).toBe('50%'); // круг
      expect(cell.querySelector('[data-marker]')!.closest('[aria-hidden="true"]')).not.toBeNull();
      expect(cell.innerHTML).not.toMatch(/#2d6cdf|#23845a/i);
    });

    it('легенда: те же маркеры и подписи, без эмодзи', async () => {
      fake.rpc.parent_calendar = () => [];
      await day();
      const legend = screen.getByText('Матчи').parentElement!;
      expect(legend.textContent).toBe('МатчиТренировкиМероприятияСборы');
      expect(legend.querySelector('[data-marker="club_event"]')).not.toBeNull();
      expect(legend.querySelector('[data-marker="camp"]')).not.toBeNull();
      expect(legend.querySelector('[data-marker="match"]')).not.toBeNull();
      expect(legend.querySelector('[data-marker="training"]')).not.toBeNull();
      expect(document.body.textContent).not.toMatch(/🔵|🟢/);
    });

    it('контраст маркеров ≥ 3:1 на выбранном и невыбранном дне в обеих темах (по tokens.css)', () => {
      const lum = (hex: string) => {
        const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
        return 0.2126 * r + 0.7152 * g + 0.0722 * b;
      };
      const ratio = (a: string, b: string) => {
        const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
        return (hi + 0.05) / (lo + 0.05);
      };
      const light = tokens.slice(tokens.indexOf(':root {'), tokens.indexOf('@media'));
      const dark = tokens.slice(tokens.indexOf(":root[data-theme='dark']"));
      const val = (block: string, name: string) => block.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`))![1];
      for (const [theme, block] of [['светлая', light], ['темная', dark]] as const) {
        for (const marker of ['--ks-primary', '--ks-success']) {
          for (const bg of ['--ks-primary-subtle', '--ks-surface']) {
            expect(ratio(val(block, marker), val(block, bg)), `${theme} ${marker} на ${bg}`).toBeGreaterThanOrEqual(3);
          }
        }
      }
    });
  });
});

it('после обрыва связи повторяет загрузку, листает месяц и возвращает выбранный день Тбилиси (#1263)', async () => {
  fake.rpc.my_children = () => [{ player_id: 'p', full_name: 'Анна' }];
  let offline = true;
  fake.rpc.parent_calendar = () => {
    if (offline) return Promise.reject(new Error('offline'));
    return [];
  };
  render(<ParentCalendar />);
  await screen.findByText('События не загрузились');
  offline = false;
  fireEvent.click(screen.getByText('Повторить'));
  await screen.findByText('На этот день событий нет');
  const today = document.querySelector('[aria-current="date"]')!;
  expect(today).toHaveAttribute('aria-pressed', 'true');
  fireEvent.click(screen.getByLabelText('Следующий месяц'));
  expect(document.querySelector('[aria-current="date"]')).toBeNull();
  fireEvent.click(screen.getByText('Сегодня'));
  expect(document.querySelector('[aria-current="date"]')).toHaveAttribute('aria-label', today.getAttribute('aria-label'));
  expect(document.querySelector('[aria-current="date"]')).toHaveAttribute('aria-pressed', 'true');
});

it('Сегодня пересчитывает месяц и день после полуночи Тбилиси, не полагаясь на локальный часовой пояс', async () => {
  vi.setSystemTime(new Date('2026-12-31T19:59:59Z'));
  fake.rpc.my_children = () => [{ player_id: 'p', full_name: 'Анна' }];
  fake.rpc.parent_calendar = () => [];
  render(<ParentCalendar />);
  await screen.findByText('На этот день событий нет');
  const december = screen.getByRole('button', { name: /^31 декабря 2026/ });
  expect(december).toHaveAttribute('aria-current', 'date');
  expect(december).toHaveAttribute('aria-pressed', 'true');
  expect(fake.rpcCalls('parent_calendar').at(-1)).toEqual({ p_player: 'p', p_from: '2026-12-01', p_to: '2026-12-31' });

  vi.setSystemTime(new Date('2026-12-31T20:00:01Z'));
  fireEvent.click(screen.getByRole('button', { name: 'Сегодня' }));
  const january = await screen.findByRole('button', { name: /^1 января 2027/ });
  expect(january).toHaveAttribute('aria-current', 'date');
  expect(january).toHaveAttribute('aria-pressed', 'true');
  await waitFor(() => expect(fake.rpcCalls('parent_calendar').at(-1)).toEqual({
    p_player: 'p', p_from: TBILISI_DAY, p_to: TBILISI_MONTH_END,
  }));
});

// docs/acceptance/calendar-titles-i18n-2026-12-25.md
it('НТ5: по-английски названия тренировок переведены, статус «Время изменено» сохраняется', async () => {
  fake.reset();
  fake.db.player_guardians = [{ user_id: 'u', player_id: 'p1', consent_revoked_at: null, players: { id: 'p1', full_name: 'Anna', groups: { name: 'U9' } } }];
  const row = (id: string, title: string) => ({ event_id: id, event_date: TBILISI_DAY, event_time: '18:30:00', event_type: 'training', title, location: null, event_status: 'upcoming', attendance_status: null });
  fake.rpc.parent_calendar = () => [row('schedule:a', 'Тренировка по расписанию'), row('schedule:b', 'Тренировка по расписанию, время изменено (обычно 17:00)')];
  setLangForTests('en');
  try {
    render(<ParentCalendar />);
    expect(await screen.findByText('Scheduled training')).toBeInTheDocument();
    expect(screen.getByText('As scheduled')).toBeInTheDocument();
    expect(screen.getByText('Scheduled training, time changed (usually 17:00)')).toBeInTheDocument();
    expect(screen.getByText('Time changed')).toBeInTheDocument();
  } finally { setLangForTests(null); }
});
