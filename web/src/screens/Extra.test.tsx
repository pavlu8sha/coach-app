// @ts-expect-error в проекте нет типов node; vitest читает файл напрямую (CSS через ?raw в тестах пустой)
import { readFileSync } from 'node:fs';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fake, supabase } from '../test/fakeSupabase';
import Extra from './Extra';
import { setLangForTests } from '../i18n';

const future = '2099-01-10';
function seed() {
  fake.db.extra_sessions = [{ id: 'e1', starts_on: future, amount: 20, place: 'Зал', extra_bookings: [] }];
  fake.db.extra_bookings = [
    { session_id: 'e1', player_id: 'p1', paid: false, attended: null, paid_amount: null, method: null, players: { full_name: 'Иванов Петр' } },
    { session_id: 'e1', player_id: 'p2', paid: true, attended: true, paid_amount: 20, method: 'Наличные', players: { full_name: 'Сидоров Ян' } },
    { session_id: 'old', player_id: 'p1', paid: false, extra_sessions: { starts_on: '2020-01-01', amount: 20 }, players: { full_name: 'Иванов Петр' } },
  ];
  fake.db.extra_sessions[0].extra_bookings = fake.db.extra_bookings.filter(b => b.session_id === 'e1');
}

const moneyRows = [
  { session_id: 'e1', player_id: 'p1', paid: false, paid_amount: null, method: null },
  { session_id: 'e1', player_id: 'p2', paid: true, paid_amount: 0, method: null },
];
const waiverFact = { session_id: 'e1', player_id: 'p2' };
describe('«Дополнительные»: совместимость чтения до миграции освобождений', () => {
  it('до миграции нет RPC: читает старые колонки, список/карточка/долги доступны, снять и закрыть без оплаты нельзя', async () => {
    seed();
    const reads = vi.spyOn(supabase, 'from');
    render(<Extra />);
    expect(await screen.findByText('Записано: 2, оплатили: 1')).toBeInTheDocument();
    expect(fake.rpcCalls('service_waive_state')).toEqual([{ p_kind: 'extra', p_session_ids: ['e1'], p_include_details: false, p_include_payments: true }]);
    fireEvent.click(screen.getByText('10.01.2099 · 20 ₾'));
    expect(await screen.findByRole('button', { name: 'Отметить оплату' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Закрыть без оплаты' })).toBeNull();
    fake.rpc.extra_set_attended = ({ p, was }) => { fake.db.extra_bookings.find(b => b.player_id === p && b.session_id === 'e1')!.attended = was; return null; };
    fireEvent.click(screen.getByRole('button', { name: 'Был', pressed: false }));
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Был', pressed: true })).toHaveLength(2));
    expect(reads.mock.calls.filter(c => c[0] === 'extra_bookings')).toHaveLength(2);
    expect(fake.rpcCalls('service_waive_state').filter(a => a.p_include_details)).toEqual([
      { p_kind: 'extra', p_session_ids: ['e1'], p_include_details: true, p_include_payments: true },
      { p_kind: 'extra', p_session_ids: ['e1'], p_include_details: true, p_include_payments: true },
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    fireEvent.click(await screen.findByRole('tab', { name: 'Долги' }));
    expect(await screen.findByRole('button', { name: /Наличные: Иванов Петр/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Без оплаты: Иванов Петр/ })).toBeNull();
    expect(screen.queryByText(/0035/)).toBeNull();
  });

  it.each([
    { code: '42501', message: 'permission denied for service_waive_state' },
    { code: 'PGRST202', message: 'Could not find the function public.something_else() in the schema cache' },
  ])('обычная ошибка метаданных ($code) не превращается в оплаченные записи или отсутствие миграции', async error => {
    seed();
    fake.rpc.service_waive_state = () => ({ error });
    render(<Extra />);
    expect(await screen.findByText('Не удалось загрузить тренировки')).toBeInTheDocument();
    expect(screen.queryByText(/0035|Записано:|Тренировок нет/)).toBeNull();
    fake.rpc.service_waive_state = () => ({ readable: ['e1'], manageable: [], rows: [waiverFact], payments: moneyRows });
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Записано: 2, оплатили: 0, без оплаты: 1')).toBeInTheDocument();
  });

  it('ошибка карточки скрывает неизвестные платежи, повтор восстанавливает статус из RPC без раскрытия лишнего', async () => {
    seed();
    fake.rpc.service_waive_state = ({ p_include_details }) => p_include_details
      ? ({ error: { code: '42501', message: 'forbidden' } })
      : ({ readable: ['e1'], manageable: ['e1'], rows: [{ ...waiverFact, waived_reason: 'individual', waived_comment: 'Проверка приватности' }], payments: moneyRows });
    render(<Extra />);
    fireEvent.click(await screen.findByText('10.01.2099 · 20 ₾'));
    expect(await screen.findByRole('button', { name: 'Повторить' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Отменить оплату' })).toBeNull();
    expect(screen.queryByText('Проверка приватности')).toBeNull();
    fake.rpc.service_waive_state = () => ({ readable: ['e1'], manageable: [], rows: [waiverFact], payments: moneyRows });
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Без оплаты')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Снять закрытие' })).toBeNull();
  });

  it('неразрешенная сессия не отображает состав, суммы или действия', async () => {
    seed();
    fake.rpc.service_waive_state = () => ({ readable: [], manageable: [], rows: [], payments: [] });
    render(<Extra />);
    expect(await screen.findByText('Записано: 2')).toBeInTheDocument();
    fireEvent.click(screen.getByText('10.01.2099 · 20 ₾'));
    expect(await screen.findByText('Нет доступа к списку участников')).toBeInTheDocument();
    expect(screen.queryByText('Иванов Петр')).toBeNull();
    expect(screen.queryByRole('button', { name: /оплат[уы]/i })).toBeNull();
    expect(fake.rpcCalls('service_waive_state')).toHaveLength(1);
  });
});

describe('#723 согласованный снимок денег и освобождений', () => {
  it.each(['ru', 'en'] as const)('снято снаружи перед входом (%s): старая строка paid=true/0 не становится оплатой', async lang => {
    setLangForTests(lang);
    seed();
    // Both list and table can still contain a stale row. The RPC is the payment source.
    Object.assign(fake.db.extra_bookings[1], { paid: true, paid_amount: 0, method: null });
    let active = true;
    fake.rpc.service_waive_state = ({ p_include_details }) => ({
      readable: ['e1'], manageable: ['e1'], rows: active ? [waiverFact] : [],
      payments: active ? moneyRows : [moneyRows[0], { ...moneyRows[1], paid: false, paid_amount: null }],
    });
    const reads = vi.spyOn(supabase, 'from');
    render(<Extra />);
    const ru = lang === 'ru';
    expect(await screen.findByText(ru ? 'Записано: 2, оплатили: 0, без оплаты: 1' : /Booked: 2, paid: 0/)).toBeInTheDocument();
    active = false;
    fireEvent.click(screen.getByText('10.01.2099 · 20 ₾'));
    const card = (await screen.findByText('Сидоров Ян')).closest('.ks-card') as HTMLElement;
    expect(await within(card).findByText(ru ? 'Не оплачено' : 'Not paid')).toBeInTheDocument();
    expect(within(card).queryByText('0 ₾')).toBeNull();
    expect(within(card).queryByRole('button', { name: ru ? 'Отменить оплату' : 'Cancel payment' })).toBeNull();
    expect(await screen.findByRole('button', { name: ru ? 'Удалить тренировку' : 'Delete session' })).toBeEnabled();
    expect(reads.mock.calls.filter(c => c[0] === 'extra_bookings')).toHaveLength(1);
    expect(fake.rpcCalls('extra_set_paid')).toEqual([]);
    setLangForTests('ru');
  });

  it.each(['ru', 'en'] as const)('при неполном снимке (%s) статус и действия ждут повтора', async lang => {
    setLangForTests(lang);
    seed();
    let complete = false;
    fake.rpc.service_waive_state = ({ p_include_details }) => ({
      readable: ['e1'], manageable: ['e1'], rows: [],
      payments: !p_include_details || complete ? moneyRows.map(p => ({ ...p, paid: false, paid_amount: null })) : moneyRows.slice(0, 1),
    });
    render(<Extra />);
    fireEvent.click(await screen.findByText('10.01.2099 · 20 ₾'));
    const ru = lang === 'ru';
    const retry = await screen.findByRole('button', { name: ru ? 'Повторить' : 'Retry' });
    expect(screen.queryByRole('button', { name: ru ? 'Отметить оплату' : 'Mark payment' })).toBeNull();
    expect(screen.getByRole('button', { name: ru ? 'Удалить тренировку' : 'Delete session' })).toBeDisabled();
    complete = true;
    fireEvent.click(retry);
    expect((await screen.findAllByRole('button', { name: ru ? 'Отметить оплату' : 'Mark payment' })).length).toBe(2);
    expect(screen.getByRole('button', { name: ru ? 'Удалить тренировку' : 'Delete session' })).toBeEnabled();
    setLangForTests('ru');
  });

  it('снятие закрытия публикует новый факт и не восстанавливает старый денежный флаг из SELECT', async () => {
    seed();
    Object.assign(fake.db.extra_bookings[1], { paid: true, paid_amount: 0, method: null });
    let active = true;
    fake.rpc.service_waive_state = () => ({
      readable: ['e1'], manageable: ['e1'], rows: active ? [waiverFact] : [],
      payments: active ? moneyRows : [moneyRows[0], { ...moneyRows[1], paid: false, paid_amount: null }],
    });
    fake.rpc.extra_set_paid = () => { active = false; return null; };
    render(<Extra />);
    fireEvent.click(await screen.findByText('10.01.2099 · 20 ₾'));
    fireEvent.click(await screen.findByRole('button', { name: 'Снять закрытие' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Снять закрытие' }));
    const card = screen.getByText('Сидоров Ян').closest('.ks-card') as HTMLElement;
    expect(await within(card).findByText('Не оплачено')).toBeInTheDocument();
    expect(within(card).queryByText('0 ₾')).toBeNull();
    expect(fake.rpcCalls('extra_set_paid')).toEqual([{ s: 'e1', p: 'p2', is_paid: false }]);
  });
});

describe('«Дополнительные»', () => {
  it('предстоящие: одна дата в заголовке, отдельная кнопка доступна по дате и цене', async () => {
    seed();
    render(<Extra />);
    const day = await screen.findByText('10.01.2099', { selector: 'summary b' });
    (day.closest('details') as HTMLDetailsElement).open = true;
    const row = await screen.findByRole('button', { name: /10\.01\.2099.*20 ₾.*Зал.*Записано: 2, оплатили: 1/ });
    expect(within(row).getByText('10.01.2099 · 20 ₾')).toHaveClass('visually-hidden');
    expect(within(row).queryByText('Отменена')).not.toBeInTheDocument();
  });
  it('прошедшие: два времени на общую дату, выбор открывает нужную тренировку', async () => {
    fake.db.extra_sessions = [
      { id: 'old1', starts_on: '2020-12-12', starts_time: '15:00:00', ends_time: '16:30:00', amount: 15, place: 'Isani', extra_bookings: [], cancelled_at: '2020-12-12' },
      { id: 'old2', starts_on: '2020-12-12', starts_time: '17:00:00', ends_time: null, amount: 12.5, place: null, extra_bookings: [] },
    ];
    render(<Extra />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Прошедшие' }));
    const day = await screen.findByText('12.12.2020', { selector: 'summary b' });
    (day.closest('details') as HTMLDetailsElement).open = true;
    const first = screen.getByRole('button', { name: /12\.12\.2020.*15:00–16:30.*15 ₾.*Isani.*Отменена/ });
    const next = screen.getByRole('button', { name: /12\.12\.2020.*17:00.*12.50 ₾.*место не указано/ });
    expect(within(first).getByText('Отменена')).toHaveClass('danger');
    fireEvent.click(next);
    expect(await screen.findByRole('heading', { name: '12.12.2020 17:00 · 12.50 ₾' })).toBeInTheDocument();
  });
  it('Б12, Б13: отступ под «Новая тренировка»; оплата справа от имени и на телефоне', async () => {
    seed();
    render(<Extra />);
    expect((await screen.findByRole('button', { name: 'Новая тренировка' })).style.marginBottom).toBe('12px');
    const css: string = readFileSync('src/styles.css', 'utf8');
    expect(css.match(/\.extra-booking-head \{[^}]*grid-template-columns: minmax\(0, 1fr\) fit-content/g)).toHaveLength(1);
    expect(css).not.toMatch(/\.extra-booking-payment \{ justify-self: start/);
  });
  it.each([['ru', 'Не оплачено', 'Не из целевой группы', 'Перевод'], ['en', 'Not paid', 'Not from the target group', 'Transfer']] as const)('детали: статус оплаты перед предупреждением (%s)', async (lang, unpaid, ineligible, method) => {
    setLangForTests(lang);
    try {
      seed();
      fake.db.extra_bookings[1].paid_amount = 125.75;
      fake.db.extra_bookings[1].method = 'Перевод';
      fake.rpc.extra_ineligible = () => [{ player_id: 'p1' }, { player_id: 'p2' }];
      render(<Extra />);
      fireEvent.click(await screen.findByText('10.01.2099 · 20 ₾'));
      for (const [name, paid] of [['Иванов Петр', false], ['Сидоров Ян', true]] as const) {
        const card = (await screen.findByText(name, { exact: true })).closest('.ks-card') as HTMLElement;
        const status = (await within(card).findByText(paid ? '125.75 ₾' : unpaid)).closest('.ks-pill')!;
        const note = await within(card).findByText(ineligible);
        expect(status).toHaveClass(paid ? 'success' : 'danger', 'dot');
        if (paid) expect(status).toHaveTextContent(method);
        expect(note).toHaveClass('warning');
        expect(status.parentElement).toHaveClass('extra-booking-payment');
        expect(note.parentElement).toHaveClass('extra-booking-note');
        expect(status.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      }
    } finally { setLangForTests(null); }
  });

  it('предстоящие: дата, сумма, место и счетчики', async () => {
    seed();
    render(<Extra />);
    expect(await screen.findByText('10.01.2099 · 20 ₾')).toBeInTheDocument();
    expect(screen.getByText('Записано: 2, оплатили: 1')).toBeInTheDocument();
  });

  it('долги: неоплаченные прошедшие тренировки по игроку', async () => {
    seed();
    render(<Extra />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Долги' }));
    expect(await screen.findByText('Иванов Петр')).toBeInTheDocument();
    expect(screen.getByText(/01.01.2020 · Дополнительная/)).toBeInTheDocument(); // видно, за какую тренировку долг
  });

  it('долг гасится из вкладки «Долги» со способом оплаты', async () => {
    seed();
    fake.rpc.extra_set_paid = () => null;
    render(<Extra />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Долги' }));
    fireEvent.click(await screen.findByRole('button', { name: /Перевод: Иванов Петр/ }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Принять оплату' }));
    await waitFor(() => expect(fake.rpcCalls('extra_set_paid')).toHaveLength(1));
    expect(fake.rpcCalls('extra_set_paid')[0]).toMatchObject({ p: 'p1', is_paid: true, mth: 'Перевод' });
  });

  it('создание: сумма с запятой превращается в число; без цели создать нельзя, с группой и приглашенным — уходят в функцию', async () => {
    seed();
    fake.db.groups = [{ id: 'g1', name: 'U9' }, { id: 'g2', name: 'U11' }];
    fake.db.players = [{ id: 'p9', full_name: 'Кузнецов Лев', status: 'active' }];
    fake.rpc.extra_create_session = () => 'new-id';
    render(<Extra />);
    fireEvent.click(await screen.findByRole('button', { name: 'Новая тренировка' }));
    fireEvent.change(screen.getByLabelText('Дата'), { target: { value: '2099-02-01' } });
    fireEvent.change(screen.getByLabelText('Сумма с игрока, ₾'), { target: { value: '12,5' } });
    expect(screen.getByRole('button', { name: 'Создать' })).toBeDisabled();
    expect(screen.getByText(/Выберите хотя бы одну группу/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('switch', { name: 'U9' }));
    fireEvent.change(screen.getByLabelText('Пригласить игрока'), { target: { value: 'Кузн' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Пригласить' }));
    fireEvent.click(screen.getByRole('button', { name: 'Создать' }));
    await waitFor(() => expect(fake.rpcCalls('extra_create_session')[0]).toMatchObject({ d: '2099-02-01', amt: 12.5, grps: ['g1'], pls: ['p9'] }));
  });

  it('цели существующей тренировки: добавление группы, убирание требует подтверждения и предупреждает о записанных', async () => {
    seed();
    fake.db.groups = [{ id: 'g1', name: 'U9' }, { id: 'g2', name: 'U11' }];
    fake.db.extra_session_groups = [{ session_id: 'e1', group_id: 'g1' }];
    fake.db.extra_session_players = [];
    fake.rpc.extra_ineligible = () => [{ player_id: 'p1' }];
    fake.rpc.extra_target_group = () => 1;
    render(<Extra />);
    fireEvent.click(await screen.findByText('10.01.2099 · 20 ₾'));
    expect(await screen.findByText('Не из целевой группы')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('switch', { name: 'U9' }));
    const btns = await screen.findAllByRole('button', { name: 'Убрать' });
    fireEvent.click(btns[btns.length - 1]);
    await waitFor(() => expect(fake.rpcCalls('extra_target_group')).toEqual([{ s: 'e1', g: 'g1', on_: false }]));
    expect(await screen.findByText(/Записанных без допуска: 1/)).toBeInTheDocument();
  });

  it.each([
    ['ru', 'Личное приглашение', 'Записать игрока', 'Игрок для приглашения', 'Игрок для записи', 'Пригласить', 'Записать'],
    ['en', 'Personal invitation', 'Book a player', 'Player to invite', 'Player to book', 'Invite', 'Book'],
  ] as const)('существующая тренировка: личное приглашение и прямая запись не смешиваются (%s)', async (lang, invite, book, inviteInput, bookInput, inviteAction, bookAction) => {
    setLangForTests(lang);
    try {
      seed();
      fake.db.groups = [{ id: 'g1', name: 'U9' }];
      fake.db.extra_session_groups = [{ session_id: 'e1', group_id: 'g1' }];
      fake.db.players = [{ id: 'p9', full_name: 'Кузнецов Лев', status: 'active' }];
      fake.rpc.extra_target_player = () => 0;
      fake.rpc.extra_add_player = () => null;
      render(<Extra />);
      fireEvent.click(await screen.findByText('10.01.2099 · 20 ₾'));

      const inviteSection = within(await screen.findByRole('region', { name: invite }));
      const bookSection = within(screen.getByRole('region', { name: book }));
      const inviteField = inviteSection.getByRole('combobox', { name: inviteInput });
      const bookField = bookSection.getByRole('combobox', { name: bookInput });
      expect(inviteField.getAttribute('placeholder')).not.toBe(bookField.getAttribute('placeholder'));
      fireEvent.change(inviteField, { target: { value: 'Кузн' } });
      expect(bookField).toHaveValue('');
      fireEvent.click(await inviteSection.findByRole('button', { name: inviteAction }));
      await waitFor(() => expect(fake.rpcCalls('extra_target_player')).toEqual([{ s: 'e1', p: 'p9', on_: true }]));
      expect(fake.rpcCalls('extra_add_player')).toEqual([]);

      fireEvent.change(bookField, { target: { value: 'Кузн' } });
      fireEvent.click(await bookSection.findByRole('button', { name: bookAction }));
      await waitFor(() => expect(fake.rpcCalls('extra_add_player')).toEqual([{ s: 'e1', p: 'p9' }]));
      expect(fake.rpcCalls('extra_target_player')).toHaveLength(1);
    } finally { setLangForTests('ru'); }
  });

  it('оплата со способом, посещение; у тренировки с оплатой удаление закрыто', async () => {
    seed();
    fake.rpc.extra_set_paid = () => null;
    fake.rpc.extra_set_attended = () => null;
    render(<Extra />);
    fireEvent.click(await screen.findByText('10.01.2099 · 20 ₾'));
    fireEvent.change(await screen.findByLabelText('Способ оплаты'), { target: { value: 'Перевод' } });
    const ivan = (await screen.findByText('Иванов Петр')).closest('.ks-card') as HTMLElement;
    fireEvent.click(within(ivan).getByRole('button', { name: 'Отметить оплату' }));
    await waitFor(() => expect(fake.rpcCalls('extra_set_paid')).toEqual([{ s: 'e1', p: 'p1', is_paid: true, mth: 'Перевод' }]));
    fireEvent.click(within(ivan).getByRole('button', { name: 'Не был' }));
    await waitFor(() => expect(fake.rpcCalls('extra_set_attended')).toEqual([{ s: 'e1', p: 'p1', was: false }]));
    expect(screen.getByRole('button', { name: 'Удалить нельзя: есть оплаты' })).toBeDisabled();
  });

  it('#1309: «Был / Не был» как в общих отметках, повторное нажатие не пишет, «Без отметки» снимает отметку', async () => {
    seed();
    fake.rpc.extra_set_attended = ({ p, was }) => { fake.db.extra_bookings.find(b => b.player_id === p && b.session_id === 'e1')!.attended = was; return null; };
    render(<Extra />);
    fireEvent.click(await screen.findByText('10.01.2099 · 20 ₾'));
    const yan = await screen.findByRole('group', { name: 'Посещение: Сидоров Ян' });
    expect(yan).toHaveClass('ks-mark', 'ks-coach-attendance-mark', 'ks-mark-inline');
    const was = within(yan).getByRole('button', { name: 'Был' });
    const absent = within(yan).getByRole('button', { name: 'Не был' });
    expect(was.closest('.ks-coach-attendance-actions')).toContainElement(absent);
    expect(was).toHaveClass('mk', 'present', 'on');
    expect(was).toHaveAttribute('aria-pressed', 'true');
    expect(absent).toHaveAttribute('aria-pressed', 'false');
    expect(within(yan).queryByRole('tab')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Был(а)' })).toBeNull();
    // У участника без отметки кнопки сброса нет
    expect(within(screen.getByRole('group', { name: 'Посещение: Иванов Петр' })).queryByRole('button', { name: 'Без отметки' })).toBeNull();
    fireEvent.click(was);
    expect(fake.rpcCalls('extra_set_attended')).toEqual([]);
    fireEvent.click(within(yan).getByRole('button', { name: 'Без отметки' }));
    await waitFor(() => expect(fake.rpcCalls('extra_set_attended')).toEqual([{ s: 'e1', p: 'p2', was: null }]));
    await waitFor(() => expect(within(screen.getByRole('group', { name: 'Посещение: Сидоров Ян' })).queryByRole('button', { name: 'Без отметки' })).toBeNull());
    expect(within(screen.getByRole('group', { name: 'Посещение: Сидоров Ян' })).getByRole('button', { name: 'Был' })).toHaveAttribute('aria-pressed', 'false');
  });

  it('#1309: английский интерфейс — Present / Absent / No mark', async () => {
    setLangForTests('en');
    try {
      seed();
      render(<Extra />);
      fireEvent.click(await screen.findByText('10.01.2099 · 20 ₾'));
      const yan = await screen.findByRole('group', { name: 'Attendance: Сидоров Ян' });
      expect(within(yan).getByRole('button', { name: 'Present' })).toHaveAttribute('aria-pressed', 'true');
      expect(within(yan).getByRole('button', { name: 'Absent' })).toBeInTheDocument();
      expect(within(yan).getByRole('button', { name: 'No mark' })).toBeInTheDocument();
    } finally { setLangForTests('ru'); }
  });

  it('время тренировки: начало и окончание сохраняются отдельно; ошибка базы — понятным текстом', async () => {
    seed();
    fake.rpc.extra_set_time = () => null;
    render(<Extra />);
    fireEvent.click(await screen.findByText('10.01.2099 · 20 ₾'));
    fireEvent.change(await screen.findByLabelText('Начало'), { target: { value: '19:00' } });
    fireEvent.change(screen.getByLabelText('Окончание'), { target: { value: '20:30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить время' }));
    await waitFor(() => expect(fake.rpcCalls('extra_set_time')).toEqual([{ s: 'e1', t_start: '19:00', t_end: '20:30' }]));
    fake.rpc.extra_set_time = () => ({ error: { message: 'end before start' } });
    fireEvent.change(screen.getByLabelText('Окончание'), { target: { value: '18:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить время' }));
    expect(await screen.findByText('Окончание должно быть позже начала.')).toBeInTheDocument();
  });

  it('вместимость: сохраняется, перебор показывается предупреждением', async () => {
    seed();
    fake.rpc.extra_set_capacity = () => 2;
    render(<Extra />);
    fireEvent.click(await screen.findByText('10.01.2099 · 20 ₾'));
    fireEvent.change(await screen.findByLabelText(/Мест \(пусто/), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить вместимость' }));
    await waitFor(() => expect(fake.rpcCalls('extra_set_capacity')).toEqual([{ s: 'e1', cap: 1 }]));
    expect(await screen.findByText(/записано на 2 больше лимита/)).toBeInTheDocument();
  });

  it('вместимость вне 1–100 не отправляется', async () => {
    seed();
    fake.rpc.extra_set_capacity = () => 0;
    render(<Extra />);
    fireEvent.click(await screen.findByText('10.01.2099 · 20 ₾'));
    fireEvent.change(await screen.findByLabelText(/Мест \(пусто/), { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить вместимость' }));
    expect(await screen.findByText('Вместимость: число от 1 до 100.')).toBeInTheDocument();
    expect(fake.rpcCalls('extra_set_capacity')).toEqual([]);
  });

  it('отмена: подтверждение, затем extra_cancel_session с причиной; дата с оплатами редактируема', async () => {
    seed();
    fake.rpc.extra_cancel_session = () => null;
    render(<Extra />);
    fireEvent.click(await screen.findByText('10.01.2099 · 20 ₾'));
    expect(await screen.findByLabelText('Дата')).not.toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Причина/), { target: { value: 'Дождь' } });
    fireEvent.click(screen.getByRole('button', { name: 'Отменить тренировку' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Отменить тренировку', hidden: false, description: undefined }).catch(() => screen.getAllByRole('button', { name: 'Отменить тренировку' }).slice(-1)[0]));
    await waitFor(() => expect(fake.rpcCalls('extra_cancel_session')).toEqual([{ s: 'e1', p_reason: 'Дождь' }]));
  });

  it('отмена отклонена из-за отметки «Был»: понятное сообщение, экран остается (#630)', async () => {
    seed();
    fake.rpc.extra_cancel_session = () => ({ error: { message: 'attendance marked' } });
    render(<Extra />);
    fireEvent.click(await screen.findByText('10.01.2099 · 20 ₾'));
    fireEvent.click(await screen.findByRole('button', { name: 'Отменить тренировку' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Отменить тренировку' }).slice(-1)[0]);
    expect(await screen.findByText(/Сначала нажмите «Без отметки»/)).toBeInTheDocument();
  });

  it('отмененная тренировка: пометка в списке, в карточке нет управления записями', async () => {
    seed();
    fake.db.extra_sessions[0].cancelled_at = '2099-01-01T00:00:00Z';
    fake.db.extra_sessions[0].cancel_reason = 'Дождь';
    render(<Extra />);
    expect(await screen.findByText('Отменена')).toHaveClass('ks-pill', 'danger');
    fireEvent.click(screen.getByText('10.01.2099 · 20 ₾'));
    expect(await screen.findByText(/Тренировка отменена: Дождь/)).toBeInTheDocument();
    expect(screen.queryByText('Записать игрока')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Отметить оплату' })).toBeNull();
  });

  it('shows a danger badge only for cancelled sessions in English', async () => {
    seed();
    fake.db.extra_sessions.push({ ...fake.db.extra_sessions[0], id: 'e2', place: 'Cancelled fixture', cancelled_at: '2099-01-01T00:00:00Z' });
    setLangForTests('en');
    try {
      render(<Extra />);
      expect(await screen.findByRole('button', { name: /Cancelled fixture.*Cancelled/ })).toBeEnabled();
      expect(screen.getByText('Cancelled')).toHaveClass('ks-pill', 'danger');
      expect(within(screen.getByRole('button', { name: /Зал/ })).queryByText('Cancelled')).not.toBeInTheDocument();
    } finally {
      setLangForTests(null);
    }
  });

  it('#1302: в английском интерфейсе подписи Cash / Transfer, а в запрос уходит способ из справочника', async () => {
    seed();
    fake.rpc.extra_set_paid = () => null;
    setLangForTests('en');
    try {
      render(<Extra />);
      fireEvent.click(await screen.findByText('10.01.2099 · 20 ₾'));
      const select = await screen.findByLabelText('Payment method');
      expect(within(select).getByRole('option', { name: 'Cash' })).toHaveValue('Наличные');
      expect(within(select).getByRole('option', { name: 'Transfer' })).toHaveValue('Перевод');
      fireEvent.change(select, { target: { value: 'Перевод' } });
      const ivan = (await screen.findByText('Иванов Петр')).closest('.ks-card') as HTMLElement;
      fireEvent.click(within(ivan).getByRole('button', { name: 'Mark payment' }));
      await waitFor(() => expect(fake.rpcCalls('extra_set_paid')).toEqual([{ s: 'e1', p: 'p1', is_paid: true, mth: 'Перевод' }]));
    } finally {
      setLangForTests(null);
    }
  });

  it('#1302: долг в английском интерфейсе гасится кнопкой Cash со способом из справочника', async () => {
    seed();
    fake.rpc.extra_set_paid = () => null;
    setLangForTests('en');
    try {
      render(<Extra />);
      fireEvent.click(await screen.findByRole('tab', { name: 'Debts' }));
      const cash = await screen.findByRole('button', { name: /^Cash: Иванов Петр/ });
      expect(cash).toHaveTextContent('Cash');
      expect(screen.getByRole('button', { name: /^Transfer: Иванов Петр/ })).toHaveTextContent('Transfer');
      fireEvent.click(cash);
      const dialog = await screen.findByRole('dialog');
      expect(within(dialog).getByText('Cash')).toBeInTheDocument();
      fireEvent.click(within(dialog).getByRole('button', { name: 'Accept payment' }));
      await waitFor(() => expect(fake.rpcCalls('extra_set_paid')).toHaveLength(1));
      expect(fake.rpcCalls('extra_set_paid')[0]).toMatchObject({ p: 'p1', is_paid: true, mth: 'Наличные' });
    } finally {
      setLangForTests(null);
    }
  });

  it('очередь ожидания видна администратору в карточке тренировки', async () => {
    seed();
    fake.rpc.waitlist_session = () => [{ pos: 1, player_id: 'p9', name: 'Кузнецов Лев' }];
    render(<Extra />);
    fireEvent.click(await screen.findByText('10.01.2099 · 20 ₾'));
    expect(await screen.findByText('Очередь ожидания')).toBeInTheDocument();
    expect(screen.getByText('Кузнецов Лев')).toBeInTheDocument();
  });
});

// Часовой пояс «телефона» в тестах: переменная TZ процесса Node (типов node в проекте нет).
const env = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process.env;
// #1303: сегодняшнее занятие не уходит в «Прошедшие» до окончания; граница по времени Тбилиси.
describe('«Дополнительные»: сегодняшнее занятие по времени окончания (#1303)', () => {
  const tz = env.TZ;
  afterEach(() => { vi.useRealTimers(); env.TZ = tz; });
  const clock = (tbilisi: string) => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(`${tbilisi}+04:00`)); };
  const session = (id: string, starts_on: string, starts_time: string | null, ends_time: string | null, place: string) =>
    ({ id, starts_on, starts_time, ends_time, amount: 20, place, extra_bookings: [] });
  function seedDay() {
    fake.db.extra_sessions = [
      session('m', '2026-12-19', '10:00:00', '11:00:00', 'Утро'),
      session('e', '2026-12-19', '18:00:00', '19:30:00', 'Вечер'),
      session('n', '2026-12-19', '20:00:00', null, 'Без окончания'),
      session('y', '2026-12-18', '18:00:00', '19:00:00', 'Вчера'),
      session('t', '2026-12-20', '09:00:00', '10:00:00', 'Завтра'),
    ];
    fake.db.extra_bookings = [];
  }
  // Места в порядке показа на экране
  const places = () => {
    const text = document.body.textContent ?? '';
    return ['Утро', 'Вечер', 'Без окончания', 'Вчера', 'Завтра'].filter(p => text.includes(p)).sort((a, b) => text.indexOf(a) - text.indexOf(b));
  };
  async function show(tab: 'Предстоящие' | 'Прошедшие') {
    if (tab === 'Прошедшие') fireEvent.click(await screen.findByRole('tab', { name: 'Прошедшие' }));
    await waitFor(() => expect(screen.queryByText(/Загрузка|Loading/)).toBeNull());
    await screen.findAllByText(/Записано: 0/);
    document.querySelectorAll('details').forEach(d => { d.open = true; });
  }

  it('до начала (12:00): вечернее и без окончания в «Предстоящих», утреннее уже в «Прошедших»', async () => {
    seedDay();
    clock('2026-12-19T12:00:00');
    render(<Extra />);
    await show('Предстоящие');
    expect(places()).toEqual(['Вечер', 'Без окончания', 'Завтра']);
    expect(screen.queryByText('Идет')).toBeNull();
    await show('Прошедшие');
    expect(places()).toEqual(['Утро', 'Вчера']);
  });

  it('во время занятия (18:30): вечернее в «Предстоящих» с пометкой «Идет»', async () => {
    seedDay();
    clock('2026-12-19T18:30:00');
    render(<Extra />);
    await show('Предстоящие');
    expect(places()).toEqual(['Вечер', 'Без окончания', 'Завтра']);
    expect(screen.getAllByText('Идет')).toHaveLength(1);
    expect(screen.getByText('Идет').closest('.ks-row, button, li, div')?.textContent).toContain('Вечер');
  });

  it('после окончания (19:30): вечернее в «Прошедших»; без окончания до конца дня в «Предстоящих»', async () => {
    seedDay();
    clock('2026-12-19T19:30:00');
    render(<Extra />);
    await show('Предстоящие');
    expect(places()).toEqual(['Без окончания', 'Завтра']);
    await show('Прошедшие');
    expect(places()).toEqual(['Вечер', 'Утро', 'Вчера']);
  });

  it('телефон в другом часовом поясе: граница дня по Тбилиси, а не по телефону', async () => {
    seedDay();
    env.TZ = 'America/New_York';
    clock('2026-12-20T01:00:00'); // в Нью-Йорке еще 19.12, 16:00
    render(<Extra />);
    await show('Предстоящие');
    expect(places()).toEqual(['Завтра']);
    await show('Прошедшие');
    expect(places()).toEqual(['Без окончания', 'Вечер', 'Утро', 'Вчера']); // в «Прошедших» поздние выше
  });

  it('«Долги» не меняются: неоплаченная запись на сегодня видна как раньше (логика оплаты не тронута)', async () => {
    seedDay();
    fake.db.extra_bookings = [{ session_id: 'e', player_id: 'p1', paid: false, extra_sessions: { starts_on: '2026-12-19', amount: 20, place: 'Вечер' }, players: { full_name: 'Иванов Петр' } }];
    clock('2026-12-19T12:00:00');
    render(<Extra />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Долги' }));
    expect(await screen.findByText('Иванов Петр')).toBeInTheDocument();
  });
});

describe('#1277: список записавшихся', () => {
  const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
  const copyRu = 'Скопировать список записавшихся';
  const clipboard = (value: { writeText?: (text: string) => Promise<void> } | undefined) =>
    Object.defineProperty(navigator, 'clipboard', { value, configurable: true });
  const openSession = async () => {
    render(<Extra />);
    fireEvent.click(await screen.findByText('10.01.2099 · 20 ₾'));
    await waitFor(() => expect(screen.queryByText(/Загружаем список участников|Loading participant|Проверяем статусы оплаты|Checking payment/i)).toBeNull());
  };

  afterEach(() => {
    setLangForTests(null);
    if (original) Object.defineProperty(navigator, 'clipboard', original);
    else Reflect.deleteProperty(navigator, 'clipboard');
  });

  it.each([
    ['ru', 'Записанные', copyRu, 'Скопировано'],
    ['en', 'Booked', 'Copy the list of booked players', 'Copied'],
  ] as const)('копирует только имена записанных детей в порядке экрана (%s)', async (lang, heading, copy, copied) => {
    setLangForTests(lang);
    seed();
    fake.db.extra_sessions[0].extra_bookings.reverse();
    fake.db.extra_sessions[0].extra_bookings.push({ player_id: 'missing', paid: false, players: null });
    fake.db.extra_session_players = [{ session_id: 'e1', player_id: 'invited', players: { full_name: 'Приглашенный Игрок' } }];
    fake.rpc.waitlist_session = () => [{ pos: 1, player_id: 'wait', name: 'Игрок В Очереди' }];
    let resolve!: () => void;
    const writeText = vi.fn(() => new Promise<void>(done => { resolve = done; }));
    clipboard({ writeText });

    await openSession();
    expect(await screen.findByText('Приглашенный Игрок')).toBeInTheDocument();
    expect(await screen.findByText('Игрок В Очереди')).toBeInTheDocument();
    const button = screen.getByRole('button', { name: copy });
    expect(screen.getByRole('heading', { name: heading }).nextElementSibling).toBe(button);
    expect(button).toHaveClass('ks-btn', 'secondary');
    const calls = [...fake.calls];
    fireEvent.click(button);
    expect(writeText).toHaveBeenCalledExactlyOnceWith('1 — Иванов Петр\n2 — Сидоров Ян');
    expect(button).toBeDisabled();
    expect(screen.queryByRole('status')).toBeNull();
    resolve();
    expect(await screen.findByRole('button', { name: copied })).toBeEnabled();
    expect(screen.getByRole('status')).toHaveTextContent(copied);
    expect(fake.calls).toEqual(calls);
  });

  it.each(['пустая', 'отмененная'])('не показывает копирование: %s тренировка', async state => {
    seed();
    const session = fake.db.extra_sessions[0];
    if (state === 'пустая') { session.extra_bookings = []; fake.db.extra_bookings = []; }
    else session.cancelled_at = '2099-01-01T00:00:00Z';
    clipboard({ writeText: vi.fn() });
    await openSession();
    expect(screen.getByRole('heading', { name: 'Записанные' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: copyRu })).not.toBeInTheDocument();
  });

  it.each([
    [undefined, 'ru', copyRu, 'Не удалось скопировать список.'],
    [{}, 'en', 'Copy the list of booked players', "Couldn't copy the list."],
  ] as const)('показывает ошибку, если буфер недоступен (%j, %s)', async (value, lang, copy, error) => {
    setLangForTests(lang);
    seed();
    clipboard(value);
    await openSession();
    fireEvent.click(screen.getByRole('button', { name: copy }));
    expect(await screen.findByRole('alert')).toHaveTextContent(error);
    expect(screen.queryByRole('status')).toBeNull();
    expect(screen.getByRole('button', { name: copy })).toBeEnabled();
  });

  it('отклоненная запись в буфер показывает ошибку, успешный повтор ее убирает', async () => {
    seed();
    const writeText = vi.fn<(text: string) => Promise<void>>()
      .mockRejectedValueOnce(new DOMException('denied', 'NotAllowedError'))
      .mockResolvedValueOnce(undefined);
    clipboard({ writeText });
    await openSession();
    fireEvent.click(screen.getByRole('button', { name: copyRu }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось скопировать список.');
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: copyRu }));
    expect(await screen.findByRole('button', { name: 'Скопировано' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(writeText).toHaveBeenCalledTimes(2);
  });

  const removeFirst = () => {
    fake.rpc.extra_remove_player = () => {
      fake.db.extra_bookings = fake.db.extra_bookings.filter(b => b.player_id !== 'p1');
      return null;
    };
    const row = screen.getByText('Иванов Петр').closest('.ks-card') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Убрать' }));
  };

  it('после удаления ждет свежий список и не подтверждает старое копирование', async () => {
    seed();
    let finishOldCopy!: () => void;
    const writeText = vi.fn<(text: string) => Promise<void>>()
      .mockImplementationOnce(() => new Promise<void>(done => { finishOldCopy = done; }))
      .mockResolvedValueOnce(undefined);
    clipboard({ writeText });
    await openSession();
    fireEvent.click(screen.getByRole('button', { name: copyRu }));
    expect(writeText).toHaveBeenCalledExactlyOnceWith('1 — Иванов Петр\n2 — Сидоров Ян');

    const fresh = fake.hold('extra_bookings');
    removeFirst();
    await waitFor(() => expect(fake.holds.extra_bookings).toHaveLength(0));
    const copy = screen.getByRole('button', { name: copyRu });
    expect(copy).toBeDisabled();
    expect(screen.getByText('Иванов Петр')).toBeInTheDocument();
    fireEvent.click(copy);
    expect(writeText).toHaveBeenCalledTimes(1);

    fresh.release();
    await waitFor(() => expect(copy).toBeEnabled());
    expect(screen.queryByText('Иванов Петр')).not.toBeInTheDocument();
    await act(async () => { finishOldCopy(); });
    expect(screen.queryByRole('status')).toBeNull();
    fireEvent.click(copy);
    expect(await screen.findByRole('button', { name: 'Скопировано' })).toBeInTheDocument();
    expect(writeText).toHaveBeenLastCalledWith('1 — Сидоров Ян');
  });

  it('после записи не дает копировать до загрузки списка с новым игроком', async () => {
    seed();
    fake.db.players = [{ id: 'p3', full_name: 'Кузнецов Лев', status: 'active' }];
    fake.rpc.extra_add_player = () => {
      fake.db.extra_bookings.push({ session_id: 'e1', player_id: 'p3', paid: false, players: { full_name: 'Кузнецов Лев' } });
      return null;
    };
    const writeText = vi.fn().mockResolvedValue(undefined);
    clipboard({ writeText });
    await openSession();
    fireEvent.change(screen.getByLabelText('Игрок для записи'), { target: { value: 'Кузн' } });
    const add = await within(screen.getByRole('region', { name: 'Записать игрока' })).findByRole('button', { name: 'Записать' });
    const fresh = fake.hold('extra_bookings');
    fireEvent.click(add);
    await waitFor(() => expect(fake.holds.extra_bookings).toHaveLength(0));
    const copy = screen.getByRole('button', { name: copyRu });
    expect(copy).toBeDisabled();
    fireEvent.click(copy);
    expect(writeText).not.toHaveBeenCalled();

    fresh.release();
    await waitFor(() => expect(copy).toBeEnabled());
    fireEvent.click(copy);
    expect(await screen.findByRole('button', { name: 'Скопировано' })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledExactlyOnceWith('1 — Иванов Петр\n2 — Кузнецов Лев\n3 — Сидоров Ян');
  });

  it.each(['error', 'reject'])('сбой обновления (%s): копирование закрыто до успешного повтора чтения', async failure => {
    seed();
    const writeText = vi.fn().mockResolvedValue(undefined);
    clipboard({ writeText });
    await openSession();
    if (failure === 'error') fake.errorsNext.extra_bookings = 'technical error';
    else fake.rejectsNext.extra_bookings = 'network failure';
    removeFirst();
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось обновить список участников');
    expect(screen.queryByRole('button', { name: copyRu })).toBeNull();
    expect(writeText).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    const copy = await screen.findByRole('button', { name: copyRu });
    await waitFor(() => expect(copy).toBeEnabled());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(copy);
    expect(await screen.findByRole('button', { name: 'Скопировано' })).toBeInTheDocument();
    expect(fake.rpcCalls('extra_remove_player')).toEqual([{ s: 'e1', p: 'p1' }]);
    expect(writeText).toHaveBeenCalledExactlyOnceWith('1 — Сидоров Ян');
  });

  it('ожидание снимка после отметки не позволяет скопировать устаревший состав', async () => {
    seed();
    const writeText = vi.fn().mockResolvedValue(undefined);
    clipboard({ writeText });
    await openSession();
    const oldRead = fake.hold('extra_bookings');
    const row = screen.getByText('Иванов Петр').closest('.ks-card') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Не был' }));
    await waitFor(() => expect(fake.holds.extra_bookings).toHaveLength(0));
    const copy = screen.getByRole('button', { name: copyRu });
    expect(copy).toBeDisabled();
    fireEvent.click(copy);
    expect(writeText).not.toHaveBeenCalled();
    fake.db.extra_bookings = fake.db.extra_bookings.filter(b => b.player_id !== 'p1');
    await act(async () => { oldRead.release(); });
    await waitFor(() => expect(copy).toBeEnabled());
    fireEvent.click(copy);
    expect(writeText).toHaveBeenCalledExactlyOnceWith('1 — Сидоров Ян');
  });

  it('поздний ответ первой тренировки не меняет копирование во второй', async () => {
    seed();
    const other = { session_id: 'e2', player_id: 'p4', paid: false, players: { full_name: 'Другой Игрок' } };
    fake.db.extra_sessions.push({ ...fake.db.extra_sessions[0], id: 'e2', starts_on: '2099-01-11', extra_bookings: [other] });
    fake.db.extra_bookings.push(other);
    const writeText = vi.fn().mockResolvedValue(undefined);
    clipboard({ writeText });
    await openSession();
    const old = fake.hold('extra_bookings');
    removeFirst();
    await waitFor(() => expect(fake.holds.extra_bookings).toHaveLength(0));
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    fireEvent.click(await screen.findByText('11.01.2099 · 20 ₾'));
    expect(await screen.findByText('Другой Игрок')).toBeInTheDocument();
    await act(async () => { old.release({ error: { message: 'late failure in first session' } }); });

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: copyRu }));
    expect(await screen.findByRole('button', { name: 'Скопировано' })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledExactlyOnceWith('1 — Другой Игрок');
  });

  it.each([false, true])('при повторном открытии сверяет список после начатого ранее удаления (ответ уже пришел: %s)', async finishedBeforeOpen => {
    seed();
    const writeText = vi.fn().mockResolvedValue(undefined);
    clipboard({ writeText });
    let finishRemove!: () => void;
    fake.rpc.extra_remove_player = () => new Promise<void>(done => {
      finishRemove = () => {
        fake.db.extra_bookings = fake.db.extra_bookings.filter(b => b.player_id !== 'p1');
        done();
      };
    });
    await openSession();
    const row = screen.getByText('Иванов Петр').closest('.ks-card') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Убрать' }));
    await waitFor(() => expect(fake.rpcCalls('extra_remove_player')).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    const open = await screen.findByText('10.01.2099 · 20 ₾');
    if (finishedBeforeOpen) await act(async () => { finishRemove(); });
    const fresh = fake.hold('extra_bookings');
    fireEvent.click(open);
    const copy = screen.getByRole('button', { name: copyRu });
    expect(copy).toBeDisabled();
    fireEvent.click(copy);
    expect(writeText).not.toHaveBeenCalled();

    if (!finishedBeforeOpen) await act(async () => { finishRemove(); });
    await waitFor(() => expect(fake.holds.extra_bookings).toHaveLength(0));
    fresh.release();
    await waitFor(() => expect(copy).toBeEnabled());
    fireEvent.click(copy);
    expect(await screen.findByRole('button', { name: 'Скопировано' })).toBeInTheDocument();
    expect(writeText).toHaveBeenCalledExactlyOnceWith('1 — Сидоров Ян');
  });

  it('во время удаления нельзя нажать вторую операцию изменения состава', async () => {
    seed();
    fake.db.extra_bookings[1].paid = false;
    fake.db.extra_sessions[0].extra_bookings = fake.db.extra_bookings.filter(b => b.session_id === 'e1');
    let finish!: () => void;
    fake.rpc.extra_remove_player = () => new Promise<void>(done => { finish = done; });
    await openSession();
    const remove = screen.getAllByRole('button', { name: 'Убрать' });
    expect(remove).toHaveLength(2);
    fireEvent.click(remove[0]);
    await waitFor(() => expect(fake.rpcCalls('extra_remove_player')).toHaveLength(1));
    expect(remove[1]).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Отменить тренировку' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Удалить тренировку' })).toBeDisabled();
    fireEvent.click(remove[1]);
    await act(async () => { finish(); });
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Убрать' })[1]).toBeEnabled());
    expect(fake.rpcCalls('extra_remove_player')).toHaveLength(1);
  });

  it('если после отмены пропал ответ, перечитывает статус и не копирует список отмененной тренировки', async () => {
    seed();
    fake.rpc.extra_cancel_session = () => {
      fake.db.extra_sessions[0].cancelled_at = '2099-01-01';
      return { error: { message: 'network failure' } };
    };
    const writeText = vi.fn().mockResolvedValue(undefined);
    clipboard({ writeText });
    await openSession();
    fireEvent.click(screen.getByRole('button', { name: 'Отменить тренировку' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Отменить тренировку' }));
    await waitFor(() => expect(fake.rpcCalls('extra_cancel_session')).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole('button', { name: copyRu })).toBeNull());
    expect(writeText).not.toHaveBeenCalled();
  });

  it('быстрый показ имен не разрешает экспорт до ответа о доступе, 403 скрывает имена', async () => {
    seed();
    let finish!: (v: unknown) => void;
    fake.rpc.service_waive_state = ({ p_include_details }) => p_include_details
      ? new Promise(done => { finish = done; })
      : ({ readable: ['e1'], manageable: ['e1'], rows: [], payments: moneyRows });
    const writeText = vi.fn().mockResolvedValue(undefined);
    clipboard({ writeText });
    render(<Extra />);
    fireEvent.click(await screen.findByText('10.01.2099 · 20 ₾'));
    expect(await screen.findByText('Иванов Петр')).toBeVisible();
    const copy = screen.getByRole('button', { name: copyRu });
    expect(copy).toBeDisabled();
    fireEvent.click(copy);
    await act(async () => { finish({ error: { code: '42501', message: 'forbidden' } }); });
    expect(await screen.findByText('Нет доступа к списку участников')).toBeVisible();
    expect(screen.queryByText('Иванов Петр')).toBeNull();
    expect(screen.queryByRole('button', { name: copyRu })).toBeNull();
    expect(writeText).not.toHaveBeenCalled();
  });
});
