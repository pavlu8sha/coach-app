import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { setLangForTests, tr } from '../i18n';
import { testingAuthEvent, type HistoryRow } from '../lib/testing';
import { fake } from '../test/fakeSupabase';
import TestHistory from './TestHistory';
import Home from './Home';
import ChildProfile from './ChildProfile';

const row = (over: Partial<HistoryRow> = {}): HistoryRow => ({
  definition_id: 'd-a', name: 'Sprint', unit: 's', protocol: '10 m',
  test_date: '2026-12-01', value: '0', skipped: false, ...over,
});
const region = () => within(screen.getByRole('region', { name: tr('История тестирований') }));
const groups = () => region().getAllByRole('heading', { level: 3 }).map(h => h.closest('section')!);
const measurements = (g: HTMLElement) => within(g).getAllByRole('listitem').map(li => [...li.children].map(el => el.textContent));
const actor = (id: string) => act(() => testingAuthEvent('SIGNED_IN', { user: { id } }));
function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}
beforeEach(() => actor('synthetic-a'));
afterEach(() => setLangForTests(null));

it('groups only the same immutable definition, preserves every record including same-date ties, zero and skips', async () => {
  const rows = [
    row(),
    row({ definition_id: 'd-b', test_date: '2026-12-12', value: '7' }), // same name/unit/protocol, different identity
    row({ test_date: '2026-12-20', value: '9.120000' }),
    row({ protocol: '20 m', test_date: '2026-12-17', value: '8' }), // contradictory reused ID
    row({ test_date: '2026-12-20', value: '9.13' }),
    row({ unit: 'm', test_date: '2026-12-15', value: '3' }),
    row({ test_date: '2026-12-02', value: null, skipped: true }),
    row({ name: 'Other sprint', test_date: '2026-12-13', value: '4' }),
  ];
  const original = structuredClone(rows);
  fake.rpc.testing_history = () => rows;
  render(<TestHistory playerId="synthetic-player" />);
  await waitFor(() => expect(groups()).toHaveLength(5));
  const all = groups();
  expect(all.map(g => within(g).getByRole('heading').textContent)).toEqual(['Sprint · s', 'Sprint · s', 'Sprint · m', 'Other sprint · s', 'Sprint · s']);
  expect(all.map(g => g.querySelector('.test-protocol')?.textContent)).toEqual(['10 m', '20 m', '10 m', '10 m', '10 m']);
  expect(measurements(all[0])).toEqual([['20.12.2026', '9.120000 s'], ['20.12.2026', '9.13 s'], ['02.12.2026', tr('Пропуск теста')], ['01.12.2026', '0 s']]);
  expect(all.slice(1).map(measurements)).toEqual([[['17.12.2026', '8 s']], [['15.12.2026', '3 m']], [['13.12.2026', '4 s']], [['12.12.2026', '7 s']]]);
  expect(region().getAllByRole('listitem')).toHaveLength(rows.length);
  expect(rows).toEqual(original); // no mutation of the RPC reply
  expect(fake.rpcCalls('testing_history')).toEqual([{ p_player: 'synthetic-player' }]);
  expect(fake.calls).toEqual([expect.objectContaining({ name: 'testing_history', kind: 'rpc' })]);
  expect(region().queryByRole('combobox')).toBeNull();
});

it.each((['ru', 'en', 'ka'] as const).flatMap(lang => ['light', 'dark'].map(theme => ({ lang, theme }))))('retains full long definition/protocol, exact decimal precision, zero and unavailable in $lang/$theme', async ({ lang, theme }) => {
  setLangForTests(lang);
  document.documentElement.dataset.theme = theme;
  const name = 'X'.repeat(80);
  const unit = 'U'.repeat(24);
  const protocol = `${'P'.repeat(252)}\n${'Q'.repeat(247)}`;
  fake.rpc.testing_history = () => [
    row({ name, unit, protocol, test_date: '2026-12-04', value: '999999999999.000001' }),
    row({ name, unit, protocol, test_date: '2026-12-03', value: null, skipped: true }),
    row({ name, unit, protocol, test_date: '2026-12-02', value: null }), // inconsistent old/malformed reply, never falsely zero
    row({ name, unit, protocol, test_date: '2026-12-01', value: 0 }),
  ];
  render(<TestHistory playerId="synthetic-player" />);
  expect(await region().findByRole('heading', { level: 3, name: `${name} · ${unit}` })).toBeVisible();
  const group = groups()[0];
  expect(group.querySelector('.test-protocol')?.textContent).toBe(protocol);
  expect(measurements(group)).toEqual([['04.12.2026', `999999999999.000001 ${unit}`], ['03.12.2026', tr('Пропуск теста')], ['02.12.2026', tr('Нет результата')], ['01.12.2026', `0 ${unit}`]]);
  expect(groups()).toHaveLength(1);
  expect(region().queryByRole('combobox')).toBeNull();
});

it('switches player while old read is pending; delayed rows never appear under the new child', async () => {
  const old = pending<HistoryRow[]>();
  fake.rpc.testing_history = ({ p_player }) => p_player === 'one' ? old.promise : [row({ name: 'Only child two' })];
  const r = render(<TestHistory playerId="one" />);
  await waitFor(() => expect(fake.rpcCalls('testing_history')).toEqual([{ p_player: 'one' }]));
  r.rerender(<TestHistory playerId="two" />);
  expect(await region().findByRole('heading', { name: 'Only child two · s' })).toBeVisible();
  await act(async () => { old.resolve([row({ name: 'Old child one' })]); await old.promise; });
  expect(region().queryByRole('heading', { name: 'Old child one · s' })).toBeNull();
  expect(region().getByRole('heading', { name: 'Only child two · s' })).toBeVisible();
  expect(fake.rpcCalls('testing_history')).toEqual([{ p_player: 'one' }, { p_player: 'two' }]);
});

it('actor switch clears loaded groups before the next reply; permission denial and retry stay separate from empty success', async () => {
  const denied = pending<{ error: { code: string; message: string } }>();
  let calls = 0;
  fake.rpc.testing_history = () => ++calls === 1 ? [row({ name: 'Actor A only' })] : calls === 2 ? denied.promise : [];
  render(<TestHistory playerId="same-id" />);
  expect(await region().findByRole('heading', { name: 'Actor A only · s' })).toBeVisible();
  actor('synthetic-b');
  expect(region().queryByRole('heading', { name: 'Actor A only · s' })).toBeNull();
  expect(screen.getByRole('region', { name: tr('История тестирований') }).querySelector('[aria-busy=true]')).not.toBeNull();
  await act(async () => { denied.resolve({ error: { code: '42501', message: 'private forbidden marker' } }); await denied.promise; });
  expect(await region().findByRole('alert')).toHaveTextContent(tr('Недостаточно прав для этого действия.'));
  expect(region().queryByText(/private forbidden marker/)).toBeNull();
  expect(region().queryByText(tr('Опубликованных результатов пока нет.'))).toBeNull();
  fireEvent.click(region().getByRole('button', { name: tr('Повторить') }));
  expect(await region().findByText(tr('Опубликованных результатов пока нет.'))).toBeVisible();
  expect(region().queryByRole('alert')).toBeNull();
  expect(region().queryByRole('heading', { name: 'Actor A only · s' })).toBeNull();
  expect(fake.rpcCalls('testing_history')).toEqual(Array(3).fill({ p_player: 'same-id' }));
});

it('A → B → A rejects stale responses even when the final actor and player IDs match again', async () => {
  const first = pending<HistoryRow[]>(), second = pending<HistoryRow[]>();
  let calls = 0;
  fake.rpc.testing_history = () => ++calls === 1 ? first.promise : calls === 2 ? second.promise : [row({ name: 'Fresh returned A' })];
  render(<TestHistory playerId="same-id" />);
  await waitFor(() => expect(calls).toBe(1));
  actor('synthetic-b'); await waitFor(() => expect(calls).toBe(2));
  actor('synthetic-a');
  expect(await region().findByRole('heading', { name: 'Fresh returned A · s' })).toBeVisible();
  await act(async () => { first.resolve([row({ name: 'Old A' })]); second.resolve([row({ name: 'Old B' })]); await Promise.all([first.promise, second.promise]); });
  expect(region().queryByRole('heading', { name: 'Old A · s' })).toBeNull();
  expect(region().queryByRole('heading', { name: 'Old B · s' })).toBeNull();
  expect(region().getByRole('heading', { name: 'Fresh returned A · s' })).toBeVisible();
  expect(fake.rpcCalls('testing_history')).toEqual(Array(3).fill({ p_player: 'same-id' }));
});


it('parent Home opens only the selected linked child and returns to the other child without stale history', async () => {
  const kids = [{ id: 'p-one', full_name: 'Synthetic One', groups: { name: 'U9' } }, { id: 'p-two', full_name: 'Synthetic Two', groups: { name: 'U9' } }];
  fake.db.player_guardians = kids.map(p => ({ player_id: p.id, user_id: 'u', consent_revoked_at: null, players: p }));
  fake.db.players = kids;
  fake.rpc.player_training_history = () => [];
  fake.rpc.player_tournament_ratings = () => [];
  fake.rpc.testing_history = ({ p_player }) => [row({ name: p_player === 'p-two' ? 'Child two test' : 'Child one test' })];
  render(<Home />);
  fireEvent.click(await screen.findByRole('button', { name: 'Профиль игрока: Synthetic Two' }));
  expect(fake.rpcCalls('testing_history')).toHaveLength(0);
  fireEvent.click(await screen.findByRole('tab', { name: 'Прогресс' }));
  expect(await region().findByRole('heading', { name: 'Child two test · s' })).toBeVisible();
  expect(fake.rpcCalls('testing_history')).toEqual([{ p_player: 'p-two' }]);
  fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Профиль игрока: Synthetic One' }));
  fireEvent.click(await screen.findByRole('tab', { name: 'Прогресс' }));
  expect(await region().findByRole('heading', { name: 'Child one test · s' })).toBeVisible();
  expect(region().queryByRole('heading', { name: 'Child two test · s' })).toBeNull();
  expect(fake.rpcCalls('testing_history')).toEqual([{ p_player: 'p-two' }, { p_player: 'p-one' }]);
});

it('child profile uses the same read-only history with only its own player argument', async () => {
  fake.db.players = [{ id: 'p-self', full_name: 'Synthetic Self', birth_date: null, groups: { name: 'U9' } }];
  fake.rpc.player_training_history = () => [];
  fake.rpc.player_tournament_ratings = () => [];
  fake.rpc.testing_history = () => [row({ name: 'Own test' })];
  render(<ChildProfile player={{ id: 'p-self', name: 'Synthetic Self', group: 'U9' }} onChangeRole={() => {}} />);
  fireEvent.click(screen.getByText('Мой профиль игрока'));
  expect(fake.rpcCalls('testing_history')).toHaveLength(0);
  fireEvent.click(await screen.findByRole('tab', { name: 'Прогресс' }));
  expect(await region().findByRole('heading', { name: 'Own test · s' })).toBeVisible();
  expect(fake.rpcCalls('testing_history')).toEqual([{ p_player: 'p-self' }]);
  fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
  expect(screen.queryByRole('region', { name: 'История тестирований' })).toBeNull();
  expect(await screen.findByRole('heading', { name: 'Профиль' })).toBeVisible();
});
