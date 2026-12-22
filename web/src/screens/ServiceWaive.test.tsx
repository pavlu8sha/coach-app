import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { today } from '../lib/coach';
import OwnVisits from './OwnVisits';
import Extra from './Extra';
import Payments from './Payments';
import Booking from './Booking';
import { setLangForTests } from '../i18n';

// #723: закрытие без оплаты (docs/SERVICE_WAIVE_723_ACCEPTANCE.md, З8, З13–З15)
const visit = (over: Record<string, unknown> = {}) => ({ session_id: 'sid-1', player_id: 'p1', amount: 20, paid: false, paid_amount: null, method: null, players: { full_name: 'Иванов Петр' }, ...over });
const waivedVisit = visit({ paid: true, paid_amount: 0, waived_reason: 'individual', waived_comment: 'Травма', waived_at: '2026-11-12T10:00:00Z', waiver: { display_name: 'Павел' } });

function seedOwn(rows: Record<string, unknown>[]) {
  fake.db.sessions = [{ id: 'sid-1', group_id: 'g1', source_key: `ATT|${today()}` }];
  fake.db.own_visits = rows.map(({ waived_reason, waived_comment, waived_at, waiver, ...row }) => row);
  fake.rpc.service_waive_state = ({ p_kind, p_session_ids, p_include_details, p_include_payments }) => {
    expect(p_kind).toBe('own_visit');
    expect(p_session_ids).toEqual(['sid-1']);
    return { readable: ['sid-1'], manageable: p_include_details ? ['sid-1'] : [],
      payments: p_include_payments ? rows.map(({ session_id, player_id, paid, paid_amount, method }) => ({ session_id, player_id, paid, paid_amount, method })) : [],
      rows: rows.filter(r => r.waived_reason).map(({ session_id, player_id, waived_reason, waived_comment, waived_at, waiver }) =>
        p_include_details ? { session_id, player_id, waived_reason, waived_comment, waived_at, waiver } : { session_id, player_id }) };
  };
  fake.rpc.own_visit_set_paid = () => null;
  fake.rpc.own_visit_waive = () => null;
}

describe('#723 «Оплата за визит»: закрыть без оплаты', () => {
  it('З14: кнопку видит только администратор; индивидуальное освобождение требует причину; уходит own_visit_waive', async () => {
    seedOwn([visit()]);
    const { unmount } = render(<OwnVisits gid="g1" date={today()} />);
    expect(await screen.findByText('Иванов Петр')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Закрыть без оплаты' })).toBeNull();
    unmount();
    render(<OwnVisits gid="g1" date={today()} admin />);
    fireEvent.click(await screen.findByRole('button', { name: 'Закрыть без оплаты' }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText(/Это не оплата/)).toBeInTheDocument();
    fireEvent.click(within(dlg).getByLabelText('Индивидуальное освобождение от оплаты'));
    const confirm = within(dlg).getByRole('button', { name: 'Закрыть без оплаты' });
    expect(confirm).toBeDisabled();
    fireEvent.change(within(dlg).getByLabelText('Причина (обязательно)'), { target: { value: '  Травма ' } });
    expect(confirm).toBeEnabled();
    fireEvent.click(confirm);
    await waitFor(() => expect(fake.rpcCalls('own_visit_waive')).toEqual([{ s: 'sid-1', p: 'p1', reason: 'individual', cmt: 'Травма' }]));
    expect(fake.rpcCalls('own_visit_set_paid')).toEqual([]);
  });

  it('З14: по решению клуба причина не нужна; «Отмена» ничего не отправляет', async () => {
    seedOwn([visit()]);
    render(<OwnVisits gid="g1" date={today()} admin />);
    fireEvent.click(await screen.findByRole('button', { name: 'Закрыть без оплаты' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отмена' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(fake.rpcCalls('own_visit_waive')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'Закрыть без оплаты' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Закрыть без оплаты' }));
    await waitFor(() => expect(fake.rpcCalls('own_visit_waive')).toEqual([{ s: 'sid-1', p: 'p1', reason: 'club_free', cmt: null }]));
  });

  it('З14: закрытый визит: статус, основание, причина, кто и когда; «Снять закрытие» вместо «Отменить оплату»', async () => {
    seedOwn([waivedVisit]);
    render(<OwnVisits gid="g1" date={today()} admin />);
    expect(await screen.findByText('Закрыто без оплаты')).toBeInTheDocument();
    expect(screen.getByText('Закрыто без оплаты: Индивидуальное освобождение от оплаты · Травма · Павел · 12.11.2026')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Отменить оплату' })).toBeNull();
    expect(screen.queryByText(/Оплачено/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Снять закрытие' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Снять закрытие' }));
    await waitFor(() => expect(fake.rpcCalls('own_visit_set_paid')).toEqual([{ s: 'sid-1', p: 'p1', is_paid: false }]));
  });

  it('ошибка сервера показана понятным текстом', async () => {
    seedOwn([visit()]);
    fake.rpc.own_visit_waive = () => ({ error: { message: 'comment required' } });
    render(<OwnVisits gid="g1" date={today()} admin />);
    fireEvent.click(await screen.findByRole('button', { name: 'Закрыть без оплаты' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Закрыть без оплаты' }));
    expect(await screen.findByText('Для индивидуального освобождения укажите причину.')).toBeInTheDocument();
  });

  it('до применения 0351 (нет RPC) визиты и оплата доступны, освобождение недоступно', async () => {
    seedOwn([visit()]);
    delete fake.rpc.service_waive_state;
    render(<OwnVisits gid="g1" date={today()} admin />);
    expect(await screen.findByText('Иванов Петр')).toBeInTheDocument();
    expect(screen.getByText('Не оплачено')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Наличные' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Закрыть без оплаты' })).toBeNull();
  });

  it('тренер видит факт закрытия, не запрашивает и не выводит причину и автора', async () => {
    seedOwn([waivedVisit]);
    render(<OwnVisits gid="g1" date={today()} />);
    expect(await screen.findByText('Закрыто без оплаты')).toBeInTheDocument();
    expect(fake.rpcCalls('service_waive_state')).toEqual([{ p_kind: 'own_visit', p_session_ids: ['sid-1'], p_include_details: false, p_include_payments: true }]);
    expect(screen.queryByText(/Травма|Павел|12.11.2026/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Снять закрытие|Отменить оплату/ })).toBeNull();
  });

  it('ошибка приватного чтения не выводит оплачено и допускает повтор', async () => {
    seedOwn([waivedVisit]);
    const restore = fake.rpc.service_waive_state;
    fake.rpc.service_waive_state = () => ({ error: { code: '42501', message: 'forbidden' } });
    render(<OwnVisits gid="g1" date={today()} admin />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('Оплачено')).toBeNull();
    fake.rpc.service_waive_state = restore;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText(/Индивидуальное освобождение от оплаты · Травма/)).toBeInTheDocument();
  });
});

function seedExtra(e1Bookings: Record<string, unknown>[]) {
  fake.db.extra_bookings = [
    ...e1Bookings.map(({ waived_reason, waived_comment, waived_at, waiver, ...b }) => ({ session_id: 'e1', attended: null, paid_amount: null, method: null, ...b })),
    { session_id: 'old', player_id: 'p1', paid: false, extra_sessions: { starts_on: '2020-01-01', amount: 30 }, players: { full_name: 'Иванов Петр' } },
  ];
  fake.db.extra_sessions = [{ id: 'e1', starts_on: '2099-01-10', amount: 30, place: 'Зал', extra_bookings: fake.db.extra_bookings.filter(b => b.session_id === 'e1') }];
  fake.rpc.service_waive_state = ({ p_kind, p_session_ids, p_include_details, p_include_payments }) => {
    expect(p_kind).toBe('extra');
    const rows = p_session_ids.includes('e1') ? e1Bookings.filter(b => !!b.waived_reason).map(({ player_id, waived_reason, waived_comment, waived_at, waiver }) =>
      p_include_details ? { session_id: 'e1', player_id, waived_reason, waived_comment, waived_at, waiver } : { session_id: 'e1', player_id }) : [];
    const payments = p_include_payments && p_session_ids.includes('e1') ? e1Bookings.map(({ player_id, paid, paid_amount, method }) =>
      ({ session_id: 'e1', player_id, paid, paid_amount: paid_amount ?? null, method: method ?? null })) : [];
    return { readable: p_session_ids, manageable: p_session_ids, rows, payments };
  };
  fake.rpc.extra_waive = () => null;
  fake.rpc.extra_set_paid = () => null;
}

describe('#723 «Дополнительные»: закрыть без оплаты', () => {
  it('З14: из вкладки «Долги» кнопкой «Без оплаты» уходит extra_waive', async () => {
    seedExtra([]);
    render(<Extra />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Долги' }));
    fireEvent.click(await screen.findByRole('button', { name: /Без оплаты: Иванов Петр/ }));
    const dlg = await screen.findByRole('dialog');
    fireEvent.change(within(dlg).getByLabelText('Комментарий (необязательно)'), { target: { value: 'Акция клуба' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Закрыть без оплаты' }));
    await waitFor(() => expect(fake.rpcCalls('extra_waive')).toEqual([{ s: 'old', p: 'p1', reason: 'club_free', cmt: 'Акция клуба' }]));
  });

  it('#1296: после закрытия последнего долга без оплаты пустое состояние не говорит, что все оплатили', async () => {
    seedExtra([]);
    // сервер закрывает долг без оплаты: запись больше не в выборке неоплаченных, денег нет
    fake.rpc.extra_waive = ({ s, p }) => { fake.db.extra_bookings = fake.db.extra_bookings.filter(b => !(b.session_id === s && b.player_id === p)); return null; };
    render(<Extra />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Долги' }));
    fireEvent.click(await screen.findByRole('button', { name: /Без оплаты: Иванов Петр/ }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Закрыть без оплаты' }));
    expect(await screen.findByText('По прошедшим тренировкам нет открытых долгов.')).toBeInTheDocument();
    expect(screen.getByText('Долгов нет')).toBeInTheDocument();
    expect(screen.queryByText(/оплатили/)).toBeNull();
    expect(fake.rpcCalls('extra_set_paid')).toEqual([]);
  });

  it('#1296: то же пустое состояние на английском', async () => {
    setLangForTests('en');
    try {
      seedExtra([]);
      fake.db.extra_bookings = fake.db.extra_bookings.filter(b => b.session_id !== 'old');
      render(<Extra />);
      fireEvent.click(await screen.findByRole('tab', { name: 'Debts' }));
      expect(await screen.findByText('No open debts for past sessions.')).toBeInTheDocument();
      expect(screen.queryByText(/has paid/)).toBeNull();
    } finally { setLangForTests(null); }
  });

  it('З14: в тренировке: закрытая запись с историей и «Снять закрытие», в «оплатили» не считается', async () => {
    seedExtra([
      { player_id: 'p1', paid: false, players: { full_name: 'Иванов Петр' } },
      { player_id: 'p2', paid: true, paid_amount: 0, waived_reason: 'club_free', waived_comment: null, waived_at: '2026-11-12T10:00:00Z', waiver: { display_name: 'Павел' }, players: { full_name: 'Сидоров Ян' } },
    ]);
    render(<Extra />);
    expect(await screen.findByText('Записано: 2, оплатили: 0, без оплаты: 1')).toBeInTheDocument();
    fireEvent.click(screen.getByText('10.01.2099 · 30 ₾'));
    const yan = (await screen.findByText('Сидоров Ян')).closest('.ks-card') as HTMLElement;
    expect(await within(yan).findByText('Без оплаты')).toBeInTheDocument();
    expect(await within(yan).findByText('Закрыто без оплаты: Бесплатное посещение по решению клуба · Павел · 12.11.2026')).toBeInTheDocument();
    expect(within(yan).queryByRole('button', { name: 'Отменить оплату' })).toBeNull();
    fireEvent.click(within(yan).getByRole('button', { name: 'Снять закрытие' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Снять закрытие' }));
    await waitFor(() => expect(fake.rpcCalls('extra_set_paid')).toEqual([{ s: 'e1', p: 'p2', is_paid: false }]));
    const ivan = screen.getByText('Иванов Петр').closest('.ks-card') as HTMLElement;
    fireEvent.click(await within(ivan).findByRole('button', { name: 'Закрыть без оплаты' }));
    const dlg = await screen.findByRole('dialog');
    fireEvent.click(within(dlg).getByLabelText('Индивидуальное освобождение от оплаты'));
    fireEvent.change(within(dlg).getByLabelText('Причина (обязательно)'), { target: { value: 'Многодетная семья' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Закрыть без оплаты' }));
    await waitFor(() => expect(fake.rpcCalls('extra_waive')).toEqual([{ s: 'e1', p: 'p1', reason: 'individual', cmt: 'Многодетная семья' }]));
  });

  it('З8: «оплата» нулем отклонена сервером: подсказка про «Закрыть без оплаты»', async () => {
    seedExtra([{ player_id: 'p1', paid: false, players: { full_name: 'Иванов Петр' } }]);
    fake.rpc.extra_set_paid = () => ({ error: { message: 'bad amount' } });
    render(<Extra />);
    fireEvent.click(await screen.findByText('10.01.2099 · 30 ₾'));
    fireEvent.change(await screen.findByLabelText('Способ оплаты'), { target: { value: 'Наличные' } });
    const ivan = (await screen.findByText('Иванов Петр')).closest('.ks-card') as HTMLElement;
    fireEvent.click(within(ivan).getByRole('button', { name: 'Отметить оплату' }));
    expect(await screen.findByText(/Сумма 0 не оплата/)).toBeInTheDocument();
  });
});

describe('#723 у родителя', () => {
  it('З15: закрытое без оплаты не входит в «К оплате» и видно в сводке', async () => {
    fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня' } }];
    fake.db.payments = [];
    fake.rpc.parent_debts = () => [];
    fake.rpc.parent_dues_with_payment_status = () => [
      { player_id: 'p1', kind: 'extra', title: 'Дополнительная тренировка, Зал', on_date: '2026-11-10', due: 30, paid: 0, debt: 0, confirmed_paid: 0, historical_paid: 0, waived: 30 },
      { player_id: 'p1', kind: 'extra', title: 'Дополнительная тренировка, Сад', on_date: '2026-11-12', due: 30, paid: 0, debt: 30, confirmed_paid: 0, historical_paid: 0, waived: 0 },
      { player_id: 'p1', kind: 'own_visit', title: 'Оплата за визит: U9', on_date: '2026-11-11', due: 20, paid: 0, debt: 0, confirmed_paid: 0, historical_paid: 0, waived: 20 },
    ];
    render(<Payments />);
    expect(await screen.findByText('К оплате: 30 ₾')).toBeInTheDocument();
    expect(screen.getByText('Закрыто без оплаты: 30 ₾')).toBeInTheDocument();
    expect(screen.getByText(/Дополнительная тренировка, Зал · 10.11.2026/)).toBeInTheDocument();
    expect(screen.getByText(/1 визит, начислено 20 ₾, закрыто без оплаты 20 ₾/)).toBeInTheDocument();
    expect(screen.queryByText('Исторические отметки')).toBeNull();
  });

  it('З13: табло записи: «Без оплаты» вместо «Оплачено», без обещания решения по оплате', async () => {
    fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня Первая' } }];
    const day = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    fake.rpc.booking_board = () => [{ kind: 'extra', session_id: 'x1', starts_at: `${day}T19:00:00`, title: 'Дополнительная тренировка', place: 'Зал', capacity: null, amount: 30, booked: ['Аня Первая'], mine: [{ player_id: 'p1', name: 'Аня Первая', paid: true, amount: 0, waived: true }] }];
    render(<Booking />);
    expect(await screen.findByText('Без оплаты')).toBeInTheDocument();
    expect(screen.queryByText('Оплачено')).toBeNull();
    expect(screen.queryByText(/Оплата сохранится/)).toBeNull();
  });
});
