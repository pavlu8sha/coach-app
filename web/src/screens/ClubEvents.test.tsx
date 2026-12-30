// «Мероприятия», этап 4 (Issue #677): тесты от условий UI1–UI19 из docs/CLUB_EVENTS_ACCEPTANCE.md.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fake, supabase } from '../test/fakeSupabase';
import { DEFAULT_BAR, SECTIONS, parseBar } from '../lib/adminMenu';
import { restorableEntry } from '../nav/restore';
import ClubEvents from './ClubEvents';

const ev = (o: Record<string, unknown>) => ({
  id: 'e1', name: 'Турнир Осень', description: null, starts_on: '2026-12-20', starts_time: null, place: 'Стадион', base_price: 100, signup_deadline: null,
  capacity: 10, status: 'active', active_count: 3, free_places: 7, over_limit: false, club_wide: true, group_ids: [], group_names: [],
  finance: { counted: 290, debt: 160, overpay: 50 }, ...o,
});
const part = (o: Record<string, unknown>) => ({
  id: 'pt1', player_id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', group_name: 'U9-A', player_status: 'active', status: 'active', base_price: 100, individual_price: null,
  price: 100, counted: 0, debt: 100, overpay: 0, pay_state: 'debt', not_in_group: false, ...o,
});

const noReceipts = () => ({price:100, gross:0, refunded:0, counted:0, debt:100, participant_status:'active', payments:[]});
function seed(event = ev({}), parts: unknown[] = []) {
  fake.db.groups = [{ id: 'g1', name: 'U9-A' }, { id: 'g2', name: 'U11' }];
  fake.db.players = [{ id: 'p9', full_name: 'Новиков Ян', status: 'active', group_id: 'g2' }];
  fake.rpc.club_event_refund_sources = noReceipts;
  fake.rpc.club_event_list = () => [event];
  fake.rpc.club_event_get = () => event;
  fake.rpc.club_event_participants_list = () => parts;
}
const PARTS = [
  part({}),
  part({ id: 'pt2', player_id: 'p2', full_name: 'Петров Сергей', counted: 150, debt: 0, overpay: 50, pay_state: 'overpaid' }),
  part({ id: 'pt3', player_id: 'p3', full_name: 'Сидоров Ян', counted: 100, debt: 0, pay_state: 'paid', not_in_group: true }),
  part({ id: 'pt4', player_id: 'p4', full_name: 'Отмененный Олег', status: 'cancelled', counted: 40, debt: 60, pay_state: 'debt' }),
];
const open = async (name = 'Турнир Осень') => { render(<ClubEvents />); fireEvent.click(await screen.findByText(name)); await screen.findByRole('tab', { name: 'Участники' }); };
const menuBtn = () => screen.getByRole('button', { name: 'Действия с мероприятием' });
const menu = (name: string) => { fireEvent.click(menuBtn()); fireEvent.click(screen.getByRole('menuitem', { name })); };
const addVia = (name: 'Игрока (поиск)' | 'Всю группу') => { fireEvent.click(screen.getByRole('button', { name: '+ Добавить участников' })); fireEvent.click(screen.getByRole('button', { name })); };
const openPerson = async (name: string, cancelled = false) => {
  await open();
  if (cancelled) fireEvent.click(screen.getByRole('button', { name: /^Отмененные записи \(\d+\)$/ }));
  fireEvent.click(await screen.findByText(name));
};

describe('UI1/UI10: раздел в админ-меню', () => {
  it('«Мероприятия» — отдельный пункт рядом с «Матчи/События»; «События» не изменились', () => {
    const ids = SECTIONS.map(s => s.id as string);
    expect(ids.indexOf('clubevents')).toBe(ids.indexOf('cmatches') + 1);
    expect(SECTIONS.find(s => s.id === 'clubevents')?.title).toBe('Мероприятия');
    expect(SECTIONS.find(s => s.id === 'cmatches')?.sub).toBe('События, матчи, составы и взносы');
    expect(DEFAULT_BAR).toEqual(['sessions', 'players', 'money', 'cmatches']);
    expect(parseBar('{"bar":["clubevents","money"]}')).toEqual(['clubevents', 'money']);
    expect(restorableEntry('section', { id: 'clubevents' })).toBe(true);
    expect(restorableEntry('ce.event', { id: 'e1' })).toBe(false); // открытая запись с данными не восстанавливается
  });
});

describe('UI6/UI19/UI9/UI18/UI13: список', () => {
  it('активные, лимит, свободные, превышение; статусы текстом; без сумм; время необязательно', async () => {
    fake.rpc.club_event_list = () => [
      ev({}),
      ev({ id: 'e2', name: 'Без лимита', capacity: null, free_places: null, active_count: 2, status: 'draft', starts_on: '2026-12-21', starts_time: '18:00:00' }),
      ev({ id: 'e3', name: 'Переполнено', capacity: 2, free_places: 0, active_count: 3, over_limit: true, status: 'finished' }),
      ev({ id: 'e4', name: 'Отмена', status: 'cancelled' }),
    ];
    render(<ClubEvents />);
    expect((await screen.findAllByText('Участников: 3 · Лимит: 10 · Свободно: 7')).length).toBeGreaterThan(0);
    expect(screen.getByText('Участников: 2 · Без лимита')).toBeInTheDocument();
    expect(screen.getByText('Превышение лимита')).toBeInTheDocument();
    for (const t of ['Активное', 'Черновик', 'Завершенное', 'Отмененное']) expect(screen.getByText(t)).toBeInTheDocument();
    expect(screen.getByText('21.12.2026 · 18:00 · Стадион')).toBeInTheDocument();
    expect(screen.getAllByText('20.12.2026 · Стадион').length).toBeGreaterThan(0);
    expect(document.body.textContent).not.toMatch(/₾/);
  });
  it('цвета статусов: Активное зеленое, Черновик синее, Завершенное нейтральное, Отмененное красное', async () => {
    fake.rpc.club_event_list = () => [ev({ status: 'active' }), ev({ id: 'b', name: 'B', status: 'draft' }), ev({ id: 'c', name: 'C', status: 'finished' }), ev({ id: 'd', name: 'D', status: 'cancelled' })];
    render(<ClubEvents />);
    await screen.findByText('Активное');
    expect(screen.getByText('Активное').className).toContain('success');
    expect(screen.getByText('Черновик').className).toContain('primary');
    expect(screen.getByText('Завершенное').className).not.toMatch(/success|primary|danger|warning/);
    expect(screen.getByText('Отмененное').className).toContain('danger');
  });
});

describe('форма: создание и правка', () => {
  it('создание: время можно оставить пустым, группы не выбраны = весь клуб', async () => {
    seed();
    fake.rpc.club_event_create = () => 'new-id';
    render(<ClubEvents />);
    fireEvent.click(await screen.findByRole('button', { name: 'Новое мероприятие' }));
    const save = await screen.findByRole('button', { name: 'Создать' });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Название'), { target: { value: 'Пикник' } });
    fireEvent.change(screen.getByLabelText('Дата'), { target: { value: '2026-12-25' } });
    fireEvent.change(screen.getByLabelText('Цена, ₾'), { target: { value: '15,5' } });
    expect(save).not.toBeDisabled();
    fireEvent.click(save);
    await waitFor(() => expect(fake.rpcCalls('club_event_create')).toHaveLength(1));
    expect(fake.rpcCalls('club_event_create')[0]).toMatchObject({ p_name: 'Пикник', p_date: '2026-12-25', p_time: null, p_price: 15.5, p_capacity: null, p_group_ids: [], p_status: 'draft' });
  });

  it('UI7/UI2: смена даты при записанных — предупреждение с числом, без подтверждения ничего не применено, с подтверждением применяется', async () => {
    seed(ev({}), PARTS);
    const calls: boolean[] = [];
    fake.rpc.club_event_update = (a: { p_confirm: boolean }) => { calls.push(a.p_confirm); return a.p_confirm ? { applied: true, warnings: [] } : { applied: false, warnings: [{ code: 'date_change', affected: 3 }] }; };
    await open();
    menu('Редактировать');
    fireEvent.change(await screen.findByLabelText('Дата'), { target: { value: '2026-12-27' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    const dlg = within(await screen.findByRole('dialog'));
    expect(dlg.getByText(/3/)).toBeInTheDocument();
    expect(calls).toEqual([false]);
    fireEvent.click(dlg.getByRole('button', { name: 'Подтвердить' }));
    await waitFor(() => expect(calls).toEqual([false, true]));
    expect(fake.rpcCalls('club_event_update')[1]).toMatchObject({ p_id: 'e1', p_confirm: true });
  });

  it('снижение лимита ниже активных — предупреждение и подтверждение', async () => {
    seed(ev({}), PARTS);
    fake.rpc.club_event_update = (a: { p_confirm: boolean }) => (a.p_confirm ? { applied: true, warnings: [] } : { applied: false, warnings: [{ code: 'capacity_below_active', active: 3, capacity: 2, over: 1 }] });
    await open();
    menu('Редактировать');
    fireEvent.change(await screen.findByLabelText('Лимит мест'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    const dlg = within(await screen.findByRole('dialog'));
    expect(dlg.getByText(/лимит/i)).toBeInTheDocument();
    fireEvent.click(dlg.getByRole('button', { name: 'Подтвердить' }));
    await waitFor(() => expect(fake.rpcCalls('club_event_update')).toHaveLength(2));
  });

  it('UI3: смена цены требует причину не короче 3 символов до отправки', async () => {
    seed(ev({}), PARTS);
    fake.rpc.club_event_update = () => ({ applied: true, warnings: [] });
    await open();
    menu('Редактировать');
    fireEvent.change(await screen.findByLabelText('Цена, ₾'), { target: { value: '120' } });
    const save = screen.getByRole('button', { name: 'Сохранить' });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Причина изменения цены (обязательно)'), { target: { value: 'ab' } });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Причина изменения цены (обязательно)'), { target: { value: 'новая смета' } });
    expect(save).not.toBeDisabled();
    fireEvent.click(save);
    await waitFor(() => expect(fake.rpcCalls('club_event_update')).toHaveLength(1));
    expect(fake.rpcCalls('club_event_update')[0]).toMatchObject({ p_reason: 'новая смета', p_patch: { base_price: 120 } });
  });
});

describe('UI17: действия по статусам', () => {
  const buttons = async (status: string) => {
    seed(ev({ status }), []);
    await open();
    fireEvent.click(menuBtn());
    return ['Сделать активным', 'Завершить мероприятие', 'Отменить мероприятие', 'Активировать снова', 'Редактировать', 'Удалить черновик'].filter(n => screen.queryByRole('menuitem', { name: n }));
  };
  it('черновик: в меню «Сделать активным», «Редактировать», «Удалить черновик» (пустой)', async () => expect(await buttons('draft')).toEqual(['Сделать активным', 'Редактировать', 'Удалить черновик']));
  it('активное: «Завершить», «Отменить»', async () => expect(await buttons('active')).toEqual(['Завершить мероприятие', 'Отменить мероприятие', 'Редактировать']));
  it('отмененное: «Активировать снова»', async () => expect(await buttons('cancelled')).toEqual(['Активировать снова', 'Редактировать']));
  it('завершенное: без смены статуса, «Редактировать» остается', async () => expect(await buttons('finished')).toEqual(['Редактировать']));

  it('UI12/M2: окно отмены без возврата; подтверждение шлет club_event_set_status', async () => {
    seed(ev({}), []);
    fake.rpc.club_event_set_status = () => null;
    await open();
    menu('Отменить мероприятие');
    const dlg = within(await screen.findByRole('dialog'));
    expect(dlg.getByText('При отмене долги участников исчезнут. Записи и платежи сохранятся, деньги не вернутся автоматически.')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Возврат автоматически|вернуть/i);
    fireEvent.click(dlg.getByRole('button', { name: 'Отменить мероприятие' }));
    await waitFor(() => expect(fake.rpcCalls('club_event_set_status')).toEqual([{ p_id: 'e1', p_to: 'cancelled' }]));
  });
});

describe('участники: UI5/UI14', () => {
  it('долг и переплата раздельно, без сортировки по успехам; не из группы — отметка', async () => {
    seed(ev({}), PARTS);
    await open();
    expect(screen.getByText('Долг 100 ₾')).toBeInTheDocument();
    expect(screen.getByText('Переплата 50 ₾')).toBeInTheDocument();
    expect(screen.getByText('Другая группа')).toBeInTheDocument();
    expect(screen.queryByText('Отмененный Олег')).not.toBeInTheDocument();
    expect(screen.queryByText(/-\d+ ₾/)).not.toBeInTheDocument(); // отрицательного остатка нет
    expect(screen.queryByText('Активна')).not.toBeInTheDocument();
    expect(screen.getAllByText('Оплачен')).toHaveLength(2); // переплата и оплачено
    expect(screen.getByText(/из 100 ₾/)).toBeInTheDocument(); // долг: внесено из цены
    fireEvent.click(screen.getByRole('button', { name: /^Отмененные записи \(\d+\)$/ }));
    expect(screen.getByText('Отмененный Олег')).toBeInTheDocument();
    expect(screen.getAllByText('Отмена').length).toBeGreaterThan(0);
    expect(screen.queryByText('Долг 60 ₾')).not.toBeInTheDocument();
  });

  it('вкладка «Финансы»: принято, долг и переплата отдельными суммами; без кнопок правки платежей (UI12)', async () => {
    seed(ev({}), PARTS);
    await open();
    fireEvent.click(screen.getByRole('tab', { name: 'Финансы' }));
    expect(await screen.findByText('Принято: 290 ₾')).toBeInTheDocument();
    expect(screen.getByText('Долг: 100 ₾')).toBeInTheDocument();
    expect(screen.queryByText('Отмененный Олег')).not.toBeInTheDocument();
    expect(screen.getByText('Переплата: 50 ₾')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Изменить|Удалить|Отменить платеж|Вернуть|Перенести/ })).toBeNull();
  });
});

describe('добавление игрока и группы', () => {
  it('игрок не из группы: предупреждение, затем подтверждение шлет p_confirm=true', async () => {
    seed(ev({}), []);
    fake.rpc.club_event_participant_add = (a: { p_confirm: boolean }) => (a.p_confirm ? { applied: true, warnings: [{ code: 'not_in_group' }] } : { applied: false, warnings: [{ code: 'not_in_group' }] });
    await open();
    addVia('Игрока (поиск)');
    fireEvent.change(await screen.findByLabelText('Поиск игрока'), { target: { value: 'Нов' } });
    fireEvent.click(await screen.findByText('Новиков Ян'));
    const dlg = within(await screen.findByRole('dialog'));
    expect(dlg.getByText(/не из групп/i)).toBeInTheDocument();
    fireEvent.click(dlg.getByRole('button', { name: 'Добавить' }));
    await waitFor(() => expect(fake.rpcCalls('club_event_participant_add')).toHaveLength(2));
    expect(fake.rpcCalls('club_event_participant_add')[1]).toEqual({ p_event: 'e1', p_player: 'p9', p_confirm: true });
  });

  it('UI15: группа — список перед добавлением, пропущенные с пометкой; добавление одним вызовом', async () => {
    seed(ev({}), []);
    fake.rpc.club_event_group_preview = () => ({ add_count: 2, active: 3, capacity: 10, over_limit: false,
      to_add: [{ player_id: 'a', full_name: 'Алиев Ким' }, { player_id: 'b', full_name: 'Борисов Лев' }],
      skipped: [{ player_id: 'c', full_name: 'Уже Тут', reason: 'already' }, { player_id: 'd', full_name: 'Не Занимается', reason: 'not_active' }] });
    fake.rpc.club_event_group_add = () => ({ applied: true, added: 2 });
    await open();
    addVia('Всю группу');
    fireEvent.change(await screen.findByLabelText('Группа'), { target: { value: 'g1' } });
    expect(await screen.findByText('Будет добавлено: 2')).toBeInTheDocument();
    expect(screen.getByText('Алиев Ким')).toBeInTheDocument();
    expect(screen.getByText('Уже участвует')).toBeInTheDocument();
    expect(screen.getByText('Не занимается')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Добавить 2' }));
    await waitFor(() => expect(fake.rpcCalls('club_event_group_add')).toEqual([{ p_event: 'e1', p_group: 'g1' }]));
  });

  it('UI15: при превышении лимита операция отказана целиком, кнопка неактивна, сообщение в форме', async () => {
    seed(ev({}), []);
    fake.rpc.club_event_group_preview = () => ({ add_count: 9, active: 3, capacity: 10, over_limit: true, to_add: [{ player_id: 'a', full_name: 'Алиев Ким' }], skipped: [] });
    await open();
    addVia('Всю группу');
    fireEvent.change(await screen.findByLabelText('Группа'), { target: { value: 'g1' } });
    expect(await screen.findByText(/Лимит будет превышен/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Добавить 9' })).toBeDisabled();
  });
});

describe('карточка участника', () => {
  it('UI16/UI8: цена активной записи — предупреждение о переплате не блокирует; причина обязательна', async () => {
    seed(ev({}), PARTS);
    fake.rpc.club_event_participant_set_price = () => ({ applied: true, price: 50, counted: 150, overpay: 100 });
    await openPerson('Петров Сергей');
    fireEvent.click(screen.getByRole('button', { name: 'Изменить цену' }));
    expect(screen.getByText('Засчитано: 150 ₾')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Новая цена, ₾'), { target: { value: '50' } });
    expect(screen.getByText('Возникнет переплата 100 ₾')).toBeInTheDocument();
    const save = screen.getByRole('button', { name: 'Сохранить цену' });
    expect(save).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Причина (обязательно)'), { target: { value: 'скидка' } });
    expect(save).not.toBeDisabled();
    fireEvent.click(save);
    await waitFor(() => expect(fake.rpcCalls('club_event_participant_set_price')).toEqual([{ p_participant: 'pt2', p_price: 50, p_reason: 'скидка' }]));
  });

  it('UI16/PR12: у отмененной записи «Изменить цену» доступна, ниже засчитанного поле не принимается', async () => {
    seed(ev({}), PARTS);
    await openPerson('Отмененный Олег', true);
    fireEvent.click(screen.getByRole('button', { name: 'Изменить цену' }));
    fireEvent.change(screen.getByLabelText('Новая цена, ₾'), { target: { value: '30' } });
    fireEvent.change(screen.getByLabelText('Причина (обязательно)'), { target: { value: 'закрыть долг' } });
    expect(screen.getByText('Не ниже засчитанного: 40 ₾')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Сохранить цену' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Новая цена, ₾'), { target: { value: '40' } });
    expect(screen.getByRole('button', { name: 'Сохранить цену' })).not.toBeDisabled();
  });

  it('отмена и восстановление записи', async () => {
    seed(ev({}), PARTS);
    fake.rpc.club_event_participant_cancel = () => ({ applied: true });
    await openPerson('Иванов Петр');
    fireEvent.click(screen.getByRole('button', { name: 'Отменить запись' }));
    const dlg = within(await screen.findByRole('dialog'));
    expect(dlg.getByText(/Платежи сохранятся/)).toBeInTheDocument();
    fireEvent.click(dlg.getByRole('button', { name: 'Отменить запись' }));
    await waitFor(() => expect(fake.rpcCalls('club_event_participant_cancel')).toEqual([{ p_participant: 'pt1' }]));
  });

  it('UI11/UI4: оплата в два шага, без значения способа по умолчанию, дата по умолчанию сегодня', async () => {
    seed(ev({}), PARTS);
    fake.rpc.club_event_pay = () => ({ applied: true, payment_id: 'x', price: 100, counted: 40, debt: 60, overpay: 0, overpay_added: 0 });
    await openPerson('Иванов Петр');
    const method = screen.getByLabelText('Способ') as HTMLSelectElement;
    expect(method.value).toBe('');
    expect((screen.getByLabelText('Дата платежа') as HTMLInputElement).value).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const check = screen.getByRole('button', { name: 'Проверить и записать' });
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '40' } });
    expect(check).toBeDisabled();
    fireEvent.change(method, { target: { value: 'Наличные' } });
    expect(check).not.toBeDisabled();
    fireEvent.click(check);
    const dlg = within(await screen.findByRole('dialog'));
    for (const t of ['Иванов Петр', 'Турнир Осень', '40 ₾', 'Наличные']) expect(dlg.getByText(t)).toBeInTheDocument();
    expect(dlg.getByText('Запись нельзя изменить или удалить.')).toBeInTheDocument();
    expect(fake.rpcCalls('club_event_pay')).toHaveLength(0);
    fireEvent.click(dlg.getByRole('button', { name: 'Отмена' }));
    expect(fake.rpcCalls('club_event_pay')).toHaveLength(0);
    fireEvent.click(check);
    const dlg2 = within(await screen.findByRole('dialog'));
    fireEvent.click(dlg2.getByRole('button', { name: 'Записать' }));
    fireEvent.click(dlg2.getByRole('button', { name: 'Записать' }));
    await waitFor(() => expect(fake.rpcCalls('club_event_pay')).toHaveLength(1));
    expect(fake.rpcCalls('club_event_pay')[0]).toMatchObject({ p_event: 'e1', p_player: 'p1', p_amount: 40, p_method: 'Наличные' });
    expect(fake.rpcCalls('club_event_pay')[0].p_request).toBeTruthy();
  });

  it('UI11: повтор после сбоя сети идет с тем же request_id; после успеха ключ новый', async () => {
    seed(ev({}), PARTS);
    let n = 0;
    fake.rpc.club_event_pay = () => (++n === 1 ? { error: { message: 'Failed to fetch' } } : { applied: true, payment_id: 'x', price: 100, counted: 40, debt: 60, overpay: 0, overpay_added: 0 });
    await openPerson('Иванов Петр');
    const go = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Проверить и записать' }));
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    };
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '40' } });
    fireEvent.change(screen.getByLabelText('Способ'), { target: { value: 'Перевод' } });
    await go();
    await waitFor(() => expect(fake.rpcCalls('club_event_pay')).toHaveLength(1));
    await screen.findByText(/Нет связи/);
    await go();
    await waitFor(() => expect(fake.rpcCalls('club_event_pay')).toHaveLength(2));
    const [a, b] = fake.rpcCalls('club_event_pay');
    expect(a.p_request).toBe(b.p_request);
    await waitFor(() => expect((screen.getByLabelText('Сумма, ₾') as HTMLInputElement).value).toBe(''));
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '40' } });
    fireEvent.change(screen.getByLabelText('Способ'), { target: { value: 'Перевод' } });
    await go();
    await waitFor(() => expect(fake.rpcCalls('club_event_pay')).toHaveLength(3));
    expect(fake.rpcCalls('club_event_pay')[2].p_request).not.toBe(a.p_request);
  });

  it('UI14: после платежа с переплатой показана строка «Переплата X ₾»', async () => {
    seed(ev({}), PARTS);
    fake.rpc.club_event_pay = () => {
      fake.rpc.club_event_participants_list = () => [part({ counted: 130, debt: 0, overpay: 30, pay_state: 'overpaid' }), ...PARTS.slice(1)];
      return { applied: true, payment_id: 'x', price: 100, counted: 130, debt: 0, overpay: 30, overpay_added: 30 };
    };
    await openPerson('Иванов Петр');
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '130' } });
    fireEvent.change(screen.getByLabelText('Способ'), { target: { value: 'Наличные' } });
    fireEvent.click(screen.getByRole('button', { name: 'Проверить и записать' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    expect(await screen.findByText('Переплата 30 ₾')).toBeInTheDocument();
  });

  it('UI4: оплата недоступна для отмененной записи и вне активного/завершенного мероприятия', async () => {
    seed(ev({}), PARTS);
    await openPerson('Отмененный Олег', true);
    expect(screen.getByRole('button', { name: 'Проверить и записать' })).toBeDisabled();
    expect(screen.getByText('У отмененной записи оплата не принимается.')).toBeInTheDocument();
  });
  it('UI4: черновик не принимает оплаты', async () => {
    seed(ev({ status: 'draft' }), PARTS);
    await openPerson('Иванов Петр');
    expect(screen.getByRole('button', { name: 'Проверить и записать' })).toBeDisabled();
    expect(screen.getByText('Оплаты принимаются в активном и завершенном мероприятии.')).toBeInTheDocument();
  });

  it('UI12: история платежей без кнопок правки; показывает дату, способ и сумму', async () => {
    seed(ev({}), PARTS);
    fake.rpc.club_event_refund_sources = ({p_event,p_player}) => {
      expect([p_event,p_player]).toEqual(['e1','p2']);
      return {...noReceipts(), gross:150, counted:150, debt:0, payments:[{
        payment_id:'s1',amount:150,paid_on:'2026-11-18',method:'Перевод',refunded:0,remaining:150,available:150,blocked:null,refunds:[]
      }]};
    };
    await openPerson('Петров Сергей');
    expect(await screen.findByText('18.11.2026 · Перевод · 150 ₾')).toBeInTheDocument();
    expect(screen.queryByText(/7 ₾/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Удалить|Отменить платеж|Вернуть|Перенести/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Изменить$/ })).toBeNull();
  });

  it('ошибка базы показывается понятным текстом', async () => {
    seed(ev({}), PARTS);
    fake.rpc.club_event_pay = () => ({ error: { message: 'event not open for payments' } });
    await openPerson('Иванов Петр');
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Способ'), { target: { value: 'Наличные' } });
    fireEvent.click(screen.getByRole('button', { name: 'Проверить и записать' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    expect(await screen.findByText('Оплаты принимаются только в активном или завершенном мероприятии.')).toBeInTheDocument();
  });
});

describe('замечания ревью #742', () => {
  afterEach(() => vi.useRealTimers());

  it('гонка предпросмотра: поздний ответ группы A не подменяет выбранную группу B', async () => {
    seed(ev({}), []);
    const done: Record<string, (v: unknown) => void> = {};
    fake.rpc.club_event_group_preview = (a: { p_group: string }) => new Promise(res => { done[a.p_group] = res; });
    fake.rpc.club_event_group_add = () => ({ applied: true, added: 1 });
    await open();
    addVia('Всю группу');
    const sel = await screen.findByLabelText('Группа');
    fireEvent.change(sel, { target: { value: 'g1' } });
    fireEvent.change(sel, { target: { value: 'g2' } });
    const pv = (n: string, c: number) => ({ add_count: c, active: 0, capacity: 10, over_limit: false, to_add: [{ player_id: n, full_name: n }], skipped: [] });
    await waitFor(() => expect(Object.keys(done)).toHaveLength(2));
    done.g2(pv('Игрок группы B', 1)); // B отвечает первым
    expect(await screen.findByText('Игрок группы B')).toBeInTheDocument();
    done.g1(pv('Игрок группы A', 5)); // A приходит позже
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByText('Игрок группы A')).toBeNull();
    expect(screen.getByText('Будет добавлено: 1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Добавить 1' }));
    await waitFor(() => expect(fake.rpcCalls('club_event_group_add')).toEqual([{ p_event: 'e1', p_group: 'g2' }]));
  });

  it('ошибка чтения журнала платежей не выдается за «Платежей пока нет»; есть повтор', async () => {
    seed(ev({}), PARTS);
    fake.rpc.club_event_refund_sources = () => ({error:{message:'permission denied'}});
    await openPerson('Иванов Петр');
    expect(await screen.findByText(/Не удалось загрузить платежи/)).toBeInTheDocument();
    expect(screen.queryByText('Платежей пока нет.')).toBeNull();
    fake.rpc.club_event_refund_sources = noReceipts;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Платежей пока нет.')).toBeInTheDocument();
  });

  it('дата платежа по умолчанию и граница — по Тбилиси, а не по часовому поясу устройства', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-05T21:30:00Z') }); // в Тбилиси уже 06.12
    seed(ev({}), PARTS);
    await openPerson('Иванов Петр');
    const d = screen.getByLabelText('Дата платежа') as HTMLInputElement;
    expect(d.value).toBe('2026-12-06');
    expect(d.max).toBe('2026-12-06');
  });
});

describe('замечания Павла после слияния (19.11)', () => {
  it('возврат из формы в список не показывает «Загрузка»: данные берутся из кэша и тихо обновляются', async () => {
    seed();
    render(<ClubEvents />);
    await screen.findByText('Турнир Осень');
    fireEvent.click(screen.getByRole('button', { name: 'Новое мероприятие' }));
    await screen.findByRole('button', { name: 'Создать' });
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    expect(screen.getByText('Турнир Осень')).toBeInTheDocument(); // сразу, без ожидания ответа базы
    expect(screen.queryByRole('status', { name: 'Загрузка' })).toBeNull();
  });

  it('чек-боксы групп — как в остальном приложении (класс ks-check, крупная область нажатия)', async () => {
    seed();
    render(<ClubEvents />);
    fireEvent.click(await screen.findByRole('button', { name: 'Новое мероприятие' }));
    const box = await screen.findByRole('checkbox', { name: 'U9-A' });
    expect(box.closest('label')?.className).toContain('ks-check');
  });
});

describe('UI20: удаление черновика (скрытие)', () => {
  it('у пустого черновика кнопка есть; подтверждение, вызов club_event_delete_draft, возврат в список без этого мероприятия', async () => {
    const draft = ev({ status: 'draft', active_count: 0, free_places: 10 });
    seed(draft, []);
    fake.rpc.club_event_delete_draft = () => { fake.rpc.club_event_list = () => []; return { applied: true }; }; // как база: после скрытия в списке его нет
    render(<ClubEvents />);
    fireEvent.click(await screen.findByText('Турнир Осень'));
    await screen.findByRole('tab', { name: 'Участники' });
    menu('Удалить черновик');
    const dlg = within(await screen.findByRole('dialog'));
    expect(dlg.getByText('Мероприятие исчезнет из списка. История изменений сохранится.')).toBeInTheDocument();
    fireEvent.click(dlg.getByRole('button', { name: 'Удалить' }));
    await waitFor(() => expect(fake.rpcCalls('club_event_delete_draft')).toEqual([{ p_id: 'e1' }]));
    expect(await screen.findByRole('button', { name: 'Новое мероприятие' })).toBeInTheDocument();
    expect(screen.queryByText('Турнир Осень')).toBeNull();
  });

  it('отказ «Отмена» ничего не вызывает', async () => {
    seed(ev({ status: 'draft' }), []);
    await open();
    menu('Удалить черновик');
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отмена' }));
    expect(fake.rpcCalls('club_event_delete_draft')).toHaveLength(0);
  });

  it.each([['active'], ['finished'], ['cancelled']])('у мероприятия «%s» кнопки нет', async status => {
    seed(ev({ status }), []);
    await open();
    fireEvent.click(menuBtn());
    expect(screen.queryByRole('menuitem', { name: 'Удалить черновик' })).toBeNull();
  });

  it('у черновика с участниками кнопки нет', async () => {
    seed(ev({ status: 'draft' }), [PARTS[0]]);
    await open();
    fireEvent.click(menuBtn());
    expect(screen.queryByRole('menuitem', { name: 'Удалить черновик' })).toBeNull();
  });

  it('ошибка базы показывается понятным текстом, экран остается', async () => {
    seed(ev({ status: 'draft' }), []);
    fake.rpc.club_event_delete_draft = () => ({ error: { message: 'event has participants' } });
    await open();
    menu('Удалить черновик');
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Удалить' }));
    expect(await screen.findByText('У черновика есть участники: удалить его нельзя.')).toBeInTheDocument();
  });
});

describe('редизайн экранов (docs/CLUB_EVENTS_UI_REDESIGN_ACCEPTANCE.md)', () => {
  it('A1/A2: повторный вход в раздел сразу показывает прежние данные; заголовок и «+» видны до ответа базы', async () => {
    seed();
    const first = render(<ClubEvents />);
    await screen.findByText('Турнир Осень');
    first.unmount();
    let release: (v: unknown) => void = () => {};
    fake.rpc.club_event_list = () => new Promise(r => { release = r; }) as never;
    render(<ClubEvents />);
    expect(screen.getByText('Турнир Осень')).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: 'Загрузка' })).toBeNull();
    release([ev({})]);
  });
  it('A2: при первой загрузке заголовок и кнопка уже есть, под ними заглушка без вложенного main', () => {
    fake.rpc.club_event_list = () => new Promise(() => {}) as never;
    const { container } = render(<ClubEvents />);
    expect(screen.getByRole('heading', { name: 'Мероприятия' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Новое мероприятие' })).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Загрузка' })).toBeInTheDocument();
    expect(container.querySelectorAll('main')).toHaveLength(1);
  });
  it('B1/B2: кнопка создания в шапке; пустое состояние подсказывает «+»', async () => {
    seed();
    fake.rpc.club_event_list = () => [];
    render(<ClubEvents />);
    expect(await screen.findByText('Мероприятий пока нет')).toBeInTheDocument();
    expect(document.querySelector('.ks-head .ks-head-actions')?.textContent).toContain('+ Мероприятие');
    expect(screen.getByText(/кнопкой «\+» вверху/)).toBeInTheDocument();
  });
  it('C1/C3: одна строка «дата · место · цена · запись до» и три плитки', async () => {
    seed(ev({ signup_deadline: '2026-12-18T12:00:00' }), PARTS);
    await open();
    expect(screen.getByText(/Стадион · 100 ₾ · запись до/)).toBeInTheDocument();
    const tiles = document.querySelector('.ks-ce-tiles')!;
    expect(tiles.textContent).toContain('Записано3');
    expect(tiles.textContent).toContain('Принято290 ₾');
    expect(tiles.textContent).toContain('Долг100 ₾');
  });
  it('C2: длинное описание свернуто и раскрывается; короткое без ссылки', async () => {
    seed(ev({ description: 'Лазертаг для всех участников. Настольный футбол, настольный теннис, PlayStation-зона. Дед Мороз и подарки.' }), []);
    await open();
    expect(document.querySelector('.ks-ce-clamp')).not.toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Показать полностью' }));
    expect(document.querySelector('.ks-ce-clamp')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Свернуть' }));
    expect(document.querySelector('.ks-ce-clamp')).not.toBeNull();
  });
  it('C2: короткое описание без ссылки', async () => {
    seed(ev({ description: 'Коротко' }), []);
    await open();
    expect(screen.queryByRole('button', { name: 'Показать полностью' })).toBeNull();
  });
  it('C4: в карточке нет прежних рядов кнопок «Завершить/Отменить/Редактировать»', async () => {
    seed(ev({}), []);
    await open();
    for (const n of ['Завершить', 'Отменить', 'Редактировать', 'Добавить игрока', 'Добавить группу']) expect(screen.queryByRole('button', { name: n })).toBeNull();
  });
  it('D2/D3: одна кнопка добавления открывает выбор; пустое состояние с подсказкой', async () => {
    seed(ev({}), []);
    await open();
    expect(screen.getByText('Добавьте игроков или целую группу.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Игрока (поиск)' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '+ Добавить участников' }));
    expect(screen.getByRole('button', { name: 'Игрока (поиск)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Всю группу' })).toBeInTheDocument();
  });
  it('D2: у неактивного мероприятия кнопка добавления неактивна', async () => {
    seed(ev({ status: 'finished' }), []);
    await open();
    expect(screen.getByRole('button', { name: '+ Добавить участников' })).toBeDisabled();
  });
  it('D4: отмененные записи — ссылка со счетчиком и возврат; без отмененных ссылки нет', async () => {
    seed(ev({}), PARTS);
    await open();
    expect(screen.queryByRole('tab', { name: 'Отмененные' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Отмененные записи (1)' }));
    expect(screen.getByText('Отмененный Олег')).toBeInTheDocument();
    expect(screen.queryByText('Иванов Петр')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'К активным записям' }));
    expect(screen.getByText('Иванов Петр')).toBeInTheDocument();
  });
  it('D4: без отмененных записей ссылки нет', async () => {
    seed(ev({}), [PARTS[0]]);
    await open();
    expect(screen.queryByRole('button', { name: /Отмененные записи/ })).toBeNull();
  });
  it('C4: завершение из меню показывает прежнее окно и шлет club_event_set_status', async () => {
    seed(ev({}), []);
    fake.rpc.club_event_set_status = () => null;
    await open();
    menu('Завершить мероприятие');
    const dlg = within(await screen.findByRole('dialog'));
    expect(dlg.getByText('Записи и платежи сохранятся. Оплаты по-прежнему принимаются.')).toBeInTheDocument();
    fireEvent.click(dlg.getByRole('button', { name: 'Завершить' }));
    await waitFor(() => expect(fake.rpcCalls('club_event_set_status')).toEqual([{ p_id: 'e1', p_to: 'finished' }]));
  });
});

describe('без вспышки при переходах', () => {
  it('экраны раздела не используют плавное появление ks-still: список, карточка и форма', async () => {
    seed();
    render(<ClubEvents />);
    await screen.findByText('Турнир Осень');
    expect(document.querySelector('main.page')).toHaveClass('ks-still');
    fireEvent.click(screen.getByText('Турнир Осень'));
    await screen.findByRole('tab', { name: 'Участники' });
    expect(document.querySelector('main.page')).toHaveClass('ks-still');
  });
});

describe('форма: группы не сдвигают нижнюю часть', () => {
  it('при повторном открытии формы группы видны сразу, без заглушки и сдвига', async () => {
    seed();
    render(<ClubEvents />);
    fireEvent.click(await screen.findByRole('button', { name: 'Новое мероприятие' }));
    await screen.findByRole('button', { name: 'Создать' });
    expect(await screen.findByText('U9-A')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    await screen.findByText('Турнир Осень');
    fireEvent.click(screen.getByRole('button', { name: 'Новое мероприятие' }));
    expect(screen.getByText('U9-A')).toBeInTheDocument(); // сразу, из кэша
    expect(screen.queryByRole('status', { name: 'Загрузка групп' })).toBeNull();
  });
});

describe('группы при создании и при добавлении участников', () => {
  it('в форме подписано, что группы только задают аудиторию и никого не записывают', async () => {
    seed();
    render(<ClubEvents />);
    fireEvent.click(await screen.findByRole('button', { name: 'Новое мероприятие' }));
    expect(await screen.findByText(/Никого не записывает/)).toBeInTheDocument();
  });
  it('«Всю группу»: группы мероприятия идут первыми в отдельном списке', async () => {
    seed(ev({ club_wide: false, group_ids: ['g2'], group_names: ['U11'] }), []);
    await open();
    addVia('Всю группу');
    const select = await screen.findByRole('combobox', { name: 'Группа' });
    await waitFor(() => expect(within(select).getByRole('option', { name: 'U9-A' })).toBeInTheDocument());
    const labels = Array.from(select.querySelectorAll('optgroup')).map(g => g.label);
    expect(labels).toEqual(['Группы мероприятия', 'Остальные группы']);
    expect(Array.from(select.querySelectorAll('optgroup')[0].querySelectorAll('option')).map(o => o.textContent)).toEqual(['U11']);
  });
  it('у мероприятия для всего клуба групп-списка нет: плоский перечень', async () => {
    seed(ev({}), []);
    await open();
    addVia('Всю группу');
    const select = await screen.findByRole('combobox', { name: 'Группа' });
    await waitFor(() => expect(within(select).getByRole('option', { name: 'U9-A' })).toBeInTheDocument());
    expect(select.querySelectorAll('optgroup')).toHaveLength(0);
  });
});

describe('L1–L7: копирование списка записавшихся', () => {
  const writes: string[] = [];
  const clip = (impl?: (t: string) => Promise<void>) => Object.defineProperty(navigator, 'clipboard', { value: { writeText: impl ?? ((t: string) => { writes.push(t); return Promise.resolve(); }) }, configurable: true });
  const LIST = [
    part({ full_name: 'Яковлев Артем', group_name: 'U9-B' }),
    part({ id: 'pt2', player_id: 'p2', full_name: 'Петров Сергей', group_name: 'U9-A', counted: 100, debt: 0, pay_state: 'paid' }),
    part({ id: 'pt3', player_id: 'p3', full_name: 'Абрамов Иван', group_name: 'U9-A' }),
    part({ id: 'pt4', player_id: 'p4', full_name: 'Без Группы Игорь', group_name: null }),
    part({ id: 'pt5', player_id: 'p5', full_name: 'Отмененный Олег', group_name: 'U9-A', status: 'cancelled' }),
  ];
  const openList = async (parts: unknown[]) => { seed(ev({}), parts); await open(); fireEvent.click(screen.getByRole('tab', { name: 'Список' })); };
  afterEach(() => { writes.length = 0; });

  it('L1–L4: вкладка «Список», группы объединены, отмененные и суммы не выводятся', async () => {
    clip();
    await openList(LIST);
    const text = (screen.getByRole('textbox', { name: 'Список' }) as HTMLTextAreaElement).value;
    expect(text).toBe('Без группы\n1 — Без Группы Игорь\n\nU9\n1 — Абрамов Иван\n2 — Петров Сергей\n3 — Яковлев Артем');
    expect(text).not.toMatch(/Отмененный|₾/);
    expect(screen.getByRole('tab', { name: 'Участники' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Финансы' })).toBeInTheDocument();
  });
  it('L6: «Скопировать» кладет текст в буфер и показывает «Скопировано»', async () => {
    clip();
    await openList(LIST);
    fireEvent.click(screen.getByRole('button', { name: 'Скопировать' }));
    expect(await screen.findByRole('button', { name: 'Скопировано' })).toBeInTheDocument();
    expect(writes).toEqual([(screen.getByRole('textbox', { name: 'Список' }) as HTMLTextAreaElement).value]);
  });
  it('L6: буфер отклонил запись — надпись прежняя и сообщение', async () => {
    clip(() => Promise.reject(new Error('denied')));
    await openList(LIST);
    fireEvent.click(screen.getByRole('button', { name: 'Скопировать' }));
    expect(await screen.findByText(/Не удалось скопировать/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Скопировано' })).toBeNull();
  });
  it('L6: буфера нет — сообщение, без падения', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
    await openList(LIST);
    fireEvent.click(screen.getByRole('button', { name: 'Скопировать' }));
    expect(await screen.findByText(/Не удалось скопировать/)).toBeInTheDocument();
  });
  it('L5: нет активных записей — «Пока никого», кнопка неактивна', async () => {
    clip();
    await openList([LIST[4]]);
    expect((screen.getByRole('textbox', { name: 'Список' }) as HTMLTextAreaElement).value).toBe('Пока никого');
    expect(screen.getByRole('button', { name: 'Скопировать' })).toBeDisabled();
  });
  it('L7: «Участники» по-прежнему показывает подписи оплаты', async () => {
    clip();
    await openList(LIST);
    fireEvent.click(screen.getByRole('tab', { name: 'Участники' }));
    expect(await screen.findByText('Оплачен')).toBeInTheDocument();
    expect(screen.getAllByText('0 ₾ из 100 ₾').length).toBe(3);
  });
});

describe('отмена обычного мероприятия: старый и новый RPC', () => {
  it.each([['active', 'cancelled', false], ['cancelled', 'active', false], ['active', 'cancelled', true], ['cancelled', 'active', true]])('мероприятие %s, запись %s, новая БД %s', async (eventStatus, status, newDb) => {
    seed(ev({ status: eventStatus, finance: { counted: 30, debt: newDb ? 0 : 70, overpay: 0 } }),
      [part({ status, counted: 30, debt: newDb ? 0 : 70, pay_state: 'debt', ...(newDb ? { obligation_cancelled: true } : {}) })]);
    await openPerson('Иванов Петр', status === 'cancelled');
    expect(await screen.findByText('Долга нет из-за отмены.')).toBeInTheDocument();
    expect(screen.queryByText('Оплачено')).not.toBeInTheDocument();
    expect(screen.queryByText('Оплачен')).not.toBeInTheDocument();
    expect(screen.queryByText('30 ₾ из 100 ₾')).not.toBeInTheDocument();
    expect(screen.getByText(status === 'cancelled' ? 'Отмена' : 'Без долга')).toBeInTheDocument();
    expect(screen.queryByText('Долг 70 ₾')).not.toBeInTheDocument();
    expect(screen.getByText('Засчитано: 30 ₾')).toBeInTheDocument();
  });
  it('старый RPC: неоплаченные записи отмененного мероприятия не входят в итоги', async () => {
    seed(ev({ status: 'cancelled', finance: { counted: 290, debt: 160, overpay: 50 } }), PARTS);
    await open();
    expect(screen.getAllByText('Без долга').length).toBeGreaterThan(0);
    expect(screen.queryByText('Долг 100 ₾')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Финансы' }));
    expect(await screen.findByText('Долг: 0 ₾')).toBeInTheDocument();
    expect(screen.getByText('Принято: 290 ₾')).toBeInTheDocument();
    expect(screen.getByText('Переплата: 50 ₾')).toBeInTheDocument();
    expect(screen.queryByText('Долги по игрокам')).not.toBeInTheDocument();
  });
});

describe('финансовый снимок и смена аккаунта', () => {
  it('финансовые итоги используют один полный список, не смешивая разные снимки get/participants', async () => {
    // get отражал предыдущее состояние, но список уже содержит фактические платежи,
    // в том числе взнос отмененного участника и историческую переплату.
    seed(ev({ status: 'active', finance: { counted: 0, debt: 400, overpay: 0 } }), PARTS);
    await open();
    fireEvent.click(screen.getByRole('tab', { name: 'Финансы' }));
    expect(await screen.findByText('Принято: 290 ₾')).toBeVisible();
    expect(screen.getByText('Долг: 100 ₾')).toBeVisible();
    expect(screen.getByText('Переплата: 50 ₾')).toBeVisible();
  });
  it.each([{payload:[part({}), part({})]}, {payload:[part({}), part({id:'pt2'})]}])('duplicate participant identity is not an aggregate', async ({payload}) => {
    seed(ev({}), payload);
    render(<ClubEvents />);
    fireEvent.click(await screen.findByText('Турнир Осень'));
    expect(await screen.findByText('Не удалось загрузить мероприятие')).toBeVisible();
    expect(screen.queryByText('Долг: 0 ₾')).toBeNull();
    expect(screen.queryByText('Принято: 290 ₾')).toBeNull();
  });
  it('новый RPC: исторический paid не превращает отмененную запись в оплаченную', async () => {
    seed(ev({ status: 'cancelled', finance: { counted: 30, debt: 0, overpay: 0 } }),
      [part({ counted: 30, debt: 0, pay_state: 'paid', obligation_cancelled: true })]);
    await openPerson('Иванов Петр');
    expect(await screen.findByText('Долга нет из-за отмены.')).toBeVisible();
    expect(screen.getByText('Без долга')).toBeVisible();
    expect(screen.queryByText('Оплачен')).toBeNull();
    expect(screen.getByRole('button',{name:'Проверить и записать'})).toBeDisabled();
  });
  it.each([{payload:null},{payload:[part({debt: undefined})]},{payload:[part({counted:'not money'})]}])('malformed participant snapshot never shows zero or paid', async ({payload}) => {
    seed();
    fake.rpc.club_event_participants_list=()=>payload;
    render(<ClubEvents />);
    fireEvent.click(await screen.findByText('Турнир Осень'));
    expect(await screen.findByText('Не удалось загрузить мероприятие')).toBeVisible();
    expect(screen.queryByText('Оплачен')).toBeNull();
    expect(screen.queryByText('Долг: 0 ₾')).toBeNull();
  });
  it('new actor cannot see cached data or late previous account list', async () => {
    seed(ev({name:'Private old club'}));
    const a = new AbortController(), b = new AbortController();
    fake.user = {id:'A'};
    const view = render(<ClubEvents actor={{id:'A',current:()=>!a.signal.aborted,signal:a.signal}} />);
    await screen.findByText('Private old club');
    // Same-identity remount gets same cache while old refresh is pending.
    view.unmount();
    let release!: (v: unknown)=>void;
    fake.rpc.club_event_list = ()=>new Promise(r=>{release=r;});
    const second = render(<ClubEvents actor={{id:'A',current:()=>!a.signal.aborted,signal:a.signal}} />);
    expect(screen.getByText('Private old club')).toBeVisible();
    await waitFor(()=>expect(release).toBeDefined());
    a.abort(); fake.user={id:'B'};
    fake.rpc.club_event_list=()=>[ev({id:'e2',name:'New club'})];
    second.rerender(<ClubEvents actor={{id:'B',current:()=>!b.signal.aborted,signal:b.signal}} />);
    expect(screen.queryByText('Private old club')).toBeNull();
    await screen.findByText('New club');
    await act(async()=>release([ev({name:'Late old club'})]));
    expect(screen.queryByText('Late old club')).toBeNull();
    expect(screen.getByText('New club')).toBeVisible();
  });
  it('late old session confirmation never starts a payment under incoming credentials', async () => {
    seed(ev({}), PARTS);
    const a = new AbortController(), b = new AbortController();
    fake.user={id:'A'};
    const view=render(<ClubEvents actor={{id:'A',current:()=>!a.signal.aborted,signal:a.signal}} />);
    fireEvent.click(await screen.findByText('Турнир Осень'));
    fireEvent.click(await screen.findByText('Иванов Петр'));
    fireEvent.change(screen.getByLabelText('Сумма, ₾'),{target:{value:'40'}});
    fireEvent.change(screen.getByLabelText('Способ'),{target:{value:'Наличные'}});
    fireEvent.click(screen.getByRole('button',{name:'Проверить и записать'}));
    const confirm=within(await screen.findByRole('dialog')).getByRole('button',{name:'Записать'});
    a.abort(); fake.user={id:'B'};
    fake.rpc.club_event_get=()=>({error:{message:'forbidden'}});
    fake.rpc.club_event_participants_list=()=>({error:{message:'forbidden'}});
    view.rerender(<ClubEvents actor={{id:'B',current:()=>!b.signal.aborted,signal:b.signal}} />);
    fireEvent.click(confirm);
    expect(fake.rpcCalls('club_event_pay')).toEqual([]);
    expect(screen.queryByText('Иванов Петр')).toBeNull();
  });
});

it('actor changes while payment token is loading: no RPC under the incoming account', async () => {
  seed(ev({}), PARTS);
  const a = new AbortController(), b = new AbortController();
  fake.user = {id:'A'};
  const view = render(<ClubEvents actor={{id:'A',current:()=>!a.signal.aborted,signal:a.signal}} />);
  fireEvent.click(await screen.findByText('Турнир Осень'));
  fireEvent.click(await screen.findByText('Иванов Петр'));
  fireEvent.change(screen.getByLabelText('Сумма, ₾'),{target:{value:'40'}});
  fireEvent.change(screen.getByLabelText('Способ'),{target:{value:'Наличные'}});
  fireEvent.click(screen.getByRole('button',{name:'Проверить и записать'}));
  const confirm = within(await screen.findByRole('dialog')).getByRole('button',{name:'Записать'});
  let release!: (v: any)=>void;
  const auth = vi.spyOn(supabase.auth,'getSession').mockImplementationOnce(()=>new Promise(r=>{release=r;}));
  try {
    fireEvent.click(confirm);
    await waitFor(()=>expect(release).toBeDefined());
    a.abort(); fake.user = {id:'B'};
    fake.rpc.club_event_get=()=>({error:{message:'forbidden'}});
    fake.rpc.club_event_participants_list=()=>({error:{message:'forbidden'}});
    view.rerender(<ClubEvents actor={{id:'B',current:()=>!b.signal.aborted,signal:b.signal}} />);
    await act(async()=>release({data:{session:{user:{id:'B'},access_token:'incoming-token'}},error:null}));
    expect(fake.rpcCalls('club_event_pay')).toEqual([]);
    expect(screen.queryByText('Иванов Петр')).toBeNull();
  } finally { auth.mockRestore(); }
});

describe('0479: возврат за мероприятие через карточку участника', () => {
  const receipt = {payment_id:'r-test',paid_on:'2026-11-18',method:'Перевод',amount:150,refunded:0,remaining:150,available:150,blocked:null,refunds:[]};
  const snap = (pay:object) => ({...noReceipts(),gross:150,counted:150,debt:0,payments:[pay]});
  let prev:PropertyDescriptor|undefined;
  const start = async (sources:()=>unknown) => {
    prev=Object.getOwnPropertyDescriptor(navigator,'locks');
    Object.defineProperty(navigator,'locks',{configurable:true,value:{request:async(_key:string, fn:()=>unknown)=>fn()}});
    seed(ev({}),PARTS); fake.rpc.club_event_refund_sources=sources;
    await openPerson('Петров Сергей');
  };
  afterEach(()=>{ if(prev) Object.defineProperty(navigator,'locks',prev); else Reflect.deleteProperty(navigator,'locks'); localStorage.clear(); });
  const fill = async () => {
    const open = await screen.findByRole('button',{name:'Оформить возврат'});
    await waitFor(()=>expect(open).toBeEnabled());
    fireEvent.click(open);
    fireEvent.change(screen.getByLabelText('Сумма возврата'),{target:{value:'25'}});
    fireEvent.change(screen.getByLabelText('Причина возврата'),{target:{value:'Тестовый возврат'}});
    fireEvent.click(screen.getByRole('button',{name:'Проверить возврат'}));
  };
  it('сумма 0 и причина от сервера не превращаются в ошибку и не дают начать возврат',async()=>{
    await start(()=>snap({...receipt,method:'Наличные',blocked:'cash_not_yours',available:0}));
    expect(await screen.findByText(/Доступно к возврату: 0 ₾ · Наличные числятся/)).toBeVisible();
    expect(screen.queryByRole('button',{name:'Оформить возврат'})).toBeNull();
  });
  it('пустое доступное значение не считается нулем',async()=>{
    await start(()=>snap({...receipt,available:null}));
    expect(await screen.findByText(/Не удалось загрузить платежи/)).toBeVisible();
    expect(screen.queryByText(/Доступно к возврату: 0/)).toBeNull();
  });
  it('перевод: изменение остатка до подтверждения не дает записать операцию',async()=>{
    let n=0; await start(()=>snap({...receipt,available:++n===1?150:80}));
    await fill(); expect(await screen.findByText('Не удалось подтвердить доступный остаток. Обновите журнал.')).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();expect(fake.rpcCalls('club_event_record_refund')).toHaveLength(0);
  });
  it('успех возвращает один UUID, а журнал перечитывается; валюта и данные берутся с сервера', async()=>{
    let saved=false;
    await start(()=>snap(saved?{...receipt,available:125,remaining:125,refunded:25,refunds:[{refund_id:'r',reason:'Тестовый возврат',paid_on:'2026-12-15',method:'Перевод',amount:25,recorded_by_name:'Test'}]}:receipt));
    fake.rpc.club_event_record_refund = () => {saved=true;return '16161616-1616-4161-8161-161616161616';};
    await fill(); const dialog=await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button',{name:'Записать возврат'}));
    expect(await screen.findByText(/Возврат · .*Тестовый возврат · Test/)).toBeVisible();
    const calls=fake.rpcCalls('club_event_record_refund');expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({p_event:'e1',p_player:'p2',p_payment:'r-test',p_method:'Перевод',p_amount:25,p_cash_issued_by_me:false});
    expect(fake.rpcCalls('club_event_refund_sources').length).toBeGreaterThanOrEqual(4);
  });
  it('неопределенный ответ: даже при нулевом остатке повтор проходит лишь с прежним ключом и полями',async()=>{
    let lost=false;
    await start(()=>snap(lost?{...receipt,refunded:150,remaining:0,available:0,blocked:'refunded'}:receipt));
    fake.rpc.club_event_record_refund=()=>{lost=true;return {error:{message:'network timeout'}};};
    await fill();fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button',{name:'Записать возврат'}));
    expect(await screen.findByText('Не удалось подтвердить результат. Проверьте журнал перед повтором.')).toBeVisible();
    fireEvent.click(screen.getByRole('button',{name:/^Обновить$/}));
    const resume=await screen.findByRole('button',{name:'Повторить незавершенный возврат'});
    fireEvent.click(resume);
    fireEvent.change(screen.getByLabelText('Сумма возврата'),{target:{value:'25'}});
    fireEvent.change(screen.getByLabelText('Причина возврата'),{target:{value:'Тестовый возврат'}});
    fireEvent.click(screen.getByRole('button',{name:'Проверить возврат'}));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button',{name:'Повторить прежнюю запись'}));
    await waitFor(()=>expect(fake.rpcCalls('club_event_record_refund')).toHaveLength(2));
    expect(fake.rpcCalls('club_event_record_refund')[0]).toEqual(fake.rpcCalls('club_event_record_refund')[1]);
  });
  it.each([['22023','refund exceeds remainder'],['55000','cash issuer unavailable']])('0479: отклоненный повтор %s не отменяет старый ключ',async(code,message)=>{
    let attempts=0;
    const cash=code==='55000';
    const initial={...receipt,method:cash?'Наличные':'Перевод'};
    await start(()=>snap(attempts?{...initial,refunded:150,remaining:0,available:0,blocked:'refunded'}:initial));
    fake.rpc.club_event_record_refund=()=>({error:++attempts===1?{message:'network timeout'}:{code,message}});
    await fill();
    if(cash){fireEvent.click(screen.getByRole('checkbox',{name:/Я лично выдал/}));fireEvent.click(screen.getByRole('button',{name:'Проверить возврат'}));}
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button',{name:'Записать возврат'}));
    expect(await screen.findByText('Не удалось подтвердить результат. Проверьте журнал перед повтором.')).toBeVisible();
    const key=fake.rpcCalls('club_event_record_refund')[0].p_request;
    const ticket=Object.values(localStorage).find(v=>typeof v==='string' && v.startsWith(key+':'));
    expect(ticket).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:/^Обновить$/}));
    fireEvent.click(await screen.findByRole('button',{name:'Повторить незавершенный возврат'}));
    fireEvent.change(screen.getByLabelText('Сумма возврата'),{target:{value:'25'}});
    fireEvent.change(screen.getByLabelText('Причина возврата'),{target:{value:'Тестовый возврат'}});
    if(cash)fireEvent.click(screen.getByRole('checkbox',{name:/Я лично выдал/}));
    fireEvent.click(screen.getByRole('button',{name:'Проверить возврат'}));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button',{name:'Повторить прежнюю запись'}));
    expect(await screen.findByText(/Повтор отклонен. Прежняя попытка не отменена/)).toBeVisible();
    expect(fake.rpcCalls('club_event_record_refund')[0]).toEqual(fake.rpcCalls('club_event_record_refund')[1]);
    expect(Object.values(localStorage)).toContain(ticket);
    fireEvent.click(screen.getByRole('button',{name:/^Обновить$/}));
    expect(await screen.findByRole('button',{name:'Повторить незавершенный возврат'})).toBeEnabled();
    expect(screen.queryByRole('button',{name:'Оформить возврат'})).toBeNull();
    expect(fake.rpcCalls('club_event_record_refund')).toHaveLength(2);
  });
  it('наличные: нельзя подтвердить без личного свидетельства, при изменении после диалога запись не отправляется',async()=>{
    let n=0;
    await start(()=>snap({...receipt,method:'Наличные',available:++n<3?150:0,blocked:n<3?null:'cash_disputed'}));
    await fill();
    const check=screen.getByRole('button',{name:'Проверить возврат'});
    expect(check).toBeDisabled();fireEvent.click(screen.getByRole('checkbox',{name:/Я лично выдал/}));fireEvent.click(check);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button',{name:'Записать возврат'}));
    expect(await screen.findByText('Не удалось подтвердить доступный остаток. Обновите журнал.')).toBeVisible();
    expect(fake.rpcCalls('club_event_record_refund')).toHaveLength(0);
  });
  const attemptRecovery = async()=>{
    const recover=await screen.findByRole('button',{name:'Проверить и завершить прежнюю попытку'});
    fireEvent.click(recover);
    const confirm=within(await screen.findByRole('dialog')).getByRole('button',{name:'Завершить попытку'});
    fireEvent.click(confirm);
  };
  it('0484: cancelled only releases key after fresh ledger; new amount uses new key and new explicit confirmation',async()=>{
    let finalized=false,failedRead=false;
    await start(()=>failedRead?{error:{message:'network timeout'}}:snap({...receipt,available:finalized?80:150}));
    fake.rpc.club_event_record_refund=()=>({error:{message:'network timeout'}});
    await fill();fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button',{name:'Записать возврат'}));
    expect(await screen.findByText('Не удалось подтвердить результат. Проверьте журнал перед повтором.')).toBeVisible();
    const old=fake.rpcCalls('club_event_record_refund')[0];
    expect(fake.rpcCalls('club_event_refund_finalize')).toHaveLength(0);
    fake.rpc.club_event_refund_finalize=()=>{finalized=true;failedRead=true;return {state:'cancelled',refund_id:null,cancelled_at:'2026-12-30T07:15:00+00:00'};};
    await attemptRecovery();await waitFor(()=>expect(fake.rpcCalls('club_event_refund_finalize')).toHaveLength(1));
    await screen.findByText('Не удалось подтвердить результат. Проверьте журнал перед повтором.');
    expect(Object.values(localStorage).some(v=>typeof v==='string'&&v.startsWith(old.p_request+':'))).toBe(true);
    failedRead=false;fake.rpc.club_event_refund_finalize=()=>({state:'cancelled',refund_id:null,cancelled_at:'2026-12-30T07:15:00+00:00'});
    await attemptRecovery();
    expect(await screen.findByText(/Прежний ключ закрыт. Журнал обновляется/)).toBeVisible();
    expect(fake.rpcCalls('club_event_refund_finalize')).toEqual([{p_event:'e1',p_player:'p2',p_request:old.p_request},{p_event:'e1',p_player:'p2',p_request:old.p_request}]);
    expect(fake.rpcCalls('club_event_record_refund')).toHaveLength(1);
    await waitFor(()=>expect(screen.getByRole('button',{name:'Оформить возврат'})).toBeEnabled());fireEvent.click(screen.getByRole('button',{name:'Оформить возврат'}));
    expect(screen.getByLabelText('Сумма возврата')).toHaveValue('80');
    fireEvent.change(screen.getByLabelText('Сумма возврата'),{target:{value:'15'}});
    fireEvent.change(screen.getByLabelText('Причина возврата'),{target:{value:'Тестовая новая запись'}});
    fireEvent.click(screen.getByRole('button',{name:'Проверить возврат'}));
    const confirm=within(await screen.findByRole('dialog')).getByRole('button',{name:'Записать возврат'});
    expect(fake.rpcCalls('club_event_record_refund')).toHaveLength(1);fireEvent.click(confirm);
    await waitFor(()=>expect(fake.rpcCalls('club_event_record_refund')).toHaveLength(2));
    expect(fake.rpcCalls('club_event_record_refund')[1].p_request).not.toBe(old.p_request);
  });
  it('0484: recorded exact original fields recovered even when available is zero; no new write',async()=>{
    let old:any,recorded=false;
    const refund_id='16161616-1616-4161-8161-161616161616';
    await start(()=>snap(recorded?{...receipt,refunded:150,remaining:0,available:0,blocked:'refunded',refunds:[{refund_id,amount:old.p_amount,paid_on:old.p_date,method:old.p_method,reason:old.p_reason,recorded_by_name:'Synthetic operator'}]}:receipt));
    fake.rpc.club_event_record_refund=(args)=>{old=args;return {error:{message:'network timeout'}};};
    await fill();fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button',{name:'Записать возврат'}));
    await screen.findByText('Не удалось подтвердить результат. Проверьте журнал перед повтором.');
    fake.rpc.club_event_refund_finalize=()=>{recorded=true;return {state:'recorded',refund_id,payment_id:old.p_payment,amount:old.p_amount,method:old.p_method,paid_on:old.p_date,reason:old.p_reason};};
    await attemptRecovery();expect(await screen.findByText('Возврат уже записан. Не выдавайте деньги повторно.')).toBeVisible();
    expect(fake.rpcCalls('club_event_record_refund')).toHaveLength(1);
    await waitFor(()=>expect(screen.queryByRole('button',{name:'Оформить возврат'})).toBeNull());
    expect(Object.values(localStorage).some(v=>typeof v==='string'&&v.startsWith(old.p_request+':'))).toBe(false);
  });
  it.each([{error:{code:'42501',message:'forbidden'}},{state:'cancelled',refund_id:null,cancelled_at:'invalid'},{state:'unknown'}])('0484: unknown/error/malformed result retains immutable key %j',async(response)=>{
    await start(()=>snap(receipt));fake.rpc.club_event_record_refund=()=>({error:{message:'network timeout'}});
    await fill();fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button',{name:'Записать возврат'}));
    await screen.findByText('Не удалось подтвердить результат. Проверьте журнал перед повтором.');
    const old=fake.rpcCalls('club_event_record_refund')[0];
    fake.rpc.club_event_refund_finalize=()=>response;await attemptRecovery();
    await waitFor(()=>expect(fake.rpcCalls('club_event_refund_finalize')).toHaveLength(1));
    expect(Object.values(localStorage).some(v=>typeof v==='string'&&v.startsWith(old.p_request+':'))).toBe(true);
    expect(fake.rpcCalls('club_event_record_refund')).toHaveLength(1);
  });

  it.each([{amount:15},{method:'Наличные'},{paid_on:'2026-11-19'},{reason:'Другая причина'}])('0484: contradictory journal row with matching refund ID retains original ticket %j',async(mismatch)=>{
    let old:any,recorded=false;
    const refund_id='16161616-1616-4161-8161-161616161616';
    await start(()=>{
      if(!recorded)return snap(receipt);
      const amount=mismatch.amount??old.p_amount;
      return {...snap({...receipt,refunded:amount,remaining:150-amount,available:150-amount,refunds:[{refund_id,amount,paid_on:old.p_date,method:old.p_method,reason:old.p_reason,recorded_by_name:'Synthetic operator',...mismatch}]}),refunded:amount,counted:150-amount,debt:0};
    });
    fake.rpc.club_event_record_refund=(args)=>{old=args;return {error:{message:'network timeout'}};};
    await fill();fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button',{name:'Записать возврат'}));
    await screen.findByText('Не удалось подтвердить результат. Проверьте журнал перед повтором.');
    fake.rpc.club_event_refund_finalize=()=>{recorded=true;return {state:'recorded',refund_id,payment_id:old.p_payment,amount:old.p_amount,method:old.p_method,paid_on:old.p_date,reason:old.p_reason};};
    await attemptRecovery();
    await waitFor(()=>expect(fake.rpcCalls('club_event_refund_finalize')).toHaveLength(1));
    // Wait for the fresh journal read to settle, not merely for the RPC to start.
    await waitFor(()=>expect(screen.getByRole('button',{name:'Проверить и завершить прежнюю попытку'})).toBeEnabled());
    expect(await screen.findByText('Не удалось подтвердить результат. Проверьте журнал перед повтором.')).toBeVisible();
    expect(screen.queryByText('Возврат уже записан. Не выдавайте деньги повторно.')).toBeNull();
    expect(Object.values(localStorage).some(v=>typeof v==='string'&&v.startsWith(old.p_request+':'))).toBe(true);
    expect(fake.rpcCalls('club_event_record_refund')).toHaveLength(1);
  });

});
