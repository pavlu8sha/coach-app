import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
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

async function expandDay(date: string) {
  const day = await screen.findByText(date, { selector: 'summary b' });
  fireEvent.click(day);
}

async function openSeedSession() {
  await expandDay('10.01.2099');
  fireEvent.click(await screen.findByRole('button', { name: /10\.01\.2099.*20 ₾/ }));
}

describe('«Дополнительные»', () => {
  it('предстоящие: дата, сумма, место и счетчики', async () => {
    seed();
    render(<Extra />);
    await expandDay('10.01.2099');
    const row = await screen.findByRole('button', { name: /10\.01\.2099.*20 ₾.*Зал.*Записано 2.*Оплатили 1/ });
    expect(within(row).getByText('10.01.2099')).toHaveClass('visually-hidden');
    expect(within(row).queryByText('Отменена')).not.toBeInTheDocument();
  });

  it('прошедшие: общая дата и две тренировки с разным временем, клик открывает нужную', async () => {
    fake.db.extra_sessions = [
      { id: 'old1', starts_on: '2020-12-12', starts_time: '15:00:00', ends_time: '16:30:00', amount: 15, place: 'Isani', extra_bookings: [], cancelled_at: '2020-12-12' },
      { id: 'old2', starts_on: '2020-12-12', starts_time: '17:00:00', ends_time: null, amount: 12.5, place: null, extra_bookings: [] },
    ];
    render(<Extra />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Прошедшие' }));
    await expandDay('12.12.2020');
    const first = screen.getByRole('button', { name: /12\.12\.2020.*15:00–16:30.*15 ₾.*Isani.*Отменена.*Записано 0.*Оплатили 0/ });
    const next = screen.getByRole('button', { name: /12\.12\.2020.*17:00.*12.50 ₾.*место не указано/ });
    expect(within(first).getByText('Отменена')).toHaveClass('danger');
    expect(within(next).queryByText('Отменена')).not.toBeInTheDocument();
    fireEvent.click(next);
    expect(await screen.findByRole('heading', { name: '12.12.2020 17:00 · 12.50 ₾' })).toBeInTheDocument();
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
    await openSeedSession();
    expect(await screen.findByText('Не из целевой группы')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('switch', { name: 'U9' }));
    const btns = await screen.findAllByRole('button', { name: 'Убрать' });
    fireEvent.click(btns[btns.length - 1]);
    await waitFor(() => expect(fake.rpcCalls('extra_target_group')).toEqual([{ s: 'e1', g: 'g1', on_: false }]));
    expect(await screen.findByText(/Записанных без допуска: 1/)).toBeInTheDocument();
  });

  it.each([
    ['ru', 'Не оплачено', 'Не из целевой группы', 'Отметить оплату', 'Отменить оплату'],
    ['en', 'Not paid', 'Not from the target group', 'Mark payment', 'Cancel payment'],
  ] as const)('детали: оплата идет после имени и до предупреждения (%s)', async (lang, unpaid, ineligible, mark, undo) => {
    setLangForTests(lang);
    try {
      seed();
      fake.db.extra_bookings[1].paid_amount = 125.75;
      fake.db.extra_bookings[1].method = 'Bank transfer / club ledger';
      fake.rpc.extra_ineligible = () => [{ player_id: 'p1' }, { player_id: 'p2' }];
      render(<Extra />);
      await openSeedSession();

      for (const [name, paid] of [['Иванов Петр', false], ['Сидоров Ян', true]] as const) {
        const card = screen.getByText(name, { exact: true }).closest('.ks-card') as HTMLElement;
        const status = within(card).getByText(paid ? '125.75 ₾' : unpaid).closest('.ks-pill')!;
        const note = await within(card).findByText(ineligible);
        expect(status).toHaveClass(paid ? 'success' : 'danger', 'dot');
        if (paid) expect(status).toHaveTextContent('125.75 ₾ · Bank transfer / club ledger');
        expect(note).toHaveClass('warning');
        expect(status.parentElement).toHaveClass('extra-booking-payment');
        expect(note.parentElement).toHaveClass('extra-booking-note');
        expect(status.compareDocumentPosition(note) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        expect(within(card).getByRole('button', { name: paid ? undo : mark })).toBeInTheDocument();
      }
    } finally { setLangForTests('ru'); }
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
      await openSeedSession();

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
    await openSeedSession();
    fireEvent.change(await screen.findByLabelText('Способ оплаты'), { target: { value: 'Перевод' } });
    const ivan = (await screen.findByText('Иванов Петр')).closest('.ks-card') as HTMLElement;
    fireEvent.click(within(ivan).getByRole('button', { name: 'Отметить оплату' }));
    await waitFor(() => expect(fake.rpcCalls('extra_set_paid')).toEqual([{ s: 'e1', p: 'p1', is_paid: true, mth: 'Перевод' }]));
    fireEvent.click(within(ivan).getByRole('tab', { name: 'Нет' }));
    await waitFor(() => expect(fake.rpcCalls('extra_set_attended')).toEqual([{ s: 'e1', p: 'p1', was: false }]));
    expect(screen.getByRole('button', { name: 'Удалить нельзя: есть оплаты' })).toBeDisabled();
  });

  it('время тренировки: начало и окончание сохраняются отдельно; ошибка базы — понятным текстом', async () => {
    seed();
    fake.rpc.extra_set_time = () => null;
    render(<Extra />);
    await openSeedSession();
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
    await openSeedSession();
    fireEvent.change(await screen.findByLabelText(/Мест \(пусто/), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить вместимость' }));
    await waitFor(() => expect(fake.rpcCalls('extra_set_capacity')).toEqual([{ s: 'e1', cap: 1 }]));
    expect(await screen.findByText(/записано на 2 больше лимита/)).toBeInTheDocument();
  });

  it('вместимость вне 1–100 не отправляется', async () => {
    seed();
    fake.rpc.extra_set_capacity = () => 0;
    render(<Extra />);
    await openSeedSession();
    fireEvent.change(await screen.findByLabelText(/Мест \(пусто/), { target: { value: '500' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить вместимость' }));
    expect(await screen.findByText('Вместимость: число от 1 до 100.')).toBeInTheDocument();
    expect(fake.rpcCalls('extra_set_capacity')).toEqual([]);
  });

  it('отмена: подтверждение, затем extra_cancel_session с причиной; дата с оплатами редактируема', async () => {
    seed();
    fake.rpc.extra_cancel_session = () => null;
    render(<Extra />);
    await openSeedSession();
    expect(await screen.findByLabelText('Дата')).not.toBeDisabled();
    fireEvent.change(screen.getByLabelText(/Причина/), { target: { value: 'Дождь' } });
    fireEvent.click(screen.getByRole('button', { name: 'Отменить тренировку' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Отменить тренировку', hidden: false, description: undefined }).catch(() => screen.getAllByRole('button', { name: 'Отменить тренировку' }).slice(-1)[0]));
    await waitFor(() => expect(fake.rpcCalls('extra_cancel_session')).toEqual([{ s: 'e1', p_reason: 'Дождь' }]));
  });

  it('отмена отклонена из-за отметки «Был(а)»: понятное сообщение, экран остается (#630)', async () => {
    seed();
    fake.rpc.extra_cancel_session = () => ({ error: { message: 'attendance marked' } });
    render(<Extra />);
    await openSeedSession();
    fireEvent.click(await screen.findByRole('button', { name: 'Отменить тренировку' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'Отменить тренировку' }).slice(-1)[0]);
    expect(await screen.findByText(/Сначала снимите отметки/)).toBeInTheDocument();
  });

  it('отмененная тренировка: пометка в списке, в карточке нет управления записями', async () => {
    seed();
    fake.db.extra_sessions[0].cancelled_at = '2099-01-01T00:00:00Z';
    fake.db.extra_sessions[0].cancel_reason = 'Дождь';
    render(<Extra />);
    expect(await screen.findByText('Отменена')).toHaveClass('ks-pill', 'danger');
    await openSeedSession();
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

  it('очередь ожидания видна администратору в карточке тренировки', async () => {
    seed();
    fake.rpc.waitlist_session = () => [{ pos: 1, player_id: 'p9', name: 'Кузнецов Лев' }];
    render(<Extra />);
    await openSeedSession();
    expect(await screen.findByText('Очередь ожидания')).toBeInTheDocument();
    expect(screen.getByText('Кузнецов Лев')).toBeInTheDocument();
  });
});
