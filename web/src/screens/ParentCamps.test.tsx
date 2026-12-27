import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import ParentCamps from './ParentCamps';

// Экран сборов родителя (Issue #470, docs/CAMP_SELF_SIGNUP_ACCEPTANCE.md, условия 49-56)
const kid = (id: string, name: string, club = 'club1', status = 'active', user = 'u') =>
  ({ user_id: user, player_id: id, consent_revoked_at: null, players: { id, full_name: name, club_id: club, status } });

function seed() {
  fake.db.player_guardians = [kid('p1', 'Иванов Петр'), kid('p2', 'Иванова Аня'), kid('p9', 'Чужой Ребенок', 'club1', 'active', 'other'),
    // связь есть, но база не отдает ребенка (нет доступа по согласию): players пустой
    { user_id: 'u', player_id: 'p5', consent_revoked_at: '2026-11-01T00:00:00Z', players: null }];
  fake.db.players = fake.db.player_guardians.flatMap(g => g.players ? [g.players] : []);
  fake.db.camps = [
    { id: 'c1', club_id: 'club1', name: 'Зимний лагерь', location: 'Бакуриани', starts_on: '2027-01-02', ends_on: '2027-01-09', booking_fee: 100, booking_deadline: '2026-12-01', full_payment_deadline: '2026-12-20', active: true },
    { id: 'c2', club_id: 'club2', name: 'Чужой сбор', location: 'Батуми', starts_on: '2027-02-01', ends_on: '2027-02-05', booking_fee: 0, booking_deadline: null, full_payment_deadline: null, active: true },
    { id: 'c3', club_id: 'club1', name: 'Летний лагерь 2026', location: 'Кобулети', starts_on: '2026-07-01', ends_on: '2026-07-10', booking_fee: 0, booking_deadline: null, full_payment_deadline: null, active: false },
    { id: 'c4', club_id: 'club1', name: 'Старый сбор', location: null, starts_on: '2025-07-01', ends_on: '2025-07-10', booking_fee: 0, booking_deadline: null, full_payment_deadline: null, active: false },
  ];
  fake.db.camp_tariffs = [
    { id: 't1', camp_id: 'c1', name: 'Футболист', price: 850, active: true },
    { id: 't2', camp_id: 'c1', name: 'Вратарь', price: 900, active: true },
    { id: 't3', camp_id: 'c1', name: 'Прошлогодний', price: 700, active: false },
  ];
  fake.db.camp_participants = [
    { id: 'cp1', camp_id: 'c1', player_id: 'p1', guest_name: null, owner_user_id: null, tariff_id: 't1', amount: 850, comment: null, status: 'registered', camp_tariffs: { name: 'Футболист' },
      camp_payments: [{ id: 'pay1', amount: 500, paid_on: '2026-11-01', kind: 'payment' }, { id: 'pay2', amount: -100, paid_on: '2026-11-05', kind: 'refund' }] },
    { id: 'cp9', camp_id: 'c1', player_id: 'p9', guest_name: null, owner_user_id: null, tariff_id: 't1', amount: 850, comment: null, status: 'registered', camp_tariffs: { name: 'Футболист' }, camp_payments: [{ id: 'pay9', amount: 850, paid_on: '2026-11-01', kind: 'payment' }] },
    { id: 'cpg', camp_id: 'c1', player_id: null, guest_name: 'Гость Маша', owner_user_id: 'u', tariff_id: 't2', amount: 900, comment: null, status: 'registered', camp_tariffs: { name: 'Вратарь' }, camp_payments: [] },
    { id: 'cp3', camp_id: 'c3', player_id: 'p1', guest_name: null, owner_user_id: null, tariff_id: 'tx', amount: 600, comment: null, status: 'cancelled', camp_tariffs: { name: 'Летний' }, camp_payments: [{ id: 'pay3', amount: 200, paid_on: '2026-06-01', kind: 'payment' }] },
  ];
  fake.db.camp_cancel_terms = [
    { id: 'k1', camp_id: 'c1', version: 1, periods: [{ from: null, to: null, text: 'Старые условия' }], created_at: '2026-10-01T00:00:00Z' },
    { id: 'k2', camp_id: 'c1', version: 2, periods: [{ from: null, to: '2026-12-01', text: 'Возврат полный' }, { from: '2026-12-02', to: null, text: 'Возврат 50%' }], created_at: '2026-11-01T00:00:00Z' },
  ];
  fake.rpc.camp_seats = () => 5;
  fake.rpc.camp_documents_list = () => [{ id: 'd1', title: 'Памятка', version: 2, size_bytes: 1000, ready_at: '2026-11-02T10:00:00Z' }];
}

async function openCamp(name = 'Зимний лагерь') {
  render(<ParentCamps />);
  fireEvent.click(await screen.findByText(name));
}
const section = async (name: string) => screen.findByRole('region', { name });

describe('Родитель: список сборов (условие 50)', () => {
  it('активные сборы своего клуба и история своих записей; чужой клуб и старые без записи не видны', async () => {
    seed();
    render(<ParentCamps />);
    expect(await screen.findByText('Зимний лагерь')).toBeInTheDocument();
    expect(screen.getByText('Летний лагерь 2026')).toBeInTheDocument();
    expect(screen.queryByText('Чужой сбор')).not.toBeInTheDocument();
    expect(screen.queryByText('Старый сбор')).not.toBeInTheDocument();
  });
  it('без сборов показывает пустое состояние', async () => {
    seed();
    fake.db.camps = [];
    fake.db.camp_participants = [];
    render(<ParentCamps />);
    expect(await screen.findByText('Сборов пока нет')).toBeInTheDocument();
  });
});

describe('Родитель: единственный сбор открывается сразу (условия 109-110)', () => {
  it('один сбор: без промежуточного списка сразу карточка, «Назад» уходит из раздела', async () => {
    seed();
    fake.db.camps = [fake.db.camps[0]];
    fake.db.camp_participants = [];
    const onBack = vi.fn();
    render(<ParentCamps onBack={onBack} />);
    expect(await screen.findByText('Свободно мест: 5')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Сборы' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Назад/ }));
    expect(onBack).toHaveBeenCalledTimes(1);
  });
  it('единственный сбор уже прошел (история записи): список остается (условие 110)', async () => {
    seed();
    fake.db.camps = [{ ...fake.db.camps[0], active: false }];
    render(<ParentCamps />);
    expect(await screen.findByText('Зимний лагерь')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Сборы' })).toBeInTheDocument();
    expect(screen.queryByText(/Свободно мест/)).toBeNull();
  });
  it('пока сборы грузятся, заголовка списка «Сборы» нет: он не мелькает перед карточкой единственного сбора', async () => {
    seed();
    fake.db.camps = [fake.db.camps[0]];
    fake.db.camp_participants = [];
    render(<ParentCamps />);
    expect(screen.getByRole('status', { name: 'Загрузка' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Сборы' })).toBeNull();
    expect(await screen.findByText('Свободно мест: 5')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Сборы' })).toBeNull();
  });
  it('несколько сборов: список по-прежнему показывается', async () => {
    seed();
    render(<ParentCamps />);
    expect(await screen.findByText('Летний лагерь 2026')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Сборы' })).toBeInTheDocument();
  });
});

describe('Родитель: карточка сбора (условие 51)', () => {
  it('тарифы, места, сроки, последние условия отмены', async () => {
    seed();
    await openCamp();
    expect(await screen.findByText('Свободно мест: 5')).toBeInTheDocument();
    expect(fake.rpcCalls('camp_seats')[0]).toEqual({ cid: 'c1' });
    const tariffs = await section('Тарифы');
    expect(within(tariffs).getByText('Футболист')).toBeInTheDocument();
    expect(within(tariffs).getByText('850 ₾')).toBeInTheDocument();
    expect(within(tariffs).getByText('Вратарь')).toBeInTheDocument();
    expect(within(tariffs).getByText('900 ₾')).toBeInTheDocument();
    expect(screen.queryByText(/Прошлогодний/)).not.toBeInTheDocument();
    expect(screen.getByText(/Полная оплата до 20\.12\.2026/)).toBeInTheDocument();
    expect(screen.getByText(/Возврат полный/)).toBeInTheDocument();
    expect(screen.getByText(/Возврат 50%/)).toBeInTheDocument();
    expect(screen.queryByText('Старые условия')).not.toBeInTheDocument();
  });
  it('свои дети и своя гостевая запись: статус, сумма, внесено, остаток, платежи; чужого участника нет', async () => {
    seed();
    await openCamp();
    const petr = await section('Иванов Петр');
    expect(within(petr).getByText('Записан')).toBeInTheDocument();
    expect(within(petr).getByText(/Тариф: Футболист/)).toBeInTheDocument();
    expect(within(petr).getByText(/Сумма: 850 ₾ · внесено: 400 ₾ · остаток: 450 ₾/)).toBeInTheDocument();
    expect(within(petr).getByText(/01\.11\.2026: 500 ₾/)).toBeInTheDocument();
    expect(within(petr).getByText(/05\.11\.2026: возврат 100 ₾/)).toBeInTheDocument();
    const anya = await section('Иванова Аня');
    expect(within(anya).getByText('Не записан')).toBeInTheDocument();
    const guest = await section('Гость Маша');
    expect(within(guest).getByText('Записан')).toBeInTheDocument();
    expect(screen.queryByText('Чужой Ребенок')).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Чужой Ребенок' })).not.toBeInTheDocument();
    // ребенок без доступа (база не отдала players) не показывается и не запрашивается
    expect(screen.getAllByRole('region').map(r => r.getAttribute('aria-label'))).toEqual(['Тарифы', 'Иванов Петр', 'Иванова Аня', 'Гость Маша', 'Условия отмены', 'Документы']);
  });
  it('ошибка мест: нейтральная строка вместо числа, остальное на месте (условие 82)', async () => {
    seed();
    fake.rpc.camp_seats = () => ({ error: { message: 'forbidden' } });
    await openCamp();
    expect(await section('Иванов Петр')).toBeInTheDocument();
    expect(screen.getByText('Не удалось загрузить количество мест')).toBeInTheDocument();
    expect(screen.queryByText(/Свободно мест/)).not.toBeInTheDocument();
  });
  it('закончившийся сбор: отмененная запись видна, записать нельзя', async () => {
    seed();
    await openCamp('Летний лагерь 2026');
    const petr = await section('Иванов Петр');
    expect(within(petr).getByText('Отменен')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Записать' })).not.toBeInTheDocument();
  });
});

describe('Родитель: запись (условие 52)', () => {
  it('выбор тарифа из активных, комментарий, подтверждение с ценой; сумма не передается', async () => {
    seed();
    fake.rpc.camp_parent_register = () => 'cp-new';
    await openCamp();
    const anya = await section('Иванова Аня');
    fireEvent.click(within(anya).getByRole('button', { name: 'Записать' }));
    const grp = within(anya).getByRole('radiogroup', { name: 'Тариф' });
    expect(within(grp).getAllByRole('radio').map(o => o.textContent)).toEqual(['Футболист850 ₾', 'Вратарь900 ₾']);
    expect(within(grp).getByRole('radio', { name: /Футболист/ })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(within(grp).getByRole('radio', { name: /Вратарь/ }));
    expect(within(grp).getByRole('radio', { name: /Вратарь/ })).toHaveAttribute('aria-checked', 'true');
    fireEvent.change(within(anya).getByLabelText('Комментарий'), { target: { value: ' Аллергия на орехи ' } });
    fireEvent.click(within(anya).getByRole('button', { name: 'Записать на сбор' }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText(/900 ₾/)).toBeInTheDocument();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Записать' }));
    await waitFor(() => expect(fake.rpcCalls('camp_parent_register')).toHaveLength(1));
    expect(fake.rpcCalls('camp_parent_register')[0]).toEqual({ cid: 'c1', p: 'p2', tid: 't2', cmt: 'Аллергия на орехи' });
    expect(await screen.findByText('Ребенок записан на сбор.')).toBeInTheDocument();
  });
  it('нет мест: ответ базы текстом', async () => {
    seed();
    fake.rpc.camp_parent_register = () => ({ error: { message: 'camp full' } });
    await openCamp();
    const anya = await section('Иванова Аня');
    fireEvent.click(within(anya).getByRole('button', { name: 'Записать' }));
    fireEvent.click(within(anya).getByRole('button', { name: 'Записать на сбор' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    expect(await screen.findByText('На сборе нет свободных мест.')).toBeInTheDocument();
  });
  it('отказ администратора и закрытый сбор показываются понятным текстом', async () => {
    seed();
    let msg = 'registration declined';
    fake.rpc.camp_parent_register = () => ({ error: { message: msg } });
    await openCamp();
    const anya = await section('Иванова Аня');
    fireEvent.click(within(anya).getByRole('button', { name: 'Записать' }));
    fireEvent.click(within(anya).getByRole('button', { name: 'Записать на сбор' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    expect(await screen.findByText('Администратор отказал в записи на этот сбор.')).toBeInTheDocument();
    msg = 'camp closed';
    fireEvent.click(within(anya).getByRole('button', { name: 'Записать на сбор' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    expect(await screen.findByText('Запись на сбор закрыта.')).toBeInTheDocument();
  });
  it('двойное нажатие подтверждения отправляет один вызов', async () => {
    seed();
    let release: (v: unknown) => void = () => {};
    fake.rpc.camp_parent_register = () => new Promise(r => { release = r; });
    await openCamp();
    const anya = await section('Иванова Аня');
    fireEvent.click(within(anya).getByRole('button', { name: 'Записать' }));
    fireEvent.click(within(anya).getByRole('button', { name: 'Записать на сбор' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    await waitFor(() => expect(fake.rpcCalls('camp_parent_register')).toHaveLength(1));
    expect(within(anya).getByRole('button', { name: 'Записать на сбор' })).toBeDisabled();
    fireEvent.click(within(anya).getByRole('button', { name: 'Записать на сбор' }));
    release('cp-new');
    await screen.findByText('Ребенок записан на сбор.');
    expect(fake.rpcCalls('camp_parent_register')).toHaveLength(1);
  });
});

describe('Родитель: правка записи (условие 53)', () => {
  it('смена тарифа и комментария, срок смены тарифа показан', async () => {
    seed();
    fake.rpc.camp_parent_update = () => 'cp1';
    await openCamp();
    const petr = await section('Иванов Петр');
    fireEvent.click(within(petr).getByRole('button', { name: 'Изменить запись' }));
    expect(within(petr).getByText(/Сменить тариф можно до 20\.12\.2026/)).toBeInTheDocument();
    expect(within(within(petr).getByRole('radiogroup', { name: 'Тариф' })).getByRole('radio', { name: /Футболист/ })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(within(within(petr).getByRole('radiogroup', { name: 'Тариф' })).getByRole('radio', { name: /Вратарь/ }));
    fireEvent.change(within(petr).getByLabelText('Комментарий'), { target: { value: 'Размер M' } });
    fireEvent.click(within(petr).getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('camp_parent_update')).toHaveLength(1));
    expect(fake.rpcCalls('camp_parent_update')[0]).toEqual({ pid: 'cp1', tid: 't2', cmt: 'Размер M' });
    expect(await screen.findByText('Запись изменена.')).toBeInTheDocument();
  });
  it('срок прошел и особая сумма: ответ базы текстом', async () => {
    seed();
    let msg = 'tariff change closed';
    fake.rpc.camp_parent_update = () => ({ error: { message: msg } });
    await openCamp();
    const petr = await section('Иванов Петр');
    fireEvent.click(within(petr).getByRole('button', { name: 'Изменить запись' }));
    fireEvent.click(within(petr).getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByText('Срок смены тарифа прошел.')).toBeInTheDocument();
    msg = 'custom amount';
    fireEvent.click(within(petr).getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByText('У записи особая сумма, тариф меняет администратор.')).toBeInTheDocument();
  });
});

describe('Родитель: отмена (условие 54)', () => {
  it('подтверждение с внесенной суммой и условиями; после отмены период из ответа базы', async () => {
    seed();
    fake.rpc.camp_parent_cancel = () => ({ paid: 400, terms: { version: 2, text: 'Возврат 50%' } });
    await openCamp();
    const petr = await section('Иванов Петр');
    fireEvent.click(within(petr).getByRole('button', { name: 'Отменить запись' }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText(/400 ₾/)).toBeInTheDocument();
    expect(within(dlg).getByText(/Возврат полный/)).toBeInTheDocument();
    expect(fake.rpcCalls('camp_parent_cancel')).toHaveLength(0);
    fireEvent.click(within(dlg).getByRole('button', { name: 'Отменить запись' }));
    await waitFor(() => expect(fake.rpcCalls('camp_parent_cancel')[0]).toEqual({ pid: 'cp1' }));
    expect(await screen.findByText(/Запись отменена/)).toBeInTheDocument();
    expect(screen.getByText(/Условия на сегодня: Возврат 50%/)).toBeInTheDocument();
    expect(screen.getByText(/Сумму возврата определяет администратор/)).toBeInTheDocument();
  });
  it('уже отменена: ответ базы текстом', async () => {
    seed();
    fake.rpc.camp_parent_cancel = () => ({ error: { message: 'already cancelled' } });
    await openCamp();
    const petr = await section('Иванов Петр');
    fireEvent.click(within(petr).getByRole('button', { name: 'Отменить запись' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отменить запись' }));
    expect(await screen.findByText('Запись уже отменена.')).toBeInTheDocument();
  });
});

describe('Родитель: документы (условие 55)', () => {
  it('записанному участнику список документов и открытие по ссылке camp-docs', async () => {
    seed();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ url: 'https://files.test/d1?token=1' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const win = { location: { href: '' }, opener: 'x', close: vi.fn() };
    const open = vi.fn(() => win);
    vi.stubGlobal('open', open);
    await openCamp();
    const docs = await section('Документы');
    expect(within(docs).getByText(/Памятка/)).toBeInTheDocument();
    expect(fake.rpcCalls('camp_documents_list')[0]).toEqual({ cid: 'c1' });
    fireEvent.click(within(docs).getByRole('button', { name: 'Открыть' }));
    await waitFor(() => expect(win.location.href).toBe('https://files.test/d1?token=1'));
    expect(open).toHaveBeenCalledWith('', '_blank');
    expect(win.opener).toBeNull();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://fake.supabase/functions/v1/camp-docs');
    expect(JSON.parse(String(init.body))).toEqual({ action: 'link', id: 'd1' });
  });
  it('окно заблокировано: показывается ссылка «Открыть файл»', async () => {
    seed();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ url: 'https://files.test/d1?token=1' }), { status: 200 })));
    vi.stubGlobal('open', vi.fn(() => null));
    await openCamp();
    const docs = await section('Документы');
    fireEvent.click(within(docs).getByRole('button', { name: 'Открыть' }));
    const a = await within(docs).findByRole('link', { name: 'Открыть файл' });
    expect(a).toHaveAttribute('href', 'https://files.test/d1?token=1');
  });
  it('без записанного участника список документов не запрашивается', async () => {
    seed();
    await openCamp('Летний лагерь 2026');
    await section('Иванов Петр');
    expect(fake.rpcCalls('camp_documents_list')).toHaveLength(0);
    expect(screen.queryByRole('region', { name: 'Документы' })).not.toBeInTheDocument();
  });
});

describe('Родитель: чат сбора (#989, Ч3 и Ч5)', () => {
  it('записанный видит кнопку', async () => {
    seed();
    fake.rpc.camp_chat_get = () => 'https://t.me/+abc';
    await openCamp();
    expect(await screen.findByRole('link', { name: 'Перейти в чат сбора' })).toHaveAttribute('href', 'https://t.me/+abc');
    expect(fake.rpcCalls('camp_chat_get')).toEqual([{ cid: 'c1' }]);
  });
  it('без записи ссылка даже не запрашивается', async () => {
    seed();
    await openCamp('Летний лагерь 2026');
    await section('Иванов Петр');
    expect(fake.rpcCalls('camp_chat_get')).toHaveLength(0);
    expect(screen.queryByRole('link', { name: 'Перейти в чат сбора' })).toBeNull();
  });
});

describe('Родитель: ошибки загрузки (условие 56)', () => {
  it('ошибка списка: текст и «Повторить»', async () => {
    seed();
    fake.errors.camps = 'boom';
    render(<ParentCamps />);
    expect(await screen.findByRole('button', { name: 'Повторить' })).toBeInTheDocument();
    fake.errors = {};
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Зимний лагерь')).toBeInTheDocument();
  });
});

describe('Родитель: сбой источника не выдается за «ничего нет» (условия 82-85, приемка #602)', () => {
  it('условия отмены не загрузились: текст и «Повторить», в подтверждении отмены это сказано; после повтора условия на месте (83)', async () => {
    seed();
    fake.errors.camp_cancel_terms = 'boom';
    await openCamp();
    const terms = await section('Условия отмены');
    expect(within(terms).getByText('Не удалось загрузить условия отмены')).toBeInTheDocument();
    const petr = await section('Иванов Петр');
    fireEvent.click(within(petr).getByRole('button', { name: 'Отменить запись' }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText(/Условия отмены не удалось загрузить/)).toBeInTheDocument();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Отмена' }));
    fake.errors = {};
    fireEvent.click(within(terms).getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText(/Возврат полный/)).toBeInTheDocument();
    expect(screen.queryByText('Не удалось загрузить условия отмены')).not.toBeInTheDocument();
  });
  it('условий действительно нет: блока нет и сообщения об ошибке нет (83)', async () => {
    seed();
    fake.db.camp_cancel_terms = [];
    await openCamp();
    await section('Иванов Петр');
    expect(screen.queryByRole('region', { name: 'Условия отмены' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Не удалось загрузить условия/)).not.toBeInTheDocument();
  });
  it('документы не загрузились: текст и «Повторить», после повтора список (84)', async () => {
    seed();
    let fail = true;
    fake.rpc.camp_documents_list = () => (fail ? { error: { message: 'boom' } } : [{ id: 'd1', title: 'Памятка', version: 2, size_bytes: 1000, ready_at: '2026-11-02T10:00:00Z' }]);
    await openCamp();
    const docs = await section('Документы');
    expect(within(docs).getByText('Не удалось загрузить документы')).toBeInTheDocument();
    expect(within(docs).queryByText(/Памятка/)).not.toBeInTheDocument();
    fail = false;
    fireEvent.click(within(docs).getByRole('button', { name: 'Повторить' }));
    await waitFor(() => expect(screen.getByText(/Памятка/)).toBeInTheDocument());
    expect(screen.queryByText('Не удалось загрузить документы')).not.toBeInTheDocument();
  });
  it('документов действительно нет: блока нет (84)', async () => {
    seed();
    fake.rpc.camp_documents_list = () => [];
    await openCamp();
    await section('Иванов Петр');
    await waitFor(() => expect(fake.rpcCalls('camp_documents_list')).toHaveLength(1));
    expect(screen.queryByRole('region', { name: 'Документы' })).not.toBeInTheDocument();
  });
  it('запись: вызов отклонен целиком, понятный текст, кнопка снова доступна (85)', async () => {
    seed();
    fake.rpc.camp_parent_register = () => Promise.reject(new Error('Failed to fetch'));
    await openCamp();
    const anya = await section('Иванова Аня');
    fireEvent.click(within(anya).getByRole('button', { name: 'Записать' }));
    fireEvent.click(within(anya).getByRole('button', { name: 'Записать на сбор' }));
    const dlg = await screen.findByRole('dialog');
    fireEvent.click(within(dlg).getByRole('button', { name: 'Записать' }));
    expect(await screen.findByText('Не удалось выполнить действие. Проверьте соединение и повторите.')).toBeInTheDocument();
    expect(within(anya).getByRole('button', { name: 'Записать на сбор' })).not.toBeDisabled();
  });
  it('отмена: вызов отклонен целиком, понятный текст (85)', async () => {
    seed();
    fake.rpc.camp_parent_cancel = () => Promise.reject(new Error('Failed to fetch'));
    await openCamp();
    const petr = await section('Иванов Петр');
    fireEvent.click(within(petr).getByRole('button', { name: 'Отменить запись' }));
    const dlg = await screen.findByRole('dialog');
    fireEvent.click(within(dlg).getByRole('button', { name: 'Отменить запись' }));
    expect(await screen.findByText('Не удалось выполнить действие. Проверьте соединение и повторите.')).toBeInTheDocument();
    expect(within(petr).getByRole('button', { name: 'Отменить запись' })).not.toBeDisabled();
  });
  it('открытие документа: сбой сети дает понятный текст (85)', async () => {
    seed();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('Failed to fetch'); }));
    vi.stubGlobal('open', vi.fn(() => ({ location: { href: '' }, opener: 'x', close: vi.fn() })));
    await openCamp();
    const docs = await section('Документы');
    fireEvent.click(within(docs).getByRole('button', { name: 'Открыть' }));
    expect(await within(docs).findByText('Нет связи с сервером. Попробуйте еще раз.')).toBeInTheDocument();
  });
  it('начальная загрузка карточки отклонена целиком: экран ошибки с «Повторить», а не вечная загрузка (85)', async () => {
    seed();
    fake.rpc.camp_seats = () => Promise.reject(new Error('Failed to fetch'));
    render(<ParentCamps />);
    fireEvent.click(await screen.findByText('Зимний лагерь'));
    expect(await screen.findByRole('button', { name: 'Повторить' })).toBeInTheDocument();
    fake.rpc.camp_seats = () => 5;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Свободно мест: 5')).toBeInTheDocument();
  });
});

describe('Родитель: кнопка «Назад» (правка 1, docs/UI_FIXES_2026-11-16_ACCEPTANCE.md)', () => {
  const tg = (on: boolean) => {
    const w = window as unknown as { Telegram?: unknown };
    if (on) w.Telegram = { WebApp: { initData: 'query_id=1', BackButton: { show() {}, hide() {}, onClick() {}, offClick() {} }, themeParams: {} } };
    else delete w.Telegram;
  };
  it('в Telegram своих кнопок «Назад» нет ни в списке, ни в карточке', async () => {
    seed();
    tg(true);
    try {
      render(<ParentCamps onBack={() => undefined} />);
      expect(await screen.findByText('Зимний лагерь')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: /Назад|Сборы/ })).toBeNull();
      fireEvent.click(screen.getByText('Зимний лагерь'));
      await screen.findByRole('heading', { name: 'Зимний лагерь' });
      expect(screen.queryByRole('button', { name: /Назад|← Сборы/ })).toBeNull();
    } finally { tg(false); }
  });
  it('в браузере одна кнопка «Назад» и в списке, и в карточке', async () => {
    seed();
    tg(false);
    render(<ParentCamps onBack={() => undefined} />);
    expect(await screen.findByText('Зимний лагерь')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Назад' })).toHaveLength(1);
    fireEvent.click(screen.getByText('Зимний лагерь'));
    await screen.findByRole('heading', { name: 'Зимний лагерь' });
    expect(screen.getAllByRole('button', { name: 'Назад' })).toHaveLength(1);
    expect(screen.queryByText('← Сборы')).toBeNull();
  });
});

describe('Родитель: страница записи, оформление (условия 91-98, 03.12.2026)', () => {
  it('обложка с названием и датами, чипы мест, брони и оплаты (91)', async () => {
    seed();
    await openCamp();
    expect(await screen.findByText('Свободно мест: 5')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Зимний лагерь' })).toBeInTheDocument();
    expect(screen.getByText(/02\.01\.2027 — 09\.01\.2027 · Бакуриани/)).toBeInTheDocument();
    expect(screen.getByText(/Бронь 100 ₾ до 01\.12\.2026/)).toBeInTheDocument();
  });
  it('обычный сбор: блоков «Что входит» и «Рассрочка» нет, «Для семьи» нет (92, 96)', async () => {
    seed();
    await openCamp();
    await section('Тарифы');
    expect(screen.queryByRole('region', { name: 'Что входит' })).not.toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Рассрочка' })).not.toBeInTheDocument();
    expect(screen.queryByText('Для семьи')).not.toBeInTheDocument();
  });
  it('сбор surami-2027: «Что входит», «Для семьи», «Рассрочка» со ссылкой, порядок регионов (92, 93, 96, 98)', async () => {
    seed();
    fake.db.camps[0].slug = 'surami-2027';
    fake.db.camp_tariffs.push({ id: 't4', camp_id: 'c1', name: 'Футболист + 2 родителя', price: 3100, active: true });
    await openCamp();
    const inc = await section('Что входит');
    expect(within(inc).getByText('2–3 тренировки в день')).toBeInTheDocument();
    expect(within(inc).getByText('Трансфер туда и обратно включен.')).toBeInTheDocument();
    const t = await section('Тарифы');
    expect(within(t).queryByText('Для семьи')).toBeNull();
    expect(t.querySelector('.feat')).toBeNull();
    const inst = await section('Рассрочка');
    expect(within(inst).getByText('500 GEL · до 10 декабря')).toBeInTheDocument();
    expect(within(inst).getByRole('link', { name: /@coach_siordia/ })).toHaveAttribute('href', 'https://t.me/coach_siordia');
    expect(screen.getAllByRole('region').map(r => r.getAttribute('aria-label'))).toEqual(['Что входит', 'Тарифы', 'Иванов Петр', 'Иванова Аня', 'Гость Маша', 'Рассрочка', 'Условия отмены', 'Документы']);
  });
  it('записанный: полоса «внесено из суммы» (95)', async () => {
    seed();
    await openCamp();
    const petr = await section('Иванов Петр');
    const bar = within(petr).getByRole('progressbar');
    expect(bar).toHaveAttribute('aria-valuenow', '400');
    expect(bar).toHaveAttribute('aria-valuemax', '850');
    expect(within(await section('Иванова Аня')).queryByRole('progressbar')).not.toBeInTheDocument();
  });
  it('условия отмены под раскрывающимся пунктом, текст на месте (97)', async () => {
    seed();
    await openCamp();
    const terms = await section('Условия отмены');
    expect(within(terms).getByText('Условия отмены', { selector: 'summary' })).toBeInTheDocument();
    expect(within(terms).getByText(/Возврат полный/)).toBeInTheDocument();
  });
});

describe('#788: состав семьи на экране сборов', () => {
  it('берет детей только из my_children, даже если старая выборка связей даст другие данные', async () => {
    seed();
    fake.errors.player_guardians = 'старая выборка больше не используется';
    fake.rpc.my_children = () => [{ player_id: 'p2', full_name: 'Иванова Аня' }];
    await openCamp();
    expect(await screen.findByText('Иванова Аня')).toBeInTheDocument();
    expect(await screen.findByText('Гость Маша')).toBeInTheDocument();
    expect(screen.queryByText('Иванов Петр')).toBeNull();
    expect(screen.queryByText('Чужой Ребенок')).toBeNull();
    expect(fake.rpcCalls('my_children').length).toBeGreaterThan(0);
  });

  it('не добавляет детей без метаданных, сохраняет старую запись неактивного и не предлагает чужой клуб', async () => {
    seed();
    const p1 = fake.db.players.find(p => p.id === 'p1')!;
    p1.status = 'inactive';
    fake.db.players.push({ id: 'p7', club_id: 'club2', status: 'active' });
    fake.rpc.my_children = () => [
      { player_id: 'p1', full_name: 'Иванов Петр', status: 'inactive' },
      { player_id: 'p7', full_name: 'Свой ребенок другого клуба', status: 'active' },
      { player_id: 'p8', full_name: 'Связь обновилась', status: 'active' },
    ];
    await openCamp();
    const existing = await section('Иванов Петр');
    expect(within(existing).getByText('Записан')).toBeInTheDocument();
    expect(screen.queryByText('Свой ребенок другого клуба')).toBeNull();
    expect(screen.queryByText('Связь обновилась')).toBeNull();
  });

  it('корректный пустой список детей не падает и сохраняет свою гостевую запись', async () => {
    seed();
    fake.errors.players = 'метаданные не нужны, когда детей нет';
    fake.rpc.my_children = () => [];
    render(<ParentCamps />);
    expect(await screen.findByText('Гость Маша')).toBeInTheDocument();
    expect(screen.queryByText('Иванов Петр')).toBeNull();
  });

  it.each(['rpc-error', 'rpc-reject', 'players-error', 'players-reject'])('сбой %s показан как ошибка, повтор восстанавливает данные', async failure => {
    seed();
    const healthy = () => [{ player_id: 'p1', full_name: 'Иванов Петр' }, { player_id: 'p2', full_name: 'Иванова Аня' }];
    fake.rpc.my_children = healthy;
    if (failure === 'rpc-error') fake.rpc.my_children = () => ({ error: { code: '42501', message: 'private test error' } });
    if (failure === 'rpc-reject') fake.rpc.my_children = () => Promise.reject(new Error('private test error'));
    if (failure === 'players-error') fake.errors.players = 'private test error';
    if (failure === 'players-reject') fake.rejects.players = 'private test error';
    render(<ParentCamps />);
    expect(await screen.findByText('Не удалось загрузить сборы')).toBeInTheDocument();
    expect(screen.queryByText('Сборов пока нет')).toBeNull();
    expect(screen.queryByText('private test error')).toBeNull();
    delete fake.errors.players;
    delete fake.rejects.players;
    fake.rpc.my_children = healthy;
    fireEvent.click(screen.getByRole('button', { name: /Повторить/ }));
    expect(await screen.findByText('Зимний лагерь')).toBeInTheDocument();
  });
});

describe('Родитель: первоначальная дата записи (#989)', () => {
  it('показывает только сохраненную дату своей записи, не выводит дату оплаты как дату записи', async () => {
    seed();
    fake.db.camp_participants[0].registered_on = '2026-10-25';
    fake.db.camp_participants[1].registered_on = '2026-09-01';
    fake.db.camp_participants[2].registered_on = '2026-11-15';
    await openCamp();
    expect(within(await section('Иванов Петр')).getByText('запись 25.10.2026')).toBeInTheDocument();
    expect(within(await section('Гость Маша')).getByText('запись 15.11.2026')).toBeInTheDocument();
    expect(within(await section('Иванов Петр')).queryByText('запись 01.11.2026')).toBeNull();
    expect(screen.queryByText('запись 01.09.2026')).toBeNull();
    expect(within(await section('Иванова Аня')).queryByText(/^запись /)).toBeNull();
  });

  it('отсутствующая историческая дата не подменяется датой платежа', async () => {
    seed();
    fake.db.camp_participants[0].registered_on = null;
    await openCamp();
    expect(within(await section('Иванов Петр')).queryByText(/^запись /)).toBeNull();
  });
});
