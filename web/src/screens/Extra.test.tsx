import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

describe('«Дополнительные»', () => {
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
    fireEvent.click(within(ivan).getByRole('tab', { name: 'Нет' }));
    await waitFor(() => expect(fake.rpcCalls('extra_set_attended')).toEqual([{ s: 'e1', p: 'p1', was: false }]));
    expect(screen.getByRole('button', { name: 'Удалить нельзя: есть оплаты' })).toBeDisabled();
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

  it('отмена отклонена из-за отметки «Был(а)»: понятное сообщение, экран остается (#630)', async () => {
    seed();
    fake.rpc.extra_cancel_session = () => ({ error: { message: 'attendance marked' } });
    render(<Extra />);
    fireEvent.click(await screen.findByText('10.01.2099 · 20 ₾'));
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

  it('очередь ожидания видна администратору в карточке тренировки', async () => {
    seed();
    fake.rpc.waitlist_session = () => [{ pos: 1, player_id: 'p9', name: 'Кузнецов Лев' }];
    render(<Extra />);
    fireEvent.click(await screen.findByText('10.01.2099 · 20 ₾'));
    expect(await screen.findByText('Очередь ожидания')).toBeInTheDocument();
    expect(screen.getByText('Кузнецов Лев')).toBeInTheDocument();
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
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
    resolve();
    expect(await screen.findByRole('button', { name: copied })).toBeEnabled();
    expect(screen.getByRole('status')).toHaveTextContent(copied);
    expect(fake.calls).toEqual(calls);
  });

  it.each(['пустая', 'отмененная'])('не показывает копирование: %s тренировка', async state => {
    seed();
    const session = fake.db.extra_sessions[0];
    if (state === 'пустая') session.extra_bookings = [];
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
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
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
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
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
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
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
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить список');
    const copy = screen.getByRole('button', { name: copyRu });
    expect(copy).toBeDisabled();
    fireEvent.click(copy);
    expect(writeText).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Повторить загрузку' }));
    await waitFor(() => expect(copy).toBeEnabled());
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    fireEvent.click(copy);
    expect(await screen.findByRole('button', { name: 'Скопировано' })).toBeInTheDocument();
    expect(fake.rpcCalls('extra_remove_player')).toEqual([{ s: 'e1', p: 'p1' }]);
    expect(writeText).toHaveBeenCalledExactlyOnceWith('1 — Сидоров Ян');
  });

  it('запрос посещения не блокирует копирование и его поздний ответ не возвращает удаленного игрока', async () => {
    seed();
    const before = [...fake.db.extra_bookings];
    const writeText = vi.fn().mockResolvedValue(undefined);
    clipboard({ writeText });
    await openSession();
    const oldRead = fake.hold('extra_bookings');
    const row = screen.getByText('Иванов Петр').closest('.ks-card') as HTMLElement;
    fireEvent.click(within(row).getByRole('tab', { name: 'Нет' }));
    await waitFor(() => expect(fake.holds.extra_bookings).toHaveLength(0));
    expect(screen.getByRole('button', { name: copyRu })).toBeEnabled();
    removeFirst();
    await waitFor(() => expect(screen.queryByText('Иванов Петр')).not.toBeInTheDocument());

    const after = fake.db.extra_bookings;
    fake.db.extra_bookings = before;
    await act(async () => { oldRead.release(); });
    fake.db.extra_bookings = after;
    expect(screen.queryByText('Иванов Петр')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: copyRu }));
    expect(await screen.findByRole('button', { name: 'Скопировано' })).toBeInTheDocument();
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

  it('перечитывает список, если отметка посещения сохранилась во время его обновления', async () => {
    seed();
    const writeText = vi.fn().mockResolvedValue(undefined);
    clipboard({ writeText });
    await openSession();

    const old = fake.hold('extra_bookings');
    removeFirst();
    await waitFor(() => expect(fake.holds.extra_bookings).toHaveLength(0));
    const oldRows = fake.db.extra_bookings;
    const withAttendance = oldRows.map(b => b.player_id === 'p2' ? { ...b, attended: false } : b);
    fake.rpc.extra_set_attended = () => {
      fake.db.extra_bookings = withAttendance;
      return null;
    };
    const row = screen.getByText('Сидоров Ян').closest('.ks-card') as HTMLElement;
    const no = within(row).getByRole('tab', { name: 'Нет' });
    const reconciliation = fake.hold('extra_bookings');
    fireEvent.click(no);
    await waitFor(() => expect(fake.rpcCalls('extra_set_attended')).toEqual([{ s: 'e1', p: 'p2', was: false }]));

    // Первая выборка несет снимок до подтвержденной отметки.
    fake.db.extra_bookings = oldRows;
    await act(async () => { old.release(); });
    await waitFor(() => expect(fake.holds.extra_bookings).toHaveLength(0));
    const copy = screen.getByRole('button', { name: copyRu });
    expect(copy).toBeDisabled();
    fake.db.extra_bookings = withAttendance;
    reconciliation.release();
    await waitFor(() => expect(no).toHaveAttribute('aria-selected', 'true'));
    expect(copy).toBeEnabled();
  });
});
