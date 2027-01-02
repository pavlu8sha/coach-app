// «Доступ» (0421). Условия: docs/CLUB_OWNER_SETUP_ACCEPTANCE.md.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { resetOwnerAccess } from '../lib/ownerAccess';
import { NavProvider, NavRoot } from '../nav';
import More from './More';
import OwnerAccess, { type AccessPerson } from './OwnerAccess';

const p = (x: Partial<AccessPerson>): AccessPerson => ({ user_id: 'u1', name: 'Анна', username: 'anna', is_admin: false, is_owner: false, is_me: false, locations: [], ...x });
const list = (...people: AccessPerson[]) => () => ({ people, locations: ['Зал', 'Поле'] });
beforeEach(() => { resetOwnerAccess(); fake.rpc.club_access_list = list(p({})); fake.rpc.club_access_set = () => null; });

describe('«Доступ»', () => {
  it('Д4: у владельца и у себя кнопки изменения нет; пустые имя и ник не ломают экран', async () => {
    fake.rpc.club_access_list = list(p({ user_id: 'a', name: 'Я', is_owner: true, is_me: true }), p({ user_id: 'b', name: null, username: null, is_admin: true }));
    render(<OwnerAccess />);
    expect(await screen.findByText('Владелец')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Изменить доступ/ })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Изменить доступ: Без имени' })).toBeInTheDocument();
  });

  it('Д2: поиск с двух знаков, «@» не мешает', async () => {
    render(<OwnerAccess />);
    await screen.findByText('Анна');
    fireEvent.change(screen.getByLabelText('Найти человека'), { target: { value: '@a' } });
    fireEvent.change(screen.getByLabelText('Найти человека'), { target: { value: '@an' } });
    await waitFor(() => expect(fake.rpcCalls('club_access_list')).toEqual([{ p_q: null }, { p_q: 'an' }]));
  });

  it('Д3, Д7: права администратора только после подтверждения', async () => {
    render(<OwnerAccess />);
    fireEvent.click(await screen.findByRole('button', { name: 'Изменить доступ: Анна' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Администратор клуба' }));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    const d = await screen.findByRole('dialog');
    fireEvent.click(within(d).getByRole('button', { name: 'Отмена' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.rpcCalls('club_access_set')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Выдать права' }));
    await waitFor(() => expect(fake.rpcCalls('club_access_set')).toEqual([{ p_user: 'u1', p_admin: true, p_locations: [] }]));
  });

  it('Д3, Д5: касса филиала без вопроса, прежняя площадка видна и снимается', async () => {
    fake.rpc.club_access_list = list(p({ locations: ['Старая'] }));
    render(<OwnerAccess />);
    fireEvent.click(await screen.findByRole('button', { name: 'Изменить доступ: Анна' }));
    const g = screen.getByRole('group', { name: 'Касса филиала' });
    expect(within(g).getByRole('button', { name: 'Старая' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(g).getByRole('button', { name: 'Старая' }));
    fireEvent.click(within(g).getByRole('button', { name: 'Зал' }));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('club_access_set')).toEqual([{ p_user: 'u1', p_admin: false, p_locations: ['Зал'] }]));
  });

  it('Д10: несданные наличные видны до снятия прав, снять можно', async () => {
    fake.rpc.club_access_list = list(p({ is_admin: true }));
    fake.rpc.club_access_cash = () => 100;
    render(<OwnerAccess />);
    fireEvent.click(await screen.findByRole('button', { name: 'Изменить доступ: Анна' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Администратор клуба' }));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    const d = await screen.findByRole('dialog');
    expect(d).toHaveTextContent(/Не сдано наличных.*100/);
    expect(d).toHaveTextContent(/лучше сначала принять их/);
    expect(fake.rpcCalls('club_access_cash')).toEqual([{ p_user: 'u1' }]);
    fireEvent.click(within(d).getByRole('button', { name: 'Снять права' }));
    await waitFor(() => expect(fake.rpcCalls('club_access_set')).toEqual([{ p_user: 'u1', p_admin: false, p_locations: [] }]));
  });

  it('Д10: снятие последней кассы с несданными наличными спрашивает', async () => {
    fake.rpc.club_access_list = list(p({ locations: ['Зал'] }));
    fake.rpc.club_access_cash = () => 40;
    render(<OwnerAccess />);
    fireEvent.click(await screen.findByRole('button', { name: 'Изменить доступ: Анна' }));
    fireEvent.click(screen.getByRole('button', { name: 'Зал' }));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    const d = await screen.findByRole('dialog');
    expect(d).toHaveTextContent('Снять кассу филиала?');
    fireEvent.click(within(d).getByRole('button', { name: 'Отмена' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.rpcCalls('club_access_set')).toEqual([]);
  });

  it.each([['0425 не применена', 'PGRST202', true], ['сбой', '500', false]])('Д10: проверка наличных: %s', async (_n, code, goes) => {
    fake.rpc.club_access_list = list(p({ is_admin: true }));
    fake.rpc.club_access_cash = () => ({ data: null, error: { code, message: 'x' } });
    render(<OwnerAccess />);
    fireEvent.click(await screen.findByRole('button', { name: 'Изменить доступ: Анна' }));
    fireEvent.click(screen.getByRole('switch', { name: 'Администратор клуба' }));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    if (goes) expect(await screen.findByRole('dialog')).not.toHaveTextContent('Не сдано');
    else { expect(await screen.findByRole('alert')).toBeInTheDocument(); expect(screen.queryByRole('dialog')).toBeNull(); }
    expect(fake.rpcCalls('club_access_set')).toEqual([]);
  });

  it('отказ сервера понятен', async () => {
    fake.rpc.club_access_set = () => ({ data: null, error: { code: '55000', message: 'child account' } });
    render(<OwnerAccess />);
    fireEvent.click(await screen.findByRole('button', { name: 'Изменить доступ: Анна' }));
    fireEvent.click(screen.getByRole('button', { name: 'Зал' }));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByText(/аккаунт ребенка/)).toBeInTheDocument();
  });

  it.each([[true], [false]])('Д1: пункт «Доступ» в «Еще» только у владельца (%s)', async owner => {
    fake.rpc.owner_me = () => ({ is_owner: owner, club_ids: owner ? ['11111111-1111-4111-8111-111111111111'] : [] });
    render(<NavProvider initial="more"><NavRoot root="more"><More groups={[]} bar={[]} previewClubId="11111111-1111-4111-8111-111111111111" onMenuChanged={() => {}} /></NavRoot></NavProvider>);
    if (owner) expect(await screen.findByText('Администраторы и касса филиалов')).toBeInTheDocument();
    else {
      await waitFor(() => expect(fake.rpcCalls('owner_me')).toHaveLength(1));
      expect(screen.queryByText('Администраторы и касса филиалов')).toBeNull();
    }
  });
});
