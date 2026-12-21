import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { backStack } from '../nav/backStack';
import PlayerEdit, { type PlayerForm } from './PlayerEdit';

// Условия: docs/PLAYER_GROUP_TRANSFER_ACCEPTANCE.md, П1-П7 (миграция 0364).
const groups = [{ id: 'g1', name: 'U9-A' }, { id: 'g2', name: 'Isani' }];
const initial: PlayerForm = { id: 'p1', full_name: 'Gongadze Sergey', first_name: null, last_name: null, primary_position: null, jersey_number: null, jersey_team: null, jersey_season_start: null, birth_date: null, group_id: 'g1', status: 'active' };
const preview = { from_group_id: 'g1', to_group_id: 'g2', date: '2026-12-21', current_since: '2026-11-01', month_row: 'moves', paid: 0, amount_due: 165, jersey_reset: false, ops: 0, state: 'tok1' };
const open = (init = initial, onDone = vi.fn()) => render(<PlayerEdit initial={init} groups={groups} clubId="c1" onDone={onDone} onCancel={() => {}} />);
const start = async () => {
  fireEvent.click(await screen.findByRole('button', { name: 'Перевести в другую группу' }));
  fireEvent.change(screen.getByLabelText('Новая группа'), { target: { value: 'g2' } });
};

describe('Перевод игрока в другую группу (0364)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-21T09:00:00Z')); // 21 декабря в Тбилиси
    fake.db.player_group_history = [{ player_id: 'p1', group_id: 'g1', valid_from: '2026-11-01', valid_to: null }];
    fake.rpc.player_transfer_group = () => preview;
  });
  afterEach(() => vi.useRealTimers());

  it('П1: у существующего игрока поле «Группа» только для чтения и есть кнопка перевода; у нового поле работает', async () => {
    open();
    expect(await screen.findByRole('button', { name: 'Перевести в другую группу' })).toBeInTheDocument();
    expect((screen.getByLabelText('Группа') as HTMLSelectElement).disabled).toBe(true);
  });
  it('П1: у нового игрока кнопки перевода нет, поле «Группа» работает', () => {
    open({ ...initial, id: undefined });
    expect(screen.queryByRole('button', { name: 'Перевести в другую группу' })).toBeNull();
    expect((screen.getByLabelText('Группа') as HTMLSelectElement).disabled).toBe(false);
  });
  it('П2: дата по умолчанию сегодня, границы от дня после начала группы до сегодня; текущая группа не предлагается', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Перевести в другую группу' }));
    const input = screen.getByLabelText('Дата перевода') as HTMLInputElement;
    expect(input.value).toBe('2026-12-21');
    expect(input.max).toBe('2026-12-21');
    await waitFor(() => expect(input.min).toBe('2026-11-02'));
    const options = Array.from((screen.getByLabelText('Новая группа') as HTMLSelectElement).options).map(o => o.textContent);
    expect(options).toEqual(['Выберите группу', 'Isani']);
  });
  it('П2/П3: предпросмотр вызывает функцию с apply = false и показывает, что месяц перейдет; «Перевести» только после него', async () => {
    open();
    await start();
    expect(screen.queryByRole('button', { name: 'Перевести' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Показать, что изменится' }));
    expect(await screen.findByText(/Из U9-A в Isani с 21\.12\.2026/)).toBeInTheDocument();
    expect(screen.getByText(/Абонемент за текущий месяц перейдет в Isani/)).toBeInTheDocument();
    expect(fake.rpcCalls('player_transfer_group')).toEqual([{ p: 'p1', new_group: 'g2', d: '2026-12-21', apply: false }]);
    fireEvent.change(screen.getByLabelText('Дата перевода'), { target: { value: '2026-12-20' } });
    expect(screen.queryByRole('button', { name: 'Перевести' })).toBeNull();
  });
  it('П3: платеж за месяц и сброс номера показываются в предпросмотре', async () => {
    fake.rpc.player_transfer_group = () => ({ ...preview, month_row: 'stays', paid: 0, ops: 2, jersey_reset: true });
    open();
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Показать, что изменится' }));
    expect(await screen.findByText(/есть операции оплаты \(2, итого 0 ₾\): месяц остается в U9-A/)).toBeInTheDocument();
    expect(screen.getByText(/Игровой номер будет снят/)).toBeInTheDocument();
  });
  it('П4: подтверждение с датой, затем apply = true и закрытие формы', async () => {
    const onDone = vi.fn();
    open(initial, onDone);
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Показать, что изменится' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Перевести' }));
    expect(await screen.findByText('Перевести Gongadze Sergey в Isani с 21.12.2026?')).toBeInTheDocument();
    expect(fake.rpcCalls('player_transfer_group').length).toBe(1);
    const dialog = screen.getByRole('dialog');
    fireEvent.click(Array.from(dialog.querySelectorAll('button')).find(b => b.textContent === 'Перевести')!);
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(fake.rpcCalls('player_transfer_group')[1]).toEqual({ p: 'p1', new_group: 'g2', d: '2026-12-21', apply: true, expect: 'tok1' });
  });
  it('П4: отмена подтверждения ничего не применяет', async () => {
    open();
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Показать, что изменится' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Перевести' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(Array.from(dialog.querySelectorAll('button')).find(b => b.textContent === 'Отмена')!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.rpcCalls('player_transfer_group').length).toBe(1);
  });
  it('П5: сбой применения показывает понятный текст без внутренних деталей, кнопка не зависает', async () => {
    fake.rpc.player_transfer_group = (a: { apply: boolean }) => (a.apply ? { error: { message: 'boom secret', code: 'XX000' } } : preview);
    open();
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Показать, что изменится' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Перевести' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(Array.from(dialog.querySelectorAll('button')).find(b => b.textContent === 'Перевести')!);
    await waitFor(() => expect(document.querySelector('p.error, [role="alert"]')).not.toBeNull());
    expect(screen.queryByText(/boom secret/)).toBeNull();
    expect((screen.getByRole('button', { name: 'Показать, что изменится' }) as HTMLButtonElement).disabled).toBe(false);
  });
  it('П8: сервер отклонил применение (данные изменились): предпросмотр сбрасывается, показано понятное сообщение, повторное применение невозможно', async () => {
    fake.rpc.player_transfer_group = (a: { apply: boolean }) => (a.apply ? { error: { message: 'state changed', code: '40001' } } : preview);
    open();
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Показать, что изменится' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Перевести' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(Array.from(dialog.querySelectorAll('button')).find(b => b.textContent === 'Перевести')!);
    expect(await screen.findByText(/Данные изменились/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Перевести' })).toBeNull();
    expect(screen.queryByText(/Из U9-A в Isani/)).toBeNull();
  });
  it('П6: если функции в базе нет, остается прежнее поле «Группа»', async () => {
    fake.rpc.player_transfer_group = () => ({ error: { message: 'Could not find the function public.player_transfer_group(p, new_group, d, apply) in the schema cache', code: 'PGRST202' } });
    open();
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Показать, что изменится' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Перевести в другую группу' })).toBeNull());
    expect((screen.getByLabelText('Группа') as HTMLSelectElement).disabled).toBe(false);
  });
  it('П7: системная «Назад» закрывает панель перевода, обработчик снимается', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Перевести в другую группу' }));
    const before = backStack().size();
    expect(backStack().invoke()).toBe(true);
    await waitFor(() => expect(screen.queryByLabelText('Новая группа')).toBeNull());
    expect(backStack().size()).toBe(before - 1);
  });
  it('П3: при несохраненных правках формы перевод недоступен', async () => {
    open();
    await screen.findByRole('button', { name: 'Перевести в другую группу' });
    fireEvent.change(screen.getByLabelText('Дата рождения'), { target: { value: '2017-03-10' } });
    expect((screen.getByRole('button', { name: 'Перевести в другую группу' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('Сначала сохраните или отмените изменения в форме.')).toBeInTheDocument();
  });
});
