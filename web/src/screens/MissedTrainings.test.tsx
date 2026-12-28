// «Давно не были» (0391). Условия: docs/MISSED_TRAININGS_ACCEPTANCE.md.
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import MissedTrainings, { type MissedPlayer } from './MissedTrainings';

const row = (x: Partial<MissedPlayer>): MissedPlayer => ({ player_id: 'p1', full_name: 'Аня Тест', group_name: 'U9-A', missed: 5, last_present: '2026-12-01', away_until: null, parents: [{ name: 'Мама', username: 'mama_ani' }], ...x });
const card = async (name: string) => (await screen.findByText(name)).closest('article') as HTMLElement;

beforeEach(() => { fake.rpc.missed_trainings_list = () => [row({})]; });
afterEach(() => { vi.unstubAllGlobals(); });

describe('«Давно не были»', () => {
  it('ДН-04: группа, число пропусков и дата последнего посещения', async () => {
    render(<MissedTrainings />);
    const c = await card('Аня Тест');
    expect(within(c).getByText('5 подряд')).toBeInTheDocument();
    expect(within(c).getByText('U9-A · последний раз 1 декабря')).toBeInTheDocument();
  });

  it('ДН-04: пустые дата, группа и имя родителя не ломают экран', async () => {
    fake.rpc.missed_trainings_list = () => [row({ last_present: null, group_name: null, parents: [{ name: null, username: 'a_user' }, { name: 'Папа', username: 'b_user' }] })];
    render(<MissedTrainings />);
    const c = await card('Аня Тест');
    expect(within(c).getByText('Без группы · посещений не было')).toBeInTheDocument();
    expect(within(c).getByText('Написать в Telegram')).toHaveAttribute('href', 'https://t.me/a_user');
    expect(within(c).getByText('Написать: Папа')).toHaveAttribute('href', 'https://t.me/b_user');
  });

  it('ДН-05: предупредившие стоят отдельно, с датой и без кнопки', async () => {
    fake.rpc.missed_trainings_list = () => [row({ player_id: 'p2', full_name: 'Зоя Уехала', away_until: '2027-01-10' }), row({})];
    render(<MissedTrainings />);
    const c = await card('Зоя Уехала');
    expect(within(c).getByText('Родитель предупредил: не будет до 10 января')).toBeInTheDocument();
    expect(within(c).queryByRole('link')).toBeNull();
    const text = document.body.textContent ?? '';
    expect(text.indexOf('Аня Тест')).toBeLessThan(text.indexOf('Предупредили'));
    expect(text.indexOf('Предупредили')).toBeLessThan(text.indexOf('Зоя Уехала'));
  });

  it('ДН-06: в Telegram ссылка открывается через приложение, окно не уходит', async () => {
    const openTelegramLink = vi.fn();
    vi.stubGlobal('Telegram', { WebApp: { initData: 'x', openTelegramLink } });
    render(<MissedTrainings />);
    fireEvent.click(await screen.findByText('Написать в Telegram'));
    expect(openTelegramLink).toHaveBeenCalledWith('https://t.me/mama_ani');
  });

  it('ДН-06: нет ника и нет родителя, сказано словами', async () => {
    fake.rpc.missed_trainings_list = () => [row({ parents: [{ name: 'Мама', username: null }] }), row({ player_id: 'p2', full_name: 'Боря Тест', parents: [] })];
    render(<MissedTrainings />);
    expect(within(await card('Аня Тест')).getByText('Ника в Telegram у родителя нет.')).toBeInTheDocument();
    expect(within(await card('Боря Тест')).getByText('Родитель в приложении не привязан.')).toBeInTheDocument();
  });

  it('пустой список', async () => {
    fake.rpc.missed_trainings_list = () => [];
    render(<MissedTrainings />);
    expect(await screen.findByText('Все ходят')).toBeInTheDocument();
  });

  it('ДН-09: сбой и отсутствие миграции видны, «Повторить» загружает снова', async () => {
    fake.rpc.missed_trainings_list = () => ({ error: { code: 'PGRST202', message: 'missing' } });
    render(<MissedTrainings />);
    expect(await screen.findByText(/миграция 0391/)).toBeInTheDocument();
    fake.rpc.missed_trainings_list = () => [row({})];
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('5 подряд')).toBeInTheDocument();
  });
});

it('очередь по серии пропусков, группе, имени и доступности контакта', async () => {
  fake.rpc.missed_trainings_list = () => [row({}), row({ player_id: 'b', full_name: 'Боря', group_name: 'U12', missed: 7, parents: [] }),
    row({ player_id: 'c', full_name: 'Вера', away_until: '2027-01-10' })];
  render(<MissedTrainings />);
  await card('Боря');
  expect(screen.getAllByRole('article')[0]).toHaveTextContent('Боря');
  fireEvent.change(screen.getByLabelText('Связь с семьей'), { target: { value: 'missing' } });
  expect(screen.getAllByRole('article')).toHaveLength(1);
  expect(screen.getByRole('article')).toHaveTextContent('Боря');
  fireEvent.change(screen.getByLabelText('Группа'), { target: { value: 'U9-A' } });
  expect(screen.getByText('Ничего не найдено')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Сбросить отбор' }));
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: ' веРА ' } });
  expect(screen.getByRole('article')).toHaveTextContent('Вера');
  expect(screen.queryByRole('link')).toBeNull();
  expect(fake.rpcCalls('missed_trainings_list')).toHaveLength(1);
});

it('поврежденный ответ не означает, что все ходят', async () => {
  fake.rpc.missed_trainings_list = () => [row({ parents: null as never })];
  render(<MissedTrainings />);
  expect(await screen.findByRole('button', { name: 'Повторить' })).toBeVisible();
  expect(screen.queryByText('Все ходят')).toBeNull();
});
