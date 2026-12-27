import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import About from './About';
import { fake } from '../test/fakeSupabase';

// #652 этап 7в: в «О клубе → Экипировка» родителю две кнопки: заказ в приложении и вопрос админу; гостю один чат.
const openEquipment = async () => {
  fake.db.equipment_catalog = [{kit:'Тренировочный комплект',price:100,valid_from:'2025-01-01'}];
  fake.rpc.eq_kit_sizes=()=>[{kit:'Тренировочный комплект',size:'128',sort:1}];
  fireEvent.click(screen.getByRole('button', { name: /^Экипировка/ }));
  await screen.findByRole('button', {name:/Тренировочный комплект/});
};
const CHAT = 'https://t.me/fc_kickstart_tbs_admin';

describe('Кнопка «Заказать» в «О клубе → Экипировка»', () => {
  it('родитель (onOrder): «Заказать в приложении» открывает заказ, «Спросить админа» ведет в чат; прежней «Заказать» нет', async () => {
    const onOrder = vi.fn();
    render(<About role="parent" cabinet onOrder={onOrder} onChangeRole={() => undefined} />);
    await openEquipment();
    const inApp = screen.getAllByRole('button', { name: 'Заказать в приложении' });
    expect(inApp.length).toBeGreaterThan(0);
    fireEvent.click(inApp[0]);
    expect(onOrder).toHaveBeenCalledTimes(1);
    const ask = screen.getAllByRole('link', { name: 'Спросить админа' });
    expect(ask[0]).toHaveAttribute('href', CHAT);
    expect(screen.queryByRole('link', { name: 'Заказать' })).toBeNull();
  });

  it('без onOrder (гость, превью): прежняя ссылка «Заказать» в чат, кнопки приложения нет', async () => {
    render(<About role="parent" cabinet onChangeRole={() => undefined} />);
    await openEquipment();
    expect(screen.getAllByRole('link', { name: 'Заказать' })[0]).toHaveAttribute('href', CHAT);
    expect(screen.queryByRole('button', { name: 'Заказать в приложении' })).toBeNull();
  });

  it('карточка товара у родителя: те же две кнопки', async () => {
    render(<About role="parent" cabinet onOrder={() => undefined} onChangeRole={() => undefined} />);
    await openEquipment();
    fireEvent.click(screen.getAllByRole('button', { name: /Тренировочный комплект/ })[0]);
    expect(screen.getByRole('button', { name: 'Заказать в приложении' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Спросить админа' })).toHaveAttribute('href', CHAT);
  });
});

describe('Переход из «Профиль → О клубе → Экипировка» к заказу', () => {
  it('«Заказать в приложении» открывает экран «Экипировка» родителя, «Назад» возвращает в раздел', async () => {
    const { NavProvider, NavRoot } = await import('../nav');
    const { fake } = await import('../test/fakeSupabase');
    const Profile = (await import('./Profile')).default;
    fake.db.users = [{ id: 'u', notifications_enabled: true }];
    fake.rpc.eq_parent_orders = () => ({ enabled: true, orders: [] });
    fake.rpc.my_children = () => [{ player_id: 'p1', full_name: 'Аня' }]; // без ребенка экран предлагает его подключить (#1265)
    render(<NavProvider initial="profile"><NavRoot root="profile"><Profile /></NavRoot></NavProvider>);
    fireEvent.click(await screen.findByRole('button', { name: /^О клубе/ }));
    await openEquipment();
    fireEvent.click(screen.getAllByRole('button', { name: 'Заказать в приложении' })[0]);
    expect(await screen.findByText('Заказов пока нет')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Назад/ }));
    expect(await screen.findAllByRole('button', { name: 'Заказать в приложении' })).not.toHaveLength(0);
  });
});
