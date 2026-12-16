import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { it, expect } from 'vitest';
import { fake } from '../test/fakeSupabase';
import Competition from './Competition';
import { openTargetFrom } from '../lib/startParam';

const info = {
  name: 'Winter Cup',
  kind: 'cup',
  start: '2030-01-02',
  end: '2030-01-03',
  fee: 25,
  place: 'Arena',
  terms: 'U10',
  time: '11:00',
  until: null,
};
const family = {
  rows: [
    { info, state: 'open', id: 'event', name: 'Alex', player: 'p', rev: 3, editable: true, deadline: '2030-01-02T07:00Z' },
  ],
};
const admin = {
  people: [{ name: 'Alex', id: 'p', parents: [], active: true }],
  stamp: 'snapshot',
  tournaments: [],
  events: [{ info, id: 'event', revision: 1, state: 'draft', rows: [] }],
};
const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));
it('opens the invitation list from the Telegram link', () => expect(openTargetFrom('invitations')).toBe('invitations'));
it('requires confirmation and retries the same answer after a lost response', async () => {
  let failed = false;
  fake.rpc.competition_api = ({ op }) =>
    op === 'family' ? family : failed ? true : ((failed = true), { error: { message: 'offline' } });
  render(<Competition />);
  await click('Участвуем');
  expect(fake.rpcCalls('competition_api').filter((x) => x.op === 'answer')).toHaveLength(0);
  await click('Подтвердить');
  await click('Повторить');
  await waitFor(() => expect(fake.rpcCalls('competition_api').filter((x) => x.op === 'answer')).toHaveLength(2));
  const [a, b] = fake.rpcCalls('competition_api').filter((x) => x.op === 'answer');
  expect(a).toEqual(b);
  expect(a.body).toEqual({ id: 'event', player: 'p', rev: 3, answer: 'yes' });
});
it('previews only selected children before publishing', async () => {
  fake.rpc.competition_api = ({ op }) => (op === 'admin' ? admin : true);
  render(<Competition admin />);
  fireEvent.click(await screen.findByText(/Winter Cup/));
  fireEvent.click(screen.getByRole('checkbox'));
  await click('Проверить перед отправкой');
  expect(screen.getByText(/Alex — Нет связи/)).toBeInTheDocument();
  expect(fake.rpcCalls('competition_api').some((x) => x.op === 'publish')).toBe(false);
  await click('Отправить приглашения');
  await waitFor(() => expect(fake.rpcCalls('competition_api').find((x) => x.op === 'publish')?.body.players).toEqual(['p']));
});
it('offers retry after a load failure without showing an empty list', async () => {
  fake.rpc.competition_api = () => ({ error: { message: 'offline' } });
  render(<Competition />);
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.queryByText('Пока нет приглашений')).toBeNull();
  fake.rpc.competition_api = () => family;
  await click('Повторить');
  expect(await screen.findByText('Alex')).toBeInTheDocument();
});

it('recognizes a stale family reply by status code without exposing the database message', async () => {
  fake.rpc.competition_api = ({ op }) => op === 'family' ? family : { error: { code: 'PT409', message: 'private detail' } };
  render(<Competition />);
  await click('Участвуем');
  await click('Подтвердить');
  expect(await screen.findByRole('alert')).toHaveTextContent('Данные изменились');
  expect(screen.queryByText(/private detail/)).toBeNull();
});
