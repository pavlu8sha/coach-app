import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { setLangForTests } from '../i18n';
import Individual from './Individual';

// Условия приемки: docs/acceptance/ind-session-capacity-2026-12-14.md (М11)
const future = '2099-01-10T12:00:00';

function seed(capacity: number | null) {
  fake.db.individual_sessions = [{ id: 's1', starts_at: future, topic: 'Дриблинг', goalkeepers: false, capacity, individual_bookings: [] }];
  fake.db.individual_bookings = [];
}
const open = async () => {
  render(<Individual />);
  fireEvent.click(await screen.findByText('10.01.2099 12:00 · Индивидуальные'));
  return (await screen.findByLabelText(/^Мест на этом занятии/)) as HTMLInputElement;
};

afterEach(() => setLangForTests(null));

describe('карточка занятия: свое число мест', () => {
  it('М11: поле показывает свое число; сохранение уходит в ind_set_capacity', async () => {
    seed(3);
    fake.rpc.ind_set_capacity = () => 0;
    const f = await open();
    expect(f.value).toBe('3');
    fireEvent.change(f, { target: { value: '4' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить места' }));
    await waitFor(() => expect(fake.rpcCalls('ind_set_capacity')).toEqual([{ s: 's1', cap: 4 }]));
    expect(await screen.findByText('Число мест сохранено.')).toBeInTheDocument();
  });

  it('М1: пустое поле возвращает лимит из настроек клуба (cap: null)', async () => {
    seed(null);
    fake.rpc.ind_set_capacity = () => 0;
    const f = await open();
    expect(f.value).toBe('');
    expect(screen.getByText('Пусто: лимит из настроек клуба.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить места' }));
    await waitFor(() => expect(fake.rpcCalls('ind_set_capacity')).toEqual([{ s: 's1', cap: null }]));
  });

  it('М4: записано больше нового лимита — сообщение, на сколько', async () => {
    seed(null);
    fake.rpc.ind_set_capacity = () => 2;
    fireEvent.change(await open(), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить места' }));
    expect(await screen.findByText('Число мест сохранено, но записано на 2 больше. Записи не удалены: решите, кого убрать.')).toBeInTheDocument();
  });

  it('М7: 0, 101 и дробное не отправляются', async () => {
    seed(null);
    fake.rpc.ind_set_capacity = () => 0;
    const f = await open();
    for (const v of ['0', '101', '2.5']) {
      fireEvent.change(f, { target: { value: v } });
      fireEvent.click(screen.getByRole('button', { name: 'Сохранить места' }));
      expect(await screen.findByText('Число мест: целое от 1 до 100.')).toBeInTheDocument();
    }
    expect(fake.rpcCalls('ind_set_capacity')).toHaveLength(0);
  });

  it('М11: ошибка сервера показывается', async () => {
    seed(null);
    fake.rpc.ind_set_capacity = () => ({ data: null, error: { message: 'bad capacity' } });
    fireEvent.change(await open(), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить места' }));
    expect(await screen.findByText('Число мест: целое от 1 до 100.')).toBeInTheDocument();
  });

  it('М11: на английском', async () => {
    setLangForTests('en');
    seed(null);
    fake.rpc.ind_set_capacity = () => 0;
    render(<Individual />);
    fireEvent.click(await screen.findByText(/10\.01\.2099 12:00/));
    expect(await screen.findByLabelText(/^Spots in this session/)).toBeInTheDocument();
    expect(screen.getByText('Empty: club setting applies.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save spots' }));
    expect(await screen.findByText('Number of spots saved.')).toBeInTheDocument();
  });
});
