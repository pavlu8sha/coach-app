// Вкладка «Посещаемость» служебной карточки игрока (#924): условия Т2.1–Т2.11 из docs/PLAYER_CARD_ADMIN_925_924_ACCEPTANCE.md.
// @ts-expect-error node:fs в тестах без типов node
import { readFileSync } from 'node:fs';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { setLangForTests } from '../i18n';
import { tbilisiToday } from '../lib/campAttention';
import PlayerAttendanceTab, { ATTENDANCE_FLOOR } from './PlayerAttendanceTab';

const tr = (day: string, status: string, extra: Record<string, unknown> = {}) => ({ day, starts_at: '15:00:00', kind: 'group', title: 'Групповая тренировка', group_name: 'U10-A', status, ...extra });
const today = tbilisiToday();
const monthStart = `${today.slice(0, 7)}-01`;
const shift = (iso: string, d: number) => { const x = new Date(iso + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10); };
const prevMonthStart = (() => { const d = new Date(monthStart + 'T12:00:00Z'); d.setUTCMonth(d.getUTCMonth() - 1); return d.toISOString().slice(0, 10); })();
const prevMonthEnd = shift(monthStart, -1);
const calls = () => fake.rpcCalls('player_training_history') as { p: string; p_from: string; p_to: string }[];

describe('вкладка «Посещаемость» (#924)', () => {
  it('Т2.2/Т2.3/Т2.5: текущий месяц по умолчанию; запрос по этому игроку; статусы словами', async () => {
    fake.rpc.player_training_history = () => [tr(today, 'present'), tr(today, 'absent', { kind: 'individual', title: 'Индивидуальное', group_name: null }), tr(today, 'excused'), tr(today, 'unmarked', { starts_at: null })];
    render(<PlayerAttendanceTab playerId="p1" />);
    const list = within(await screen.findByRole('list', { name: 'Тренировки' }));
    expect(list.getByText('Уважительная причина')).toBeInTheDocument();
    expect(calls()).toEqual([{ p: 'p1', p_from: monthStart, p_to: today }]);
    for (const t of ['Был', 'Не был', 'Нет отметки']) expect(list.getByText(t)).toBeInTheDocument();
    expect(list.getByText('Индивидуальное')).toBeInTheDocument();
  });

  it('Т2.6: сводка считает четыре категории отдельно, «Нет отметки» не пропуск', async () => {
    fake.rpc.player_training_history = () => [tr(today, 'present'), tr(today, 'present'), tr(today, 'absent'), tr(today, 'excused'), tr(today, 'unmarked'), tr(today, 'unmarked'), tr(today, 'unmarked')];
    render(<PlayerAttendanceTab playerId="p1" />);
    const sum = await screen.findByLabelText('Сводка периода');
    expect(within(sum).getByText('Был').nextSibling).toHaveTextContent('2');
    expect(within(sum).getByText('Не был').nextSibling).toHaveTextContent('1');
    expect(within(sum).getByText('Уважительная причина').nextSibling).toHaveTextContent('1');
    expect(within(sum).getByText('Нет отметки').nextSibling).toHaveTextContent('3');
  });

  it('сводка не занимает строку нулевой исторической категорией, отсутствие отметки отдельно', async () => {
    fake.rpc.player_training_history = () => [tr(today, 'absent'), tr(today, 'unmarked')];
    render(<PlayerAttendanceTab playerId="p1" />);
    const sum = within(await screen.findByLabelText('Сводка периода'));
    expect(sum.queryByText('Уважительная причина')).toBeNull();
    expect(sum.getByText('Не был').nextSibling).toHaveTextContent('1');
    expect(sum.getByText('Нет отметки').nextSibling).toHaveTextContent('1');
  });

  it('Т2.3: «Прошлый месяц» просит ровно прошлый месяц', async () => {
    fake.rpc.player_training_history = () => [];
    render(<PlayerAttendanceTab playerId="p1" />);
    await screen.findByText('Отмеченных тренировок за этот период нет');
    fireEvent.click(screen.getByRole('button', { name: 'Прошлый месяц' }));
    await waitFor(() => expect(calls()).toHaveLength(2));
    expect(calls()[1]).toEqual({ p: 'p1', p_from: prevMonthStart, p_to: prevMonthEnd });
  });

  it('Т2.3: «Другой месяц» берет выбранный месяц целиком и не длиннее 400 дней', async () => {
    fake.rpc.player_training_history = () => [];
    fake.rpc.player_training_history_start = () => '2025-03-15';
    render(<PlayerAttendanceTab playerId="p1" />);
    await screen.findByText('Отмеченных тренировок за этот период нет');
    fireEvent.click(screen.getByRole('button', { name: 'Другой месяц' }));
    const year = await screen.findByLabelText('Год');
    expect(within(year).queryByRole('option', { name: '2019' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Год'), { target: { value: '2025' } });
    expect(within(screen.getByLabelText('Месяц')).queryByRole('option', { name: 'февраль' })).toBeNull();
    fireEvent.change(screen.getByLabelText('Месяц'), { target: { value: '3' } });
    expect(screen.queryByRole('button', { name: 'Показать' })).toBeNull();
    expect(calls().some(c => c.p_from.startsWith('2019'))).toBe(false);
    await waitFor(() => expect(calls().at(-1)).toEqual({ p: 'p1', p_from: '2025-03-01', p_to: '2025-03-31' }));
    for (const c of calls()) expect((Date.parse(c.p_to) - Date.parse(c.p_from)) / 86400000).toBeLessThanOrEqual(400);
  });

  it('выбор месяца не предполагает дату при ошибке или пустой истории, пресеты доступны', async () => {
    fake.rpc.player_training_history = () => [];
    fake.rpc.player_training_history_start = () => ({ data: null, error: { message: 'offline' } });
    render(<PlayerAttendanceTab playerId="p1" />);
    await screen.findByText('Отмеченных тренировок за этот период нет');
    fireEvent.click(screen.getByRole('button', { name: 'Другой месяц' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось определить первый месяц истории.');
    expect(screen.queryByLabelText('Год')).toBeNull();
    expect(calls()).toHaveLength(1);
    fake.rpc.player_training_history_start = () => null;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    await screen.findByText('Отмеченных тренировок за этот период нет');
    expect(screen.queryByLabelText('Год')).toBeNull();
    expect(calls()).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Прошлый месяц' }));
    await waitFor(() => expect(calls()[1]?.p_from).toBe(prevMonthStart));
  });

  it('Т2.4: «Вся история» идет порциями по 400 дней назад до нижней границы, без лимита 360 дней', async () => {
    fake.rpc.player_training_history_start = () => ATTENDANCE_FLOOR;
    fake.rpc.player_training_history = () => [tr(today, 'present')];
    render(<PlayerAttendanceTab playerId="p1" />);
    await screen.findByText('Отмеченных тренировок за этот период нет', {}, { timeout: 50 }).catch(() => null);
    fireEvent.click(screen.getByRole('button', { name: 'Вся история' }));
    await waitFor(() => expect(calls().at(-1)?.p_to).toBe(today));
    expect(calls().at(-1)?.p_from).toBe(shift(today, -399));
    const history = within(await screen.findByRole('region', { name: 'История тренировок' }));
    expect(history.getByRole('list', { name: 'Тренировки' })).toBeInTheDocument();
    fireEvent.click(history.getByRole('button', { name: 'Показать еще' }));
    await waitFor(() => expect(calls().at(-1)?.p_to).toBe(shift(today, -400)));
    expect(calls().at(-1)?.p_from).toBe(shift(today, -799));
    for (const c of calls()) expect((Date.parse(c.p_to) - Date.parse(c.p_from)) / 86400000).toBeLessThanOrEqual(400);
    expect(screen.getByText(/за загруженный период/i)).toBeInTheDocument();
  });

  it('Т2.4: у нижней границы кнопка «Показать еще» пропадает, начало порции не раньше границы', async () => {
    fake.rpc.player_training_history_start = () => ATTENDANCE_FLOOR;
    fake.rpc.player_training_history = () => [];
    render(<PlayerAttendanceTab playerId="p1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Вся история' }));
    for (let i = 0; i < 12; i++) {
      const more = await screen.findByRole('button', { name: /Показать еще|Загружаю/ }).catch(() => null);
      if (!more || (more as HTMLButtonElement).disabled) { await new Promise(r => setTimeout(r, 20)); if (!screen.queryByRole('button', { name: 'Показать еще' })) break; continue; }
      fireEvent.click(more);
      await new Promise(r => setTimeout(r, 20));
    }
    expect(screen.queryByRole('button', { name: 'Показать еще' })).toBeNull();
    for (const c of calls()) expect(c.p_from >= ATTENDANCE_FLOOR).toBe(true);
  });

  it('ищет дальше при пустом окне/другом статусе, не теряет записи и при ошибке повторяет тот же поиск', async () => {
    fake.rpc.player_training_history_start = () => ATTENDANCE_FLOOR;
    let fail = true;
    fake.rpc.player_training_history = ({ p_to }: { p_to: string }) => {
      if (p_to === shift(today, -400)) return [];
      if (p_to === shift(today, -800)) return [tr(p_to, 'present', { title: 'Старая явка' })];
      if (p_to === shift(today, -1200)) return fail
        ? { data: null, error: { message: 'offline' } }
        : [tr(p_to, 'absent', { title: 'Старый пропуск' })];
      return [tr(today, 'absent', { title: 'Свежий пропуск' })];
    };
    render(<PlayerAttendanceTab playerId="p1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Вся история' }));
    fireEvent.click(await screen.findByRole('button', { name: /Не был/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Показать еще' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить посещаемость');
    expect(screen.getByText('Свежий пропуск')).toBeInTheDocument();
    expect(calls().slice(-3).map(({ p_to }) => p_to)).toEqual([400, 800, 1200].map(n => shift(today, -n)));
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Старый пропуск')).toBeInTheDocument();
    expect(screen.queryByText('Старая явка')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Все тренировки/ }));
    expect(screen.getAllByText('Старая явка')).toHaveLength(1);
  });

  it('ограничивает пустой поиск тремя диапазонами и сообщает, что проверило даты', async () => {
    fake.rpc.player_training_history_start = () => ATTENDANCE_FLOOR;
    fake.rpc.player_training_history = ({ p_to }: { p_to: string }) =>
      p_to === today ? [tr(today, 'absent')] : [];
    render(<PlayerAttendanceTab playerId="p1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Вся история' }));
    const button = await screen.findByRole('button', { name: 'Показать еще' });
    const before = calls().length;
    fireEvent.click(button);
    expect(await screen.findByText(/За проверенный период/)).toBeInTheDocument();
    expect(calls()).toHaveLength(before + 3);
    fireEvent.click(screen.getByRole('button', { name: 'Показать еще' }));
    await waitFor(() => expect(calls().at(-1)?.p_to).toBe(shift(today, -2400)));
    expect(calls()[before + 3]?.p_to).toBe(shift(today, -1600));
  });

  it('выбирает год/месяц сразу, ограничивает обе границы и отбрасывает поздние ответы', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-20T12:00:00Z'));
    try {
      fake.rpc.player_training_history_start = () => '2024-09-16';
      let release: (() => void) | undefined;
      let fail = true;
      fake.rpc.player_training_history = ({ p_from }: { p_from: string }) => {
        if (p_from === '2024-09-01') return new Promise(r => { release = () => r([tr(p_from, 'present', { title: 'Старый ответ' })]); });
        if (p_from === '2024-11-01' && fail) return Promise.reject(new Error('offline'));
        return [tr(p_from, 'present', { title: p_from })];
      };
      render(<PlayerAttendanceTab playerId="p1" />);
      fireEvent.click(await screen.findByRole('button', { name: 'Другой месяц' }));
      await screen.findByText('2026-04-01');
      fireEvent.change(screen.getByLabelText('Год'), { target: { value: '2024' } });
      expect(screen.getByLabelText('Месяц')).toHaveValue('9');
      expect(screen.queryByText('2026-04-01')).toBeNull();
      await waitFor(() => expect(release).toBeDefined());
      fireEvent.change(screen.getByLabelText('Месяц'), { target: { value: '11' } });
      await screen.findByRole('alert');
      fail = false;
      fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
      await screen.findByText('2024-11-01');
      expect(calls().slice(-2).map(c => c.p_from)).toEqual(['2024-11-01', '2024-11-01']);
      await act(async () => release!());
      expect(screen.queryByText('Старый ответ')).toBeNull();
      fireEvent.change(screen.getByLabelText('Год'), { target: { value: '2026' } });
      expect(screen.getByLabelText('Месяц')).toHaveValue('6');
      await screen.findByText('2026-06-01');
      expect(calls().at(-1)?.p_to).toBe('2026-06-20');
      fireEvent.click(screen.getByRole('button', { name: 'Прошлый месяц' }));
      await screen.findByText('2026-05-01');
    } finally { vi.useRealTimers(); }
  });

  it('не предлагает листать за первую известную запись или при пустой истории', async () => {
    fake.rpc.player_training_history_start = () => shift(today, -20);
    fake.rpc.player_training_history = () => [tr(today, 'present')];
    const { rerender } = render(<PlayerAttendanceTab playerId="p1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Вся история' }));
    await screen.findByText('Вся история загружена');
    expect(screen.queryByRole('button', { name: 'Показать еще' })).toBeNull();
    fake.rpc.player_training_history_start = () => null;
    fake.rpc.player_training_history = () => [];
    rerender(<PlayerAttendanceTab playerId="p2" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Вся история' }));
    await screen.findByText('Отмеченных тренировок за этот период нет');
    expect(screen.queryByRole('button', { name: 'Показать еще' })).toBeNull();
  });

  it('последняя порция начинается с первой записи; двойное нажатие не дублирует и сообщает результат', async () => {
    const first = shift(today, -401);
    fake.rpc.player_training_history_start = () => first;
    let release: (() => void) | undefined;
    fake.rpc.player_training_history = ({ p_to }: { p_to: string }) => p_to === today ? [tr(today, 'present')] :
      new Promise(r => { release = () => r([tr(first, 'absent', { title: 'Первое занятие' })]); });
    render(<PlayerAttendanceTab playerId="p1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Вся история' }));
    const more = await screen.findByRole('button', { name: 'Показать еще' });
    fireEvent.click(more); fireEvent.click(more);
    expect(more).toHaveTextContent('Загружаю');
    await waitFor(() => expect(release).toBeDefined());
    await act(async () => release!());
    expect(screen.getAllByText('Первое занятие')).toHaveLength(1);
    expect(screen.getByRole('status')).toHaveTextContent('Добавлено записей: 1 Вся история загружена');
    expect(calls().filter(c => c.p_to === shift(today, -400))).toEqual([{ p: 'p1', p_from: first, p_to: shift(today, -400) }]);
    expect(screen.queryByRole('button', { name: 'Показать еще' })).toBeNull();
  });

  it('Т2.7: пустой период без нулей; ошибка с кнопкой «Повторить»', async () => {
    let fail = true;
    fake.rpc.player_training_history = () => (fail ? { data: null, error: { message: 'boom' } } : []);
    render(<PlayerAttendanceTab playerId="p1" />);
    expect(await screen.findByRole('button', { name: 'Повторить' })).toBeInTheDocument();
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Отмеченных тренировок за этот период нет')).toBeInTheDocument();
    expect(screen.queryByLabelText('Сводка периода')).toBeNull();
  });

  it('Т2.8: смена игрока сбрасывает ленту и период, поздний ответ прежнего игрока отбрасывается', async () => {
    let release: (v: unknown) => void = () => {};
    fake.rpc.player_training_history = (a: { p: string }) => (a.p === 'p1' ? new Promise(r => { release = r; }) : [tr(today, 'absent', { title: 'Тренировка Б' })]);
    const { rerender } = render(<PlayerAttendanceTab playerId="p1" />);
    rerender(<PlayerAttendanceTab playerId="p2" />);
    expect(await screen.findByText('Тренировка Б')).toBeInTheDocument();
    release([tr(today, 'present', { title: 'Чужая тренировка А' })]);
    await new Promise(r => setTimeout(r, 30));
    expect(screen.queryByText('Чужая тренировка А')).toBeNull();
    expect(screen.getByText('Тренировка Б')).toBeInTheDocument();
  });

  it('Т2.9: пояснение над лентой про «Нет отметки»', async () => {
    fake.rpc.player_training_history = () => [];
    render(<PlayerAttendanceTab playerId="p1" />);
    expect(await screen.findByText(/«Нет отметки» значит, что тренер не отметил/)).toBeInTheDocument();
  });

  it('Т2.2: под React StrictMode данные приходят, вкладка не зависает в загрузке', async () => {
    fake.rpc.player_training_history = () => [tr(today, 'present', { title: 'Под StrictMode' })];
    render(<StrictMode><PlayerAttendanceTab playerId="p1" /></StrictMode>);
    expect(await screen.findByText('Под StrictMode')).toBeInTheDocument();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('Т2.11: пока идет загрузка, вместо вкладки не пустота, а заглушка', () => {
    fake.rpc.player_training_history = () => new Promise(() => {});
    const { container } = render(<PlayerAttendanceTab playerId="p1" />);
    expect(container.firstChild).not.toBeNull();
    expect(screen.getByRole('status')).toBeInTheDocument();
  });
});

// Условия: docs/acceptance/cash-desk-fixes-2026-12-15.md (П9): скриншот Павла 14.12 — три кнопки в ряд и «Вся история» одна внизу
describe('переключатель периода (14.12)', () => {
  it('П9: четыре периода — две строки по две на телефоне (quad), а не три и одна (many)', async () => {
    fake.rpc.player_training_history = () => [];
    render(<PlayerAttendanceTab playerId="p1" />);
    const tabs = await screen.findByRole('group', { name: 'Период' });
    expect(tabs.className).toContain('quad');
    expect(tabs.className).not.toContain('many');
  });
});

it('историческая причина отдельна от пропуска и отсутствия отметки', async () => {
  fake.rpc.player_training_history = () => [tr(today, 'excused', { title: 'Старая причина' }), tr(today, 'absent', { title: 'Пропуск' }), tr(today, 'unmarked', { title: 'Не заполнили' })];
  render(<PlayerAttendanceTab playerId="p1" />);
  const history = await screen.findByRole('button', { name: /Уважительная причина/ });
  fireEvent.click(history);
  expect(screen.getByText('Старая причина')).toBeInTheDocument();
  expect(screen.queryByText('Пропуск')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Нет отметки/ }));
  expect(screen.getByText('Не заполнили')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: /Все тренировки/ }));
  expect(screen.getByText('Пропуск')).toBeInTheDocument();
  expect(calls()).toHaveLength(1);
});

it('повторное нажатие на выбранную категорию сводки оставляет ее выбранной, выбор не переходит на «Все тренировки»', async () => {
  fake.rpc.player_training_history = () => [tr(today, 'present', { title: 'Пришел' }), tr(today, 'absent', { title: 'Пропуск' })];
  render(<PlayerAttendanceTab playerId="p1" />);
  const present = await screen.findByRole('button', { name: /^Был/ });
  const all = screen.getByRole('button', { name: /Все тренировки/ });
  fireEvent.click(present);
  fireEvent.click(present);
  expect(present).toHaveAttribute('aria-pressed', 'true');
  expect(all).toHaveAttribute('aria-pressed', 'false');
  expect(screen.queryByText('Пропуск')).not.toBeInTheDocument();
  fireEvent.click(all);
  fireEvent.click(all);
  expect(all).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText('Пропуск')).toBeInTheDocument();
});

it('обводка при наведении на строку сводки только на устройствах с мышью: на iPhone она не залипает на прошлой строке', () => {
  const css: string = readFileSync('src/styles.css', 'utf8');
  const hover = css.indexOf('.attendance-filter:enabled:hover');
  expect(hover).toBeGreaterThan(-1);
  const before = css.slice(0, hover);
  const media = before.lastIndexOf('@media (hover: hover)');
  expect(media).toBeGreaterThan(-1);
  expect(before.slice(media).split('{').length - before.slice(media).split('}').length).toBe(1);
});

it('НТ5: по-английски названия в истории тренировок переведены', async () => {
  fake.rpc.player_training_history = () => [tr(today, 'present')];
  setLangForTests('en');
  try {
    render(<PlayerAttendanceTab playerId="p1" />);
    expect(await screen.findByText('Group session')).toBeInTheDocument();
  } finally { setLangForTests(null); }
});
