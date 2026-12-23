import { act, render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import CoachToday from './CoachToday';

const groups = [{ id: 'a', name: 'U10' }];
const row = { gid: 'a', mine: true, day: '2026-03-03', name: 'U10', time: '15:00', original: '14:00', location: 'Park', missing: 1, total: 3 };
const data = (items: unknown[]) => ({ day: row.day, assigned: true, items });
// Test fixture delegates to the existing per-block data producers, not
// production legacy RPC fallback. The weekly endpoint is the only caller.
beforeEach(() => { fake.rpc.coach_today_week_matches = args =>
  args.p_scope === 'club' ? fake.rpc.coach_today_club_match?.({}) ?? data([])
    : fake.rpc.coach_today?.({ p_block: 'match' }) ?? data([]); });
it('preserves the club filter through the journal without giving other groups actions', async () => {
  fake.rpc.coach_today_club_match = () => data([]);
  fake.rpc.coach_today = ({ p_block }) => data(p_block === 'day' ? [row, { ...row, name: 'U11', mine: false, gid: null }] : []);
  render(<CoachToday groups={groups} />);
  await screen.findByText(/U10/);
  expect(screen.queryByText(/U11/)).toBeNull();
  fireEvent.click(screen.getByText('Весь клуб'));
  expect(screen.getByText(/U11/).closest('button')).toBeNull();
  await screen.findByText('До конца недели матчей нет');
  fireEvent.click(screen.getByText(/U10/));
  await screen.findByText('Назад');
  fireEvent.click(screen.getByText('Назад'));
  await screen.findByText(/U11/);
  expect(fake.rpcCalls('coach_today')).toHaveLength(4);
  await waitFor(() => expect(fake.rpcCalls('coach_today_week_matches').filter(a => a.p_scope === 'club')).toHaveLength(2));
});
it('retries only the failed block without hiding the match or inventing attendance', async () => {
  let fail = true;
  fake.rpc.coach_today = ({ p_block }) => p_block === 'pending' && fail ? { error: { message: 'offline' } }
    : data(p_block === 'match' ? [{ id: 'm', team: 'U10', opponent: 'Test FC', day: row.day, time: '19:00' }] : []);
  render(<CoachToday groups={groups} />);
  await screen.findByText(/Test FC/);
  expect(screen.queryByText('Нет незакрытых занятий')).toBeNull();
  fail = false;
  fireEvent.click(screen.getByText('Повторить'));
  await screen.findByText('Нет незакрытых занятий');
  expect(fake.rpcCalls('coach_today')).toHaveLength(3);
});
it('shows loading before any results', () => {
  fake.hang = true;
  render(<CoachToday groups={groups} />);
  expect(screen.getAllByText('Загрузка…')).toHaveLength(3);
});
it('returns to the dashboard if the published match was withdrawn', async () => {
  fake.rpc.coach_today = ({ p_block }) => data(p_block === 'match' ? [{ id: 'm', team: 'U10', opponent: 'Test FC', day: row.day, time: '19:00' }] : []);
  render(<CoachToday groups={groups} />);
  fireEvent.click(await screen.findByText(/Test FC/));
  await screen.findByText('Матч больше недоступен');
  fireEvent.click(screen.getByText('Назад'));
  await screen.findByText(/Test FC/);
});

const match = { id: 'm', team: 'U10', opponent: 'Test FC', day: row.day, time: '19:00' };

it('opens the exact journal day and group, retains the filter, and restores keyboard focus on return', async () => {
  fake.rpc.coach_today = ({ p_block }) => data(p_block === 'day' ? [row, {...row, name: 'U11', mine:false, gid:null}] : []);
  render(<CoachToday groups={groups} journalGroups={[...groups, {id:'b', name:'U11'}]} />);
  await screen.findByText(/U10/);
  fireEvent.click(screen.getByRole('button', { name: 'Весь клуб' }));
  const origin = screen.getByRole('button', { name: /U10/ });
  origin.focus();
  fireEvent.click(origin);
  expect(await screen.findByLabelText('Дата')).toHaveValue(row.day);
  expect(screen.getByText('U10')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Назад'}));
  expect(await screen.findByText(/U11/)).toBeInTheDocument();
  await waitFor(() => expect(screen.getByRole('button',{name:/U10/})).toHaveFocus());
});

it('uses club date when the device date is still yesterday', async () => {
  vi.useFakeTimers({toFake:['Date']});
  vi.setSystemTime(new Date('2026-04-30T21:35:00Z'));
  try {
    fake.rpc.coach_today = () => ({day:'2026-05-01',assigned:true,items:[]});
    render(<CoachToday groups={groups} />);
    fireEvent.click(await screen.findByRole('button',{name:'Все отметки'}));
    expect(await screen.findByLabelText('Дата')).toHaveValue('2026-05-01');
  } finally { vi.useRealTimers(); }
});

it('opens a published match outside pagination without loading the event list and returns focus to its row', async () => {
  fake.rpc.coach_today = ({p_block}) => data(p_block==='match' ? [match] : []);
  fake.db.matches = [{id:'m',team:'U10',opponent:'Test FC',lifecycle_status:'published',played_on:'2099-03-04',starts_at:'2099-03-04T16:00:00Z'}];
  render(<CoachToday groups={groups} />);
  const origin=await screen.findByRole('button',{name:/Test FC/});
  origin.focus();
  fireEvent.click(origin);
  await screen.findByRole('heading',{name:/Test FC/});
  expect(fake.rpcCalls('event_list')).toHaveLength(0);
  expect(screen.getByRole('tab',{name:'Состав и ответы'})).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Назад'}));
  await waitFor(() => expect(screen.getByRole('button',{name:/Test FC/})).toHaveFocus());
});

it('does not load or show a broadly readable match after the personal slot has been withdrawn', async () => {
  let visible=true;
  fake.rpc.coach_today=({p_block}) => data(p_block==='match'&&visible ? [match] : []);
  fake.db.matches = [{id:'m',team:'U10',opponent:'Test FC',lifecycle_status:'published',played_on:'2099-03-04'}];
  render(<CoachToday groups={groups} />);
  const origin=await screen.findByRole('button',{name:/Test FC/});
  visible=false;
  fireEvent.click(origin);
  await screen.findByText('Матч больше недоступен');
  expect(screen.queryByText(/Test FC/)).toBeNull();
  expect(fake.rpcCalls('match_tournaments')).toHaveLength(0);
});

it('does not show a match reassigned to a different team between personal list and exact detail', async () => {
  fake.rpc.coach_today=({p_block}) => data(p_block==='match' ? [match] : []);
  fake.db.matches = [{id:'m',team:'U11',opponent:'Other team',lifecycle_status:'published',played_on:'2099-03-04'}];
  render(<CoachToday groups={groups} />);
  fireEvent.click(await screen.findByRole('button',{name:/Test FC/}));
  await screen.findByText('Матч больше недоступен');
  expect(screen.queryByText(/Other team/)).toBeNull();
  expect(fake.rpcCalls('match_tournaments')).toHaveLength(0);
});

it('discards a late club response, never shows a stale actionable match, and retries only the club summary', async () => {
  let release!: (v: ReturnType<typeof data>) => void;
  const late = new Promise<ReturnType<typeof data>>(r => { release = r; });
  const club = { ...match, id: undefined, team: 'U11', opponent: 'Club first' };
  fake.rpc.coach_today = ({ p_block }) => data(p_block === 'match' ? [match] : []);
  fake.rpc.coach_today_club_match = () => late;
  render(<CoachToday groups={groups} />);
  await screen.findByRole('button', { name: /Test FC/ });
  fireEvent.click(screen.getByRole('button', { name: 'Весь клуб' }));
  expect(screen.queryByText(/Test FC/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Мои' }));
  await screen.findByRole('button', { name: /Test FC/ });
  await act(async () => release(data([club])));
  expect(screen.queryByText(/Club first/)).toBeNull();
  fake.rpc.coach_today_club_match = () => ({ error: { code: 'PGRST202', message: 'not found' } });
  fireEvent.click(screen.getByRole('button', { name: 'Весь клуб' }));
  await screen.findByText('Список матчей недели пока недоступен');
  expect(screen.queryByText(/Test FC/)).toBeNull();
  expect(screen.queryByText('До конца недели матчей нет')).toBeNull();
  fake.rpc.coach_today_club_match = () => data([club]);
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  expect((await screen.findByText('U11 — Club first')).closest('button')).toBeNull();
  expect(fake.rpcCalls('coach_today').filter(a => a.p_block === 'day')).toHaveLength(1);
  expect(fake.rpcCalls('coach_today').filter(a => a.p_block === 'pending')).toHaveLength(1);
});

it('has a truthful weekly empty state in both modes', async () => {
  fake.rpc.coach_today = () => data([]);
  fake.rpc.coach_today_club_match = () => data([]);
  render(<CoachToday groups={groups} />);
  await screen.findByText('До конца недели матчей нет');
  fireEvent.click(screen.getByRole('button', { name: 'Весь клуб' }));
  await screen.findByText('До конца недели матчей нет');
  expect(screen.getAllByText('До конца недели матчей нет')).toHaveLength(1);
});

it('preserves club mode and keyboard focus when the club match is also the actionable personal match', async () => {
  fake.rpc.coach_today = ({p_block}) => data(p_block === 'match' ? [match] : []);
  fake.rpc.coach_today_club_match = () => data([match]);
  fake.db.matches = [{...match, lifecycle_status:'published', played_on:'2099-03-04', starts_at:'2099-03-04T16:00:00Z'}];
  render(<CoachToday groups={groups} />);
  await screen.findByRole('button',{name:/Test FC/});
  fireEvent.click(screen.getByRole('button', { name: 'Весь клуб' }));
  fireEvent.click(await screen.findByRole('button',{name:/Test FC/}));
  await screen.findByRole('heading',{name:/Test FC/});
  expect(fake.rpcCalls('coach_today_week_matches').filter(a => a.p_scope === 'mine')).toHaveLength(3);
  fireEvent.click(screen.getByRole('button',{name:'Назад'}));
  expect(screen.getByRole('button', { name: 'Весь клуб' })).toHaveAttribute('aria-pressed', 'true');
  await waitFor(() => expect(screen.getByRole('button',{name:/Test FC/})).toHaveFocus());
});

it('#1399: «Мои / Весь клуб» — группа кнопок-фильтров, а не вкладки без панели', async () => {
  fake.rpc.coach_today = () => data([]);
  fake.rpc.coach_today_club_match = () => data([]);
  render(<CoachToday groups={groups} />);
  const group = await screen.findByRole('group', { name: 'Тренировки и матчи недели' });
  const pressed = () => within(group).getAllByRole('button').map(b => b.getAttribute('aria-pressed'));
  expect(screen.queryByRole('tablist')).toBeNull();
  expect(pressed()).toEqual(['true', 'false']);
  fireEvent.click(within(group).getByRole('button', { name: 'Весь клуб' }));
  await waitFor(() => expect(pressed()).toEqual(['false', 'true']));
});
