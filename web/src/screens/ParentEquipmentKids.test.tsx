import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import ParentEquipment, { parentEquipmentAuthEvent } from './ParentEquipment';

// #1360 (docs/acceptance/children-load-error-1360-2026-12-21.md): ошибка списка детей не равна успешному пустому ответу.
const KID = { player_id: 'p1', full_name: 'Аня', group_id: 'g1', group_name: 'U9', status: 'active' };
const open = () => { fake.rpc.eq_parent_orders = () => ({ enabled: true, orders: [] }); };
const ORDER = 'Заказать экипировку';
const FAIL = 'Не удалось загрузить список детей, поэтому оформить заказ сейчас нельзя.';

describe('«Экипировка»: список детей (#1360)', () => {
  it('Э1 успешный пустой ответ: кнопки заказа нет и ошибки нет', async () => {
    open();
    fake.rpc.my_children = () => [];
    render(<ParentEquipment onBack={() => {}} />);
    expect(await screen.findByText('Заказов пока нет')).toBeInTheDocument();
    await waitFor(() => expect(fake.rpcCalls('my_children')).toHaveLength(1));
    await new Promise(r => setTimeout(r, 10));
    expect(screen.queryByText(FAIL)).toBeNull();
    expect(screen.queryByRole('button', { name: ORDER })).toBeNull();
  });

  it('Э2 ошибка сервера: понятный текст и «Повторить» без сырого текста; повтор возвращает кнопку заказа', async () => {
    open();
    fake.rpc.my_children = () => ({ error: { message: 'function public.my_children() does not exist (42883)' } });
    const { container } = render(<ParentEquipment onBack={() => {}} />);
    expect(await screen.findByRole('alert')).toHaveTextContent(FAIL);
    expect(container.textContent).not.toMatch(/42883|my_children/);
    expect(screen.queryByRole('button', { name: ORDER })).toBeNull();
    fake.rpc.my_children = () => [KID];
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByRole('button', { name: ORDER })).toBeInTheDocument();
    expect(screen.queryByText(FAIL)).toBeNull();
  });

  it('Э3 сбой сети (отклоненный запрос): тоже ошибка с повтором, а не молчаливое исчезновение', async () => {
    open();
    fake.rpc.my_children = () => Promise.reject(new Error('Failed to fetch'));
    const { container } = render(<ParentEquipment onBack={() => {}} />);
    expect(await screen.findByText(FAIL)).toBeInTheDocument();
    expect(container.textContent).not.toContain('Failed to fetch');
    expect(screen.getByRole('button', { name: 'Повторить' })).toBeInTheDocument();
  });

  it('Э4 прием заказов закрыт: ошибку списка детей не показываем (заказать все равно нельзя)', async () => {
    fake.rpc.eq_parent_orders = () => ({ enabled: false, orders: [] });
    fake.rpc.my_children = () => ({ error: { message: 'boom' } });
    render(<ParentEquipment onBack={() => {}} />);
    expect(await screen.findByText(/Прием заказов сейчас закрыт/)).toBeInTheDocument();
    await waitFor(() => expect(fake.rpcCalls('my_children')).toHaveLength(1));
    await new Promise(r => setTimeout(r, 10));
    expect(screen.queryByText(FAIL)).toBeNull();
  });

  it('Э5 бывший ребенок (inactive) не дает оформить заказ, как раньше (#707)', async () => {
    open();
    fake.rpc.my_children = () => [{ ...KID, status: 'inactive' }];
    render(<ParentEquipment onBack={() => {}} />);
    expect(await screen.findByText('Заказов пока нет')).toBeInTheDocument();
    await waitFor(() => expect(fake.rpcCalls('my_children')).toHaveLength(1));
    await new Promise(r => setTimeout(r, 10));
    expect(screen.queryByRole('button', { name: ORDER })).toBeNull();
    expect(screen.queryByText(FAIL)).toBeNull();
  });

  it('Э6 смена аккаунта: поздний список детей прежнего пользователя не открывает заказ', async () => {
    parentEquipmentAuthEvent('SIGNED_IN', { user: { id: 'A' } });
    open();
    let release!: () => void;
    const gate = new Promise<void>(r => { release = r; });
    fake.rpc.my_children = async () => { await gate; return [KID]; };
    render(<ParentEquipment onBack={() => {}} />);
    expect(await screen.findByText('Заказов пока нет')).toBeInTheDocument();
    parentEquipmentAuthEvent('TOKEN_REFRESHED', { user: { id: 'B' } }); // пользователь сменился, пока ответ A в пути
    release();
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByRole('button', { name: ORDER })).toBeNull();
  });
});
