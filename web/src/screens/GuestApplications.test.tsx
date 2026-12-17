import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { GuestApplications } from './GuestApplications';
import { GuestIntake } from './GuestIntake';

it('не скрывает сбой, код привязывает заявку, документы только после решения', async () => {
  fake.rpc.camp_guest_mine = () => ({ error: { message: 'offline' } });
  render(<GuestApplications />);
  fireEvent.click(screen.getByText('Гостевые заявки'));
  await screen.findByRole('alert');
  expect(screen.queryByText('Заявок пока нет')).toBeNull();
  const row = { id: 'app', child: 'Test', title: 'Camp', camp_id: 'c1', state: 'new' };
  fake.rpc.camp_guest_mine = () => [row];
  fake.rpc.camp_guest_confirm = () => 'app';
  fireEvent.change(screen.getByRole('textbox'), { target: { value: 'receipt' } });
  fireEvent.click(screen.getByText('Передать на рассмотрение'));
  await screen.findByText('На рассмотрении');
  expect(fake.rpcCalls('camp_guest_confirm')).toEqual([{ code: 'receipt' }]);
  expect(fake.rpcCalls('camp_documents_list')).toEqual([]);
  fake.rpc.camp_guest_mine = () => [{ ...row, state: 'approved' }];
  fake.rpc.camp_documents_list = () => [{ id: 'doc', title: 'Памятка', version: 1 }];
  fireEvent.click(screen.getByText('Обновить заявки'));
  await screen.findByText(/Памятка/);
});

it('приём открывается только отдельным действием', async () => {
  fake.rpc.camp_guest_intake = args => args.enabled ?? false;
  render(<GuestIntake cid="c1" slug="future" />);
  fireEvent.click(await screen.findByText('Открыть приём гостей'));
  await waitFor(() => expect(fake.rpcCalls('camp_guest_intake')).toEqual([
    { cid: 'c1', enabled: null }, { cid: 'c1', enabled: true },
  ]));
  await screen.findByText('Закрыть приём гостей');
});

it('ссылка открывает ввод кода без автоматического подтверждения', async () => {
  const previous = location.href;
  history.replaceState(null, '', '?tgWebAppStartParam=guest_apply');
  try {
    fake.rpc.camp_guest_mine = () => [];
    render(<GuestApplications />);
    await screen.findByText('Заявок пока нет');
    expect((screen.getByRole('textbox') as HTMLInputElement).value).toBe('');
    expect(fake.rpcCalls('camp_guest_confirm')).toEqual([]);
  } finally {
    history.replaceState(null, '', previous);
  }
});
