import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App';
import { fake } from './test/fakeSupabase';
import { tr, setLangForTests, type Lang } from './i18n';
import { type MyChild } from './lib/myChildren';

const family: MyChild[] = [
  { player_id: 'synthetic-family-a', full_name: 'Synthetic Family A', group_id: 'synthetic-group-a', group_name: 'U9-A', status: 'active' },
  { player_id: 'synthetic-family-b', full_name: 'Synthetic Family B', group_id: 'synthetic-group-b', group_name: 'U11-B', status: 'active' },
];
const [a, b] = family;
const foreign: MyChild = { ...a, player_id: 'synthetic-unrelated', full_name: 'Synthetic Unrelated' };
const historyRow = (child: MyChild, title: string, day: string, status: 'present' | 'absent') => ({
  day, starts_at: '15:00:00', kind: 'group', title, group_name: child.group_name, status,
});
const oldTraining = historyRow(a, 'Synthetic stale A training', '2026-12-10', 'present');
const freshTraining = historyRow(a, 'Synthetic fresh A training', '2026-12-12', 'present');
const bTraining = historyRow(b, 'Synthetic B training', '2026-12-11', 'absent');
const oldPhoto = 'U1lOVEhFVElDX29sZF9B';
const freshPhoto = 'U1lOVEhFVElDX2ZyZXNoX0E=';
const bPhoto = 'U1lOVEhFVElDX0I=';
const jpeg = (photo: string) => 'data:image/jpeg;base64,' + photo;
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}
const openProfile = async (child: MyChild) => fireEvent.click(await screen.findByRole('button', { name: tr('Профиль игрока: {name}', { name: child.full_name }) }));
const trainings = () => screen.getByRole('region', { name: tr('Тренировки') });
const selectTrainings = () => fireEvent.click(screen.getByRole('tab', { name: tr('Тренировки') }));
const back = () => fireEvent.click(screen.getByRole('button', { name: tr('Назад') }));
const profile = () => screen.getByRole('region', { name: tr('Игрок') });
const photo = () => profile().querySelector('img.ks-family-avatar-image');
const waitPhoto = async (value: string) => {
  await waitFor(() => expect(photo()).toHaveAttribute('src', jpeg(value)));
  // The mock controls the image-ready event, not real JPEG decoding.
  fireEvent.load(photo()!);
  expect(photo()).toHaveAttribute('data-ready', 'true');
};

afterEach(() => { setLangForTests(null); vi.useRealTimers(); });

it.each(['ru', 'en', 'ka'] as Lang[])('#1626C: App never assigns late profile A photo/history to B or to a reopened A (%s)', async lang => {
  setLangForTests(lang);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-15T09:00:00Z'));
  fake.db.users = [{ id: 'u', club_id: 'synthetic-family-club', is_admin: false, chosen_role: 'parent' }];
  fake.db.clubs = [{ id: 'synthetic-family-club' }];
  fake.db.players = [...family, foreign].map(c => ({
    id: c.player_id, full_name: c.full_name, groups: { name: c.group_name }, group_id: c.group_id, status: c.status,
    birth_date: c === b ? '2015-02-03' : '2017-04-05',
  }));
  fake.rpc.my_children = () => family;
  fake.rpc.my_link_requests = () => [];
  fake.rpc.my_pending_consents = () => [];
  fake.rpc.parent_match_totals = () => [];
  fake.rpc.player_photo_get = () => ({ photo: null });

  const lateAHistory = deferred<unknown>();
  const lateAPhoto = deferred<unknown>();
  const retryBHistory = deferred<unknown>();
  let aHistoryReads = 0, bHistoryReads = 0, aPhotoReads = 0;
  fake.rpc.player_training_history = ({ p }) => {
    if (p === a.player_id) return ++aHistoryReads === 1 ? lateAHistory.promise : [freshTraining];
    if (p === b.player_id) return ++bHistoryReads === 1 ? { error: { message: 'Failed to fetch' } } : retryBHistory.promise;
    return { error: { message: 'forbidden' } };
  };

  render(<App />);
  const aStart = await screen.findByRole('region', { name: a.full_name });
  const bStart = await screen.findByRole('region', { name: b.full_name });
  await within(aStart).findByRole('button', { name: tr('Профиль игрока: {name}', { name: a.full_name }) });
  await within(bStart).findByRole('button', { name: tr('Профиль игрока: {name}', { name: b.full_name }) });
  expect(screen.queryByText(foreign.full_name)).toBeNull();
  // The home card reads finished; only the individual profile requests are delayed.
  const homePhotoIds = fake.rpcCalls('player_photo_get').map(x => x.p);
  expect(homePhotoIds.sort()).toEqual([a.player_id, b.player_id].sort());
  fake.rpc.player_photo_get = ({ p }) => p === a.player_id
    ? (++aPhotoReads === 1 ? lateAPhoto.promise : { photo: freshPhoto })
    : p === b.player_id ? { photo: bPhoto } : { error: { message: 'forbidden' } };

  await openProfile(a);
  expect(await screen.findByRole('heading', { name: a.full_name })).toBeVisible();
  selectTrainings();
  await waitFor(() => expect(aHistoryReads).toBe(1));
  await waitFor(() => expect(aPhotoReads).toBe(1));
  expect(screen.queryByText(b.full_name)).toBeNull();
  expect(photo()).toBeNull();
  expect(within(trainings()).queryByRole('listitem')).toBeNull();

  back();
  await openProfile(b);
  expect(await screen.findByRole('heading', { name: b.full_name })).toBeVisible();
  expect(within(profile()).getByText(b.group_name!)).toBeVisible();
  selectTrainings();
  await waitPhoto(bPhoto);
  expect(await within(trainings()).findByRole('alert')).toHaveTextContent(tr('Не удалось загрузить тренировки: {error}', { error: '' }).trim());
  expect(within(trainings()).queryByText(oldTraining.title)).toBeNull();
  expect(within(trainings()).queryByRole('listitem')).toBeNull();
  const firstB = fake.rpcCalls('player_training_history')[1];
  expect(firstB).toMatchObject({ p: b.player_id, p_from: expect.any(String), p_to: expect.any(String) });
  fireEvent.click(within(trainings()).getByRole('button', { name: tr('Повторить') }));
  await waitFor(() => expect(bHistoryReads).toBe(2));
  expect(fake.rpcCalls('player_training_history')).toEqual([
    expect.objectContaining({ p: a.player_id }), firstB, firstB,
  ]);
  // Resolve the departed A's outstanding requests while B's retry is still pending.
  await act(async () => { lateAPhoto.resolve({ photo: oldPhoto }); lateAHistory.resolve([oldTraining]); });
  expect(screen.getByRole('heading', { name: b.full_name })).toBeVisible();
  expect(photo()).toHaveAttribute('src', jpeg(bPhoto));
  expect(screen.queryByText(a.full_name)).toBeNull();
  expect(screen.queryByText(oldTraining.title)).toBeNull();
  expect(within(trainings()).queryByRole('listitem')).toBeNull();
  await act(async () => retryBHistory.resolve([bTraining]));
  expect(await within(trainings()).findByText(bTraining.title)).toBeVisible();
  expect(within(trainings()).getAllByRole('listitem')).toHaveLength(1);
  expect(within(trainings()).queryByRole('alert')).toBeNull();
  expect(screen.queryByText(oldTraining.title)).toBeNull();
  expect(photo()).toHaveAttribute('src', jpeg(bPhoto));

  back();
  await openProfile(a);
  expect(await screen.findByRole('heading', { name: a.full_name })).toBeVisible();
  selectTrainings();
  await waitPhoto(freshPhoto);
  expect(await within(trainings()).findByText(freshTraining.title)).toBeVisible();
  expect(within(trainings()).getAllByRole('listitem')).toHaveLength(1);
  expect(screen.queryByText(oldTraining.title)).toBeNull();
  expect(screen.queryByText(bTraining.title)).toBeNull();
  expect(screen.queryByText(b.full_name)).toBeNull();
  expect(fake.rpcCalls('player_training_history').map(x => x.p)).toEqual([a.player_id, b.player_id, b.player_id, a.player_id]);
  expect(fake.rpcCalls('player_photo_get').map(x => x.p).slice(homePhotoIds.length)).toEqual([a.player_id, b.player_id, a.player_id]);
  expect(fake.calls.filter(c => c.kind !== 'rpc')).toEqual([]);
  expect(fake.calls.filter(c => c.kind === 'rpc' && /payment_add|mark_attendance|player_photo_(set|remove)|notify|broadcast|send_message/.test(c.name))).toEqual([]);
});
