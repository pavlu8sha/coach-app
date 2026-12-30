import type { ReactNode } from 'react';
import { CashTestScope } from '../test/cashScope';
import { act, cleanup, fireEvent, render as rtlRender, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { resetDetachedNav } from '../nav';
import { today } from '../lib/coach';
import { DEBT_START } from '../lib/debtSeason';
import { setLangForTests } from '../i18n';
import { fake, supabase } from '../test/fakeSupabase';
import { failNth } from '../test/failNth';
import CashDesk, { PlayerDues } from './CashDesk';
import LocationCash from './LocationCash';
import { monthIso, nextMonth } from '../lib/monthFormat';

const render = (ui: ReactNode) => rtlRender(ui, { wrapper: CashTestScope });

// Дата зафиксирована в середине месяца: в первый день месяца платеж «за месяц» совпадал с сегодняшним, и тесты падали (1 ноября).
vi.useFakeTimers({ toFake: ['Date'] });
vi.setSystemTime(new Date(2026, 9, 15, 12, 0, 0));
const M = monthIso(new Date());

/** Первый запрос к таблице отвечает только после release(): так проверяются ответы, пришедшие в обратном порядке. */
function gateFirst(table: string) {
  const real = supabase.from;
  let first = true;
  let release: () => void = () => {};
  const gate = new Promise<void>(r => { release = r; });
  let markStarted!: () => void;
  const started = new Promise<void>(r => { markStarted = r; });
  const spy = vi.spyOn(supabase, 'from').mockImplementation(((t: string) => {
    const q = real(t);
    if (t !== table || !first) return q;
    first = false;
    markStarted();
    const proxy: any = new Proxy(q, {
      get(target, prop) {
        if (prop === 'then') return (res: any, rej: any) => gate.then(() => target.then(res, rej));
        const v = target[prop];
        return typeof v === 'function' ? (...a: unknown[]) => { const r = v.apply(target, a); return r === target ? proxy : r; } : v;
      },
    });
    return proxy;
  }) as any);
  return { release, started, restore: () => spy.mockRestore() };
}
function seed() {
  fake.db.players = [{ id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', groups: { name: 'U9-A' }, pay_mode: 'subscription', pay_mode_from: null, pay_mode_until: null }];
  fake.db.groups = [{ id: 'g1', name: 'U9-A', has_subscription: null }];
  fake.db.prices = [{ group_id: null, kind: 'subscription', amount: 165, valid_from: '2026-09-01', valid_to: null }];
  fake.db.payments = [{ id: 'x1', player_id: 'p1', amount: 50, paid_on: M, method: 'Наличные', players: { full_name: 'Иванов Петр' } }];
  fake.db.subscriptions = [];
  fake.db.equipment_orders = [{ id: 'o1', player_id: 'p1', ordered_on: '2026-09-10', total: 160, paid: 60, equipment_order_lines: [{ kit: 'Форма' }, { kit: 'Куртка' }] }];
  fake.db.individual_bookings = [
    { session_id: 'i1', player_id: 'p1', amount: 50, paid: false, individual_sessions: { starts_at: '2020-01-10T12:00:00', goalkeepers: true } },
    { session_id: 'i2', player_id: 'p1', amount: 50, paid: false, individual_sessions: { starts_at: '2099-01-10T12:00:00', goalkeepers: false } }, // будущее — не долг
  ];
  fake.db.extra_bookings = [{ session_id: 'e1', player_id: 'p1', paid: false, extra_sessions: { starts_on: '2020-02-01', amount: 20 } }];
  fake.db.camp_participants = [{ id: 'cp1', player_id: 'p1', amount: 850, status: 'registered', camps: { name: 'Зимний лагерь' }, camp_payments: [{ amount: 100 }] }];
  fake.db.camp_payments = [{ id: 'cp-payment', participant_id: 'cp1', amount: 100 }];
}
async function openPlayer() {
  render(<CashDesk />);
  fireEvent.change(screen.getByLabelText(/^Игрок/), { target: { value: 'Иванов' } });
  fireEvent.click(await screen.findByRole('button', { name: /^Иванов Петр.*U9-A/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Наличные' }));
}
// отмена оплаты: «⋯» у строки → пункт «Отменить оплату» (окно подтверждения открывается после него)
const rowMenu = (i = 0) => screen.getAllByRole('button', { name: 'Действия: Иванов Петр' })[i];
function cancelViaMenu(i = 0) {
  fireEvent.click(rowMenu(i));
  fireEvent.click(screen.getByRole('menuitem', { name: 'Отменить оплату' }));
}
const card = (t: string | RegExp) => screen.getByText(t).closest('.ks-card') as HTMLElement;

describe('«Прием оплат»', () => {
  it('показывает все, что к оплате, по разделам; будущие занятия не считаются долгом', async () => {
    seed();
    await openPlayer();
    expect(await screen.findByText(/к оплате: 1 035 ₾/)).toBeInTheDocument(); // 115 + 100 + 50 + 20 + 750
    for (const h of ['Абонемент', 'Экипировка', 'Индивидуальные и вратари', 'Дополнительные тренировки', 'Сборы']) expect(screen.getByRole('heading', { name: h })).toBeInTheDocument();
    expect(await screen.findByText(/Внесено 50 ₾ из 165 ₾/)).toBeInTheDocument();
    expect(screen.getByText(/Внесено 60 ₾ из 160 ₾/)).toBeInTheDocument();
    expect(screen.getByText(/Вратари 10.01.2020/)).toBeInTheDocument();
    expect(screen.queryByText(/10.01.2099/)).not.toBeInTheDocument();
  });

  it('абонемент начинается с DEBT_START; августа нет', async () => {
    seed();
    fake.db.subscriptions = [{ player_id: 'p1', month: DEBT_START, group_id: null, discount: false, written_off: false }];
    fake.db.payments = [];
    await openPlayer();
    expect(await screen.findByText(/Сентябрь 2026/)).toBeInTheDocument();
    expect(screen.getByText(/Ноябрь 2026.*\(вперед\)/)).toBeInTheDocument();
    expect(screen.queryByText(/Август 2026/)).toBeNull();
  });

  it('абонемент: частичный платеж идет в журнал со способом и датой', async () => {
    seed();
    await openPlayer();
    await screen.findByText(/Внесено 50 ₾ из 165 ₾/);
    const sub = card(/Внесено 50 ₾ из 165 ₾/);
    fireEvent.click(within(sub).getByRole('button', { name: 'Принять оплату' }));
    expect(within(sub).getByLabelText(/Сумма/)).toHaveValue('115');
    fireEvent.change(within(sub).getByLabelText(/Сумма/), { target: { value: '60' } });
    fireEvent.click(screen.getByRole('button', { name: 'Перевод' }));
    fireEvent.click(within(sub).getByRole('button', { name: 'Записать платеж' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    await waitFor(() => expect(fake.paymentAdds()).toHaveLength(1));
    expect(fake.paymentAdds()[0]).toMatchObject({ player_id: 'p1', amount: 60, method: 'Перевод', paid_on: today() });
  });

  it('локальный администратор: «Оплатить со скидкой» нет, частичный платеж записывается как обычный', async () => {
    seed();
    render(<LocationCash locations={['Isani', 'Ortachala']} />);
    fireEvent.change(await screen.findByLabelText(/^Игрок/), { target: { value: 'Иванов' } });
    fireEvent.click(await screen.findByRole('button', { name: /^Иванов Петр/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Наличные' }));
    await screen.findByText(/Внесено 50 ₾ из 165 ₾/);
    const sub = card(/Внесено 50 ₾ из 165 ₾/);
    fireEvent.click(within(sub).getByRole('button', { name: 'Принять оплату' }));
    fireEvent.change(within(sub).getByLabelText(/Сумма/), { target: { value: '60' } });
    expect(within(sub).getByRole('button', { name: 'Записать платеж' })).toBeInTheDocument();
    expect(within(sub).queryByRole('button', { name: /скидк/i })).toBeNull();
    fireEvent.click(within(sub).getByRole('button', { name: 'Записать платеж' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    await waitFor(() => expect(fake.paymentAdds()).toHaveLength(1));
    expect(fake.paymentAdds()[0]).toMatchObject({ player_id: 'p1', amount: 60 });
    expect(fake.writes('subscriptions', 'upsert')).toHaveLength(0);
  });

  it('абонемент: «Оплатить со скидкой» записывает меньшую сумму и сразу ставит скидку месяца', async () => {
    seed();
    await openPlayer();
    await screen.findByText(/Внесено 50 ₾ из 165 ₾/);
    const sub = card(/Внесено 50 ₾ из 165 ₾/);
    fireEvent.click(within(sub).getByRole('button', { name: 'Принять оплату' }));
    fireEvent.change(within(sub).getByLabelText(/Сумма/), { target: { value: '60' } });
    fireEvent.click(screen.getByRole('button', { name: 'Перевод' }));
    fireEvent.click(within(sub).getByRole('button', { name: 'Оплатить со скидкой' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Оплатить' }));
    await waitFor(() => expect(fake.writes('subscriptions', 'upsert')).toHaveLength(1));
    expect(fake.paymentAdds()[0]).toMatchObject({ player_id: 'p1', amount: 60, method: 'Перевод', for_month: M });
    expect(fake.writes('subscriptions', 'upsert')[0]).toMatchObject({ player_id: 'p1', month: M, discount: true });
  });

  it('абонемент: сервер ответил duplicate — сообщение «уже был записан», а не «Платеж записан» (#724)', async () => {
    seed();
    fake.rpc.payment_add = () => ({ data: { id: 'x1', duplicate: true } });
    await openPlayer();
    await screen.findByText(/Внесено 50 ₾ из 165 ₾/);
    const sub = card(/Внесено 50 ₾ из 165 ₾/);
    fireEvent.click(within(sub).getByRole('button', { name: 'Принять оплату' }));
    fireEvent.click(screen.getByRole('button', { name: 'Перевод' }));
    fireEvent.click(within(sub).getByRole('button', { name: 'Записать платеж' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    expect(await screen.findByText('Этот платеж уже был записан ранее, второй не создан.')).toBeInTheDocument();
    expect(screen.queryByText('Платеж записан.')).not.toBeInTheDocument();
  });

  it('абонемент: ключ, использованный с другими данными, показывается понятным текстом (#724)', async () => {
    seed();
    fake.rpc.payment_add = () => ({ error: { message: 'request id reused' } });
    await openPlayer();
    await screen.findByText(/Внесено 50 ₾ из 165 ₾/);
    const sub = card(/Внесено 50 ₾ из 165 ₾/);
    fireEvent.click(within(sub).getByRole('button', { name: 'Принять оплату' }));
    fireEvent.click(screen.getByRole('button', { name: 'Перевод' }));
    fireEvent.click(within(sub).getByRole('button', { name: 'Записать платеж' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    expect(await screen.findByText(/уже записан с другими параметрами/)).toBeInTheDocument();
    expect(screen.queryByText(/request id/)).not.toBeInTheDocument();
  });

  it('абонемент: «Оплатить со скидкой» при duplicate применяет скидку и сообщает, что платеж не создавался заново (#724)', async () => {
    seed();
    fake.rpc.payment_add = ({req, amt, d, fm, mth}) => {
      fake.db.payments.push({ id: 'duplicate-discount', player_id: 'p1', request_id: req, recorded_by: 'u', amount: amt, paid_on: d, method: mth, for_month: fm });
      return { data: { id: 'duplicate-discount', duplicate: true } };
    };
    await openPlayer();
    await screen.findByText(/Внесено 50 ₾ из 165 ₾/);
    const sub = card(/Внесено 50 ₾ из 165 ₾/);
    fireEvent.click(within(sub).getByRole('button', { name: 'Принять оплату' }));
    fireEvent.change(within(sub).getByLabelText(/Сумма/), { target: { value: '60' } });
    fireEvent.click(screen.getByRole('button', { name: 'Перевод' }));
    fireEvent.click(within(sub).getByRole('button', { name: 'Оплатить со скидкой' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Оплатить' }));
    await waitFor(() => expect(fake.writes('subscriptions', 'upsert')).toHaveLength(1));
    expect(await screen.findByText('Этот платеж уже был записан ранее, второй не создан.')).toBeInTheDocument();
  });

  it.each(['ошибка', 'обрыв связи'])('абонемент: %s при записи скидки, повтор с тем же ключом без второго платежа (#724)', async failure => {
    seed();
    let n = 0;
    fake.rpc.payment_add = ({req, amt, d, fm, mth}) => {
      if (++n === 1) fake.db.payments.push({ id: 'partial-discount', player_id: 'p1', request_id: req, recorded_by: 'u', amount: amt, paid_on: d, method: mth, for_month: fm });
      return { data: { id: 'partial-discount', duplicate: n > 1 } };
    };
    await openPlayer();
    await screen.findByText(/Внесено 50 ₾ из 165 ₾/);
    const sub = card(/Внесено 50 ₾ из 165 ₾/);
    fireEvent.click(within(sub).getByRole('button', { name: 'Принять оплату' }));
    fireEvent.change(within(sub).getByLabelText(/Сумма/), { target: { value: '60' } });
    fireEvent.click(screen.getByRole('button', { name: 'Перевод' }));
    fireEvent.click(within(sub).getByRole('button', { name: 'Оплатить со скидкой' }));
    if (failure === 'обрыв связи') fake.rejectsNext.subscriptions = 'Failed to fetch';
    else fake.errors.subscriptions = 'boom';
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Оплатить' }));
    expect(await screen.findByText(failure === 'обрыв связи' ? /Платеж записан. Ответ по скидке не получен/ : /Платеж записан, но скидку не применили/)).toBeInTheDocument();
    delete fake.errors.subscriptions;
    fireEvent.click(within(sub).getByRole('button', { name: 'Оплатить со скидкой' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Оплатить' }));
    await waitFor(() => expect(fake.writes('subscriptions', 'upsert')).toHaveLength(1));
    const keys = fake.paymentKeys();
    expect(keys).toHaveLength(2);
    expect(keys[0]).toBe(keys[1]);
    expect(fake.writes('payments')).toHaveLength(0);
    expect(await screen.findByText('Этот платеж уже был записан ранее, второй не создан.')).toBeInTheDocument();
  });

  it('завершает скидку после потери ответа и перезагрузки, даже если прежний платеж больше нового остатка', async () => {
    seed();
    fake.rpc.payment_add = ({ req, amt, d, mth, fm }) => {
      if (fake.rpcCalls('payment_add').length > 1) return { data: { id: 'discount-p1', duplicate: true } };
      fake.db.payments.push({ id: 'discount-p1', player_id: 'p1', request_id: req, recorded_by: 'u', amount: amt, paid_on: d, method: mth, for_month: fm, pay_month: fm, players: { full_name: 'Иванов Петр' } });
      return { error: { message: 'Failed to fetch' } };
    };
    await openPlayer();
    await screen.findByText(/Внесено 50 ₾ из 165 ₾/);
    let sub = card(/Внесено 50 ₾ из 165 ₾/);
    fireEvent.click(within(sub).getByRole('button', { name: 'Принять оплату' }));
    fireEvent.change(within(sub).getByLabelText(/Сумма/), { target: { value: '100' } });
    fireEvent.click(within(sub).getByRole('button', { name: 'Оплатить со скидкой' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Оплатить' }));
    await waitFor(() => expect(fake.paymentKeys()).toHaveLength(1));
    expect(fake.writes('subscriptions', 'upsert')).toHaveLength(0);
    cleanup();
    resetDetachedNav();
    await openPlayer();
    await screen.findByText(/Внесено 150 ₾ из 165 ₾/);
    sub = card(/Внесено 150 ₾ из 165 ₾/);
    fireEvent.click(within(sub).getByRole('button', { name: 'Принять оплату' }));
    fireEvent.change(within(sub).getByLabelText(/Сумма/), { target: { value: '100' } });
    fireEvent.click(await within(sub).findByRole('button', { name: /Завершить скидку/ }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: /Завершить скидку/ }));
    await waitFor(() => expect(fake.writes('subscriptions', 'upsert')).toHaveLength(1));
    expect(fake.paymentKeys()).toHaveLength(1);
  });

  it('разовое посещение другой группы показано отдельным разделом и платится через session_guest_set_paid', async () => {
    seed();
    fake.db.session_guests = [{ session_id: 's9', player_id: 'p1', paid: false, amount: 15, sessions: { starts_at: '2020-02-03T15:00:00+04:00', groups: { name: 'U9-B' } } }];
    fake.rpc.session_guest_set_paid = () => null;
    await openPlayer();
    await screen.findByText(/к оплате:/);
    const title = /Доп. посещение 03.02.2020 · U9-B/;
    await screen.findByText(title);
    const c = card(title);
    await waitFor(() => expect(within(c).getByRole('button', { name: 'Принять оплату' })).toBeEnabled());
    fireEvent.click(within(c).getByRole('button', { name: 'Принять оплату' }));
    expect(within(c).queryByLabelText(/Сумма, ₾ \(меньше остатка/)).toBeNull();
    expect(fake.rpcCalls('session_guest_set_paid')).toHaveLength(0);
    fireEvent.click(within(c).getByRole('button', { name: 'Отметить оплаченным (15 ₾)' }));
    expect(fake.rpcCalls('session_guest_set_paid')).toHaveLength(0);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    await waitFor(() => expect(fake.rpcCalls('session_guest_set_paid')[0]).toMatchObject({ s: 's9', p: 'p1', is_paid: true, mth: 'Наличные', amt: 15 }));
    expect(fake.rpcCalls('session_guest_set_paid')).toHaveLength(1);
  });

  it('доп. посещение: «Закрыть без оплаты» требует причину и вызывает session_guest_discount (0221)', async () => {
    seed();
    fake.db.session_guests = [{ session_id: 's9', player_id: 'p1', paid: false, amount: 15, sessions: { starts_at: '2020-02-03T15:00:00+04:00', groups: { name: 'U9-B' } } }];
    fake.rpc.session_guest_discount = () => null;
    await openPlayer();
    await screen.findByText(/к оплате:/);
    const title = /Доп. посещение 03.02.2020 · U9-B/;
    await screen.findByText(title);
    const c = card(title);
    await waitFor(() => expect(within(c).getByRole('button', { name: 'Принять оплату' })).toBeEnabled());
    fireEvent.click(within(c).getByRole('button', { name: 'Принять оплату' }));
    fireEvent.click(within(c).getByRole('button', { name: 'Скидка или закрыть без оплаты' }));
    fireEvent.click(within(c).getByRole('button', { name: 'Применить' }));
    const dlg = await screen.findByRole('dialog');
    const ok = within(dlg).getByRole('button', { name: 'Закрыть без оплаты' });
    expect(ok).toBeDisabled();
    fireEvent.change(within(dlg).getByLabelText('Причина (обязательно)'), { target: { value: 'обмен с тренером' } });
    fireEvent.click(ok);
    await waitFor(() => expect(fake.rpcCalls('session_guest_discount')[0]).toEqual({ s: 's9', p: 'p1', due: 0, why: 'обмен с тренером' }));
    expect(fake.rpcCalls('session_guest_set_paid')).toHaveLength(0);
    expect(await screen.findByText('Посещение закрыто без оплаты.')).toBeInTheDocument();
  });

  it('доп. посещение: скидка до суммы больше нуля; сумма не меньше нуля и ниже текущей; ошибка базы показана', async () => {
    seed();
    fake.db.session_guests = [{ session_id: 's9', player_id: 'p1', paid: false, amount: 15, sessions: { starts_at: '2020-02-03T15:00:00+04:00', groups: { name: 'U9-B' } } }];
    fake.rpc.session_guest_discount = () => ({ error: { message: 'forbidden' } });
    await openPlayer();
    await screen.findByText(/к оплате:/);
    const c = card(/Доп. посещение 03.02.2020 · U9-B/);
    await waitFor(() => expect(within(c).getByRole('button', { name: 'Принять оплату' })).toBeEnabled());
    fireEvent.click(within(c).getByRole('button', { name: 'Принять оплату' }));
    fireEvent.click(within(c).getByRole('button', { name: 'Скидка или закрыть без оплаты' }));
    const field = within(c).getByLabelText(/Сумма к оплате после скидки/);
    fireEvent.change(field, { target: { value: '15' } });
    fireEvent.click(within(c).getByRole('button', { name: 'Применить' }));
    expect(await within(c).findByText('Введите сумму к оплате от 0 и меньше текущей.')).toBeInTheDocument();
    expect(fake.rpcCalls('session_guest_discount')).toHaveLength(0);
    fireEvent.change(field, { target: { value: '10' } });
    fireEvent.click(within(c).getByRole('button', { name: 'Применить' }));
    const dlg = await screen.findByRole('dialog');
    fireEvent.change(within(dlg).getByLabelText('Причина (обязательно)'), { target: { value: 'скидка семье' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Применить скидку' }));
    await waitFor(() => expect(fake.rpcCalls('session_guest_discount')[0]).toEqual({ s: 's9', p: 'p1', due: 10, why: 'скидка семье' }));
    expect(await within(c).findByText(/Нет прав/i)).toBeInTheDocument();
  });

  it('локальный администратор: «Скидка или закрыть без оплаты» у доп. посещения нет, оплату принять можно', async () => {
    seed();
    fake.db.session_guests = [{ session_id: 's9', player_id: 'p1', paid: false, amount: 15, sessions: { starts_at: '2020-02-03T15:00:00+04:00', groups: { name: 'U9-B' } } }];
    render(<LocationCash locations={['Isani', 'Ortachala']} />);
    fireEvent.change(await screen.findByLabelText(/^Игрок/), { target: { value: 'Иванов' } });
    fireEvent.click(await screen.findByRole('button', { name: /^Иванов Петр/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Наличные' }));
    await screen.findByText(/к оплате:/);
    await screen.findByText(/Доп. посещение 03.02.2020 · U9-B/);
    const c = card(/Доп. посещение 03.02.2020 · U9-B/);
    await waitFor(() => expect(within(c).getByRole('button', { name: 'Принять оплату' })).toBeEnabled());
    fireEvent.click(within(c).getByRole('button', { name: 'Принять оплату' }));
    expect(within(c).getByRole('button', { name: /^Отметить оплаченным/ })).toBeInTheDocument();
    expect(within(c).queryByRole('button', { name: /скидк|без оплаты/i })).toBeNull();
  });

  it('кнопки скидки на доп. посещение нет у оплаты за визит и других долгов', async () => {
    seed();
    fake.db.own_visits = [{ session_id: 's9', player_id: 'p1', paid: false, amount: 20, sessions: { starts_at: '2020-02-03T15:00:00+04:00', groups: { name: 'U9-B' } } }];
    await openPlayer();
    await screen.findByText(/к оплате:/);
    const c = card(/Оплата за визит 03.02.2020 · U9-B/);
    await waitFor(() => expect(within(c).getByRole('button', { name: 'Принять оплату' })).toBeEnabled());
    fireEvent.click(within(c).getByRole('button', { name: 'Принять оплату' }));
    expect(within(c).queryByRole('button', { name: 'Скидка или закрыть без оплаты' })).toBeNull();
  });

  it('оплата за визит показана отдельным разделом и платится через own_visit_set_paid', async () => {
    seed();
    fake.db.own_visits = [{ session_id: 's9', player_id: 'p1', paid: false, amount: 20, sessions: { starts_at: '2020-02-03T15:00:00+04:00', groups: { name: 'U9-B' } } }];
    fake.rpc.own_visit_set_paid = () => null;
    await openPlayer();
    await screen.findByText(/к оплате:/);
    const title = /Оплата за визит 03.02.2020 · U9-B/;
    await screen.findByText(title);
    const c = card(title);
    await waitFor(() => expect(within(c).getByRole('button', { name: 'Принять оплату' })).toBeEnabled());
    fireEvent.click(within(c).getByRole('button', { name: 'Принять оплату' }));
    expect(within(c).queryByLabelText(/Сумма, ₾ \(меньше остатка/)).toBeNull();
    expect(fake.rpcCalls('own_visit_set_paid')).toHaveLength(0);
    fireEvent.click(within(c).getByRole('button', { name: 'Отметить оплаченным (20 ₾)' }));
    expect(fake.rpcCalls('own_visit_set_paid')).toHaveLength(0);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    await waitFor(() => expect(fake.rpcCalls('own_visit_set_paid')[0]).toMatchObject({ s: 's9', p: 'p1', is_paid: true, mth: 'Наличные', amt: 20 }));
    expect(fake.rpcCalls('own_visit_set_paid')).toHaveLength(1);
  });

  it('#471 Ф9: отмененный заказ экипировки к оплате не предлагается', async () => {
    seed();
    (fake.db.equipment_orders as Record<string, unknown>[]).push({ id: 'o9', player_id: 'p1', ordered_on: '2026-09-12', total: 300, paid: 0, status: 'cancelled', equipment_order_lines: [{ kit: 'Дождевик' }] });
    await openPlayer();
    expect(await screen.findByText('Форма + Куртка')).toBeInTheDocument();
    expect(screen.queryByText('Дождевик')).not.toBeInTheDocument();
  });

  it.each(['ответ с ошибкой', 'обрыв связи'])('экипировка: %s — повтор с теми же данными шлет тот же ключ (#471, 0188)', async failure => {
    seed();
    let n = 0;
    fake.rpc.eq_add_payment = () => {
      if (++n > 1) return 160;
      if (failure === 'обрыв связи') return Promise.reject(new Error('Failed to fetch'));
      return { error: { message: 'network' } };
    };
    await openPlayer();
    await screen.findByText(/к оплате:/);
    const c = card('Форма + Куртка');
    const send = async () => {
      await waitFor(() => expect(within(c).getByRole('button', { name: /Принять оплату|Записать платеж/ })).toBeEnabled());
      const open = within(c).queryByRole('button', { name: 'Принять оплату' });
      if (open) fireEvent.click(open);
      fireEvent.click(within(c).getByRole('button', { name: 'Записать платеж' }));
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    };
    await send();
    await waitFor(() => expect(fake.rpcCalls('eq_add_payment')).toHaveLength(1));
    await send();
    await waitFor(() => expect(fake.rpcCalls('eq_add_payment')).toHaveLength(2));
    const [a, b] = fake.rpcCalls('eq_add_payment') as { req: string }[];
    expect(typeof a.req).toBe('string');
    expect(a.req).toBe(b.req);
  });

  it('экипировка, индивидуальные, доп. тренировки и сборы платятся через свои функции', async () => {
    seed();
    fake.rpc.eq_add_payment = () => 160;
    fake.rpc.ind_set_paid = () => null;
    fake.rpc.extra_set_paid = () => null;
    fake.rpc.camp_pay = () => ({ id: 'fixture-paid', duplicate: false });
    await openPlayer();
    await screen.findByText(/к оплате:/);
    const pay = async (title: string | RegExp, btn: string, amount?: string) => {
      await screen.findByText(title);
      const c = card(title);
      // после предыдущей оплаты карточки заблокированы на время обновления списка
      await waitFor(() => expect(within(c).getByRole('button', { name: 'Принять оплату' })).toBeEnabled());
      fireEvent.click(within(c).getByRole('button', { name: 'Принять оплату' }));
      if (amount !== undefined) fireEvent.change(within(c).getByLabelText(/Сумма/), { target: { value: amount } });
      if (btn.startsWith('Отметить оплаченным')) expect(within(c).queryByLabelText(/Сумма, ₾ \(меньше остатка/)).toBeNull();
      fireEvent.click(within(c).getByRole('button', { name: btn }));
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    };
    await pay('Форма + Куртка', 'Записать платеж', '25,50');
    await waitFor(() => expect(fake.rpcCalls('eq_add_payment')[0]).toMatchObject({ o: 'o1', amt: 25.5, mth: 'Наличные' }));
    await pay(/Вратари 10.01.2020/, 'Отметить оплаченным (50 ₾)');
    await waitFor(() => expect(fake.rpcCalls('ind_set_paid')[0]).toMatchObject({ s: 'i1', p: 'p1', is_paid: true, mth: 'Наличные' }));
    expect(fake.rpcCalls('extra_set_paid')).toHaveLength(0);
    await pay(/Доп. тренировка 01.02.2020/, 'Отметить оплаченным (20 ₾)');
    await waitFor(() => expect(fake.rpcCalls('extra_set_paid')[0]).toMatchObject({ s: 'e1', p: 'p1', is_paid: true, amt: 20 }));
    expect(fake.rpcCalls('extra_set_paid')).toHaveLength(1);
    await pay('Зимний лагерь', 'Записать платеж', '100');
    await waitFor(() => expect(fake.rpcCalls('camp_pay')[0]).toMatchObject({ pid: 'cp1', amt: 100, k: 'payment', req: expect.stringMatching(/^[0-9a-f-]{36}$/i) }));
  });

  it.each(['0.001', 'oops'])('касса: недопустимая редактируемая сумма %s не отправляется', async (amount) => {
    seed();
    await openPlayer();
    await screen.findByText('Форма + Куртка');
    const c = card('Форма + Куртка');
    fireEvent.click(within(c).getByRole('button', { name: 'Принять оплату' }));
    fireEvent.change(within(c).getByLabelText(/Сумма/), { target: { value: amount } });
    fireEvent.click(within(c).getByRole('button', { name: 'Записать платеж' }));
    expect(await within(c).findByText('Введите сумму больше нуля.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(fake.rpcCalls('eq_add_payment')).toHaveLength(0);
  });

  it('разовая тренировка с суммой, округляющейся в ноль, не записывает оплату', async () => {
    seed();
    fake.db.extra_bookings = [{ session_id: 'e1', player_id: 'p1', paid: false, extra_sessions: { starts_on: '2020-02-01', amount: 0.001 } }];
    await openPlayer();
    const title = /Доп. тренировка 01.02.2020/;
    await screen.findByText(title);
    const c = card(title);
    fireEvent.click(within(c).getByRole('button', { name: 'Принять оплату' }));
    expect(within(c).queryByLabelText(/Сумма/)).toBeNull();
    fireEvent.click(within(c).getByRole('button', { name: 'Отметить оплаченным (0 ₾)' }));
    expect(await within(c).findByText('Введите сумму больше нуля.')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(fake.rpcCalls('extra_set_paid')).toHaveLength(0);
  });

  it('extra session in English uses full amount, without an editable partial-payment field', async () => {
    seed();
    fake.rpc.extra_set_paid = () => null;
    setLangForTests('en');
    try {
      render(<PlayerDues player={{ id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', groups: { name: 'U9-A' } }} sharedMethod="Наличные" embedded />);
      const title = /Extra session 01.02.2020/;
      await screen.findByText(title);
      const c = card(title);
      fireEvent.click(within(c).getByRole('button', { name: 'Accept payment' }));
      expect(within(c).queryByLabelText(/Amount, ₾/)).toBeNull();
      fireEvent.click(within(c).getByRole('button', { name: 'Mark as paid (20 ₾)' }));
      const dlg = await screen.findByRole('dialog');
      expect(within(dlg).getByText('Mark the session as paid?')).toBeInTheDocument();
      expect(fake.rpcCalls('extra_set_paid')).toHaveLength(0);
      fireEvent.click(within(dlg).getByRole('button', { name: 'Book' }));
      await waitFor(() => expect(fake.rpcCalls('extra_set_paid')).toHaveLength(1));
      expect(fake.rpcCalls('extra_set_paid')[0]).toMatchObject({ s: 'e1', p: 'p1', amt: 20, is_paid: true });
    } finally {
      setLangForTests(null);
    }
  });

  it('списанный месяц и месяц со скидкой и оплатой в долги не попадают; ошибка базы показывается', async () => {
    seed();
    fake.db.subscriptions = [{ player_id: 'p1', month: M, group_id: null, discount: true, written_off: false }];
    fake.db.equipment_orders = [];
    fake.db.individual_bookings = [];
    fake.db.extra_bookings = [];
    fake.db.camp_participants = [];
    await openPlayer();
    expect(await screen.findByText(/Долгов нет/)).toBeInTheDocument(); // скидка и что-то внесено — месяц закрыт
  });

  it('оплата вперед: следующий месяц виден, в сумму долга не входит, платеж с реальной датой и месяцем-назначением', async () => {
    seed();
    fake.db.equipment_orders = [];
    fake.db.individual_bookings = [];
    fake.db.extra_bookings = [];
    fake.db.camp_participants = [];
    fake.db.payments = [{ id: 'x1', player_id: 'p1', amount: 165, paid_on: M, method: 'Наличные', players: { full_name: 'Иванов Петр' } }];
    await openPlayer();
    expect(await screen.findByText(/Долгов нет/)).toBeInTheDocument();
    const next = nextMonth(M);
    const c = card(/\(вперед\)/);
    expect(c.querySelector('.ks-pill')!.className).not.toContain('danger'); // оплата вперед не красная, как месяц на вкладке «Абонемент»
    fireEvent.click(within(c).getByRole('button', { name: 'Принять оплату' }));
    fireEvent.click(screen.getByRole('button', { name: 'Перевод' }));
    fireEvent.click(within(c).getByRole('button', { name: 'Записать платеж' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    await waitFor(() => expect(fake.paymentAdds()).toHaveLength(1));
    expect(fake.paymentAdds()[0]).toMatchObject({ player_id: 'p1', amount: 165, paid_on: today(), for_month: next, method: 'Перевод' });
  });

  // Условия приемки: docs/PAY_MODE_RETURN_AND_NEXT_MONTH_ACCEPTANCE.md, часть B, п. 5 (с 22-го следующий месяц — долг, не «вперед»)
  it('с 22-го неоплаченный следующий месяц — обычный долг: без «вперед», входит в сумму', async () => {
    seed();
    fake.db.equipment_orders = [];
    fake.db.individual_bookings = [];
    fake.db.extra_bookings = [];
    fake.db.camp_participants = [];
    fake.db.payments = [{ id: 'x1', player_id: 'p1', amount: 165, paid_on: M, method: 'Наличные', players: { full_name: 'Иванов Петр' } }];
    vi.setSystemTime(new Date(2026, 9, 22, 12, 0, 0));
    await openPlayer();
    try {
      expect(await screen.findByText(/к оплате: 165 ₾/)).toBeInTheDocument();
      expect(screen.queryByText(/\(вперед\)/)).toBeNull();
      expect(screen.getByText(/Ноябрь 2026/)).toBeInTheDocument();
      expect(card(/Ноябрь 2026/).querySelector('.ks-pill')!.className).toContain('danger'); // с 22-го долг красный
    } finally {
      vi.setSystemTime(new Date(2026, 9, 15, 12, 0, 0));
    }
  });

  it('«Внесено» за выбранную дату: платежи абонемента и сборов, итог по дню', async () => {
    seed();
    fake.db.payments = [
      { id: 'a1', player_id: 'p1', amount: 100, paid_on: '2026-10-05', method: 'Наличные', players: { full_name: 'Иванов Петр' } },
      { id: 'a2', player_id: 'p2', amount: -20, paid_on: '2026-10-05', method: 'Исправление', players: { full_name: 'Сидоров Ян' } },
      { id: 'a3', player_id: 'p3', amount: 999, paid_on: '2026-10-06', method: 'Наличные', players: { full_name: 'Другой День' } },
    ];
    fake.db.camp_payments = [{ id: 'c1', player_id: 'p1', amount: 250, paid_on: '2026-10-05', method: 'Перевод', kind: 'payment', players: { full_name: 'Иванов Петр' } }];
    render(<CashDesk />);
    fireEvent.change(screen.getByLabelText('Дата платежей'), { target: { value: '2026-10-05' } });
    expect(await screen.findByRole('heading', { name: /Внесено 05.10.2026.*330 ₾/ })).toBeInTheDocument();
    expect(screen.getByText('Абонемент 10.26, U9-A, Оплата, Наличные')).toBeInTheDocument();
    expect(screen.getByText('Сбор, U9-A, Оплата, Перевод')).toBeInTheDocument();
    expect(screen.queryByText('Другой День')).not.toBeInTheDocument();
  });

  it('без выбранного способа вверху экрана платеж не записывается', async () => {
    seed();
    render(<CashDesk />);
    fireEvent.change(screen.getByLabelText(/^Игрок/), { target: { value: 'Иванов' } });
    fireEvent.click(await screen.findByRole('button', { name: /^Иванов Петр/ }));
    await screen.findByText(/Внесено 50 ₾ из 165 ₾/);
    const sub = card(/Внесено 50 ₾ из 165 ₾/);
    fireEvent.click(within(sub).getByRole('button', { name: 'Принять оплату' }));
    fireEvent.click(within(sub).getByRole('button', { name: 'Записать платеж' }));
    expect(await screen.findByText(/Выберите способ оплаты вверху экрана/)).toBeInTheDocument();
    expect(fake.paymentAdds()).toHaveLength(0);
  });

  it('будущая дата платежа отклоняется без записи; «Внесено сегодня» показывает итог', async () => {
    seed();
    fake.db.payments = [{ id: 'x1', player_id: 'p1', amount: 50, paid_on: today(), method: 'Наличные', players: { full_name: 'Иванов Петр' } }];
    render(<CashDesk />);
    expect(await screen.findByRole('heading', { name: /Внесено сегодня.*50 ₾/ })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Игрок/), { target: { value: 'Иванов' } });
    fireEvent.click(await screen.findByRole('button', { name: /^Иванов Петр/ }));
    fireEvent.click(await screen.findByRole('button', { name: 'Наличные' }));
    await screen.findByText(/Внесено 50 ₾ из 165 ₾/);
    const sub = card(/Внесено 50 ₾ из 165 ₾/);
    fireEvent.click(within(sub).getByRole('button', { name: 'Принять оплату' }));
    fireEvent.change(within(sub).getByLabelText('Дата'), { target: { value: '2999-01-05' } });
    fireEvent.click(within(sub).getByRole('button', { name: 'Записать платеж' }));
    expect(await screen.findByText(/Дата платежа не может быть в будущем/)).toBeInTheDocument();
    expect(fake.paymentAdds()).toHaveLength(0);
  });

  it('экипировка: дата платежа выбирается, уходит в eq_add_payment, будущая дата отклоняется', async () => {
    seed();
    fake.rpc.eq_add_payment = () => 160;
    await openPlayer();
    await screen.findByText('Форма + Куртка');
    const c = card('Форма + Куртка');
    fireEvent.click(within(c).getByRole('button', { name: 'Принять оплату' }));
    fireEvent.change(within(c).getByLabelText('Дата'), { target: { value: '2999-01-05' } });
    fireEvent.click(within(c).getByRole('button', { name: 'Записать платеж' }));
    expect(await screen.findByText(/Дата платежа не может быть в будущем/)).toBeInTheDocument();
    expect(fake.rpcCalls('eq_add_payment')).toHaveLength(0);
    fireEvent.change(within(c).getByLabelText('Дата'), { target: { value: '2026-10-13' } });
    fireEvent.click(within(c).getByRole('button', { name: 'Записать платеж' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    await waitFor(() => expect(fake.rpcCalls('eq_add_payment')[0]).toMatchObject({ o: 'o1', d: '2026-10-13' }));
  });
});

describe('«Прием оплат»: платежи дня', () => {
  it('строка платежа: месяц абонемента, группа по абонементу, вид оплаты и способ', async () => {
    seed();
    fake.db.payments = [{ id: 'm1', player_id: 'p1', amount: 20, paid_on: today(), pay_month: '2026-10-01', method: 'Перевод', players: { full_name: 'Иванов Петр' } }];
    fake.db.subscriptions = [{ id: 's1', player_id: 'p1', month: '2026-10-01', group_id: 'g0', discount: false, written_off: false, groups: { name: 'U7-A' } }];
    render(<CashDesk />);
    expect(await screen.findByText('Абонемент 10.26, U7-A, Оплата, Перевод')).toBeInTheDocument();
  });

  it('оплаты экипировки и занятий дня попадают в «Внесено», без кнопки отмены', async () => {
    seed();
    fake.db.payments = [];
    fake.rpc.cash_day_service = () => [{ id: 's1', amount: 40, method: 'Перевод', what: 'Экипировка', player_id: 'p1', full_name: 'Иванов Петр' }];
    render(<CashDesk />);
    await screen.findByRole('heading', { name: /Внесено сегодня.*40 ₾/ });
    expect(screen.getByText('Экипировка: Форма + Куртка, Перевод')).toBeInTheDocument();
    fireEvent.click(rowMenu()); // 0442: способ меняется у любой оплаты, отмена остается в своем разделе
    expect(screen.queryByRole('menuitem', { name: 'Отменить оплату' })).toBeNull();
  });

  it('взнос матча попадает в «Внесено» с датой и соперником', async () => {
    seed();
    fake.db.payments = [];
    fake.rpc.cash_day_service = () => [{ id: 'm1', amount: 25, method: 'Наличные', what: 'Взнос матча', player_id: 'p1', full_name: 'Иванов Петр', detail: '07.11 FC Morkinali' }];
    render(<CashDesk />);
    await screen.findByRole('heading', { name: /Внесено сегодня.*25 ₾/ });
    expect(screen.getByText(/Взнос матча.*07\.11 FC Morkinali/)).toBeInTheDocument();
  });

  it('оплаты занятий показывают время записи (Тбилиси) и идут вперемешку с остальными, новые сверху', async () => {
    seed();
    fake.db.payments = [];
    fake.rpc.cash_day_service = () => [
      { id: 's1', amount: 40, method: 'Перевод', what: 'Экипировка', player_id: 'p1', full_name: 'Иванов Петр', recorded_at: `${today()}T02:46:00Z` },
      { id: 's2', amount: 50, method: 'Наличные', what: 'Индивидуальное', player_id: 'p1', full_name: 'Иванов Петр', recorded_at: `${today()}T06:05:00Z` },
    ];
    render(<CashDesk />);
    await screen.findByRole('heading', { name: /Внесено сегодня.*90 ₾/ });
    const a = screen.getByText(/10:05 · Индивидуальное/);
    const b = screen.getByText(/06:46 · Экипировка/);
    expect(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it('оплата, внесенная в другой день, показывает дату записи рядом со временем', async () => {
    seed();
    fake.db.payments = [];
    fake.rpc.cash_day_service = () => [
      { id: 's3', amount: 40, method: 'Перевод', what: 'Экипировка', player_id: 'p1', full_name: 'Иванов Петр', recorded_at: '2099-01-02T06:46:00Z' },
    ];
    render(<CashDesk />);
    await screen.findByRole('heading', { name: /Внесено сегодня.*40 ₾/ });
    expect(screen.getByText(/внесено 02\.01\.2099 10:46 · Экипировка/)).toBeInTheDocument();
  });

  it('индивидуальную можно оплатить задним числом: дата уходит в ind_set_paid', async () => {
    seed();
    fake.rpc.ind_set_paid = () => null;
    await openPlayer();
    await screen.findByText(/к оплате:/);
    const c = card(/Вратари 10.01.2020/);
    fireEvent.click(within(c).getByRole('button', { name: 'Принять оплату' }));
    fireEvent.change(within(c).getByLabelText('Дата'), { target: { value: '2020-01-05' } });
    fireEvent.click(within(c).getByRole('button', { name: 'Отметить оплаченным (50 ₾)' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    await waitFor(() => expect(fake.rpcCalls('ind_set_paid')[0]).toMatchObject({ d: '2020-01-05' }));
  });

  it('показывает наличные/перевод и отменяет оплату записью с минусом', async () => {
    seed();
    fake.db.payments = [{ id: 'x1', player_id: 'p1', amount: 50, paid_on: today(), method: 'Наличные', players: { full_name: 'Иванов Петр' } }];
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<CashDesk />);
    await screen.findByRole('heading', { name: /Внесено сегодня.*50 ₾/ });
    expect(screen.getByText('Наличные').nextSibling?.textContent).toBe('50 ₾');
    cancelViaMenu();
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отменить оплату' }));
    await waitFor(() => expect(fake.writes('payments', 'insert')).toEqual([expect.objectContaining({ player_id: 'p1', amount: -50, paid_on: today(), method: 'Наличные' })]));
  });
  describe('изменение способа оплаты', () => {
    const pay = (extra: object = {}) => ({ id: 'x1', player_id: 'p1', amount: 50, paid_on: today(), method: 'Перевод', players: { full_name: 'Иванов Петр' }, ...extra });
    const changeViaMenu = () => { fireEvent.click(rowMenu()); fireEvent.click(screen.getByRole('menuitem', { name: 'Изменить способ оплаты' })); };
    const confirmChange = async () => fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Изменить способ' }));
    // функция базы (0216): меняет только method у неотмененной оплаты, при несовпадении прежнего способа отказывает
    const dbFn = () => { fake.rpc.payment_set_method = (a: { pid: string; new_method: string; old_method: string }) => {
      const r = (fake.db.payments ?? []).find(x => x.id === a.pid);
      if (!r) return { error: { message: 'payment not found' } };
      if (r.method !== a.old_method) return { error: { message: 'payment changed' } };
      r.method = a.new_method;
      return { id: a.pid, changed: true };
    }; };
    it('пункт есть у оплаты абонемента рядом с «Отменить оплату»', async () => {
      seed(); fake.db.payments = [pay()];
      render(<CashDesk />);
      await screen.findByRole('heading', { name: /Внесено сегодня.*50 ₾/ });
      fireEvent.click(rowMenu());
      expect(screen.getByRole('menuitem', { name: 'Изменить способ оплаты' })).toBeInTheDocument();
      expect(screen.getByRole('menuitem', { name: 'Отменить оплату' })).toBeInTheDocument();
    });
    it('у локального администратора пункта нет, отмена остается, подсказка не обещает смену способа', async () => {
      seed(); fake.db.payments = [pay()];
      render(<LocationCash locations={['Isani', 'Ortachala']} />);
      await screen.findByRole('heading', { name: /Внесено сегодня.*50 ₾/ });
      fireEvent.click(rowMenu());
      expect(screen.getAllByRole('menuitem').map(x => x.textContent)).toEqual(['Отменить оплату']);
      expect(screen.queryByText(/можно изменить способ/)).toBeNull();
      expect(screen.getByText(/Оплату абонемента можно отменить через/)).toBeInTheDocument();
    });
    it('подтверждение зовет payment_set_method (а не прямой UPDATE), итоги «Наличные»/«Перевод» пересчитываются', async () => {
      seed(); fake.db.payments = [pay()]; dbFn();
      render(<CashDesk />);
      await screen.findByRole('heading', { name: /Внесено сегодня.*50 ₾/ });
      expect(screen.getByText('Перевод').nextSibling?.textContent).toBe('50 ₾');
      changeViaMenu();
      const dlg = await screen.findByRole('dialog');
      expect(dlg).toHaveTextContent('Перевод');
      expect(dlg).toHaveTextContent('Наличные');
      expect(dlg).toHaveTextContent('50 ₾');
      fireEvent.click(within(dlg).getByRole('button', { name: 'Изменить способ' }));
      await waitFor(() => expect(screen.getByText('Наличные').nextSibling?.textContent).toBe('50 ₾'));
      expect(screen.getByText('Перевод').nextSibling?.textContent).toBe('0 ₾');
      expect(fake.rpcCalls('payment_set_method')).toEqual([{ pid: 'x1', new_method: 'Наличные', old_method: 'Перевод' }]);
      expect(fake.writes('payments', 'update')).toHaveLength(0);
      expect(fake.writes('payments', 'insert')).toHaveLength(0);
    });
    it.each([[null], ['Исправление'], ['cash']])('при способе %s пункта нет и функция не вызывается, отмена остается', async (m) => {
      seed(); fake.db.payments = [pay({ method: m })];
      render(<CashDesk />);
      await screen.findByRole('heading', { name: /Внесено сегодня/ });
      fireEvent.click(rowMenu());
      expect(screen.queryByRole('menuitem', { name: 'Изменить способ оплаты' })).toBeNull();
      expect(screen.getByRole('menuitem', { name: 'Отменить оплату' })).toBeInTheDocument();
      expect(fake.rpcCalls('payment_set_method')).toHaveLength(0);
    });
    it('у отмененной оплаты пункта нет', async () => {
      seed(); fake.db.payments = [pay(), pay({ id: 'x2', amount: -50, cancels: 'x1' })];
      render(<CashDesk />);
      await screen.findByRole('heading', { name: /Внесено сегодня/ });
      expect(screen.queryByRole('button', { name: 'Действия: Иванов Петр' })).toBeNull();
    });
    it('оплату уже изменили до подтверждения: понятная ошибка, оплата не тронута, список перечитан', async () => {
      seed(); fake.db.payments = [pay()]; dbFn();
      render(<CashDesk />);
      await screen.findByRole('heading', { name: /Внесено сегодня.*50 ₾/ });
      fake.db.payments[0].method = 'Наличные'; // другой администратор уже поменял, экран еще показывает «Перевод»
      changeViaMenu();
      await confirmChange();
      expect(await screen.findByRole('alert')).toHaveTextContent(/Способ не изменен: оплата уже изменена или отменена/);
      expect(fake.db.payments[0].method).toBe('Наличные');
    });
    it('функции нет в базе (0216 не применена): сообщение про миграции, а не молчаливая неудача', async () => {
      seed(); fake.db.payments = [pay()];
      fake.rpc.payment_set_method = () => ({ error: { message: 'Could not find the function public.payment_set_method(new_method, old_method, pid) in the schema cache' } });
      render(<CashDesk />);
      await screen.findByRole('heading', { name: /Внесено сегодня.*50 ₾/ });
      changeViaMenu();
      await confirmChange();
      expect(await screen.findByRole('alert')).toHaveTextContent(/правка способа еще не установлена в базе \(нужны миграции 0179 и 0216\)/);
    });
    it.each(['payment cash handover','payment cash refund allocation','payment cash holder assigned'])('кассовая связь %s не меняет способ', async message => {
      seed(); fake.db.payments = [pay()];
      fake.rpc.payment_set_method = () => ({ error: { message, code: '55000' } });
      render(<CashDesk />);
      await screen.findByRole('heading', { name: /Внесено сегодня.*50 ₾/ });
      changeViaMenu();
      await confirmChange();
      expect(await screen.findByRole('alert')).toHaveTextContent('эта оплата связана с кассовыми операциями. Способ оплаты менять нельзя.');
      expect(fake.db.payments[0].method).toBe('Перевод');
      expect(fake.writes('payments','update')).toHaveLength(0);
      expect(fake.writes('payments','insert')).toHaveLength(0);
    });
    it('нет прав: сообщение «нет прав»', async () => {
      seed(); fake.db.payments = [pay()];
      fake.rpc.payment_set_method = () => ({ error: { message: 'forbidden' } });
      render(<CashDesk />);
      await screen.findByRole('heading', { name: /Внесено сегодня.*50 ₾/ });
      changeViaMenu();
      await confirmChange();
      expect(await screen.findByRole('alert')).toHaveTextContent(/Способ не изменен: нет прав/);
    });
    it('сбой связи (rejected promise): понятная ошибка, кнопки не блокируются, список перечитывается', async () => {
      seed(); fake.db.payments = [pay()]; dbFn();
      render(<CashDesk />);
      await screen.findByRole('heading', { name: /Внесено сегодня.*50 ₾/ });
      fake.rpc.payment_set_method = () => Promise.reject(new Error('network down'));
      changeViaMenu();
      await confirmChange();
      expect(await screen.findByRole('alert')).toHaveTextContent(/Способ не изменен.*правка могла примениться/);
      dbFn();
      await screen.findByRole('heading', { name: /Внесено сегодня.*50 ₾/ });
      changeViaMenu();
      await confirmChange();
      await waitFor(() => expect(fake.rpcCalls('payment_set_method')).toHaveLength(2));
      await waitFor(() => expect(fake.db.payments[0].method).toBe('Наличные'));
    });
  });
  it('0410: отказ устаревшей отмены показывает понятную ошибку без ложного минуса', async () => {
    seed();
    fake.db.payments = [{ id: 'x1', player_id: 'p1', amount: 50, paid_on: today(), method: 'Наличные', players: { full_name: 'Иванов Петр' } }];
    render(<CashDesk />);
    await screen.findByRole('heading', { name: /Внесено сегодня.*50 ₾/ });
    fake.errors.payments = 'payment changed';
    cancelViaMenu();
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отменить оплату' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Отмена не записана: оплата уже изменена или отменена. Список обновлен.');
    expect(fake.db.payments).toHaveLength(1);
  });
  it('сбой связи при отмене (rejected promise): ошибка, блокировка снята, список перечитан', async () => {
    seed();
    fake.db.payments = [{ id: 'x1', player_id: 'p1', amount: 50, paid_on: today(), method: 'Наличные', players: { full_name: 'Иванов Петр' } }];
    render(<CashDesk />);
    await screen.findByRole('heading', { name: /Внесено сегодня.*50 ₾/ });
    fake.rejects.payments = 'network down';
    cancelViaMenu();
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отменить оплату' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Отмена не записана.*отмена могла примениться/);
    const retry = await screen.findByRole('button', { name: 'Повторить' });
    delete fake.rejects.payments;
    fireEvent.click(retry);
    await screen.findByRole('heading', { name: /Внесено сегодня.*50 ₾/ });
    cancelViaMenu();
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отменить оплату' }));
    await waitFor(() => expect(fake.writes('payments', 'insert')).toHaveLength(1));
  });
  it('если отмена не записалась, показывается ошибка', async () => {
    seed();
    fake.db.payments = [{ id: 'x1', player_id: 'p1', amount: 50, paid_on: today(), method: 'Наличные', players: { full_name: 'Иванов Петр' } }];
    render(<CashDesk />);
    await screen.findByRole('heading', { name: /Внесено сегодня.*50 ₾/ });
    fake.errors.payments = 'boom';
    cancelViaMenu();
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отменить оплату' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Отмена не записана/);
  });
  it('после записи платежа список долгов остается на экране, пока обновляется', async () => {
    seed();
    await openPlayer();
    await screen.findByText(/Внесено 50 ₾ из 165 ₾/);
    const sub = card(/Внесено 50 ₾ из 165 ₾/);
    fireEvent.click(within(sub).getByRole('button', { name: 'Принять оплату' }));
    fireEvent.click(within(sub).getByRole('button', { name: 'Записать платеж' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    await screen.findByText('Платеж записан.');
    // сразу после записи разделы не заменяются на «Загрузка», иначе страница сжимается и прыгает к началу
    expect(screen.getByRole('heading', { name: 'Сборы' })).toBeInTheDocument();
  });
  it('карточка долга: сумма в плашке подписана для читалки, класс для компактной раскладки', async () => {
    seed();
    await openPlayer();
    await screen.findByText(/Внесено 50 ₾ из 165 ₾/);
    const sub = card(/Внесено 50 ₾ из 165 ₾/);
    expect(sub).toHaveClass('ks-due');
    expect(within(sub).getByRole('img', { name: 'Осталось оплатить 115 ₾' })).toBeInTheDocument();
  });
  it('в карточке игрока дата и способ лежат в блоке pay-fields: на 320 px он ставится в один столбец', async () => {
    seed();
    render(<PlayerDues embedded player={{ id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', groups: { name: 'U9-A' }, status: 'active' }} />);
    await screen.findByText(/Внесено 50 ₾ из 165 ₾/);
    const sub = card(/Внесено 50 ₾ из 165 ₾/);
    fireEvent.click(within(sub).getByRole('button', { name: 'Принять оплату' }));
    expect(within(sub).getByLabelText('Дата').closest('.two')).toHaveClass('pay-fields');
    expect(within(sub).getByLabelText('Способ')).toBeInTheDocument();
  });
  it('игрок на паузе: месяцы после начала паузы без платежей долгом не считаются', async () => {
    seed();
    fake.db.payments = [];
    fake.db.subscriptions = [{ player_id: 'p1', month: monthIso(new Date()), group_id: 'g1', discount: false, written_off: false }];
    fake.db.player_status_log = [{ player_id: 'p1', status: 'paused', on_date: '2026-09-30', created_at: '2026-11-02T17:00:00Z' }];
    render(<PlayerDues embedded player={{ id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', groups: { name: 'U9-A' }, status: 'paused' }} />);
    await screen.findByText(/Форма/);
    expect(screen.queryByText(/Октябрь 2026/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Ноябрь 2026/)).not.toBeInTheDocument();
  });
  it('«Внесено сегодня»: новые платежи сверху по времени записи, без времени в конце', async () => {
    seed();
    const pl = { full_name: 'Иванов Петр' };
    fake.db.payments = [
      { id: 'a', player_id: 'p1', amount: 11, paid_on: today(), method: 'Наличные', recorded_at: null, players: pl },
      { id: 'b', player_id: 'p1', amount: 22, paid_on: today(), method: 'Наличные', recorded_at: '2026-10-15T08:00:00Z', players: pl },
      { id: 'c', player_id: 'p1', amount: 33, paid_on: today(), method: 'Наличные', recorded_at: '2026-10-15T09:00:00Z', players: pl },
    ];
    render(<CashDesk />);
    await screen.findByRole('heading', { name: /Внесено сегодня/ });
    await waitFor(() => expect(screen.getAllByText(/^(11|22|33) ₾$/).map(e => e.textContent)).toEqual(['33 ₾', '22 ₾', '11 ₾']));
  });
  it('отмена платежа вперед записывается в тот же месяц; отмененный платеж не отменить дважды', async () => {
    seed();
    fake.db.payments = [{ id: 'a1', player_id: 'p1', amount: 165, paid_on: today(), for_month: '2099-11-01', method: 'Перевод', players: { full_name: 'Иванов Петр' } }];
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<CashDesk />);
    await screen.findByRole('heading', { name: /Внесено сегодня.*165 ₾/ });
    cancelViaMenu();
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отменить оплату' }));
    await waitFor(() => expect(fake.writes('payments', 'insert')).toEqual([{ player_id: 'p1', cancels: 'a1', paid_on: today(), amount: -165, for_month: '2099-11-01', method: 'Перевод' }]));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Действия: Иванов Петр' })).toBeNull());
  });
  it('два одинаковых платежа за день: отмена уходит со ссылкой на выбранный платеж и гасит только его', async () => {
    seed();
    const pl = { full_name: 'Иванов Петр' };
    fake.db.payments = [
      { id: 'a1', player_id: 'p1', amount: 50, paid_on: today(), method: 'Наличные', recorded_at: '2026-10-15T08:00:00Z', players: pl },
      { id: 'a2', player_id: 'p1', amount: 50, paid_on: today(), method: 'Перевод', recorded_at: '2026-10-15T09:00:00Z', players: pl },
    ];
    render(<CashDesk />);
    await screen.findByRole('heading', { name: /Внесено сегодня.*100 ₾/ });
    // новые сверху: первая кнопка относится к a2 (перевод)
    cancelViaMenu(0);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отменить оплату' }));
    await waitFor(() => expect(fake.writes('payments', 'insert')).toEqual([expect.objectContaining({ amount: -50, cancels: 'a2', method: 'Перевод' })]));
    // a2 отменен, a1 остается доступным для отмены
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Действия: Иванов Петр' })).toHaveLength(1));
  });
  it('платеж, отмененный записью в другой день, повторно не отменяется', async () => {
    seed();
    const pl = { full_name: 'Иванов Петр' };
    fake.db.payments = [
      { id: 'a1', player_id: 'p1', amount: 50, paid_on: today(), method: 'Наличные', players: pl },
      { id: 'c1', player_id: 'p1', amount: -50, paid_on: '2020-01-01', method: 'Наличные', cancels: 'a1', players: pl },
    ];
    render(<CashDesk />);
    await screen.findByRole('heading', { name: /Внесено сегодня.*50 ₾/ });
    expect(screen.queryByRole('button', { name: 'Действия: Иванов Петр' })).toBeNull();
  });
  it('если платеж уже отменен (повторный или параллельный запрос), показывается понятное сообщение', async () => {
    seed();
    fake.db.payments = [{ id: 'a1', player_id: 'p1', amount: 50, paid_on: today(), method: 'Наличные', players: { full_name: 'Иванов Петр' } }];
    render(<CashDesk />);
    await screen.findByRole('heading', { name: /Внесено сегодня.*50 ₾/ });
    fake.errors.payments = 'duplicate key value violates unique constraint "payments_cancels_key"';
    cancelViaMenu();
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отменить оплату' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Этот платеж уже отменен.');
  });
  it('у ушедшего игрока текущий и будущий месяцы не считаются долгом', async () => {
    seed();
    fake.db.players = [{ id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'inactive', ends_on: '2026-09-01', groups: { name: 'U9-A' }, pay_mode: 'subscription', pay_mode_from: null, pay_mode_until: null }];
    fake.db.payments = [];
    fake.db.equipment_orders = [];
    fake.db.individual_bookings = [];
    fake.db.extra_bookings = [];
    fake.db.camp_participants = [];
    await openPlayer();
    expect(await screen.findByText(/Долгов нет/)).toBeInTheDocument();
    expect(screen.queryByText(/\(вперед\)/)).toBeNull();
  });
});

describe('Поиск игрока в кассе (0154)', () => {
  it('ищет через cash_find_players, а не прямым запросом в players', async () => {
    fake.reset();
    seed();
    fake.rpc.cash_find_players = () => [{ id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', external_id: 'KS-1', birth_date: null, status: 'active', group_name: 'Isani' }];
    render(<CashDesk />);
    fireEvent.change(screen.getByLabelText(/^Игрок/), { target: { value: 'Иванов' } });
    await screen.findByRole('button', { name: /Иванов Петр/ });
    expect(fake.rpcCalls('cash_find_players')[0]).toEqual({ q: 'Иванов' });
  });

  it('если база отказала, список остается пустым', async () => {
    fake.reset();
    seed();
    fake.rpc.cash_find_players = () => ({ error: { message: 'forbidden' } });
    render(<CashDesk />);
    fireEvent.change(screen.getByLabelText(/^Игрок/), { target: { value: 'Иванов' } });
    await waitFor(() => expect(fake.rpcCalls('cash_find_players')).toHaveLength(1));
    expect(screen.queryByRole('button', { name: /Иванов Петр/ })).not.toBeInTheDocument();
  });
});

// Условия: notes/acceptance-card-match-event-dues-2026-11-09.md
describe('«К оплате»: взносы матчей и событий', () => {
  function seedFees() {
    seed();
    fake.db.payments = [];
    fake.db.equipment_orders = [];
    fake.db.individual_bookings = [];
    fake.db.extra_bookings = [];
    fake.db.camp_participants = [];
    fake.db.subscriptions = [{ player_id: 'p1', month: M, group_id: null, discount: true, written_off: false }]; // абонемент закрыт, остаются только взносы
    fake.db.match_fees = [
      { match_id: 'm1', player_id: 'p1', amount: 25, paid: false, matches: { played_on: '2026-10-10', team: 'U9-A', opponent: 'Динамо', kind: 'game', lifecycle_status: 'legacy' } },
      { match_id: 'm2', player_id: 'p1', amount: 20, paid: false, matches: { played_on: '2026-10-03', team: 'U9-A', opponent: 'Локо', kind: 'friendly', lifecycle_status: 'legacy' } }, // частично
      { match_id: 'm3', player_id: 'p1', amount: 20, paid: true, matches: { played_on: '2026-09-20', team: 'U9-A', opponent: 'Торпедо', kind: 'friendly', lifecycle_status: 'legacy' } }, // оплачен при импорте, платежей нет
      { match_id: 'm4', player_id: 'p1', amount: 15, paid: true, matches: { played_on: '2026-09-10', team: 'U9-A', opponent: 'Рубин', kind: 'friendly', lifecycle_status: 'legacy' } }, // оплачен платежом
      { match_id: 'm5', player_id: 'p1', amount: 0, paid: false, matches: { played_on: '2026-09-01', team: 'U9-A', opponent: 'Нулевой', kind: 'friendly', lifecycle_status: 'legacy' } }, // сумма 0
      { match_id: 'm6', player_id: 'p2', amount: 25, paid: false, matches: { played_on: '2026-10-11', team: 'U9-A', opponent: 'Чужой', kind: 'game', lifecycle_status: 'legacy' } }, // другой игрок
    ];
    fake.db.match_payments = [
      { match_id: 'm2', player_id: 'p1', amount: 5 },
      { match_id: 'm4', player_id: 'p1', amount: 15 },
      { match_id: 'm6', player_id: 'p2', amount: 1 },
    ];
    fake.db.tournament_fees = [
      { tournament_id: 't1', player_id: 'p1', amount: 80, paid: false, tournaments: { name: 'Championship 2', kind: 'championship', team: 'U9', status: 'active' } },
      { tournament_id: 't2', player_id: 'p1', amount: 50, paid: false, tournaments: { name: null, kind: 'festival', team: 'U9', status: 'active' } },
      { tournament_id: 't3', player_id: 'p1', amount: 60, paid: false, tournaments: { name: 'Оплаченный', kind: 'cup', team: 'U9', status: 'active' } },
    ];
    fake.db.tournament_payments = [
      { tournament_id: 't1', player_id: 'p1', amount: 30 },
      { tournament_id: 't3', player_id: 'p1', amount: 70 }, // больше взноса, не долг
    ];
  }
  const payVia = async (c: HTMLElement) => {
    fireEvent.click(within(c).getByRole('button', { name: 'Принять оплату' }));
    fireEvent.click(within(c).getByRole('button', { name: 'Записать платеж' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
  };

it('held match payment across same-player report refresh keeps the same request key', async () => {
  seedFees();
  fake.errors.own_visits = 'boom';
  let release!: (value: unknown) => void;
  const held = new Promise<unknown>(resolve => { release = resolve; });
  const committed = new Set<string>();
  let count = 0;
  fake.rpc.match_pay_req = ({ req }) => {
    const duplicate = committed.has(String(req));
    committed.add(String(req));
    if (++count === 1) return held;
    return { data: { paid: 1, duplicate } };
  };
  await openPlayer();
  await screen.findByText('Список долгов неполный');
  const old = card(/К оплате 25 ₾/);
  await payVia(old);
  await waitFor(() => expect(fake.rpcCalls('match_pay_req')).toHaveLength(1));
  delete fake.errors.own_visits;
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  expect(old.isConnected).toBe(false);
  await waitFor(() => expect(within(card(/К оплате 25 ₾/)).getByRole('button', { name: 'Принять оплату' })).toBeEnabled());
  await payVia(card(/К оплате 25 ₾/));
  await waitFor(() => expect(fake.rpcCalls('match_pay_req')).toHaveLength(2));
  expect(fake.rpcCalls('match_pay_req')[1].req).toBe(fake.rpcCalls('match_pay_req')[0].req);
  expect(committed.size).toBe(1);
  await act(async () => release({ error: { message: 'network' } }));
  expect(fake.rpcCalls('match_pay_req')).toHaveLength(2);
});


  it('legacy and published match fees are shown; draft and cancelled cannot become payable', async () => {
    seedFees();
    fake.db.match_fees = [
      { match_id: 'm-legacy', player_id: 'p1', amount: 11, paid: false, matches: { played_on: '2026-10-10', team: 'U9-A', opponent: 'Legacy match', kind:'game', lifecycle_status: 'legacy' } },
      { match_id: 'm-live', player_id: 'p1', amount: 12, paid: false, matches: { played_on: '2026-10-10', team: 'U9-A', opponent: 'Published match', kind:'game', lifecycle_status: 'published' } },
      { match_id: 'm-draft', player_id: 'p1', amount: 13, paid: false, matches: { played_on: '2026-10-10', team: 'U9-A', opponent: 'Draft match', kind:'game', lifecycle_status: 'draft' } },
      { match_id: 'm-cancel', player_id: 'p1', amount: 14, paid: false, matches: { played_on: '2026-10-10', team: 'U9-A', opponent: 'Cancelled match', kind:'game', lifecycle_status: 'cancelled' } },
    ];
    await openPlayer();
    expect(await screen.findByText(/Legacy match/)).toBeVisible();
    expect(screen.getByText(/Published match/)).toBeVisible();
    expect(screen.queryByText(/Draft match/)).toBeNull();
    expect(screen.queryByText(/Cancelled match/)).toBeNull();
  });

  it('показывает неоплаченные и частичные взносы матчей и событий; оплаченные, нулевые и чужие скрыты', async () => {
    seedFees();
    await openPlayer();
    expect(await screen.findByRole('heading', { name: 'Взносы матчей' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Взносы событий' })).toBeInTheDocument();
    expect(screen.getByText(/10.10.2026/)).toBeInTheDocument();
    expect(screen.getByText(/К оплате 25 ₾/)).toBeInTheDocument();
    expect(screen.getByText(/Внесено 5 ₾ из 20 ₾/)).toBeInTheDocument();
    expect(screen.getByText(/Внесено 30 ₾ из 80 ₾/)).toBeInTheDocument();
    expect(screen.getByText(/Festival|Фестиваль/)).toBeInTheDocument();
    for (const gone of ['Торпедо', 'Рубин', 'Нулевой', 'Чужой', 'Оплаченный']) expect(screen.queryByText(new RegExp(gone))).not.toBeInTheDocument();
    expect(screen.getByText(/к оплате: 140 ₾/)).toBeInTheDocument(); // 25 + 15 + 50 + 50
  });

  it('оплата матча идет через match_pay_req с одним игроком, суммой, датой и способом', async () => {
    seedFees();
    fake.rpc.match_pay_req = () => 1;
    await openPlayer();
    await payVia(card(/К оплате 25 ₾/));
    await waitFor(() => expect(fake.rpcCalls('match_pay_req')).toHaveLength(1));
    expect(fake.rpcCalls('match_pay_req')[0]).toMatchObject({ m: 'm1', ids: ['p1'], amt: 25, d: today(), mth: 'Наличные', cmt: null });
  });

  it('частичная оплата события идет через event_pay_req', async () => {
    seedFees();
    fake.rpc.event_pay_req = () => 1;
    await openPlayer();
    const c = card(/Внесено 30 ₾ из 80 ₾/);
    fireEvent.click(within(c).getByRole('button', { name: 'Принять оплату' }));
    fireEvent.change(within(c).getByLabelText(/Сумма/), { target: { value: '20' } });
    fireEvent.click(within(c).getByRole('button', { name: 'Записать платеж' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    await waitFor(() => expect(fake.rpcCalls('event_pay_req')).toHaveLength(1));
    expect(fake.rpcCalls('event_pay_req')[0]).toMatchObject({ t: 't1', ids: ['p1'], amt: 20, mth: 'Наличные', cmt: null });
  });

  it('повтор оплаты матча после потери ответа: тот же ключ, duplicate, второй платеж не создан; следующее действие с новым ключом (#877)', async () => {
    seedFees();
    // «Сервер»: платеж записывается по новому ключу; первый ответ теряется (ошибка связи), хотя платеж уже записан.
    const recorded: string[] = [];
    let call = 0;
    fake.rpc.match_pay_req = (a: { req: string }) => {
      call++;
      const duplicate = recorded.includes(a.req);
      if (!duplicate) recorded.push(a.req);
      if (call === 1) return { data: null, error: { message: 'TypeError: Failed to fetch' } };
      return { data: { paid: 1, duplicate } };
    };
    await openPlayer();
    const send = async () => {
      const c = card(/К оплате 25 ₾/);
      await waitFor(() => expect(within(c).getByRole('button', { name: /Принять оплату|Записать платеж/ })).toBeEnabled());
      const open = within(c).queryByRole('button', { name: 'Принять оплату' });
      if (open) fireEvent.click(open);
      fireEvent.click(within(c).getByRole('button', { name: 'Записать платеж' }));
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    };
    await send();
    await waitFor(() => expect(fake.rpcCalls('match_pay_req')).toHaveLength(1));
    expect(screen.queryByText('Эта оплата уже была записана ранее, вторая не создана.')).not.toBeInTheDocument();
    await send();
    await waitFor(() => expect(fake.rpcCalls('match_pay_req')).toHaveLength(2));
    expect(await screen.findByText('Эта оплата уже была записана ранее, вторая не создана.')).toBeInTheDocument();
    expect(screen.queryByText('Платеж записан.')).not.toBeInTheDocument();
    const [a, b] = fake.rpcCalls('match_pay_req') as { req: string; m: string; ids: string[]; amt: number }[];
    expect(a.req).toMatch(/^[0-9a-f-]{36}$/);
    expect(b.req).toBe(a.req);
    expect(b).toMatchObject({ m: a.m, ids: a.ids, amt: a.amt });
    expect(recorded).toHaveLength(1); // второй платеж не создан
    // После успешного ответа ключ сброшен: следующая самостоятельная оплата уходит с новым ключом и записывается.
    await send();
    await waitFor(() => expect(fake.rpcCalls('match_pay_req')).toHaveLength(3));
    const c3 = (fake.rpcCalls('match_pay_req') as { req: string }[])[2];
    expect(c3.req).not.toBe(a.req);
    expect(recorded).toHaveLength(2);
    expect(await screen.findByText('Платеж записан.')).toBeInTheDocument();
  });

  it('повтор оплаты события в «Кассе» при английском интерфейсе: сообщение о повторе переведено (#877)', async () => {
    seedFees();
    fake.rpc.event_pay_req = () => ({ data: { paid: 1, duplicate: true } });
    await openPlayer();
    const c = card(/Внесено 30 ₾ из 80 ₾/);
    fireEvent.click(within(c).getByRole('button', { name: 'Принять оплату' }));
    fireEvent.click(within(c).getByRole('button', { name: 'Записать платеж' }));
    const confirm = within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' });
    // Экран открыт по-русски, ответ сервера приходит уже при английском языке: текст сообщения берется из словаря в момент ответа.
    setLangForTests('en');
    try {
      fireEvent.click(confirm);
      await waitFor(() => expect(fake.rpcCalls('event_pay_req')).toHaveLength(1));
      expect(await screen.findByText('This payment was already recorded earlier; a second one was not created.')).toBeInTheDocument();
      expect(screen.queryByText('Эта оплата уже была записана ранее, вторая не создана.')).not.toBeInTheDocument();
      expect(screen.queryByText('Этот платеж уже был записан ранее, второй не создан.')).not.toBeInTheDocument();
    } finally {
      setLangForTests(null);
    }
  });

  it('ошибка match_pay_req показывается в строке, платеж не засчитан', async () => {
    seedFees();
    fake.rpc.match_pay_req = () => ({ data: null, error: { message: 'bad amount' } });
    await openPlayer();
    const c = card(/К оплате 25 ₾/);
    await payVia(c);
    expect(await within(c).findByText('Сумма указана неверно.')).toBeInTheDocument();
  });

  it('«Перейти к оплате»: есть кнопки Сборы, Матчи и События, они прокручивают к своим разделам', async () => {
    seedFees();
    fake.db.camp_participants = [{ id: 'cp1', player_id: 'p1', amount: 300, status: 'registered', camps: { name: 'Зимний лагерь' }, camp_payments: [{ amount: 100 }] }];
  fake.db.camp_payments = [{ id: 'cp-payment', participant_id: 'cp1', amount: 100 }];
    const scrolled: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) { scrolled.push(this.getAttribute('data-sec') ?? ''); };
    await openPlayer();
    await screen.findByRole('heading', { name: 'Сборы' });
    for (const [label, sec] of [['Сборы', 'Сборы'], ['Матчи', 'Взносы матчей'], ['События', 'Взносы событий']]) {
      fireEvent.click(screen.getByRole('button', { name: label }));
      expect(scrolled.pop()).toBe(sec);
    }
  });

  it('«Перейти к оплате»: кнопка есть только у раздела, который есть у игрока (сбор без записи не показывается)', async () => {
    seedFees();
    fake.db.camp_participants = []; // не записан ни на один сбор
    await openPlayer();
    await screen.findByRole('heading', { name: 'Взносы матчей' });
    expect(screen.getByRole('button', { name: 'Матчи' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'События' })).toBeInTheDocument();
    fake.db.prices = []; // абонемента нет вовсе, кнопка «Абонемент» остается всегда
    fireEvent.click(screen.getByRole('button', { name: 'Сменить' }));
    fireEvent.change(screen.getByLabelText(/^Игрок/), { target: { value: 'Иванов' } });
    fireEvent.click(await screen.findByRole('button', { name: /Иванов Петр/ }));
    await screen.findByRole('heading', { name: 'Взносы матчей' });
    expect(screen.queryByRole('heading', { name: 'Абонемент' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Абонемент' })).toBeInTheDocument();
    for (const gone of ['Сборы', 'Экипировка', 'Индивидуальные', 'Дополнительные']) expect(screen.queryByRole('button', { name: gone })).not.toBeInTheDocument();
  });

  it('К4: «Сменить» оставляет прежнее имя и список, крестик стирает их, способ оплаты и день остаются', async () => {
    Element.prototype.scrollIntoView = () => {}; // фокус поля прокручивает к нему, в jsdom прокрутки нет
    seedFees();
    await openPlayer();
    const dayInput = document.querySelector('input[type="date"]') as HTMLInputElement;
    fireEvent.change(dayInput, { target: { value: '2026-10-10' } });
    fireEvent.click(within(screen.getByRole('group', { name: 'Способ оплаты' })).getAllByRole('button')[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Сменить' }));
    const input = screen.getByLabelText(/^Игрок/) as HTMLInputElement;
    expect(input.value).not.toBe('');
    await screen.findByRole('button', { name: /Иванов Петр/ });
    fireEvent.click(screen.getByRole('button', { name: 'Очистить поиск' }));
    expect(input.value).toBe('');
    expect(input).toHaveFocus();
    expect(screen.queryByRole('button', { name: /Иванов Петр/ })).not.toBeInTheDocument();
    expect((document.querySelector('input[type="date"]') as HTMLInputElement).value).toBe('2026-10-10');
    fireEvent.change(input, { target: { value: 'Иванов' } });
    fireEvent.click(await screen.findByRole('button', { name: /Иванов Петр/ }));
    expect(within(screen.getByRole('group', { name: 'Способ оплаты' })).getAllByRole('button')[0]).toHaveAttribute('aria-pressed', 'true');
  });

  it('сбой чтения взносов не ломает остальные разделы, но показывает, что данные неполные (#692)', async () => {
    seedFees();
    fake.db.equipment_orders = [{ id: 'o1', player_id: 'p1', ordered_on: '2026-09-10', total: 160, paid: 60, equipment_order_lines: [{ kit: 'Форма' }] }];
    fake.errors.match_fees = 'boom';
    await openPlayer();
    expect(await screen.findByRole('heading', { name: 'Экипировка' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Взносы матчей' })).not.toBeInTheDocument();
    expect(within(await screen.findByRole('alert')).getByText(/Не удалось загрузить: взносы матчей\./)).toBeInTheDocument();
  });
});

// Условия: docs/acceptance/cashdesk-match-event-dues-errors-692-2026-11-20.md
describe('«К оплате»: сбой чтения взносов матчей и событий (#692)', () => {
  function seedDues() {
    seed();
    fake.db.payments = [];
    fake.db.equipment_orders = [{ id: 'o1', player_id: 'p1', ordered_on: '2026-09-10', total: 160, paid: 60, equipment_order_lines: [{ kit: 'Форма' }] }];
    fake.db.individual_bookings = [];
    fake.db.extra_bookings = [];
    fake.db.camp_participants = [];
    fake.db.subscriptions = [{ player_id: 'p1', month: M, group_id: null, discount: true, written_off: false }];
    fake.db.match_fees = [{ match_id: 'm1', player_id: 'p1', amount: 25, paid: false, matches: { played_on: '2026-10-10', team: 'U9-A', opponent: 'Динамо', kind: 'game', lifecycle_status: 'legacy' } }];
    fake.db.match_payments = [];
    fake.db.tournament_fees = [{ tournament_id: 't1', player_id: 'p1', amount: 80, paid: false, tournaments: { name: 'Championship 2', kind: 'championship', team: 'U9', status: 'active' } }];
    fake.db.tournament_payments = [];
  }
  const alertText = async () => (await screen.findByRole('alert')).textContent ?? '';

  it('успех: предупреждения нет, оба раздела на месте', async () => {
    seedDues();
    await openPlayer();
    expect(await screen.findByRole('heading', { name: 'Взносы матчей' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Взносы событий' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByText(/неполно/)).not.toBeInTheDocument();
  });

  it('0270: взнос отмененного турнира не показан долгом игрока', async () => {
    seedDues();
    fake.db.tournament_fees = [{ tournament_id: 't1', player_id: 'p1', amount: 80, paid: false, tournaments: { name: 'Championship 2', kind: 'championship', team: 'U9', status: 'cancelled' } }];
    await openPlayer();
    await screen.findByRole('heading', { name: 'Взносы матчей' });
    expect(screen.queryByRole('heading', { name: 'Взносы событий' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Championship 2/)).not.toBeInTheDocument();
  });

  it.each(['match_fees', 'match_payments'])('отказ %s: названы взносы матчей; события и экипировка доступны', async table => {
    seedDues();
    fake.errors[table] = 'boom';
    await openPlayer();
    const text = await alertText();
    expect(text).toMatch(/Не удалось загрузить: взносы матчей\./);
    expect(text).not.toMatch(/взносы событий/);
    expect(text).not.toMatch(/boom/);
    expect(screen.queryByRole('heading', { name: 'Взносы матчей' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Взносы событий' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Экипировка' })).toBeInTheDocument();
    expect(screen.getByText(/к оплате: .*\(неполно\)/)).toBeInTheDocument();
  });

  it.each(['tournament_fees', 'tournament_payments'])('отказ %s: названы взносы событий; матчи доступны', async table => {
    seedDues();
    fake.errors[table] = 'boom';
    await openPlayer();
    const text = await alertText();
    expect(text).toMatch(/Не удалось загрузить: взносы событий\./);
    expect(text).not.toMatch(/взносы матчей/);
    expect(text).not.toMatch(/boom/);
    expect(screen.queryByRole('heading', { name: 'Взносы событий' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Взносы матчей' })).toBeInTheDocument();
  });

  it('отказ матчей и событий: названы оба раздела, остальное доступно', async () => {
    seedDues();
    fake.errors.match_fees = 'boom';
    fake.errors.tournament_payments = 'boom';
    await openPlayer();
    expect(await alertText()).toMatch(/Не удалось загрузить: взносы матчей, взносы событий\./);
    expect(screen.getByRole('heading', { name: 'Экипировка' })).toBeInTheDocument();
  });

  it('недоступные данные не выдаются за «долгов нет»', async () => {
    seedDues();
    fake.db.equipment_orders = [];
    fake.errors.match_fees = 'boom';
    await openPlayer();
    await alertText();
    expect(screen.queryByText('Долгов нет')).not.toBeInTheDocument();
    expect(screen.queryByText(/все оплачено/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Ниже можно принять оплату вперед/)).not.toBeInTheDocument();
  });

  it('при предупреждении остальные разделы принимают оплату как раньше', async () => {
    seedDues();
    fake.rpc.eq_add_payment = () => null;
    fake.errors.match_fees = 'boom';
    await openPlayer();
    await alertText();
    const c = card(/Внесено 60 ₾ из 160 ₾/);
    fireEvent.click(within(c).getByRole('button', { name: 'Принять оплату' }));
    fireEvent.click(within(c).getByRole('button', { name: 'Записать платеж' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    await waitFor(() => expect(fake.rpcCalls('eq_add_payment')).toHaveLength(1));
    expect(fake.rpcCalls('eq_add_payment')[0]).toMatchObject({ o: 'o1', amt: 100 });
  });

  it('«Повторить»: перечитывает карточку без записей, выбранный игрок и способ остаются, предупреждение снимается', async () => {
    seedDues();
    fake.errors.match_fees = 'boom';
    fake.errors.tournament_fees = 'boom';
    await openPlayer();
    await alertText();
    delete fake.errors.match_fees;
    delete fake.errors.tournament_fees;
    const writesBefore = fake.calls.filter(c => c.kind !== 'rpc').length;
    const rpcBefore = fake.calls.filter(c => c.kind === 'rpc' && c.name !== 'cash_find_players').length;
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByRole('heading', { name: 'Взносы матчей' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Взносы событий' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('Иванов Петр')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Наличные' })).toHaveAttribute('aria-pressed', 'true');
    expect(fake.calls.filter(c => c.kind !== 'rpc')).toHaveLength(writesBefore); // записей не добавилось
    expect(fake.calls.filter(c => c.kind === 'rpc' && c.name !== 'cash_find_players')).toHaveLength(rpcBefore); // платежных функций не вызывалось
    expect(fake.rpcCalls('match_pay_req')).toHaveLength(0);
    expect(fake.rpcCalls('event_pay_req')).toHaveLength(0);
  });

  it('повторный отказ оставляет предупреждение; потом успех снимает его', async () => {
    seedDues();
    fake.errors.match_payments = 'boom';
    await openPlayer();
    await alertText();
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Повторить' })).not.toBeDisabled());
    expect(await alertText()).toMatch(/взносы матчей/);
    expect(screen.queryByRole('heading', { name: 'Взносы матчей' })).not.toBeInTheDocument();
    delete fake.errors.match_payments;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByRole('heading', { name: 'Взносы матчей' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('устаревший ответ не затирает данные: игрока сменили до ответа предыдущей загрузки', async () => {
    seedDues();
    const pl = (id: string, name: string) => ({ id, full_name: name, group_id: 'g1', groups: { name: 'U9-A' } });
    fake.db.players.push({ ...pl('p2', 'Иванов Олег'), pay_mode: 'subscription', pay_mode_from: null, pay_mode_until: null });
    const gated = gateFirst('prices'); // чтение долгов первого игрока отвечает позже, чем второго
    const { rerender } = render(<PlayerDues player={pl('p1', 'Иванов Петр')} />);
    await gated.started;
    rerender(<PlayerDues player={pl('p2', 'Иванов Олег')} />);
    expect(await screen.findByText(/к оплате:/)).toBeInTheDocument(); // загрузка p2 завершена
    gated.release();
    await new Promise(r => setTimeout(r, 30));
    expect(screen.queryByText(/Динамо/)).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Взносы матчей' })).not.toBeInTheDocument();
    gated.restore();
  });
});

// Условия приемки: docs/PAY_PER_VISIT_ACCEPTANCE.md, п. 14 (игрок «за визит»: абонемент не предлагается)
describe('«Прием оплат»: игрок «Платит за визит»', () => {
  it('месяцы с месяца начала не предлагаются; визиты остаются; игрок с абонементом как раньше', async () => {
    seed();
    fake.db.payments = [];
    fake.db.subscriptions = [{ player_id: 'p1', month: DEBT_START, group_id: null, discount: false, written_off: false }];
    fake.db.players = [{ id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', groups: { name: 'U9-A' }, pay_mode: 'per_visit', pay_mode_from: '2026-10-05', pay_mode_until: null }];
    fake.db.own_visits = [{ session_id: 's7', player_id: 'p1', paid: false, amount: 20, sessions: { starts_at: '2026-10-14T12:00:00+04:00', groups: { name: 'U9-A' } } }];
    await openPlayer();
    expect(await screen.findByText(/Оплата за визит 14.10.2026/)).toBeInTheDocument();
    expect(screen.queryByText(/Октябрь 2026/)).toBeNull();
    expect(screen.queryByText(/\(вперед\)/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Закрыть без оплаты|Оплатить со скидкой/ })).toBeNull();
    expect(screen.getByText(/Сентябрь 2026/)).toBeInTheDocument(); // месяц до начала: как раньше
  });

  // Условия приемки: docs/PAY_MODE_RETURN_AND_NEXT_MONTH_ACCEPTANCE.md, часть A, п. 3 и 5 (период «за визит» после возврата на абонемент)
  it('после возврата на абонемент месяцы периода «за визит» не предлагаются, визиты остаются', async () => {
    seed();
    fake.db.payments = [];
    fake.db.subscriptions = [{ player_id: 'p1', month: DEBT_START, group_id: null, discount: false, written_off: false }];
    fake.db.players = [{ id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', groups: { name: 'U9-A' }, pay_mode: 'subscription', pay_mode_from: '2026-10-05', pay_mode_until: '2026-11-01' }];
    fake.db.own_visits = [{ session_id: 's7', player_id: 'p1', paid: false, amount: 20, sessions: { starts_at: '2026-10-14T12:00:00+04:00', groups: { name: 'U9-A' } } }];
    await openPlayer();
    expect(await screen.findByText(/Оплата за визит 14.10.2026/)).toBeInTheDocument();
    expect(screen.queryByText(/Октябрь 2026/)).toBeNull();
    expect(screen.getByText(/Сентябрь 2026/)).toBeInTheDocument();
  });
});

describe('«Прием оплат»: быстрые даты и отмена через «⋯»', () => {
  it('кнопки «Сегодня» и «Вчера» переключают день; выбранная нажата', async () => {
    seed();
    render(<CashDesk />);
    const t = await screen.findByRole('button', { name: 'Сегодня' });
    const y = screen.getByRole('button', { name: 'Вчера' });
    expect(t).toHaveAttribute('aria-pressed', 'true');
    expect(y).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(y);
    expect(screen.getByLabelText('Дата платежей')).toHaveValue('2026-10-14');
    expect(y).toHaveAttribute('aria-pressed', 'true');
    expect(t).toHaveAttribute('aria-pressed', 'false');
    expect(await screen.findByRole('heading', { name: /Внесено 14\.10\.2026|Внесено 14\.10/ })).toBeInTheDocument();
    fireEvent.click(t);
    expect(screen.getByLabelText('Дата платежей')).toHaveValue(today());
  });

  it('любая другая дата снимает нажатие с обеих кнопок', async () => {
    seed();
    render(<CashDesk />);
    await screen.findByRole('button', { name: 'Сегодня' });
    fireEvent.change(screen.getByLabelText('Дата платежей'), { target: { value: '2026-10-01' } });
    expect(screen.getByRole('button', { name: 'Сегодня' })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Вчера' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('у оплаты нет отдельной кнопки «Отменить оплату»: действие в меню «⋯», без подтверждения запись не создается', async () => {
    seed();
    fake.db.payments = [{ id: 'x1', player_id: 'p1', amount: 50, paid_on: today(), method: 'Наличные', players: { full_name: 'Иванов Петр' } }];
    render(<CashDesk />);
    await screen.findByRole('heading', { name: /Внесено сегодня.*50 ₾/ });
    expect(screen.queryByRole('button', { name: 'Отменить оплату: Иванов Петр' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Отменить оплату' })).toBeNull();
    cancelViaMenu();
    const dlg = within(await screen.findByRole('dialog'));
    expect(dlg.getByText('Отменить оплату?')).toBeInTheDocument();
    expect(fake.paymentAdds()).toEqual([]);
    fireEvent.click(dlg.getByRole('button', { name: /^(Отмена|Не надо|Назад)/ }));
    expect(fake.paymentAdds()).toEqual([]);
  });

  it('у отмененной оплаты и у записи с минусом меню нет', async () => {
    seed();
    const pl = { full_name: 'Иванов Петр' };
    fake.db.payments = [
      { id: 'a1', player_id: 'p1', amount: 50, paid_on: today(), method: 'Наличные', players: pl },
      { id: 'c1', player_id: 'p1', amount: -50, paid_on: today(), method: 'Наличные', cancels: 'a1', players: pl },
    ];
    render(<CashDesk />);
    await screen.findByRole('heading', { name: /Внесено сегодня/ });
    expect(screen.queryByRole('button', { name: 'Действия: Иванов Петр' })).toBeNull();
  });
});

// Условия: docs/acceptance/cashdesk-day-register-errors-691-2026-11-20.md
describe('«Внесено за день»: сбой источников (#691)', () => {
  function seedDay() {
    seed();
    fake.db.payments = [{ id: 'a1', player_id: 'p1', amount: 100, paid_on: today(), method: 'Наличные', recorded_at: '2026-10-15T08:00:00Z', players: { full_name: 'Иванов Петр' } }];
    fake.db.camp_payments = [{ id: 'c1', player_id: 'p1', amount: 250, paid_on: today(), method: 'Перевод', kind: 'payment', recorded_at: '2026-10-15T09:00:00Z', players: { full_name: 'Иванов Петр' } }];
    fake.rpc.cash_day_service = () => [{ id: 's1', amount: 40, method: 'Наличные', what: 'Экипировка', player_id: 'p1', full_name: 'Иванов Петр', recorded_at: '2026-10-15T10:00:00Z' }];
  }
  const failSvc = () => { fake.rpc.cash_day_service = () => ({ data: null, error: { message: 'boom' } }); };
  const regAlert = () => screen.findByRole('alert');
  const noTotals = () => {
    expect(screen.getByRole('heading', { name: /^Внесено сегодня$/ })).toBeInTheDocument(); // без суммы в заголовке
    for (const t of ['Всего', 'Наличные', 'Перевод']) expect(screen.queryByText(t, { selector: '.ks-tile b' })).not.toBeInTheDocument();
    expect(screen.queryByText('В этот день платежей нет.')).not.toBeInTheDocument();
  };

  it('успех: все строки, итог и плитки, блока ошибки нет', async () => {
    seedDay();
    render(<CashDesk />);
    expect(await screen.findByRole('heading', { name: /Внесено сегодня.*390/ })).toBeInTheDocument();
    expect(screen.getByText('Всего', { selector: '.ks-tile b' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('отказ payments: не бесконечная загрузка; сборы и занятия остаются; итога нет', async () => {
    seedDay();
    fake.errors.payments = 'boom';
    render(<CashDesk />);
    const a = await regAlert();
    expect(a.textContent).toMatch(/Касса за день загружена не полностью/);
    expect(a.textContent).toMatch(/Не удалось загрузить: оплаты абонементов\./);
    expect(a.textContent).not.toMatch(/boom/);
    expect(screen.queryByRole('status', { name: 'Загрузка' })).not.toBeInTheDocument();
    expect(screen.getByText(/Сбор, U9-A, Оплата, Перевод/)).toBeInTheDocument();
    expect(screen.getByText(/Экипировка/)).toBeInTheDocument();
    noTotals();
  });

  it('отказ camp_payments: названы оплаты сборов, строки абонемента остаются, итога нет', async () => {
    seedDay();
    fake.errors.camp_payments = 'boom';
    render(<CashDesk />);
    expect((await regAlert()).textContent).toMatch(/Не удалось загрузить: оплаты сборов\./);
    expect(screen.getByText(/Абонемент 10.26/)).toBeInTheDocument();
    expect(screen.queryByText(/Сбор, U9-A/)).not.toBeInTheDocument();
    noTotals();
  });

  it('отказ cash_day_service: названы оплаты экипировки и занятий, итога нет', async () => {
    seedDay();
    failSvc();
    render(<CashDesk />);
    expect((await regAlert()).textContent).toMatch(/Не удалось загрузить: оплаты экипировки и занятий\./);
    expect(screen.getByText(/Абонемент 10.26/)).toBeInTheDocument();
    noTotals();
  });

  it('отказ проверки отмен: тоже неполные данные', async () => {
    seedDay();
    const real = supabase.from;
    const spy = vi.spyOn(supabase, 'from').mockImplementation(((t: string) => {
      const q = real(t);
      if (t !== 'payments') return q;
      const sel = q.select.bind(q);
      q.select = (cols: string, options?: { count?: string }) => (cols === 'id, cancels'
        ? { in: () => ({ order: () => ({ range: () => Promise.resolve({ data: null, error: { message: 'boom' } }) }) }) }
        : sel(cols, options));
      return q;
    }) as any);
    render(<CashDesk />);
    expect((await regAlert()).textContent).toMatch(/Не удалось загрузить: отметки об отменах оплат\./);
    noTotals();
    expect(screen.queryByRole('button', { name: /^Действия:/ })).toBeNull();
    spy.mockRestore();
  });

  it('все источники отказали: блок есть, строк и «платежей нет» нет, загрузки нет', async () => {
    seedDay();
    fake.errors.payments = 'boom';
    fake.errors.camp_payments = 'boom';
    failSvc();
    render(<CashDesk />);
    const a = await regAlert();
    expect(a.textContent).toMatch(/оплаты абонементов.*оплаты сборов.*оплаты экипировки и занятий/);
    expect(screen.queryByRole('status', { name: 'Загрузка' })).not.toBeInTheDocument();
    noTotals();
  });

  it('«Повторить»: один новый запрос, после успеха полный список, итог и плитки, блока нет', async () => {
    seedDay();
    fake.errors.camp_payments = 'boom';
    render(<CashDesk />);
    await regAlert();
    delete fake.errors.camp_payments;
    const before = fake.rpcCalls('cash_day_service').length;
    fireEvent.click(within(screen.getByRole('alert')).getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByRole('heading', { name: /Внесено сегодня.*390/ })).toBeInTheDocument();
    expect(fake.rpcCalls('cash_day_service')).toHaveLength(before + 1);
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByText('Всего', { selector: '.ks-tile b' })).toBeInTheDocument();
    expect(fake.calls.filter(c => c.kind !== 'rpc')).toHaveLength(0); // никаких записей
  });

  it('двойное быстрое нажатие «Повторить» запускает одну загрузку', async () => {
    seedDay();
    fake.errors.camp_payments = 'boom';
    render(<CashDesk />);
    await regAlert();
    delete fake.errors.camp_payments;
    const before = fake.rpcCalls('cash_day_service').length;
    const btn = within(screen.getByRole('alert')).getByRole('button', { name: 'Повторить' });
    act(() => { btn.click(); btn.click(); });
    expect(await screen.findByRole('heading', { name: /Внесено сегодня.*390/ })).toBeInTheDocument();
    expect(fake.rpcCalls('cash_day_service')).toHaveLength(before + 1);
  });

  it('повторный отказ оставляет предупреждение, итога нет', async () => {
    seedDay();
    fake.errors.camp_payments = 'boom';
    render(<CashDesk />);
    await regAlert();
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect((await regAlert()).textContent).toMatch(/оплаты сборов/);
    noTotals();
  });

  it('устаревший ответ при смене даты не применяется (данные и ошибка прежней даты)', async () => {
    seedDay();
    fake.db.payments.push({ id: 'b1', player_id: 'p1', amount: 7, paid_on: '2026-10-05', method: 'Наличные', recorded_at: '2026-10-05T08:00:00Z', players: { full_name: 'Иванов Петр' } });
    const pending: Record<string, (v: unknown) => void> = {};
    fake.rpc.cash_day_service = (a: { p_day: string }) => a.p_day === today() ? new Promise(r => { pending[a.p_day] = r; }) : [];
    render(<CashDesk />);
    await waitFor(() => expect(pending[today()]).toBeDefined());
    fireEvent.change(screen.getByLabelText('Дата платежей'), { target: { value: '2026-10-05' } });
    expect(await screen.findByRole('heading', { name: /Внесено 05.10.2026.*7/ })).toBeInTheDocument();
    pending[today()]({ data: null, error: { message: 'boom' } }); // поздний отказ за прежнюю дату
    await new Promise(r => setTimeout(r, 30));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Внесено 05.10.2026.*7/ })).toBeInTheDocument();
  });

  it('устаревший успех при смене даты не подмешивает строки прежнего дня', async () => {
    seedDay();
    fake.db.payments.push({ id: 'b1', player_id: 'p1', amount: 7, paid_on: '2026-10-05', method: 'Наличные', recorded_at: '2026-10-05T08:00:00Z', players: { full_name: 'Иванов Петр' } });
    const pending: Record<string, (v: unknown) => void> = {};
    fake.rpc.cash_day_service = (a: { p_day: string }) => a.p_day === today() ? new Promise(r => { pending[a.p_day] = r; }) : [];
    render(<CashDesk />);
    await waitFor(() => expect(pending[today()]).toBeDefined());
    fireEvent.change(screen.getByLabelText('Дата платежей'), { target: { value: '2026-10-05' } });
    expect(await screen.findByRole('heading', { name: /Внесено 05.10.2026.*7/ })).toBeInTheDocument();
    pending[today()]([{ id: 's9', amount: 999, method: 'Наличные', what: 'Экипировка', player_id: 'p1', full_name: 'Старый ответ' }]);
    await new Promise(r => setTimeout(r, 30));
    expect(screen.queryByText('Старый ответ')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Внесено 05.10.2026.*7/ })).toBeInTheDocument();
  });
});

describe('«К оплате»: сбой данных расчета абонемента (#701)', () => {
  const TEXT = 'Не удалось загрузить данные, необходимые для расчета задолженности. Сумма долга временно недоступна.';
  function seedSub() {
    seed();
    fake.db.individual_bookings = [];
    fake.db.extra_bookings = [];
    fake.db.camp_participants = [];
    fake.db.player_status_log = [];
  }

  it('успешный пустой журнал статусов: обычный расчет, предупреждения нет', async () => {
    seedSub();
    await openPlayer();
    expect(await screen.findByText(/Внесено 50 ₾ из 165 ₾/)).toBeInTheDocument();
    expect(screen.queryByText(TEXT)).not.toBeInTheDocument();
    expect(screen.queryByText(/не рассчитано/i)).not.toBeInTheDocument();
  });

  it('сбой player_status_log: «Не рассчитано» вместо суммы абонемента, экипировка доступна', async () => {
    seedSub();
    fake.errors.player_status_log = 'boom';
    await openPlayer();
    expect(await screen.findByText(TEXT)).toBeInTheDocument();
    expect(screen.getByText(/к оплате: не рассчитано/)).toBeInTheDocument();
    expect(screen.queryByText(/Внесено 50 ₾ из 165 ₾/)).not.toBeInTheDocument();
    expect(screen.queryByText(/к оплате: \d/)).not.toBeInTheDocument();
    expect(screen.queryByText('Долгов нет')).not.toBeInTheDocument();
    expect(screen.queryByText(/boom/)).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Экипировка' })).toBeInTheDocument();
  });

  it('«Повторить загрузку»: после успеха расчет восстановлен, платежей не создано', async () => {
    seedSub();
    fake.errors.player_status_log = 'boom';
    await openPlayer();
    await screen.findByText(TEXT);
    const before = fake.db.payments.length;
    delete fake.errors.player_status_log;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить загрузку' }));
    expect(await screen.findByText(/Внесено 50 ₾ из 165 ₾/)).toBeInTheDocument();
    expect(screen.queryByText(TEXT)).not.toBeInTheDocument();
    expect(fake.db.payments.length).toBe(before);
  });

  it('ушедший игрок: сбой players.ends_on не считается «даты ухода нет»', async () => {
    seedSub();
    fake.db.players = [{ id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'inactive', ends_on: '2026-09-01', groups: { name: 'U9-A' }, pay_mode: 'subscription', pay_mode_from: null, pay_mode_until: null }];
    fake.errorsNext.players = 'boom';
    await openPlayer();
    expect(await screen.findByText(TEXT)).toBeInTheDocument();
    expect(screen.getByText(/к оплате: не рассчитано/)).toBeInTheDocument();
  });
});

describe('«К оплате»: сбой чтения режима оплаты pay_mode (#701)', () => {
  const TEXT = 'Не удалось загрузить данные, необходимые для расчета задолженности. Сумма долга временно недоступна.';
  function seedMode() {
    seed();
    fake.db.individual_bookings = [];
    fake.db.extra_bookings = [];
    fake.db.camp_participants = [];
    fake.db.player_status_log = [];
    fake.db.payments = [];
    fake.db.subscriptions = [{ player_id: 'p1', month: DEBT_START, group_id: null, discount: false, written_off: false }];
    fake.db.players = [{ id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', groups: { name: 'U9-A' }, pay_mode: 'per_visit', pay_mode_from: '2026-10-05', pay_mode_until: null }];
  }

  it('сбой pay_mode: не «обычный абонемент», а «Не рассчитано»; экипировка доступна, экран не заменен ошибкой', async () => {
    seedMode();
    const f = failNth('players', 1);
    await openPlayer();
    expect(await screen.findByText(TEXT)).toBeInTheDocument();
    expect(screen.getByText(/к оплате: не рассчитано/)).toBeInTheDocument();
    expect(screen.queryByText(/Сентябрь 2026/)).not.toBeInTheDocument();
    expect(screen.queryByText('Не удалось загрузить долги игрока')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Экипировка' })).toBeInTheDocument();
    f.restore();
  });

  it('«Повторить загрузку» после сбоя pay_mode: игрок «за визит» без ложного долга, платежей не создано', async () => {
    seedMode();
    const f = failNth('players', 1);
    await openPlayer();
    await screen.findByText(TEXT);
    f.restore();
    const before = fake.db.payments.length;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить загрузку' }));
    await waitFor(() => expect(screen.queryByText(TEXT)).not.toBeInTheDocument());
    expect(screen.queryByText(/Октябрь 2026/)).toBeNull();
    expect(screen.getByText(/Сентябрь 2026/)).toBeInTheDocument();
    expect(fake.db.payments.length).toBe(before);
  });
});

// Условия: docs/acceptance/cash-desk-fixes-2026-12-15.md (П1–П6)
describe('«Прием оплат»: мероприятия и автор оплаты (14.12)', () => {
  const ev = (over: Record<string, unknown> = {}) => ({ name: 'Новогодний турнир', starts_on: '2026-12-20', place: 'Isani', base_price: 60, status: 'active', ...over });
  function seedEvents() {
    seed();
    fake.db.club_event_participants = [
      { event_id: 'ev1', player_id: 'p1', status: 'active', individual_price: null, club_events: ev() },
      { event_id: 'ev2', player_id: 'p1', status: 'cancelled', individual_price: null, club_events: ev({ name: 'Отмененная запись' }) },
      { event_id: 'ev3', player_id: 'p1', status: 'active', individual_price: null, club_events: ev({ name: 'Черновик', status: 'draft' }) },
      { event_id: 'ev4', player_id: 'p1', status: 'active', individual_price: 0, club_events: ev({ name: 'Освобожден' }) },
      { event_id: 'ev5', player_id: 'p1', status: 'active', individual_price: 40, club_events: ev({ name: 'Оплаченное', status: 'finished' }) },
      { event_id: 'ev6', player_id: 'p1', status: 'active', individual_price: null, club_events: ev({ name: 'Отмененное мероприятие', status: 'cancelled' }) },
    ];
    fake.db.service_payments = [
      { player_id: 'p1', kind: 'event', op: 'payment', ref_id: 'ev1', amount: 20 },
      { player_id: 'p1', kind: 'event', op: 'payment', ref_id: 'ev5', amount: 40 },
    ];
  }

  it('П1, П3: раздел «Мероприятия» с остатком; отмененные, черновики, освобожденные и оплаченные не попадают', async () => {
    seedEvents();
    await openPlayer();
    expect(await screen.findByRole('heading', { name: 'Мероприятия' })).toBeInTheDocument();
    const c = card('Новогодний турнир');
    expect(within(c).getByText(/Внесено 20 ₾ из 60 ₾ · 20\.12\.2026 · Isani/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Мероприятия' })).toBeInTheDocument();
    for (const t of ['Отмененная запись', 'Черновик', 'Освобожден', 'Оплаченное', 'Отмененное мероприятие']) expect(screen.queryByText(t)).not.toBeInTheDocument();
    expect(screen.getByText(/к оплате: 1 075 ₾/)).toBeInTheDocument(); // 1 035 + 40
  });

  it('0479: частичный возврат уменьшает засчитанную сумму только для нужного мероприятия', async () => {
    seedEvents();
    fake.db.service_payments.push({player_id:'p1',kind:'event',op:'refund',ref_id:'ev1',amount:-5});
    await openPlayer();
    expect(await screen.findByRole('heading',{name:'Мероприятия'})).toBeVisible();
    expect(within(card('Новогодний турнир')).getByText(/Внесено 15 ₾ из 60 ₾/)).toBeVisible();
    expect(screen.getByText(/к оплате: 1 080 ₾/)).toBeVisible();
  });
  it('П2: платеж идет в club_event_pay с датой, способом и ключом', async () => {
    seedEvents();
    fake.rpc.club_event_pay = () => ({ applied: true, payment_id: 'sp1', price: 60, counted: 60, debt: 0, overpay: 0 });
    await openPlayer();
    await screen.findByRole('heading', { name: 'Мероприятия' });
    const c = card('Новогодний турнир');
    fireEvent.click(within(c).getByRole('button', { name: 'Принять оплату' }));
    expect(within(c).getByLabelText(/Сумма/)).toHaveValue('40');
    fireEvent.change(within(c).getByLabelText('Дата'), { target: { value: '2026-10-14' } });
    fireEvent.click(within(c).getByRole('button', { name: 'Записать платеж' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    await waitFor(() => expect(fake.rpcCalls('club_event_pay')).toHaveLength(1));
    const a = fake.rpcCalls('club_event_pay')[0];
    expect(a).toMatchObject({ p_event: 'ev1', p_player: 'p1', p_amount: 40, p_method: 'Наличные', p_paid_on: '2026-10-14' });
    expect(a.p_request).toMatch(/^[0-9a-f-]{36}$/);
    expect(await screen.findByText('Платеж записан.')).toBeInTheDocument();
  });

  it('П2: повтор (applied: false) — «уже была записана ранее»; ошибка сервера — текст раздела мероприятий', async () => {
    seedEvents();
    fake.rpc.club_event_pay = () => ({ applied: false, payment_id: 'sp1' });
    await openPlayer();
    await screen.findByRole('heading', { name: 'Мероприятия' });
    let c = card('Новогодний турнир');
    fireEvent.click(within(c).getByRole('button', { name: 'Принять оплату' }));
    fireEvent.click(within(c).getByRole('button', { name: 'Записать платеж' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    expect(await screen.findByText('Эта оплата уже была записана ранее, вторая не создана.')).toBeInTheDocument();
    fake.rpc.club_event_pay = () => ({ error: { message: 'participant cancelled' } });
    await waitFor(() => expect(within(card('Новогодний турнир')).getByRole('button', { name: 'Принять оплату' })).toBeEnabled());
    c = card('Новогодний турнир');
    fireEvent.click(within(c).getByRole('button', { name: 'Принять оплату' }));
    fireEvent.click(within(c).getByRole('button', { name: 'Записать платеж' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    expect(await screen.findByText('Запись отменена: платеж не принимается.')).toBeInTheDocument();
  });

  it('П4: сбой чтения мероприятий — «Список долгов неполный», названы мероприятия', async () => {
    seedEvents();
    const f = failNth('club_event_participants', 1);
    await openPlayer();
    expect(await screen.findByText('Список долгов неполный')).toBeInTheDocument();
    expect(screen.getByText(/Не удалось загрузить: мероприятия\./)).toBeInTheDocument();
    f.restore();
  });

  it('П5, П6: в списке дня видно, кто внес; мероприятие подписано названием', async () => {
    seed();
    fake.db.payments = [{ id: 'x1', player_id: 'p1', amount: 50, paid_on: today(), method: 'Наличные', recorded_at: `${today()}T08:00:00Z`, players: { full_name: 'Иванов Петр' } }];
    fake.rpc.cash_day_service = () => [{ id: 'sp1', amount: 60, method: 'Перевод', what: 'Мероприятие', player_id: 'p1', full_name: 'Иванов Петр', recorded_at: `${today()}T09:00:00Z`, detail: 'Новогодний турнир' }];
    fake.rpc.cash_report = (a: { p_from: string; p_to: string }) => ({ data: { total: 110, by_method: [], by_staff: [], rows: a.p_from === today() && a.p_to === today() ? [{ id: 'x1', staff: 'Павел' }, { id: 'sp1', staff: 'Гил' }] : [] }, error: null });
    render(<CashDesk />);
    expect(await screen.findByText(/12:00 · Абонемент.*U9-A, Оплата, Наличные · внес Павел/)).toBeInTheDocument();
    expect(screen.getByText(/13:00 · Мероприятие: Новогодний турнир, U9-A, Оплата, Перевод · внес Гил/)).toBeInTheDocument();
  });

  it('П5: сбой кассового отчета не делает список неполным, строки без автора', async () => {
    seed();
    fake.db.payments = [{ id: 'x1', player_id: 'p1', amount: 50, paid_on: today(), method: 'Наличные', players: { full_name: 'Иванов Петр' } }];
    fake.rpc.cash_report = () => ({ error: { message: 'boom' } });
    render(<CashDesk />);
    await screen.findByRole('heading', { name: /Внесено сегодня.*50 ₾/ });
    expect(screen.queryByText(/внес /)).not.toBeInTheDocument();
    expect(screen.queryByText('Касса за день загружена не полностью')).not.toBeInTheDocument();
  });
});

it('#727: касса подтверждает филиал абонемента и передает его один раз', async () => {
  seed();
  fake.rpc.payment_intake_branches = () => ['Isani', 'Ortachala'];
  fake.rpc.payment_add_at_branch = () => ({ id: 'pmt', duplicate: false });
  await openPlayer();
  await screen.findByText(/Внесено 50 ₾ из 165 ₾/);
  const sub = within(card(/Внесено 50 ₾ из 165 ₾/));
  fireEvent.click(sub.getByRole('button', { name: 'Принять оплату' }));
  fireEvent.change(await sub.findByLabelText('Филиал приема'), { target: { value: 'Ortachala' } });
  fireEvent.click(sub.getByRole('button', { name: 'Записать платеж' }));
  const dlg = await screen.findByRole('dialog');
  expect(dlg).toHaveTextContent('Ortachala');
  fireEvent.click(within(dlg).getByRole('button', { name: 'Записать' }));
  await waitFor(() => expect(fake.rpcCalls('payment_add_at_branch')).toHaveLength(1));
  expect(fake.rpcCalls('payment_add_at_branch')[0]).toMatchObject({ pid: 'p1', branch: 'Ortachala', amt: 115 });
});

it('локальный админ с двумя филиалами: филиал игрока уже подставлен, платеж записывается без ручного выбора', async () => {
  seed();
  fake.rpc.payment_intake_branches = () => ['Isani', 'Ortachala'];
  fake.rpc.player_location = () => 'Isani';
  fake.rpc.payment_add_at_branch = () => ({ id: 'pmt', duplicate: false });
  await openPlayer();
  await screen.findByText(/Внесено 50 ₾ из 165 ₾/);
  const sub = within(card(/Внесено 50 ₾ из 165 ₾/));
  fireEvent.click(sub.getByRole('button', { name: 'Принять оплату' }));
  expect(await sub.findByLabelText('Филиал приема')).toHaveValue('Isani');
  fireEvent.click(sub.getByRole('button', { name: 'Записать платеж' }));
  const dlg = await screen.findByRole('dialog');
  expect(dlg).toHaveTextContent('Isani');
  fireEvent.click(within(dlg).getByRole('button', { name: 'Записать' }));
  await waitFor(() => expect(fake.rpcCalls('payment_add_at_branch')).toHaveLength(1));
  expect(fake.rpcCalls('payment_add_at_branch')[0]).toMatchObject({ pid: 'p1', branch: 'Isani' });
});

describe('«Прием оплат»: признак абонемента у группы (#1008, этап 2)', () => {
  function seedFlag(groupName: string, flag: boolean | null) {
    seed();
    fake.db.individual_bookings = [];
    fake.db.extra_bookings = [];
    fake.db.camp_participants = [];
    fake.db.player_status_log = [];
    fake.db.players = [{ id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', groups: { name: groupName }, pay_mode: 'subscription', pay_mode_from: null, pay_mode_until: null }];
    fake.db.groups = [{ id: 'g1', name: groupName, has_subscription: flag }];
  }
  async function open(groupName: string) {
    render(<CashDesk />);
    fireEvent.change(screen.getByLabelText(/^Игрок/), { target: { value: 'Иванов' } });
    fireEvent.click(await screen.findByRole('button', { name: new RegExp(`^Иванов Петр.*${groupName.slice(0, 5)}`) }));
    fireEvent.click(await screen.findByRole('button', { name: 'Наличные' }));
  }

  it('признак не задан: обычная группа по названию с абонементом, как раньше', async () => {
    seedFlag('U9-A', null);
    await open('U9-A');
    expect(await screen.findByText(/Внесено 50 ₾ из 165 ₾/)).toBeInTheDocument();
  });

  it('признак «без абонемента» у группы с обычным названием: абонемент не предлагается', async () => {
    seedFlag('U9-A', false);
    await open('U9-A');
    expect(await screen.findByRole('heading', { name: 'Экипировка' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Абонемент' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Внесено 50 ₾ из 165 ₾/)).not.toBeInTheDocument();
    expect(screen.queryByText(/не рассчитано/i)).not.toBeInTheDocument();
  });

  it('признак «есть абонемент» у группы с названием индивидуальных: абонемент к оплате', async () => {
    seedFlag('Индивидуальные / вратарские', true);
    await open('Индивидуальные / вратарские');
    expect(await screen.findByText(/Внесено 50 ₾ из 165 ₾/)).toBeInTheDocument();
  });

  it('сбой чтения признака: абонемент «не рассчитано», а не правило по названию; экипировка доступна', async () => {
    seedFlag('Индивидуальные / вратарские', true);
    fake.errors.groups = 'boom';
    await open('Индивидуальные / вратарские');
    expect(await screen.findByText(/к оплате: не рассчитано/)).toBeInTheDocument();
    expect(screen.queryByText(/Внесено 50 ₾ из 165 ₾/)).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Экипировка' })).toBeInTheDocument();
    expect(screen.queryByText(/boom/)).not.toBeInTheDocument();
  });
});

it.each(['25,50', '30,00'])('equipment unknown response across same-player report refresh keys follow the payload (%s)', async nextAmount => {
  seed();
  fake.errors.session_guests = 'boom';
  let release!: (value: unknown) => void;
  const held = new Promise<unknown>(resolve => { release = resolve; });
  const committed = new Set<string>();
  let count = 0;
  fake.rpc.eq_add_payment = ({ req }) => {
    committed.add(String(req)); // server idempotency simulation
    if (++count === 1) return held;
    return 160;
  };
  await openPlayer();
  const submit = async (amount: string) => {
    const c = card('Форма + Куртка');
    const open = within(c).getByRole('button', { name: 'Принять оплату' });
    await waitFor(() => expect(open).toBeEnabled());
    fireEvent.click(open);
    fireEvent.change(within(c).getByLabelText(/Сумма/), { target: { value: amount } });
    fireEvent.click(within(c).getByRole('button', { name: 'Записать платеж' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    return c;
  };
  await screen.findByText('Список долгов неполный');
  const old = await submit('25,50');
  await waitFor(() => expect(fake.rpcCalls('eq_add_payment')).toHaveLength(1));
  delete fake.errors.session_guests;
  const report = gateFirst('payments');
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  expect(old.isConnected).toBe(false);
  await act(async () => report.release());
  report.restore();
  await submit(nextAmount);
  await waitFor(() => expect(fake.rpcCalls('eq_add_payment')).toHaveLength(2));
  if (nextAmount === '25,50') expect(fake.rpcCalls('eq_add_payment')[1].req).toBe(fake.rpcCalls('eq_add_payment')[0].req);
  else expect(fake.rpcCalls('eq_add_payment')[1].req).not.toBe(fake.rpcCalls('eq_add_payment')[0].req);
  expect(committed.size).toBe(nextAmount === '25,50' ? 1 : 2);
  await act(async () => release({ error: { message: 'network' } }));
  expect(fake.rpcCalls('eq_add_payment')).toHaveLength(2);
});


it('does not present a truncated 1001-row payment ledger as a complete debt', async () => {
  seed();
  fake.db.payments = Array.from({ length: 1001 }, (_, i) => ({ id: 'pmt-' + i, player_id: 'p1', amount: 1, paid_on: M, method: 'Наличные' }));
  await openPlayer();
  expect(await screen.findByText('Абонемент: не рассчитано')).toBeVisible();
  expect(screen.getByText(/к оплате: не рассчитано/)).toBeVisible();
  expect(screen.queryByText('Долгов нет')).toBeNull();
  expect(screen.getByRole('heading', { name: 'Экипировка' })).toBeVisible();
});

it('does not present a truncated 201-row status history as a complete debt', async () => {
  seed();
  fake.db.player_status_log = Array.from({ length: 201 }, (_, i) => ({ id: 'log-' + i, player_id: 'p1', status: 'active', on_date: '2026-09-01', created_at: '2026-09-01T12:00:00Z' }));
  await openPlayer();
  expect(await screen.findByText('Абонемент: не рассчитано')).toBeVisible();
  expect(screen.getByText(/к оплате: не рассчитано/)).toBeVisible();
  expect(screen.queryByText('Долгов нет')).toBeNull();
});

it('camp balance uses only its counted participant ledger with refunds', async () => {
  seed();
  fake.db.camp_payments.push({ id: 'refund', participant_id: 'cp1', amount: -30 }, { id: 'foreign', participant_id: 'other-participant', amount: 999 });
  await openPlayer();
  expect(await screen.findByText(/Внесено 70 ₾ из 850 ₾/)).toBeVisible();
  expect(screen.queryByText(/Внесено 100 ₾ из 850 ₾/)).toBeNull();
});

it('capped camp ledger fails closed and does not offer payment from incomplete debt', async () => {
  seed();
  fake.db.camp_payments = Array.from({ length: 1001 }, (_, i) => ({ id: 'cp-' + i, participant_id: 'cp1', amount: 1 }));
  const real = supabase.from.bind(supabase);
  vi.spyOn(supabase, 'from').mockImplementation((raw: unknown) => {
    const table = String(raw);
    const q = real(table);
    return table === 'camp_payments' ? q.limit(1000) : q;
  });
  await openPlayer();
  expect(await screen.findByText('Не удалось загрузить долги игрока')).toBeVisible();
  expect(screen.queryByText('Долгов нет')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Принять оплату' })).toBeNull();
});

it.each(['mode','log','end'])('malformed %s source cannot silently give a subscription result', async source => {
  seed();
  if (source === 'mode') Object.assign(fake.db.players[0], { pay_mode: 'per_visit', pay_mode_from: null, pay_mode_until: null });
  if (source === 'log') fake.db.player_status_log = [{ player_id: 'p1', status: 'active', on_date: '2026-10-01', created_at: 'not-a-timestamp' }];
  if (source === 'end') Object.assign(fake.db.players[0], { status: 'inactive', ends_on: 'not-a-date' });
  await openPlayer();
  expect(await screen.findByText('Абонемент: не рассчитано')).toBeVisible();
  expect(screen.getByText(/к оплате: не рассчитано/)).toBeVisible();
  expect(screen.queryByText('Долгов нет')).toBeNull();
});

it('same-player refresh closes stale confirmation and no old payment dispatches', async () => {
  seed();
  fake.errors.session_guests = 'boom';
  await openPlayer();
  await screen.findByText('Список долгов неполный');
  const c = card('Форма + Куртка');
  fireEvent.click(within(c).getByRole('button', { name: 'Принять оплату' }));
  fireEvent.click(within(c).getByRole('button', { name: 'Записать платеж' }));
  const oldConfirm = within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' });
  delete fake.errors.session_guests;
  fake.db.equipment_orders[0].paid = 110;
  const held = gateFirst('payments');
  fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
  expect(oldConfirm.isConnected).toBe(false);
  fireEvent.click(oldConfirm);
  expect(fake.rpcCalls('eq_add_payment')).toHaveLength(0);
  await act(async () => held.release());
  held.restore();
  expect(await screen.findByText(/Внесено 110 ₾ из 160 ₾/)).toBeVisible();
  const fresh = card('Форма + Куртка');
  fireEvent.click(within(fresh).getByRole('button', { name: 'Принять оплату' }));
  expect(within(fresh).getByLabelText(/Сумма/)).toHaveValue('50');
});


it('missing count for the actual player payment query does not mean zero debt', async () => {
  seed();
  const real = supabase.from.bind(supabase);
  vi.spyOn(supabase, 'from').mockImplementation((raw: unknown) => {
    const table = String(raw), q = real(table);
    if (table !== 'payments') return q;
    const select = q.select.bind(q);
    q.select = (columns: string, options: unknown) => {
      const result = select(columns, options);
      if (columns === 'amount, paid_on, pay_month') {
        const then = result.then.bind(result);
        result.then = (resolve: any, reject: any) => then((value: any) => resolve({ ...value, count: null }), reject);
      }
      return result;
    };
    return q;
  });
  await openPlayer();
  expect(await screen.findByText('Абонемент: не рассчитано')).toBeVisible();
  expect(screen.getByText(/к оплате: не рассчитано/)).toBeVisible();
  expect(screen.queryByText('Долгов нет')).toBeNull();
});

it('сворачивание карточки сохраняет сумму и ключ повтора исходного обязательства', async () => {
  seed();
  fake.rpc.eq_add_payment = () => ({ error: { message: 'network' } });
  await openPlayer();
  await screen.findByText('Форма + Куртка');
  const kit = within(card('Форма + Куртка'));
  const click = (name: string) => fireEvent.click(kit.getByRole('button', { name }));
  const submit = async () => {
    click('Записать платеж');
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    await waitFor(() => expect(kit.getByRole('button', { name: 'Записать платеж' })).toBeEnabled());
  };
  click('Принять оплату');
  fireEvent.change(kit.getByLabelText(/Сумма/), { target: { value: '37' } });
  await submit();
  click('Свернуть');
  expect(kit.queryByLabelText(/Сумма/)).toBeNull();
  click('Принять оплату');
  expect((kit.getByLabelText(/Сумма/) as HTMLInputElement).value).toBe('37');
  await submit();
  const calls = fake.rpcCalls('eq_add_payment') as { amt: number; req: string }[];
  expect(calls).toHaveLength(2);
  expect(calls[0]).toMatchObject({ amt: 37, req: expect.any(String) });
  expect(calls[1]).toEqual(calls[0]);
});
