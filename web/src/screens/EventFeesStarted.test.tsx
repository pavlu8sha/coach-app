import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import EventFees from './EventFees';

// Условия приемки: docs/MATCH_FEE_AFTER_START_ACCEPTANCE.md (п. 10)
const past = new Date(Date.now() - 3 * 3600_000).toISOString();
const future = new Date(Date.now() + 3 * 3600_000).toISOString();
function seed(row: Record<string, unknown>, rows: unknown[] = []) {
  fake.db.matches = [{ id: 'm1', ...row }];
  fake.rpc.match_fees_list = () => rows;
  fake.rpc.match_payments_list = () => [];
  fake.rpc.fee_discounts = () => [];
  fake.rpc.match_fee_set_started = () => 3;
}
const open = async (coach = false) => {
  render(<EventFees eventId="m1" mode="match" rsvp coach={coach} reloadKey={0} onChanged={() => {}} />);
  await screen.findByText('Взносы');
};

describe('взнос матча с подтверждением после начала', () => {
  it('администратор: матч начался, поле и «Назначить игравшим» вызывают match_fee_set_started после подтверждения', async () => {
    seed({ fee: null, starts_at: past, lifecycle_status: 'published' });
    await open();
    expect(screen.getByText(/Матч уже начался: сумму задает администратор ниже/)).toBeInTheDocument();
    expect(screen.queryByText(/Укажите взнос в разделе/)).toBeNull();
    fireEvent.change(screen.getByLabelText('Взнос с игрока, ₾'), { target: { value: '25' } });
    fireEvent.click(screen.getByRole('button', { name: 'Назначить игравшим' }));
    expect(fake.rpcCalls('match_fee_set_started')).toHaveLength(0); // до подтверждения не вызывается
    fireEvent.click(await screen.findByRole('button', { name: 'Назначить' }));
    await waitFor(() => expect(fake.rpcCalls('match_fee_set_started')).toEqual([{ m: 'm1', p_fee: 25 }]));
    expect(await screen.findByText(/Взнос назначен игравшим: 3/)).toBeInTheDocument();
  });

  it('пустая и нулевая сумма не отправляются', async () => {
    seed({ fee: null, starts_at: past, lifecycle_status: 'published' });
    await open();
    expect(screen.getByRole('button', { name: 'Назначить игравшим' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Взнос с игрока, ₾'), { target: { value: '0' } });
    fireEvent.click(screen.getByRole('button', { name: 'Назначить игравшим' }));
    expect(await screen.findByText('Укажите взнос с игрока больше нуля.')).toBeInTheDocument();
    expect(fake.rpcCalls('match_fee_set_started')).toHaveLength(0);
  });

  it('сумма уже задана: поле называется «Изменить взнос»', async () => {
    seed({ fee: 20, starts_at: past, lifecycle_status: 'published' });
    await open();
    expect(screen.getByLabelText('Изменить взнос с игрока, ₾')).toBeInTheDocument();
  });

  it('тренер не видит поля', async () => {
    seed({ fee: null, starts_at: past, lifecycle_status: 'published' });
    await open(true);
    expect(screen.queryByRole('button', { name: 'Назначить игравшим' })).toBeNull();
    expect(screen.getByText(/Укажите взнос в разделе «Состав и ответы»/)).toBeInTheDocument();
  });

  it('до начала матча и у отмененного поля нет, экран как раньше', async () => {
    seed({ fee: null, starts_at: future, lifecycle_status: 'published' });
    await open();
    expect(screen.queryByRole('button', { name: 'Назначить игравшим' })).toBeNull();
    expect(screen.getByText(/Укажите взнос в разделе «Состав и ответы»/)).toBeInTheDocument();
  });

  it('функции нет в базе: понятная подсказка', async () => {
    seed({ fee: null, starts_at: past, lifecycle_status: 'published' });
    fake.rpc.match_fee_set_started = () => ({ error: { message: 'Could not find the function public.match_fee_set_started in the schema cache' } });
    await open();
    fireEvent.change(screen.getByLabelText('Взнос с игрока, ₾'), { target: { value: '25' } });
    fireEvent.click(screen.getByRole('button', { name: 'Назначить игравшим' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Назначить' }));
    expect(await screen.findByText('Миграция 0234 еще не применена.')).toBeInTheDocument();
  });

  it('ошибка чтения матча: показано сообщение с «Повторить загрузку», «Назначить игравшим» не предлагается; после повтора кнопка появляется', async () => {
    seed({ fee: null, starts_at: past, lifecycle_status: 'published' });
    fake.errors.matches = 'network down';
    await open();
    expect(await screen.findByText(/Не удалось проверить состояние матча/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Назначить игравшим' })).toBeNull();
    expect(fake.rpcCalls('match_fee_set_started')).toHaveLength(0);
    delete fake.errors.matches;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить загрузку' }));
    expect(await screen.findByRole('button', { name: 'Назначить игравшим' })).toBeInTheDocument();
    expect(screen.queryByText(/Не удалось проверить состояние матча/)).toBeNull();
  });

  it('строки матча нет (не найдена): та же ошибка, функция не предлагается', async () => {
    seed({ fee: null, starts_at: past, lifecycle_status: 'published' });
    fake.db.matches = [];
    await open();
    expect(await screen.findByText(/Не удалось проверить состояние матча/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Назначить игравшим' })).toBeNull();
  });
});
