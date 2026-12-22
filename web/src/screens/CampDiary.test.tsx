import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { CampDiary, DiaryFamily, OwnerDiaryEntry, DiaryLinks } from './CampDiary';
import { NavProvider, useNavScope } from '../nav';
import type { ReactNode } from 'react';
function Scoped({ children, actor = 'coach' }: { children: ReactNode; actor?: string }) {
  const ready = useNavScope(actor + ':real');
  return ready ? <>{children}</> : null;
}
function withScope(children: ReactNode, actor = 'coach') {
  return <NavProvider initial="home"><Scoped actor={actor}>{children}</Scoped></NavProvider>;
}
function renderScoped(children: ReactNode) {
  fake.user = { id: 'coach' };
  return render(withScope(children));
}

const book = {
  role: 'coach',
  version: 0,
  warnings: null,
  phase: 'draft',
  revision: 7,
  name: 'Camp',
  me: 'coach',
  start: '2025-01-02',
  end: '2025-01-03',
  people: [{ id: 'p', name: 'Test Player' }],
  categories: [{ id: 'c', name: 'Дисциплина', enabled: true }],
  staff: [],
  units: [],
  moves: [],
  ranking: [],
  presence: [{ day: '2025-01-03', participant: 'p', present: true }],
  marks: [],
  authors: {},
  history: [],
};
const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));

it('shows load errors, retries and protects the same operation on lost response', async () => {
  let first = true;
  fake.rpc.camp_diary_read = () => {
    if (first) {
      first = false;
      return { error: { message: 'offline' } };
    }
    return book;
  };
  const write = vi
    .fn()
    .mockReturnValueOnce({ error: { message: 'offline' } })
    .mockReturnValue(8);
  fake.rpc.camp_diary_write = write;
  renderScoped(<CampDiary cid="camp" />);
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  await click('Повторить');
  await click('5');
  await click('Повторить');
  await waitFor(() => expect(write).toHaveBeenCalledTimes(2));
  expect(write.mock.calls[0][0]).toEqual(write.mock.calls[1][0]);
  expect(write.mock.calls[0][0]).toMatchObject({
    expected: 7,
    op: 'score',
    payload: { day: '2025-01-03', author: 'coach', subject: 'p', value: 5 },
  });
  expect(screen.queryByText('Настройки')).toBeNull();
});
it('requires refresh on concurrent writes and never retries automatically', async () => {
  fake.rpc.camp_diary_read = () => book;
  const write = vi.fn(() => ({ error: { message: 'diary changed' } }));
  fake.rpc.camp_diary_write = write;
  renderScoped(<CampDiary cid="camp" />);
  await click('Пропуск');
  expect(await screen.findByRole('alert')).toHaveTextContent('Дневник изменился');
  await click('Обновить');
  expect(write).toHaveBeenCalledTimes(1);
});
it('owner confirms publication for the entire camp', async () => {
  fake.rpc.camp_diary_read = () => ({ ...book, role: 'owner', warnings: { missing_scores: 2, below_threshold: 1, unmarked_attendance: 3 } });
  const write = vi.fn(() => 8);
  fake.rpc.camp_diary_write = write;
  renderScoped(<CampDiary cid="camp" />);
  await click('Итоги');
  await click('Опубликовать');
  expect(write).not.toHaveBeenCalled();
  fireEvent.click(screen.getAllByText('Опубликовать').at(-1)!);
  await waitFor(() => expect(write).toHaveBeenCalledWith(expect.objectContaining({ op: 'publish', expected: 7, payload: { acknowledge_warnings: true } })));
});
it('switches siblings without showing ranks or staff', async () => {
  fake.rpc.camp_diary_family = () => ({
    started: true,
    version: 1,
    children: [
      {
        id: '1',
        name: 'First',
        results: [{ name: 'Test', value: 4, place: 2, author: 'Private', qualified: true, days: [] }],
      },
      { id: '2', name: 'Second', results: [] },
    ],
  });
  renderScoped(<DiaryFamily cid="camp" />);
  expect(await screen.findByText(/Test · 4.0/)).toBeInTheDocument();
  expect(screen.queryByText(/Private/)).toBeNull();
  await click('Second');
  expect(screen.queryByText(/Test · 4.0/)).toBeNull();
});

it('never renders provisional scores or comparison values even if a stale server supplies them', async () => {
  fake.rpc.camp_diary_family = () => ({ started: true, version: 0, children: [{ id: 'p', name: 'Own', results: [{ name: 'Secret draft score', value: 4, average: 2.1, best: 4.9 }] }] });
  renderScoped(<DiaryFamily cid="camp" />);
  expect(await screen.findByText('Own')).toBeInTheDocument();
  expect(screen.getAllByText('Итоги еще не опубликованы').length).toBeGreaterThan(0);
  expect(screen.queryByText(/Secret draft score/)).toBeNull();
});
it('calendar route only displays the selected participant and hides cohort values', async () => {
  fake.rpc.camp_diary_family = () => ({ started: true, version: 2, children: [
    { id: '1', name: 'First', results: [{ name: 'First score', value: 4, qualified: true, days: [], average: 2.1, best: 4.9 }] },
    { id: '2', name: 'Second', results: [{ name: 'Second score', value: 3, qualified: true, days: [] }] },
  ] });
  renderScoped(<DiaryFamily cid="camp" participant="1" />);
  expect(await screen.findByText(/First score · 4.0/)).toBeInTheDocument();
  expect(screen.queryByText('Second')).toBeNull();
  expect(screen.queryByText(/2.1|4.9/)).toBeNull();
});
it('owner launcher needs both owner capability and an authorized owner camp', async () => {
  fake.rpc.owner_me = () => ({ is_owner: true });
  fake.rpc.camp_diary_list = () => [{ id: 'camp', name: 'Admin camp', role: 'admin' }];
  const open = vi.fn();
  renderScoped(<OwnerDiaryEntry onOpen={open} />);
  await waitFor(() => expect(fake.rpcCalls('camp_diary_list').length).toBeGreaterThan(0));
  expect(screen.queryByRole('button', { name: 'Дневник сборов' })).toBeNull();
  fake.rpc.camp_diary_list = () => [{ id: 'camp', name: 'Owner camp', role: 'owner' }];
  act(() => window.dispatchEvent(new Event('focus')));
  await click('Дневник сборов');
  expect(open).toHaveBeenCalledTimes(1);
});
it('owner-only list and direct camp entry never accept ordinary admin role', async () => {
  fake.rpc.owner_me = () => ({ is_owner: true });
  fake.rpc.camp_diary_list = () => [
    { id: 'owner', name: 'Owner camp', role: 'owner' }, { id: 'admin', name: 'Admin camp', role: 'admin' }
  ];
  fake.rpc.camp_diary_read = () => ({ ...book, role: 'admin' });
  renderScoped(<><DiaryLinks ownerOnly /><CampDiary cid="admin" ownerOnly /></>);
  expect(await screen.findByRole('button', { name: 'Дневник сборов · Owner camp' })).toBeInTheDocument();
  expect(screen.queryByText('Дневник сборов · Admin camp')).toBeNull();
  expect(await screen.findByText('Нет доступа к дневнику')).toBeInTheDocument();
  expect(screen.queryByText('Test Player')).toBeNull();
});
it('scope or camp change clears previous sensitive data and rejects late response', async () => {
  fake.rpc.camp_diary_read = () => book;
  const view = renderScoped(<CampDiary cid="old" />);
  expect(await screen.findByText('Test Player')).toBeInTheDocument();
  let release!: (v: unknown) => void;
  fake.rpc.camp_diary_read = () => new Promise(resolve => { release = resolve; });
  view.rerender(withScope(<CampDiary cid="new" />));
  expect(screen.queryByText('Test Player')).toBeNull();
  await waitFor(() => expect(release).toBeDefined());
  fake.user = { id: 'other' };
  fake.rpc.camp_diary_read = () => ({ ...book, me: 'other', name: 'New camp', people: [] });
  view.rerender(withScope(<CampDiary cid="third" />, 'other'));
  await act(async () => release(book));
  expect(screen.queryByText('Test Player')).toBeNull();
  expect(await screen.findByText(/New camp/)).toBeInTheDocument();
});
it('withdrawn owner capability clears the old camp and blocks writes', async () => {
  fake.rpc.owner_me = () => ({ is_owner: true });
  fake.rpc.camp_diary_read = () => ({ ...book, role: 'owner', warnings: { missing_scores: 1, below_threshold: 1, unmarked_attendance: 1 } });
  const write = vi.fn();
  fake.rpc.camp_diary_write = write;
  renderScoped(<CampDiary cid="camp" ownerOnly />);
  expect(await screen.findByText('Test Player')).toBeInTheDocument();
  fake.rpc.owner_me = () => ({ is_owner: false });
  act(() => window.dispatchEvent(new Event('focus')));
  expect(screen.queryByText('Test Player')).toBeNull();
  expect(await screen.findByText('Нет доступа к дневнику')).toBeInTheDocument();
  expect(write).not.toHaveBeenCalled();
});

it('stale publish confirmation cannot write after a refresh changes revision', async () => {
  fake.rpc.camp_diary_read = () => ({ ...book, role: 'owner', warnings: { missing_scores: 1, below_threshold: 1, unmarked_attendance: 0 } });
  const write = vi.fn();
  fake.rpc.camp_diary_write = write;
  renderScoped(<CampDiary cid="camp" />);
  await click('Итоги');
  await click('Опубликовать');
  fake.rpc.camp_diary_read = () => ({ ...book, role: 'owner', revision: 8, warnings: { missing_scores: 2, below_threshold: 1, unmarked_attendance: 0 } });
  act(() => window.dispatchEvent(new Event('focus')));
  await waitFor(() => expect(fake.rpcCalls('camp_diary_read').length).toBeGreaterThan(1));
  const staleConfirm = screen.queryAllByText('Опубликовать').at(-1);
  if (staleConfirm && screen.queryByText('Опубликовать итоги всего сбора?')) fireEvent.click(staleConfirm);
  expect(write).not.toHaveBeenCalled();
});
it('staff list renders only server returned camps and routes exact authorized id', async () => {
  fake.rpc.camp_diary_list = () => [{ id: 'assigned', name: 'Assigned camp', role: 'coach' }];
  const open = vi.fn();
  renderScoped(<DiaryLinks onOpen={open} />);
  await click('Дневник сборов · Assigned camp');
  expect(open).toHaveBeenCalledWith('assigned');
});
