import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import EventFees from './EventFees';

function seed() {
  fake.rpc.match_fees_list = () => [
    { player_id: 'p1', full_name: 'Иванов Петр', group_name: 'U9', due: 20, paid: 0 },
    { player_id: 'p2', full_name: 'Сидоров Ян', group_name: 'U9', due: 20, paid: 20 },
    { player_id: 'p3', full_name: 'Петров Иван', group_name: 'U9', due: 20, paid: 5 },
  ];
  fake.rpc.match_payments_list = () => [];
  fake.rpc.match_pay_req = () => null;
}

describe('взносы: вид сумм', () => {
  it('знак ₾ отделен от суммы неразрывным пробелом и не переносится отдельно', async () => {
    seed();
    render(<EventFees eventId="m1" mode="match" reloadKey={0} onChanged={() => {}} />);
    await screen.findByText('Иванов Петр');
    expect(document.body.textContent).toContain('К оплате 20\u00A0₾ · оплачено 0\u00A0₾');
    expect(document.body.textContent).not.toMatch(/\d ₾/);
  });
});

describe('взносы отмененного турнира (0270)', () => {
  it('долгов нет, принять оплату и менять суммы нельзя; оплатившим подсказан возврат', async () => {
    seed();
    fake.rpc.event_fees = () => [
      { player_id: 'p1', full_name: 'Иванов Петр', group_name: 'U9', due: 120, paid: 0 },
      { player_id: 'p2', full_name: 'Сидоров Ян', group_name: 'U9', due: 120, paid: 120 },
    ];
    fake.rpc.event_payments = () => [];
    fake.rpc.fee_discounts = () => [];
    render(<EventFees eventId="e1" reloadKey={0} cancelled onChanged={() => {}} />);
    expect(await screen.findByText(/Турнир отменен: долги по взносам не начисляются/)).toBeInTheDocument();
    expect(screen.queryByText(/Долг/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Не оплачено всего/)).not.toBeInTheDocument();
    expect(screen.queryByText('Иванов Петр')).not.toBeInTheDocument();
    expect(screen.getByText('Сидоров Ян')).toBeInTheDocument();
    expect(screen.getByText('Нужен возврат')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Принять оплату' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Скидка|Изменить сумму/ })).not.toBeInTheDocument();
  });
});

describe('взносы: скидка у оплаченного', () => {
  it('администратор видит «Изменить сумму» у полностью оплаченного взноса и меняет сумму; тренер кнопки не видит', async () => {
    seed();
    fake.rpc.event_discount = () => null;
    fake.rpc.event_fees = () => [{ player_id: 'p2', full_name: 'Сидоров Ян', group_name: 'U9', due: 200, paid: 200 }];
    fake.rpc.event_payments = () => [];
    fake.rpc.fee_discounts = () => [];
    const { unmount } = render(<EventFees eventId="e1" reloadKey={0} onChanged={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Изменить сумму: Сидоров Ян' }));
    expect(screen.queryByLabelText('Платит: Сидоров Ян')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Сумма к оплате'), { target: { value: '100' } });
    fireEvent.click(screen.getByRole('button', { name: 'Применить' }));
    fireEvent.change(await screen.findByLabelText(/Причина/), { target: { value: 'отыграл половину чемпионата' } });
    fireEvent.click(screen.getByRole('button', { name: 'Изменить сумму' }));
    await waitFor(() => expect(fake.rpcCalls('event_discount')).toHaveLength(1));
    expect(fake.rpcCalls('event_discount')[0]).toMatchObject({ t: 'e1', pid: 'p2', due: 100, why: 'отыграл половину чемпионата' });
    unmount();
    render(<EventFees eventId="e1" reloadKey={0} coach onChanged={() => {}} />);
    await screen.findByText('Сидоров Ян');
    expect(screen.queryByRole('button', { name: 'Изменить сумму: Сидоров Ян' })).not.toBeInTheDocument();
  });
});

describe('освободить от взноса турнира', () => {
  it('администратор освобождает неоплатившего: уходит event_discount с суммой 0 и причиной; у оплатившего, в матче, у тренера и в отмененном турнире кнопки нет', async () => {
    seed();
    fake.rpc.event_discount = () => null;
    fake.rpc.event_fees = () => [
      { player_id: 'p1', full_name: 'Иванов Петр', group_name: 'U9', due: 100, paid: 0 },
      { player_id: 'p2', full_name: 'Сидоров Ян', group_name: 'U9', due: 100, paid: 100 },
      { player_id: 'p3', full_name: 'Петров Иван', group_name: 'U9', due: 100, paid: 30 },
    ];
    fake.rpc.event_payments = () => [];
    fake.rpc.fee_discounts = () => [];
    const first = render(<EventFees eventId="e1" reloadKey={0} onChanged={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Освободить от взноса: Иванов Петр' }));
    fireEvent.change(await screen.findByLabelText(/Причина/), { target: { value: 'освобожден решением клуба' } });
    fireEvent.click(screen.getByRole('button', { name: 'Освободить' }));
    await waitFor(() => expect(fake.rpcCalls('event_discount')).toHaveLength(1));
    expect(fake.rpcCalls('event_discount')[0]).toEqual({ t: 'e1', pid: 'p1', due: 0, why: 'освобожден решением клуба' });
    expect(screen.queryByRole('button', { name: 'Освободить от взноса: Сидоров Ян' })).not.toBeInTheDocument(); // оплачено
    expect(screen.queryByRole('button', { name: 'Освободить от взноса: Петров Иван' })).not.toBeInTheDocument(); // частично оплачено
    first.unmount();
    render(<EventFees eventId="e1" reloadKey={0} coach onChanged={() => {}} />);
    await screen.findByText('Иванов Петр');
    expect(screen.queryByRole('button', { name: /Освободить от взноса/ })).not.toBeInTheDocument();
  });

  it('в матче кнопки «Освободить» нет (там «Убрать из взноса»)', async () => {
    seed();
    render(<EventFees eventId="m1" mode="match" reloadKey={0} onChanged={() => {}} />);
    await screen.findByText('Иванов Петр');
    expect(screen.queryByRole('button', { name: /Освободить от взноса/ })).not.toBeInTheDocument();
  });
});

describe('взносы: скидка у оплаченного (матч и нулевой взнос)', () => {
  it('матч: у оплаченного взноса «Скидка» есть, уходит match_discount; у «Без взноса» и у тренера кнопки нет', async () => {
    fake.rpc.match_fees_list = () => [
      { player_id: 'p2', full_name: 'Сидоров Ян', group_name: 'U9', due: 20, paid: 20 },
      { player_id: 'p4', full_name: 'Орлов Глеб', group_name: 'U9', due: 0, paid: 0 },
    ];
    fake.rpc.match_payments_list = () => [];
    fake.rpc.match_discount = () => null;
    fake.rpc.fee_discounts = () => [];
    const { unmount } = render(<EventFees eventId="m1" mode="match" reloadKey={0} onChanged={() => {}} />);
    expect(await screen.findByText('Без взноса')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Скидка: Орлов Глеб' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Изменить сумму: Сидоров Ян' }));
    fireEvent.change(screen.getByLabelText('Сумма к оплате'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Применить' }));
    fireEvent.change(await screen.findByLabelText(/Причина/), { target: { value: 'не доиграл матч' } });
    fireEvent.click(screen.getByRole('button', { name: 'Изменить сумму' }));
    await waitFor(() => expect(fake.rpcCalls('match_discount')).toHaveLength(1));
    expect(fake.rpcCalls('match_discount')[0]).toMatchObject({ m: 'm1', pid: 'p2', due: 10, why: 'не доиграл матч' });
    unmount();
    render(<EventFees eventId="m1" mode="match" coach reloadKey={0} onChanged={() => {}} />);
    await screen.findByText('Сидоров Ян');
    expect(screen.queryByRole('button', { name: 'Изменить сумму: Сидоров Ян' })).not.toBeInTheDocument();
  });
});

describe('взносы: подпись измененной суммы', () => {
  it('у оплаченного взноса запись об изменении называется «Сумма изменена», у неоплаченного «Скидка»', async () => {
    fake.rpc.event_fees = () => [
      { player_id: 'p2', full_name: 'Сидоров Ян', group_name: 'U9', due: 100, paid: 100 },
      { player_id: 'p1', full_name: 'Иванов Петр', group_name: 'U9', due: 150, paid: 0 },
    ];
    fake.rpc.event_payments = () => [];
    fake.rpc.fee_discounts = () => [
      { player_id: 'p2', old_amount: 200, new_amount: 100, reason: 'половина чемпионата', by_name: 'Админ', at: '2026-11-20T10:00:00Z' },
      { player_id: 'p1', old_amount: 200, new_amount: 150, reason: 'скидка семье', by_name: 'Админ', at: '2026-11-20T10:00:00Z' },
    ];
    render(<EventFees eventId="e1" reloadKey={0} onChanged={() => {}} />);
    expect(await screen.findByText(/^Сумма изменена: было 200 ₾, стало 100 ₾ · половина чемпионата/)).toBeInTheDocument();
    expect(screen.getByText(/^Скидка: было 200 ₾, стало 150 ₾ · скидка семье/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Скидка: Иванов Петр' })).toBeInTheDocument();
  });
});

describe('взносы матча: массовая оплата', () => {
  it('«Выбрать всех должников» отмечает только тех, у кого есть долг; оплата уходит всем выбранным', async () => {
    seed();
    render(<EventFees eventId="m1" mode="match" reloadKey={0} onChanged={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Выбрать всех должников' }));
    expect(screen.getByLabelText('Платит: Иванов Петр')).toBeChecked();
    expect(screen.getByLabelText('Платит: Петров Иван')).toBeChecked();
    const paidBox = screen.queryByLabelText('Платит: Сидоров Ян') as HTMLInputElement | null;
    expect(paidBox === null || !paidBox.checked).toBe(true); // уже оплатил: отметки нет (или поля нет совсем)
    fireEvent.change(screen.getByLabelText(/^Способ/), { target: { value: 'Наличные' } });
    fireEvent.click(screen.getByRole('button', { name: 'Записать оплату (2)' }));
    await waitFor(() => expect(fake.rpcCalls('match_pay_req')).toHaveLength(1));
    expect(fake.rpcCalls('match_pay_req')[0]).toMatchObject({ m: 'm1', ids: ['p1', 'p3'], amt: null, mth: 'Наличные' });
  });

  it('ключ запроса (#877): повтор после ошибки с теми же данными уходит с тем же ключом, повтор из базы показан, после успеха новый ключ', async () => {
    seed();
    let n = 0;
    fake.rpc.match_pay_req = () => (++n === 1 ? { error: { message: 'Failed to fetch' } } : n === 2 ? { paid: 2, duplicate: true } : { paid: 1, duplicate: false });
    render(<EventFees eventId="m1" mode="match" reloadKey={0} onChanged={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Выбрать всех должников' }));
    fireEvent.change(screen.getByLabelText(/^Способ/), { target: { value: 'Наличные' } });
    fireEvent.click(screen.getByRole('button', { name: 'Записать оплату (2)' }));
    await waitFor(() => expect(fake.rpcCalls('match_pay_req')).toHaveLength(1));
    fireEvent.click(await screen.findByRole('button', { name: 'Записать оплату (2)' }));
    await waitFor(() => expect(fake.rpcCalls('match_pay_req')).toHaveLength(2));
    const [a, b] = fake.rpcCalls('match_pay_req');
    expect(a.req).toBeTruthy();
    expect(b.req).toBe(a.req);
    expect(await screen.findByText('Эта оплата уже была записана ранее, вторая не создана.')).toBeInTheDocument();
    fireEvent.click(await screen.findByLabelText('Платит: Иванов Петр'));
    fireEvent.click(screen.getByRole('button', { name: 'Записать оплату (1)' }));
    await waitFor(() => expect(fake.rpcCalls('match_pay_req')).toHaveLength(3));
    expect(fake.rpcCalls('match_pay_req')[2].req).not.toBe(a.req);
  });

  it('«Снять выбор» очищает отметки; без должников кнопка выбора недоступна', async () => {
    seed();
    const { unmount } = render(<EventFees eventId="m1" mode="match" reloadKey={0} onChanged={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Выбрать всех должников' }));
    fireEvent.click(screen.getByRole('button', { name: 'Снять выбор' }));
    expect(screen.getByLabelText('Платит: Иванов Петр')).not.toBeChecked();
    unmount();
    fake.rpc.match_fees_list = () => [{ player_id: 'p2', full_name: 'Сидоров Ян', group_name: 'U9', due: 20, paid: 20 }];
    render(<EventFees eventId="m1" mode="match" reloadKey={0} onChanged={() => {}} />);
    expect(await screen.findByRole('button', { name: 'Выбрать всех должников' })).toBeDisabled();
  });
});
