import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { NavProvider, NavRoot } from '../nav';
import { backStack } from '../nav/backStack';
import { fake } from '../test/fakeSupabase';
import { resetOwnerAccess } from '../lib/ownerAccess';
import CashHandover from './CashHandover';
import More from './More';

// Условия приемки: docs/acceptance/cash-handover-719-2026-12-12.md (Н1–Н14, раздел «Экраны»)
const item = (over: Record<string, unknown> = {}) => ({ type: 'payments', id: 'pay1', player_name: 'Игрок Один', kind: null, paid_on: '2026-11-05', amount: 100, confirmed: 0, reserved: 0, available: 100, disputed: false, ...over });
const balance = (items: unknown[] = [item(), item({ type: 'match_payments', id: 'm1', player_name: 'Игрок Два', amount: 30, available: 30 }), item({ id: 'bad', player_name: 'Спорный Игрок', disputed: true, amount: 90, available: 90 })]) => ({
  items, totals: { unhanded: 130, reserved: 0, available: 130, disputed_count: 1 },
});
const handover = (over: Record<string, unknown> = {}) => ({
  id: 'h1', status: 'pending', comment: null, created_at: '2026-12-12T08:00:00Z', decided_at: null, decision_comment: null, sender_id: 'a1', sender_name: 'Админ Один',
  declared_total: 130, confirmed_total: 0,
  items: [{ id: 'i1', type: 'payments', source_id: 'pay1', declared: 100, confirmed: null, player_name: 'Игрок Один', paid_on: '2026-11-05', kind: null },
          { id: 'i2', type: 'match_payments', source_id: 'm1', declared: 30, confirmed: null, player_name: 'Игрок Два', paid_on: '2026-11-08', kind: null }],
  ...over,
});
const retA = (over: Record<string, unknown> = {}) => ({ type: 'payments', id: 'r1', player_name: 'Возврат Игрок', amount: 50, funded: 0, unfunded: 50, class: 'A', reason: null, paid_on: '2026-12-01', ...over });
const reg = (over: Record<string, unknown> = {}) => ({ free: 80, open_obligation: null, returns: [], fundings: [], ...over });
const funding = (over: Record<string, unknown> = {}) => ({ id: 'f1', refund_type: 'payments', refund_id: 'r1', holder_kind: 'admin', holder_name: null, amount: 20, status: 'issued', comment: null, issued_at: '2026-12-13T08:00:00Z', void_reason: null, ...over });
const open = () => {
  if (!fake.rpc.cash_refund_registry) fake.rpc.cash_refund_registry = () => reg();
  return render(<NavProvider initial="x"><NavRoot root="x"><CashHandover /></NavRoot></NavProvider>);
};
const asAdmin = (list: unknown[] = []) => {
  fake.rpc.cash_handover_role = () => 'admin';
  fake.rpc.cash_handover_my_balance = () => balance();
  fake.rpc.cash_handover_list = () => list;
};
const overview = (over: Record<string, unknown> = {}) => ({
  holders: [{ user_id: 'a1', name: 'Админ Один', unhanded: 130, reserved: 0, available: 130, disputed_count: 0 }],
  unattributed: [{ type: 'payments', id: 'u1', player_name: 'Без Ответственного', kind: null, paid_on: null, amount: 70, location: null }],
  locations: ['Isani'], admins: [{ id: 'a1', name: 'Админ Один' }, { id: 'a2', name: 'Админ Два' }], ...over,
});
const asOwner = (pending: unknown[] = [handover()], all: unknown[] = pending) => {
  fake.rpc.cash_handover_role = () => 'owner';
  fake.rpc.cash_handover_owner_overview = () => overview();
  fake.rpc.cash_handover_list = (a: { p_status?: string | null }) => (a?.p_status === 'pending' ? pending : all);
};

describe('Передача наличных: администратор', () => {
  it('Н3: остаток, резерв и список платежей; спорный помечен и не выбирается', async () => {
    asAdmin();
    open();
    await screen.findByText('Игрок Один');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Передача наличных');
    expect(screen.getByText('На руках')).toBeTruthy();
    expect(screen.getByText('Игрок Два')).toBeTruthy();
    expect(screen.getByText(/Есть возврат/)).toBeTruthy();
    const spor = screen.getByText('Спорный Игрок').closest('.ks-row') as HTMLElement;
    expect(spor.tagName).toBe('DIV'); // не кнопка: выбрать нельзя
  });

  it('Н5/Н11: выбор платежей и суммы уходит одним вызовом с ключом запроса; два быстрых нажатия дают один вызов', async () => {
    asAdmin();
    fake.rpc.cash_handover_create = () => ({ data: handover(), error: null });
    open();
    await screen.findByText('Игрок Один');
    fireEvent.click(screen.getByText('Игрок Один'));
    fireEvent.change(screen.getByLabelText('Сумма, ₾: Игрок Один'), { target: { value: '40,5' } });
    const send = screen.getByText('Отправить Диме');
    act(() => { send.click(); send.click(); });
    await waitFor(() => expect(fake.rpcCalls('cash_handover_create').length).toBeGreaterThan(0));
    expect(fake.rpcCalls('cash_handover_create')).toHaveLength(1);
    const a = fake.rpcCalls('cash_handover_create')[0] as { p_items: unknown[]; p_comment: unknown; p_request: unknown };
    expect(a.p_items).toEqual([{ type: 'payments', id: 'pay1', amount: 40.5 }]);
    expect(typeof a.p_request).toBe('string');
    expect(Object.keys(a).some(k => /club|user|sender/i.test(k))).toBe(false);
  });

  it('Н5: «Передать все» выбирает все доступные платежи, кроме спорных, на полную доступную сумму', async () => {
    asAdmin();
    fake.rpc.cash_handover_create = () => ({ data: handover(), error: null });
    open();
    await screen.findByText('Игрок Один');
    fireEvent.click(screen.getByText('Передать все'));
    fireEvent.click(screen.getByText('Отправить Диме'));
    await waitFor(() => expect(fake.rpcCalls('cash_handover_create')).toHaveLength(1));
    expect((fake.rpcCalls('cash_handover_create')[0] as { p_items: unknown[] }).p_items).toEqual([
      { type: 'payments', id: 'pay1', amount: 100 }, { type: 'match_payments', id: 'm1', amount: 30 }]);
  });

  it('Н5: сумма больше доступной не отправляется, показывается подсказка', async () => {
    asAdmin();
    open();
    await screen.findByText('Игрок Один');
    fireEvent.click(screen.getByText('Игрок Один'));
    fireEvent.change(screen.getByLabelText('Сумма, ₾: Игрок Один'), { target: { value: '101' } });
    expect((screen.getByText('Отправить Диме') as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText(/не больше 100/)).toBeTruthy();
    expect(fake.rpcCalls('cash_handover_create')).toHaveLength(0);
  });

  it('ошибка сервера при создании показывается понятным текстом', async () => {
    asAdmin();
    fake.rpc.cash_handover_create = () => ({ data: null, error: { message: 'amount exceeds available' } });
    open();
    await screen.findByText('Игрок Один');
    fireEvent.click(screen.getByText('Передать все'));
    fireEvent.click(screen.getByText('Отправить Диме'));
    await screen.findByText(/Остаток изменился/);
  });

  it('Н6: отмена ожидающей передачи вызывает cash_handover_cancel, у решенных кнопки нет', async () => {
    asAdmin([handover(), handover({ id: 'h2', status: 'confirmed', decided_at: '2026-12-12T09:00:00Z', confirmed_total: 110 })]);
    fake.rpc.cash_handover_cancel = () => ({ data: handover({ status: 'cancelled' }), error: null });
    open();
    await screen.findByText('Ожидает подтверждения');
    expect(screen.getAllByText('Отменить передачу')).toHaveLength(1);
    expect(screen.getByText('Подтверждена')).toBeTruthy();
    fireEvent.click(screen.getByText('Отменить передачу'));
    await waitFor(() => expect(fake.rpcCalls('cash_handover_cancel')).toEqual([{ p_id: 'h1', p_request: expect.any(String) }]));
  });

  it('Н7: отклоненная передача показывает комментарий Димы', async () => {
    asAdmin([handover({ status: 'rejected', decided_at: '2026-12-12T09:00:00Z', decision_comment: 'не получил' })]);
    open();
    await screen.findByText('Отклонена');
    expect(screen.getByText(/не получил/)).toBeTruthy();
  });

  it('Н12: ошибка загрузки не показывает нулевой остаток, есть «Повторить»', async () => {
    fake.rpc.cash_handover_role = () => 'admin';
    fake.rpc.cash_handover_my_balance = () => ({ data: null, error: { message: 'boom' } });
    fake.rpc.cash_handover_list = () => [];
    open();
    await screen.findByText(/Не удалось загрузить/);
    expect(screen.queryByText('На руках')).toBeNull();
    asAdmin();
    fireEvent.click(screen.getByText('Повторить'));
    await screen.findByText('Игрок Один');
  });

  it('пустые поля сервера не роняют экран', async () => {
    asAdmin([handover({ created_at: null, items: [{ id: 'i1', type: 'payments', source_id: 'x', declared: 5, confirmed: null, player_name: null, paid_on: null, kind: null }] })]);
    fake.rpc.cash_handover_my_balance = () => balance([item({ player_name: null, paid_on: null })]);
    open();
    await screen.findByText('Ожидает подтверждения');
  });

  it('Н10: тренер или родитель получает отказ', async () => {
    fake.rpc.cash_handover_role = () => ({ data: null, error: { message: 'forbidden', code: '42501' } });
    open();
    await screen.findByText('Нет доступа к этому разделу.');
  });
});

describe('Передача наличных: владелец', () => {
  it('Н7: ожидающие передачи, остатки по администраторам, платежи без ответственного', async () => {
    asOwner();
    open();
    await screen.findByText('Ожидают подтверждения');
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Прием наличных'); // у владельца экран называется «Прием наличных»
    expect(screen.getAllByText(/Админ Один/).length).toBeGreaterThan(0);
    expect(screen.getByText('Без Ответственного')).toBeTruthy();
    expect(screen.getByText('Ответственный не определен')).toBeTruthy();
  });

  it('Н7: подтверждение с меньшей суммой уходит с item_id и фактическими суммами; «Назад» закрывает карточку через общий стек', async () => {
    asOwner();
    fake.rpc.cash_handover_decide = () => ({ data: handover({ status: 'confirmed' }), error: null });
    open();
    fireEvent.click(await screen.findByText(/Админ Один · 130/));
    await screen.findByText('Заявлено 100 ₾');
    expect(backStack().invoke()).toBe(true); // карточка закрывается через BackNav
    await screen.findByText('Ожидают подтверждения');
    fireEvent.click(screen.getByText(/Админ Один · 130/));
    fireEvent.change(await screen.findByLabelText('Получено, ₾: Игрок Один'), { target: { value: '80' } });
    fireEvent.click(screen.getByText('Подтвердить получение'));
    await waitFor(() => expect(fake.rpcCalls('cash_handover_decide')).toHaveLength(1));
    expect(fake.rpcCalls('cash_handover_decide')[0]).toEqual({ p_id: 'h1', p_confirm: true, p_actuals: [{ item_id: 'i1', amount: 80 }, { item_id: 'i2', amount: 30 }], p_comment: null, p_request: expect.any(String) });
  });

  it('Н11: повтор подтверждения после сбоя идет с тем же ключом', async () => {
    asOwner();
    let n = 0;
    fake.rpc.cash_handover_decide = () => (++n === 1 ? { data: null, error: { message: 'network' } } : { data: handover({ status: 'confirmed' }), error: null });
    open();
    fireEvent.click(await screen.findByText(/Админ Один · 130/));
    await screen.findByText('Заявлено 100 ₾');
    fireEvent.click(screen.getByText('Подтвердить получение'));
    await waitFor(() => expect(fake.rpcCalls('cash_handover_decide')).toHaveLength(1));
    await waitFor(() => expect((screen.getByText('Подтвердить получение') as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByText('Подтвердить получение'));
    await waitFor(() => expect(fake.rpcCalls('cash_handover_decide')).toHaveLength(2));
    const [c1, c2] = fake.rpcCalls('cash_handover_decide') as { p_request: string }[];
    expect(c1.p_request).toBe(c2.p_request);
  });

  it('Н7: сумма больше заявленной не подтверждается; отклонение требует комментарий', async () => {
    asOwner();
    fake.rpc.cash_handover_decide = () => ({ data: handover({ status: 'rejected' }), error: null });
    open();
    fireEvent.click(await screen.findByText(/Админ Один · 130/));
    fireEvent.change(await screen.findByLabelText('Получено, ₾: Игрок Один'), { target: { value: '101' } });
    expect((screen.getByText('Подтвердить получение') as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByText('Отклонить') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Комментарий'), { target: { value: 'не получил' } });
    fireEvent.click(screen.getByText('Отклонить'));
    await waitFor(() => expect(fake.rpcCalls('cash_handover_decide')).toHaveLength(1));
    expect(fake.rpcCalls('cash_handover_decide')[0]).toEqual({ p_id: 'h1', p_confirm: false, p_actuals: null, p_comment: 'не получил', p_request: expect.any(String) });
  });

  it('форма назначения открывается под выбранной первой строкой и получает фокус', async () => {
    asOwner();
    const data = overview();
    fake.rpc.cash_handover_owner_overview = () => ({
      ...data, unattributed: [data.unattributed[0], { ...data.unattributed[0], id: 'u2', player_name: 'Следующая строка' }],
    });
    open();
    const first = within((await screen.findByText('Без Ответственного')).closest('.ks-row') as HTMLElement).getByRole('button');
    fireEvent.click(first);
    const form = screen.getByRole('region', { name: 'Назначить ответственного' });
    expect(first).toHaveAttribute('aria-expanded', 'true');
    expect(form.compareDocumentPosition(screen.getByText('Следующая строка')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(form).getByLabelText('Ответственный')).toHaveFocus();
    expect(fake.rpcCalls('cash_handover_assign')).toEqual([]);
    fireEvent.click(within(form).getByRole('button', { name: 'Отмена' }));
    expect(first).toHaveFocus();
  });

  it('при отсутствии допустимых администраторов форма объясняет, почему назначение невозможно', async () => {
    asOwner();
    fake.rpc.cash_handover_owner_overview = () => overview({ admins: [] });
    open();
    fireEvent.click(await screen.findByRole('button', { name: /^Назначить$/ }));
    expect(screen.getByText('Нет администраторов, которым можно назначить платеж.')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Назначить ответственного' })).not.toBeInTheDocument();
  });

  it('Н8: назначение ответственного требует основание и вызывает cash_handover_assign', async () => {
    asOwner();
    fake.rpc.cash_handover_assign = () => ({ data: {}, error: null });
    open();
    await screen.findByText('Без Ответственного');
    fireEvent.click(screen.getByText('Назначить'));
    fireEvent.change(screen.getByLabelText('Ответственный'), { target: { value: 'a2' } });
    expect((screen.getByText('Назначить ответственного') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Основание'), { target: { value: 'проверил по журналу' } });
    fireEvent.click(screen.getByText('Назначить ответственного'));
    await waitFor(() => expect(fake.rpcCalls('cash_handover_assign')).toEqual([{ p_type: 'payments', p_id: 'u1', p_holder: 'a2', p_reason: 'проверил по журналу' }]));
  });

  it('Н10: фильтр по локации передает локацию в сводку', async () => {
    asOwner();
    open();
    await screen.findByText('Ожидают подтверждения');
    fireEvent.change(screen.getByLabelText('Локация'), { target: { value: 'Isani' } });
    await waitFor(() => expect(fake.rpcCalls('cash_handover_owner_overview').some(a => (a as { p_location?: string }).p_location === 'Isani')).toBe(true));
  });

  it('Н12: сбой одного из источников показывает ошибку, а не частичную сводку', async () => {
    asOwner();
    fake.rpc.cash_handover_owner_overview = () => ({ data: null, error: { message: 'boom' } });
    open();
    await screen.findByText(/Не удалось загрузить/);
    expect(screen.queryByText('Ожидают подтверждения')).toBeNull();
    expect(within(document.body).queryByText('Остатки по администраторам')).toBeNull();
  });
});

describe('Наличные в «Еще»: название пункта по роли получателя', () => {
  const more = () => render(<NavProvider initial="x"><NavRoot root="x"><More groups={[]} bar={[]} onMenuChanged={() => {}} /></NavRoot></NavProvider>);
  it('назначенный получатель видит «Прием наличных»', async () => {
    resetOwnerAccess();
    fake.rpc.owner_me = () => ({ is_owner: true, club_ids: ['c1'] });
    fake.rpc.cash_handover_role = () => 'owner';
    more();
    await screen.findByText('Прием наличных');
    expect(screen.queryByText('Передача наличных')).toBeNull();
  });
  it('Owner, который не получатель, и администратор видят «Передача наличных»', async () => {
    resetOwnerAccess();
    fake.rpc.owner_me = () => ({ is_owner: true, club_ids: ['c1'] });
    fake.rpc.cash_handover_role = () => 'admin';
    more();
    await waitFor(() => expect(fake.rpcCalls('cash_handover_role')).toHaveLength(1));
    await screen.findByText('Ставки'); // владелец подтвержден, но получателем не назначен
    expect(screen.getByText('Передача наличных')).toBeTruthy();
    expect(screen.queryByText('Прием наличных')).toBeNull();
  });
  it('ошибка проверки роли: остается «Передача наличных»', async () => {
    resetOwnerAccess();
    fake.rpc.cash_handover_role = () => ({ data: null, error: { message: 'forbidden', code: '42501' } });
    more();
    await waitFor(() => expect(fake.rpcCalls('cash_handover_role')).toHaveLength(1));
    expect(screen.getByText('Передача наличных')).toBeTruthy();
    expect(screen.queryByText('Прием наличных')).toBeNull();
  });
});

// Условия: docs/acceptance/cash-desk-fixes-2026-12-15.md (П8)
describe('Прием наличных: сортировка по дате (14.12)', () => {
  const after = (a: HTMLElement, b: HTMLElement) => expect(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  it('П8: платежи передачи у владельца по дате, новые сверху (сервер отдает по виду и номеру)', async () => {
    const h = handover({ items: [
      { id: 'i1', type: 'camp_payments', source_id: 'a', declared: 10, confirmed: null, player_name: 'Старый', paid_on: '2026-11-01', kind: null },
      { id: 'i2', type: 'payments', source_id: 'b', declared: 10, confirmed: null, player_name: 'Новый', paid_on: '2026-12-10', kind: null },
      { id: 'i3', type: 'match_payments', source_id: 'c', declared: 10, confirmed: null, player_name: 'Средний', paid_on: '2026-11-20', kind: null },
    ] });
    asOwner([h]);
    open();
    fireEvent.click(await screen.findByText(/Админ Один · /));
    await screen.findByText('Новый');
    after(screen.getByText('Новый'), screen.getByText('Средний'));
    after(screen.getByText('Средний'), screen.getByText('Старый'));
  });

  it('П8: «Наличные платежи» администратора по дате, новые сверху', async () => {
    fake.rpc.cash_handover_role = () => 'admin';
    fake.rpc.cash_handover_my_balance = () => balance([item({ id: 'o', player_name: 'Октябрь', paid_on: '2026-10-05' }), item({ id: 'd', player_name: 'Декабрь', paid_on: '2026-12-05' }), item({ id: 'n', player_name: 'Ноябрь', paid_on: '2026-11-05' })]);
    fake.rpc.cash_handover_list = () => [];
    open();
    await screen.findByText('Декабрь');
    after(screen.getByText('Декабрь'), screen.getByText('Ноябрь'));
    after(screen.getByText('Ноябрь'), screen.getByText('Октябрь'));
  });
});

describe('Передача наличных: возвраты (этап 2а)', () => {
  it('А: администратор видит свободный остаток и выдает часть возврата одним действием с ключом', async () => {
    asAdmin();
    fake.rpc.cash_refund_registry = () => reg({ returns: [retA()] });
    fake.rpc.cash_refund_issue = () => ({ data: funding(), error: null });
    open();
    await screen.findByText('Возврат Игрок');
    expect(screen.getByText('Свободно для выдачи возвратов')).toBeTruthy();
    fireEvent.click(screen.getByText('Выдать'));
    fireEvent.change(screen.getByLabelText(/Выдано, ₾/), { target: { value: '30' } });
    fireEvent.click(screen.getByText('Подтвердить выдачу'));
    await waitFor(() => expect(fake.rpcCalls('cash_refund_issue')).toHaveLength(1));
    expect(fake.rpcCalls('cash_refund_issue')[0]).toEqual({ p_type: 'payments', p_id: 'r1', p_amount: 30, p_comment: null, p_request: expect.any(String) });
  });

  it('А: сумма больше свободного остатка или невыданной части блокирует кнопку', async () => {
    asAdmin();
    fake.rpc.cash_refund_registry = () => reg({ free: 20, returns: [retA()] });
    open();
    await screen.findByText('Возврат Игрок');
    fireEvent.click(screen.getByText('Выдать'));
    fireEvent.change(screen.getByLabelText(/Выдано, ₾/), { target: { value: '21' } });
    expect((screen.getByText('Подтвердить выдачу') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Выдано, ₾/), { target: { value: '20' } });
    expect((screen.getByText('Подтвердить выдачу') as HTMLButtonElement).disabled).toBe(false);
  });

  it('А: не наличный или неопределенный возврат показан без кнопки «Выдать»', async () => {
    asAdmin();
    fake.rpc.cash_refund_registry = () => reg({ returns: [retA({ class: 'B', unfunded: 50, player_name: 'Перевод Игрок' })] });
    open();
    await screen.findByText('Перевод Игрок');
    expect(screen.queryByText('Выдать')).toBeNull();
    expect(screen.getByText(/Нельзя выдать из наличных/)).toBeTruthy();
  });

  it('А: ошибка сервера показывается понятным текстом, без сырого сообщения', async () => {
    asAdmin();
    fake.rpc.cash_refund_registry = () => reg({ returns: [retA()] });
    fake.rpc.cash_refund_issue = () => ({ data: null, error: { message: 'insufficient free balance' } });
    open();
    await screen.findByText('Возврат Игрок');
    fireEvent.click(screen.getByText('Выдать'));
    fireEvent.click(screen.getByText('Подтвердить выдачу'));
    await screen.findByText(/Недостаточно свободных наличных/);
    expect(screen.queryByText(/insufficient/)).toBeNull();
  });

  it('А: отмена выдачи требует основание и вызывает cash_refund_void с ключом', async () => {
    asAdmin();
    fake.rpc.cash_refund_registry = () => reg({ fundings: [funding(), funding({ id: 'f2', status: 'voided' })] });
    fake.rpc.cash_refund_void = () => ({ data: funding({ status: 'voided' }), error: null });
    open();
    await screen.findByText('Отменить выдачу');
    fireEvent.click(screen.getByText('Отменить выдачу'));
    const btns = () => screen.getAllByText('Отменить выдачу').filter(b => b.tagName === 'BUTTON' && b.className.includes('ks-btn') && !b.className.includes('secondary'));
    expect((btns()[0] as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Основание отмены'), { target: { value: 'ошибся' } });
    fireEvent.click(btns()[0]);
    await waitFor(() => expect(fake.rpcCalls('cash_refund_void')).toEqual([{ p_funding_id: 'f1', p_reason: 'ошибся', p_request: expect.any(String) }]));
  });

  it('Дима: видит обязательство перед клубом и выдает возврат из своих наличных', async () => {
    asOwner();
    fake.rpc.cash_refund_registry = () => reg({ open_obligation: 20, returns: [retA()] });
    open();
    await screen.findByText('Обязательство перед клубом');
    expect(screen.getByText('Возврат Игрок')).toBeTruthy();
  });

  it('А: сбой загрузки возвратов показывает ошибку и «Повторить», а не пустой список', async () => {
    asAdmin();
    fake.rpc.cash_refund_registry = () => ({ data: null, error: { message: 'boom' } });
    open();
    await screen.findByText('Не удалось загрузить возвраты.');
    expect(screen.queryByText('Возвратов, ждущих выдачи, нет.')).toBeNull();
  });
});

describe('Передача наличных: расчеты с клубом (этап 2б)', () => {
  const entry = (over: Record<string, unknown> = {}) => ({ id: 'e1', kind: 'obligation', amount: 50, comment: null, created_at: '2026-12-14T08:00:00Z', by: 'Дима', player_name: 'Возврат Игрок', voided: false, ...over });
  const settle = (over: Record<string, unknown> = {}) => ({ open: 50, obligations: 70, repaid: 20, entries: [entry(), entry({ id: 'e2', kind: 'repayment', amount: 20 })], ...over });
  const asDima = () => { asOwner(); fake.rpc.cash_refund_registry = () => reg({ open_obligation: 50 }); };

  it('Б10: у Димы виден блок расчетов, у администратора его нет', async () => {
    asDima();
    fake.rpc.cash_settlement_overview = () => settle();
    open();
    await screen.findByText('Расчеты с клубом');
    expect(screen.getByText('Осталось погасить')).toBeTruthy();
    expect(screen.getByText('Записать погашение')).toBeTruthy();
  });

  it('Б10: администратор не видит расчеты и не вызывает обзор', async () => {
    asAdmin();
    fake.rpc.cash_refund_registry = () => reg();
    fake.rpc.cash_settlement_overview = () => settle();
    open();
    await screen.findByText('Свободно для выдачи возвратов');
    expect(screen.queryByText('Расчеты с клубом')).toBeNull();
    expect(fake.rpcCalls('cash_settlement_overview')).toHaveLength(0);
  });

  it('Б2/Б7: погашение уходит с ключом; сумма больше обязательства блокирует кнопку', async () => {
    asDima();
    fake.rpc.cash_settlement_overview = () => settle();
    fake.rpc.cash_settlement_repay = () => ({ data: { id: 'e3' }, error: null });
    open();
    fireEvent.click(await screen.findByText('Записать погашение'));
    fireEvent.change(screen.getByLabelText(/Погашено, ₾/), { target: { value: '51' } });
    expect((screen.getByText('Подтвердить погашение') as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Погашено, ₾/), { target: { value: '30' } });
    fireEvent.click(screen.getByText('Подтвердить погашение'));
    await waitFor(() => expect(fake.rpcCalls('cash_settlement_repay')).toHaveLength(1));
    expect(fake.rpcCalls('cash_settlement_repay')[0]).toEqual({ p_amount: 30, p_comment: null, p_request: expect.any(String) });
  });

  it('Б10: повтор после сбоя идет с тем же ключом', async () => {
    asDima();
    fake.rpc.cash_settlement_overview = () => settle();
    let n = 0;
    fake.rpc.cash_settlement_repay = () => (++n === 1 ? { data: null, error: { message: 'network' } } : { data: { id: 'e3' }, error: null });
    open();
    fireEvent.click(await screen.findByText('Записать погашение'));
    fireEvent.click(screen.getByText('Подтвердить погашение'));
    await screen.findByText('Нет связи. Попробуйте еще раз.');
    fireEvent.click(screen.getByText('Подтвердить погашение'));
    await waitFor(() => expect(fake.rpcCalls('cash_settlement_repay')).toHaveLength(2));
    const [a, b] = fake.rpcCalls('cash_settlement_repay') as { p_request: string }[];
    expect(a.p_request).toBe(b.p_request);
  });

  it('Б3: отмена погашения требует основание; обязательства не отменяются кнопкой', async () => {
    asDima();
    fake.rpc.cash_settlement_overview = () => settle();
    fake.rpc.cash_settlement_void = () => ({ data: { id: 'e4' }, error: null });
    open();
    await screen.findByText('Расчеты с клубом');
    const cancels = screen.getAllByText('Отменить погашение').filter(b => b.tagName === 'BUTTON');
    expect(cancels).toHaveLength(1);
    fireEvent.click(cancels[0]);
    const confirm = () => screen.getAllByText('Отменить погашение').filter(b => b.tagName === 'BUTTON' && !b.className.includes('secondary'))[0] as HTMLButtonElement;
    expect(confirm().disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Основание отмены'), { target: { value: 'ошибся' } });
    fireEvent.click(confirm());
    await waitFor(() => expect(fake.rpcCalls('cash_settlement_void')).toEqual([{ p_entry_id: 'e2', p_reason: 'ошибся', p_request: expect.any(String) }]));
  });

  it('Б10: ошибка сервера показана понятным текстом', async () => {
    asDima();
    fake.rpc.cash_settlement_overview = () => settle();
    fake.rpc.cash_settlement_repay = () => ({ data: null, error: { message: 'amount exceeds open' } });
    open();
    fireEvent.click(await screen.findByText('Записать погашение'));
    fireEvent.click(screen.getByText('Подтвердить погашение'));
    await screen.findByText(/Сумма больше текущего обязательства/);
    expect(screen.queryByText(/exceeds/)).toBeNull();
  });

  it('Б10: сбой обзора показывает ошибку и «Повторить»', async () => {
    asDima();
    fake.rpc.cash_settlement_overview = () => ({ data: null, error: { message: 'boom' } });
    open();
    await screen.findByText('Не удалось загрузить расчеты с клубом.');
  });
});

// #1325 (0491): docs/acceptance/camp-guest-cash-0491.md
describe('Оплата гостя сбора в передаче наличных', () => {
  const g = { player_name: 'Нино', guest: true };

  it('администратор: платеж гостя подписан «(гость)» и передается как обычный; возврат гостя подписан так же', async () => {
    asAdmin();
    fake.rpc.cash_handover_my_balance = () => balance([item({ ...g, type: 'camp_payments', id: 'c1' }), item({ guest: false })]);
    fake.rpc.cash_refund_registry = () => reg({ returns: [retA({ ...g, type: 'camp_payments', id: 'cr', player_name: 'Лука' })] });
    fake.rpc.cash_handover_create = () => ({ data: handover(), error: null });
    open();
    fireEvent.click(await screen.findByText('Нино (гость)'));
    expect(screen.getByLabelText('Сумма, ₾: Нино (гость)')).toBeInTheDocument();
    expect(screen.getByText('Игрок Один')).toBeInTheDocument();
    expect(await screen.findByText('Лука (гость)')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Выдать'));
    expect(screen.getByLabelText('Выдано, ₾: Лука (гость)')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Отправить Диме'));
    await waitFor(() => expect(fake.rpcCalls('cash_handover_create')[0]).toMatchObject({ p_items: [{ type: 'camp_payments', id: 'c1', amount: 100 }] }));
  });

  it('владелец: гость подписан в передаче, среди платежей без ответственного и в расчетах с клубом', async () => {
    asOwner([handover({ items: [{ id: 'i1', type: 'camp_payments', source_id: 'c1', declared: 130, confirmed: null, paid_on: '2026-11-05', kind: null, ...g }] })]);
    fake.rpc.cash_handover_owner_overview = () => overview({ unattributed: [{ type: 'camp_payments', id: 'u1', kind: null, paid_on: null, amount: 70, location: null, player_name: 'Гиорги', guest: true }] });
    fake.rpc.cash_refund_registry = () => reg({ open_obligation: 50 });
    fake.rpc.cash_settlement_overview = () => ({ open: 50, obligations: 50, repaid: 0, entries: [{ id: 'e1', kind: 'obligation', amount: 50, comment: null, created_at: '2026-12-13T08:00:00Z', by: null, player_name: 'Лука', guest: true, voided: false }] });
    open();
    expect(await screen.findByText('Гиорги (гость)')).toBeInTheDocument();
    expect(await screen.findByText(/Лука \(гость\)/)).toBeInTheDocument();
    fireEvent.click(screen.getByText(/Админ Один · 130/));
    expect(await screen.findByLabelText('Получено, ₾: Нино (гость)')).toBeInTheDocument();
  });
});
