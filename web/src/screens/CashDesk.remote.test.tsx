import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { RemoteAdminData, RemoteMember } from '../lib/remoteCoach';
import { today } from '../lib/coach';
import { fake } from '../test/fakeSupabase';
import { CashTestScope } from '../test/cashScope';
import CashDesk from './CashDesk';
import LocationCash from './LocationCash';

// Условия К1–К8: docs/REMOTE_COACH_ACCEPTANCE.md. Числа в тестах — примеры, а не решение владельца о цене.
const NEXT = '2027-01-20T10:00:00Z';
const member = (o: Partial<RemoteMember> = {}): RemoteMember => ({
  member_id: 'm1', player_id: 'r1', name: 'Внешний Ваня', requested_at: '2026-12-20T10:00:00Z', state: 'waiting', videos_used: null, video_limit: null, reply_hours: null, ends_at: null, paid_until: null,
  birth_year: 2016, about: '', coach_id: null, parent_name: 'Мама', parent_username: null, renew_from: null, last_period: null, overdue: 0, ...o,
});
const active = (o: Partial<RemoteMember> = {}) => member({ state: 'active', ends_at: NEXT, paid_until: NEXT, renew_from: NEXT, ...o });
const admin = (members: RemoteMember[], settings: Partial<RemoteAdminData['settings']> = {}): RemoteAdminData => ({ settings: { enabled: true, price: 77, video_limit: 6, reply_hours: 30, ...settings }, coaches: [], members });
const missing = { error: { code: 'PGRST202', message: 'Could not find the function public.remote_admin without parameters in the schema cache' } };

const desk = () => render(<CashDesk />, { wrapper: CashTestScope });
const type = (value: string) => fireEvent.change(screen.getByLabelText('Игрок (введите ФИ и выберите из списка)'), { target: { value } });
const pick = async (name = /Внешний Ваня/) => { type('ваня'); fireEvent.click(await screen.findByRole('button', { name })); };
const paid = () => fake.rpcCalls('remote_confirm_payment');
const openPay = async (method = 'Наличные') => {
  await pick();
  fireEvent.click(await screen.findByRole('button', { name: 'Принять оплату' }));
  fireEvent.click(screen.getByRole('button', { name: method }));
};
const submit = async () => {
  fireEvent.click(screen.getByRole('button', { name: 'Отметить оплаченным (77 ₾)' }));
  const d = await screen.findByRole('dialog');
  fireEvent.click(within(d).getByRole('button', { name: 'Записать' }));
  return d;
};

describe('«Прием оплат»: подписка «Тренер онлайн»', () => {
  beforeEach(() => {
    fake.reset();
    fake.db.payments = []; fake.db.camp_payments = [];
    fake.db.players = [{ id: 'p1', full_name: 'Ванян Петр', group_id: 'g1', groups: { name: 'U9' } }] as never;
  });

  it('К1. ученик находится по части имени рядом с игроком клуба и подписан', async () => {
    fake.rpc.remote_admin = () => admin([member(), member({ member_id: 'm2', player_id: 'r2', name: 'Другой Гио' })]);
    desk();
    type(' ВАН ');
    expect(await screen.findByRole('button', { name: /Внешний Ваня.*Тренер онлайн/ })).toBeVisible();
    expect(screen.getByRole('button', { name: /Ванян Петр.*U9/ })).toBeVisible();
    expect(screen.queryByText('Другой Гио')).toBeNull();
  });

  it('К2. локальный администратор: ученика нет, remote_admin не запрашивается', async () => {
    fake.rpc.remote_admin = () => admin([member()]);
    render(<LocationCash locations={['Isani']} />, { wrapper: CashTestScope });
    type('ван');
    expect(await screen.findByText('Ванян Петр')).toBeVisible();
    expect(screen.queryByText('Внешний Ваня')).toBeNull();
    expect(fake.rpcCalls('remote_admin')).toHaveLength(0);
  });

  it('К3, К4. первая оплата: сумма с экрана, без поля суммы и скидок, данные игрока клуба не читаются', async () => {
    let m = member();
    fake.rpc.remote_admin = () => admin([m]);
    fake.rpc.remote_confirm_payment = () => { m = active({ ends_at: NEXT }); return { id: 'x', ends_at: NEXT, duplicate: false }; };
    desk();
    await openPay();
    expect(screen.getByRole('heading', { name: 'Тренер онлайн' })).toBeVisible();
    expect(screen.getByText('к оплате: 77 ₾')).toBeVisible();
    expect(screen.queryByLabelText(/Сумма, ₾/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Оплатить со скидкой' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Абонемент' })).toBeNull();
    const d = await submit();
    expect(d).toHaveTextContent('Внешний Ваня');
    expect(d).toHaveTextContent('77 ₾');
    expect(d).not.toHaveTextContent('занятие');
    expect(await screen.findByText('Оплата записана, подписка до 20.01.2027. Родитель получит сообщение.')).toBeVisible();
    expect(paid()).toEqual([{ p_member: 'm1', p_price: 77, p_renew_from: null, p_method: 'Наличные', p_paid_on: today(), p_req: expect.any(String) }]);
    expect(fake.rpcCalls('payment_add')).toHaveLength(0);
  });

  it('К3. продление: оплата вперед с конца оплаченного месяца, в сумму к оплате не входит', async () => {
    fake.rpc.remote_admin = () => admin([active()]);
    fake.rpc.remote_confirm_payment = () => ({ id: 'x', ends_at: '2027-02-20T10:00:00Z', duplicate: false });
    desk();
    await openPay('Перевод');
    expect(screen.getByText('к оплате: 0 ₾')).toBeVisible();
    expect(screen.getByText('Тренер онлайн: месяц с 20.01.2027')).toBeVisible();
    await submit();
    await waitFor(() => expect(paid()[0]).toMatchObject({ p_renew_from: NEXT, p_method: 'Перевод' }));
  });

  it('К4. обрыв связи: повтор с тем же ключом; прежний результат не выдается за вторую оплату', async () => {
    let fail = true;
    fake.rpc.remote_admin = () => admin([member()]);
    fake.rpc.remote_confirm_payment = () => { if (fail) { fail = false; return { error: { message: 'Failed to fetch' } }; } return { id: 'x', ends_at: NEXT, duplicate: true }; };
    desk();
    await openPay();
    await submit();
    await waitFor(() => expect(paid()).toHaveLength(1));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Отметить оплаченным (77 ₾)' })).toBeEnabled());
    await submit();
    expect(await screen.findByText('Эта оплата уже была записана ранее, вторая не создана.')).toBeVisible();
    expect(paid()[1].p_req).toBe(paid()[0].p_req);
  });

  it('К5. цена изменилась: причина названа, карточка с новой суммой, старая не отправляется', async () => {
    let price = 77;
    fake.rpc.remote_admin = () => admin([member()], { price });
    fake.rpc.remote_confirm_payment = () => { price = 90; return { error: { message: 'price changed' } }; };
    desk();
    await openPay();
    await submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('Цена изменилась');
    expect(await screen.findByText('к оплате: 90 ₾')).toBeVisible();
    expect(screen.queryByRole('button', { name: /Отметить оплаченным/ })).toBeNull();
  });

  it('К5. другой администратор уже записал оплату: срок перечитан, вторая не предлагается как долг', async () => {
    let m = member();
    fake.rpc.remote_admin = () => admin([m]);
    fake.rpc.remote_confirm_payment = () => { m = active(); return { error: { message: 'subscription changed' } }; };
    desk();
    await openPay();
    await submit();
    expect(await screen.findByRole('alert')).toHaveTextContent('Возможно, оплата уже записана');
    expect(await screen.findByText(/Оплачено до 20\.01\.2027/)).toBeVisible();
    expect(screen.getByText('к оплате: 0 ₾')).toBeVisible();
  });

  it.each([
    ['продажа выключена', () => admin([member()], { enabled: false }), 'Подписка выключена: новую оплату записать нельзя.'],
    ['следующий месяц оплачен', () => admin([active({ paid_until: '2027-02-20T10:00:00Z', renew_from: '2027-02-20T10:00:00Z' })]), 'Следующий месяц уже оплачен.'],
  ])('К6. %s: причина вместо «Долгов нет»', async (_name, data, text) => {
    fake.rpc.remote_admin = data;
    desk();
    await pick();
    expect(await screen.findByText(text)).toBeVisible();
    expect(screen.queryByText('Долгов нет')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Принять оплату' })).toBeNull();
  });

  it('К6. ученика закрыли, пока он был выбран', async () => {
    let list = [member()];
    fake.rpc.remote_admin = () => { const r = admin(list); list = []; return r; };
    desk();
    await pick();
    expect(await screen.findByText('Этой заявки или подписки больше нет.')).toBeVisible();
  });

  it('К7. сбой учеников не мешает игроку клуба и не выдается за пустой результат; повтор работает', async () => {
    fake.rpc.remote_admin = () => ({ error: { message: 'offline' } });
    desk();
    type('ваня');
    expect(await screen.findByText('Ванян Петр')).toBeVisible();
    expect(screen.getByRole('alert')).toHaveTextContent('Ученики «Тренер онлайн» не загрузились');
    type('внешний');
    expect(await screen.findByText(/не загрузились/)).toBeVisible();
    expect(screen.queryByText('Никого не найдено')).toBeNull();
    fake.rpc.remote_admin = () => admin([member()]);
    fireEvent.click(screen.getByRole('button', { name: 'Повторить поиск' }));
    expect(await screen.findByRole('button', { name: /Внешний Ваня/ })).toBeVisible();
    expect(screen.queryByText(/не загрузились/)).toBeNull();
  });

  it('К7. сбой при открытом ученике: ошибка с повтором, а не «Долгов нет»', async () => {
    let ok = true;
    fake.rpc.remote_admin = () => { if (ok) { ok = false; return admin([member()]); } return { error: { message: 'offline' } }; };
    desk();
    await pick();
    expect(await screen.findByText('Не удалось загрузить долги игрока')).toBeVisible();
    fake.rpc.remote_admin = () => admin([member()]);
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('к оплате: 77 ₾')).toBeVisible();
  });

  it('К8. миграции 0430 нет: поиск как раньше, повторно функция не спрашивается', async () => {
    fake.rpc.remote_admin = () => missing;
    desk();
    type('ваня');
    expect(await screen.findByText('Ванян Петр')).toBeVisible();
    type('zzz');
    expect(await screen.findByText('Никого не найдено')).toBeVisible();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(fake.rpcCalls('remote_admin')).toHaveLength(1);
  });

  it('поздний ответ прежнего поиска не подставляет ученика в новый', async () => {
    let finish!: (v: unknown) => void;
    fake.rpc.remote_admin = () => new Promise(r => { finish = r; });
    desk();
    type('ваня');
    await waitFor(() => expect(finish).toBeTypeOf('function'));
    const first = finish;
    type('петр');
    await waitFor(() => expect(finish).not.toBe(first));
    await act(async () => { first(admin([member()])); });
    expect(screen.queryByText('Внешний Ваня')).toBeNull();
  });
});
