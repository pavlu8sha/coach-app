// «Группы» (0421). Условия: docs/CLUB_OWNER_SETUP_ACCEPTANCE.md.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import ClubGroups, { type GroupRow } from './ClubGroups';

const row = (x: Partial<GroupRow>): GroupRow => ({ id: 'g1', name: 'U10-A', location: 'Стадион', has_subscription: null, players: 3, name_locked: false, can_delete: false, ...x });
const venue = (v: string) => {
  const sel = screen.getByLabelText('Площадка') as HTMLSelectElement;
  fireEvent.change(sel, { target: { value: [...sel.options].find(o => o.text === 'Другая площадка')!.value } });
  fireEvent.change(screen.getByLabelText('Название площадки'), { target: { value: v } });
};
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
beforeEach(() => { fake.rpc.group_admin_list = () => [row({})]; fake.rpc.group_save = () => 'g9'; fake.rpc.group_delete = () => null; });

describe('«Группы»', () => {
  it('Г1: площадка, число игроков, пустая площадка и группа без абонемента', async () => {
    fake.rpc.group_admin_list = () => [row({}), row({ id: 'g2', name: 'Разовые', location: null, has_subscription: false, players: 0 })];
    render(<ClubGroups />);
    expect(await screen.findByText('Стадион · игроков: 3')).toBeInTheDocument();
    const c = screen.getByText('Разовые').closest('article') as HTMLElement;
    expect(within(c).getByText('Площадка не указана · игроков: 0')).toBeInTheDocument();
    expect(within(c).getByText('без абонемента')).toBeInTheDocument();
  });

  it('Г2, Г7: первая группа нового клуба создается, остальные разделы узнают о ней', async () => {
    fake.rpc.group_admin_list = () => [];
    const onChanged = vi.fn();
    render(<ClubGroups onChanged={onChanged} />);
    expect(await screen.findByText('Групп пока нет')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Добавить группу' }));
    save();
    expect(screen.getByRole('alert')).toHaveTextContent('Укажите название группы.');
    fireEvent.change(screen.getByLabelText('Название'), { target: { value: 'U7' } });
    venue('Поле');
    save();
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    expect(fake.rpcCalls('group_save')).toEqual([{ p_group: null, p_name: 'U7', p_location: 'Поле', p_subscription: true }]);
  });

  it('Г3, Г4: у группы с матчами название закрыто, площадка сохраняется, незаданный признак не трогается', async () => {
    fake.rpc.group_admin_list = () => [row({ name_locked: true })];
    render(<ClubGroups />);
    fireEvent.click(await screen.findByRole('button', { name: 'Изменить: U10-A' }));
    expect(screen.getByLabelText('Название')).toBeDisabled();
    expect(screen.getByText(/название не меняется/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Удалить' })).toBeNull();
    venue('Зал');
    expect(screen.getByText(/по новой площадке/)).toBeInTheDocument();
    save();
    await waitFor(() => expect(fake.rpcCalls('group_save')).toEqual([{ p_group: 'g1', p_name: 'U10-A', p_location: 'Зал', p_subscription: null }]));
  });

  it('Г2: отказ сервера виден, введенное остается', async () => {
    fake.rpc.group_save = () => ({ data: null, error: { code: '23505', message: 'group name taken' } });
    render(<ClubGroups />);
    fireEvent.click(await screen.findByRole('button', { name: 'Добавить группу' }));
    fireEvent.change(screen.getByLabelText('Название'), { target: { value: 'u10-a' } });
    save();
    expect(await screen.findByText('Группа с таким названием уже есть.')).toBeInTheDocument();
    expect(screen.getByLabelText('Название')).toHaveValue('u10-a');
  });

  it('Г5: пустая группа удаляется только после подтверждения', async () => {
    fake.rpc.group_admin_list = () => [row({ players: 0, can_delete: true })];
    render(<ClubGroups />);
    fireEvent.click(await screen.findByRole('button', { name: 'Изменить: U10-A' }));
    fireEvent.click(screen.getByRole('button', { name: 'Удалить' }));
    const d = await screen.findByRole('dialog');
    expect(fake.rpcCalls('group_delete')).toEqual([]);
    fireEvent.click(within(d).getByRole('button', { name: 'Удалить' }));
    await waitFor(() => expect(fake.rpcCalls('group_delete')).toEqual([{ p_group: 'g1' }]));
  });

  it('сбой загрузки и функция не установлена: не пустой список', async () => {
    fake.rpc.group_admin_list = () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.group_admin_list' } });
    render(<ClubGroups />);
    expect(await screen.findByText(/еще не установлена в базе/)).toBeInTheDocument();
    expect(screen.queryByText('Групп пока нет')).toBeNull();
  });
});
