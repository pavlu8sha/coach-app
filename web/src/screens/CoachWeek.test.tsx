import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import App from '../App';
import { dirtyGuard } from '../nav';
import { fake } from '../test/fakeSupabase';
import { mockShellAuth } from '../test/shellAuth';

// Условия: docs/acceptance/coach-week-911.md, Н1–Н8. Данные вымышленные.
const lesson = (over: object) => ({ type: 'training', day: '2026-03-11', time: '17:00', end: '18:30', original: '17:00', name: 'U10-A', kind: 'Групповая', location: 'Зал', coaches: 'Гио',
  mine: true, cancelled: false, to_day: null, to_time: null, from_day: null, unscheduled: false, ...over });
const week = (over: object = {}) => ({ club_id: 'club-a', time_zone: 'Asia/Tbilisi', day: '2026-03-11', from: '2026-03-11', to: '2026-03-15', linked: true, items: [], ...over });
const nextWeek = (over: object = {}) => week({ from: '2026-03-16', to: '2026-03-22', ...over });
const open = async () => { render(<App />); fireEvent.click(await screen.findByRole('tab', { name: 'Неделя' })); await screen.findByRole('heading', { name: 'Неделя', level: 1 }); };
const day = (name: string) => screen.findByRole('region', { name });
const returnToApp = () => act(async () => { document.dispatchEvent(new Event('visibilitychange')); });

let auth: ReturnType<typeof mockShellAuth>;
beforeEach(() => {
  fake.user = { id: 'coach-a' };
  fake.db.users = [{ id: 'coach-a', club_id: 'club-a', is_admin: false, chosen_role: 'coach' }];
  fake.db.groups = [{ id: 'a-group', name: 'U10-A' }];
  fake.db.coach_groups = [{ user_id: 'coach-a', groups: fake.db.groups[0] }];
  fake.rpc.coach_today_club = () => ({ ...week(), week_start: '2026-03-09', week_end: '2026-03-15', assigned: true });
  auth = mockShellAuth();
});
afterEach(() => { auth.restore(); vi.useRealTimers(); });

it('Н1: «Отметки» первыми, «Неделя» третья; несохраненные отметки спрашивают', async () => {
  render(<App />);
  await screen.findByLabelText('Дата');
  const tabs = within(screen.getByRole('tablist', { name: 'Раздел отметок' })).getAllByRole('tab');
  expect(tabs.map(t => t.textContent)).toEqual(['Отметки', 'Сегодня', 'Неделя']);
  expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
  const token = Symbol('правка');
  act(() => dirtyGuard.set(token, true));
  try {
    fireEvent.click(tabs[2]);
    expect(await screen.findByRole('dialog')).toBeVisible();
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
  } finally { act(() => dirtyGuard.set(token, false)); }
});

it('Н2–Н5: дни недели, изменения, матчи; «Весь клуб» помечает свое', async () => {
  fake.rpc.coach_week = () => week({ items: [
    lesson({ time: '19:15', end: '20:00' }),
    lesson({ day: '2026-03-12', cancelled: true }),
    lesson({ day: '2026-03-13', to_day: '2026-03-14', to_time: '16:00' }),
    lesson({ day: '2026-03-14', time: '16:00', original: '16:00', end: null, from_day: '2026-03-13' }),
    lesson({ day: '2026-03-14', time: '18:00', original: '18:00', end: '19:00', name: 'U12', mine: false }),
    { type: 'match', day: '2026-03-15', time: '11:00', name: 'U10', opponent: 'Соперник', location: null, mine: true },
  ] });
  await open();
  const wed = await day('Среда');
  expect(wed).toHaveTextContent('Сегодня · 11.03');
  expect(wed).toHaveTextContent('17:00 → 19:15–20:00 · U10\u2060-\u2060A');
  expect(await day('Четверг')).toHaveTextContent('Отменено');
  expect(await day('Пятница')).toHaveTextContent('Перенесено на 14.03.2026 в 16:00');
  const sat = await day('Суббота');
  expect(sat).toHaveTextContent('Перенос вместо 13.03.2026');
  expect(sat).not.toHaveTextContent('U12');
  expect(await day('Воскресенье')).toHaveTextContent('11:00 · U10 — Соперник');
  expect(screen.queryByRole('region', { name: 'Вторник' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Весь клуб' }));
  expect(sat).toHaveTextContent('18:00–19:00 · U12');
  expect(within(sat).getAllByText('Мое')).toHaveLength(1);
});

it('Н2, Н8: следующая неделя запрашивается отдельно, поздний ответ прежней не показывается', async () => {
  let late!: (v: unknown) => void;
  fake.rpc.coach_week = ({ p_next }) => p_next ? nextWeek({ items: [lesson({ day: '2026-03-17', name: 'Новая' })] }) : new Promise(r => { late = r; });
  await open();
  await waitFor(() => expect(late).toBeTypeOf('function'));
  fireEvent.click(screen.getByRole('button', { name: 'Следующая' }));
  expect(await day('Вторник')).toHaveTextContent('Новая');
  await act(async () => { late(week({ items: [lesson({ name: 'Старая' })] })); });
  expect(screen.queryByText(/Старая/)).toBeNull();
  expect(await day('Вторник')).toHaveTextContent('Новая');
  expect(fake.rpcCalls('coach_week')).toContainEqual({ p_club: 'club-a', p_next: true });
});

it('Н7: пустой день, непривязанная карточка, ошибка с повтором', async () => {
  fake.rpc.coach_week = () => ({ error: { message: 'сырой текст базы' } });
  await open();
  const alert = await screen.findByRole('alert');
  expect(alert).toHaveTextContent('Не удалось загрузить этот раздел');
  expect(alert).not.toHaveTextContent('сырой');
  fake.rpc.coach_week = () => week({ linked: false });
  fireEvent.click(within(alert).getByRole('button', { name: 'Повторить' }));
  expect(await day('Среда')).toHaveTextContent('Занятий нет');
  expect(screen.getByText(/не связан с карточкой тренера/)).toBeVisible();
});

it('Н7: функции еще нет в базе — пояснение, «Отметки» работают', async () => {
  await open();
  expect(await screen.findByText('Расписание недели пока недоступно')).toBeVisible();
  fireEvent.click(screen.getByRole('tab', { name: 'Отметки' }));
  expect(await screen.findByLabelText('Дата')).toBeVisible();
});

it('Н8: возврат обновляет тихо; сбой обновления не убирает показанное', async () => {
  fake.rpc.coach_week = () => week({ items: [lesson({})] });
  await open();
  expect(await day('Среда')).toHaveTextContent('U10\u2060-\u2060A');
  let answer!: (v: unknown) => void;
  fake.rpc.coach_week = () => new Promise(r => { answer = r; });
  await returnToApp();
  await waitFor(() => expect(answer).toBeTypeOf('function'));
  expect(screen.queryByText('Загрузка…')).toBeNull();
  expect(await day('Среда')).toHaveTextContent('U10\u2060-\u2060A');
  await act(async () => { answer(week({ items: [lesson({ name: 'U11' })] })); });
  await waitFor(() => expect(screen.getByRole('region', { name: 'Среда' })).toHaveTextContent('U11'));
  fake.rpc.coach_week = () => ({ error: { message: 'сбой' } });
  const calls = fake.rpcCalls('coach_week').length;
  await returnToApp();
  await waitFor(() => expect(fake.rpcCalls('coach_week').length).toBeGreaterThan(calls));
  expect(screen.queryByRole('alert')).toBeNull();
  expect(await day('Среда')).toHaveTextContent('U11');
});

it('Н6: база ответила «клуб сменился» — приложение открывается с новым клубом', async () => {
  let club = 'club-a';
  fake.rpc.coach_week = ({ p_club }) => p_club === club ? week({ club_id: club }) : { error: { code: 'KS432', message: 'club changed' } };
  await open();
  await day('Среда');
  club = 'club-b';
  fake.db.users = [{ ...fake.db.users[0], club_id: club }];
  await returnToApp();
  await waitFor(() => expect(screen.queryByRole('region', { name: 'Среда' })).toBeNull());
  expect(await screen.findByLabelText('Дата')).toBeVisible();
});

it('Н6: ответ чужого клуба или вне недели не показывается', async () => {
  fake.rpc.coach_week = () => week({ items: [lesson({ day: '2026-03-20' })] });
  await open();
  expect(await screen.findByRole('alert')).toBeVisible();
});
