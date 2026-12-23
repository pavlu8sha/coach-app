import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import EventFees from './EventFees';

// Условия приемки: docs/MATCH_FEE_AFTER_START_ACCEPTANCE.md (п. 10)
const realNow = Date.now.bind(Date);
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

  // #887: часы устройства не решают, начался ли матч (docs/acceptance/match-887-server-start-time.md, п. 3, 5)
  it('часы устройства спешат: по серверу матч еще не начался, формы «Назначить игравшим» нет', async () => {
    seed({ fee: null, starts_at: future, lifecycle_status: 'published' });
    let release!: (v: string) => void;
    fake.rpc.server_now = () => new Promise<string>(resolve => { release = resolve; });
    vi.spyOn(Date, 'now').mockImplementation(() => realNow() + 5 * 3600_000);
    await open();
    expect(await screen.findByRole('button', { name: 'Назначить игравшим' })).toBeDisabled(); // nonblocking fallback while the server clock is pending
    await waitFor(() => expect(release).toBeDefined());
    await act(async () => release(new Date(realNow()).toISOString()));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Назначить игравшим' })).toBeNull());
    expect(await screen.findByText(/Укажите взнос в разделе «Состав и ответы»/)).toBeInTheDocument();
    expect(fake.rpcCalls('server_now')).toHaveLength(1);
  });

  it('часы устройства отстают: по серверу матч начался, форма есть', async () => {
    seed({ fee: null, starts_at: past, lifecycle_status: 'published' });
    vi.spyOn(Date, 'now').mockImplementation(() => realNow() - 5 * 3600_000);
    fake.rpc.server_now = () => new Date(realNow()).toISOString();
    await open();
    expect(await screen.findByRole('button', { name: 'Назначить игравшим' })).toBeInTheDocument(); // ответ часов приходит после данных
    expect(fake.rpcCalls('server_now')).toHaveLength(1);
  });

  it('функции server_now нет (0358 не применена): как раньше, по часам устройства', async () => {
    seed({ fee: null, starts_at: past, lifecycle_status: 'published' });
    fake.rpc.server_now = () => ({ error: { code: 'PGRST202', message: 'Could not find the function public.server_now without parameters in the schema cache' } });
    await open();
    expect(screen.getByRole('button', { name: 'Назначить игравшим' })).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('schema cache');
  });

  // замечания проверки PR #1342: часы сервера не задерживают экран, начало матча без перезагрузки
  it('запрос часов сервера завис: взносы показываются сразу, по часам устройства', async () => {
    seed({ fee: null, starts_at: past, lifecycle_status: 'published' }, [{ player_id: 'p1', full_name: 'Иванов Петр', group_name: 'U9', due: 20, paid: 0 }]);
    fake.rpc.server_now = () => new Promise(() => {});
    await open();
    expect(await screen.findByText('Иванов Петр')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Назначить игравшим' })).toBeInTheDocument();
  });

  it('матч начинается, пока экран открыт: форма появляется без перезагрузки', async () => {
    seed({ fee: null, starts_at: new Date(realNow() + 400).toISOString(), lifecycle_status: 'published' });
    fake.rpc.server_now = () => new Date(realNow()).toISOString();
    await open();
    expect(screen.queryByRole('button', { name: 'Назначить игравшим' })).toBeNull();
    expect(await screen.findByRole('button', { name: 'Назначить игравшим' }, { timeout: 2500 })).toBeInTheDocument();
  });
});

