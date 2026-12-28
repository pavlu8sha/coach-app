import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import { fake } from '../test/fakeSupabase';
import { mockShellAuth } from '../test/shellAuth';
import { NavProvider, NavRoot } from '../nav';
import { backStack } from '../nav/backStack';
import { localDay, saveSnapshot, STORAGE_VERSION } from '../nav/storage';
import CoachEarnings from './CoachEarnings';
import OwnerCoachEarnings from './OwnerCoachEarnings';
import PlayerNotes from './PlayerNotes';

// Условия: docs/acceptance/coach-profile-earnings-notes-911.md. Данные вымышленные.
const missing = () => ({ error: { code: 'PGRST202', message: 'not in the schema cache' } });
const earn = (over: object = {}) => ({ state: 'ready', day: '2026-12-25', month: '2026-12-01', first: '2026-11-01', accrued: 80, paid: 40,
  accruals: [{ kind: 'training', day: '2026-12-03', title: 'U10-A, Парк', amount: 30 }, { kind: 'bonus', day: null, title: null, amount: 50 }],
  payments: [{ day: '2026-12-10', method: 'Наличные', period: null, amount: 40 }], ...over });
const nav = (el: React.ReactNode) => render(<NavProvider initial="x"><NavRoot root="x">{el}</NavRoot></NavProvider>);

describe('Мой профиль', () => {
  let auth: ReturnType<typeof mockShellAuth>;
  beforeEach(() => {
    fake.user = { id: 'coach-a' };
    fake.db.users = [{ id: 'coach-a', club_id: 'club-a', is_admin: false, chosen_role: 'coach', notifications_enabled: true }];
    fake.db.groups = [{ id: 'a', name: 'U10-A' }, { id: 'b', name: 'U12' }];
    fake.db.coach_groups = fake.db.groups.map((groups: object) => ({ user_id: 'coach-a', groups }));
    fake.rpc.coach_workspace = () => ({ day: '2026-12-25', review: false, rows: [{ name: 'U10-A', start: '2026-09-01', end: null }] });
    fake.rpc.coach_earnings = () => ({ state: 'off' });
    auth = mockShellAuth();
  });
  afterEach(() => auth.restore());
  const openMore = async () => { render(<App />); fireEvent.click(await screen.findByRole('button', { name: 'Еще' })); await screen.findByRole('button', { name: /Мой профиль/ }); };
  const openMe = async () => { await openMore(); fireEvent.click(screen.getByRole('button', { name: /Мой профиль/ })); return screen.findByRole('button', { name: /Мои группы/ }); };

  it('П1–П4: настройки в профиле, в «Еще» дублей нет, «Назад» по шагам', async () => {
    await openMore();
    expect(screen.queryByRole('radiogroup', { name: 'Тема оформления' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Мои группы/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Мой профиль/ }));
    const groups = await screen.findByRole('button', { name: /Мои группы/ });
    expect(groups).toHaveTextContent('U10-A');
    expect(groups).not.toHaveTextContent('U12'); // разрешение на группу есть, назначения нет
    screen.getByRole('radiogroup', { name: 'Тема оформления' });
    screen.getByText('Язык / Language / ენა');
    await screen.findByRole('switch', { name: 'Сообщения от бота в Telegram' });
    screen.getByRole('button', { name: 'Выйти' });
    expect(screen.queryByText('Мой заработок')).toBeNull(); // З3
    fireEvent.click(groups);
    await screen.findByText('U10-A');
    fireEvent.click(screen.getByRole('button', { name: /Назад/ }));
    screen.getByRole('button', { name: /Мои группы/ }); // сразу, без загрузки
    fireEvent.click(screen.getByRole('button', { name: /Назад/ }));
    expect(await screen.findByRole('heading', { name: 'Еще' })).toBeInTheDocument();
  });

  it('П5: до ответа строк нет, сбой назван, настройки работают, повтор', async () => {
    let release!: (v: unknown) => void;
    fake.rpc.coach_workspace = () => new Promise(ok => { release = ok; });
    await openMore();
    fireEvent.click(screen.getByRole('button', { name: /Мой профиль/ }));
    await waitFor(() => expect(fake.rpcCalls('coach_workspace')).toHaveLength(1));
    expect(screen.queryByRole('button', { name: /Мои группы/ })).toBeNull();
    await act(async () => release({ error: { message: 'offline' } }));
    expect(screen.getByRole('button', { name: /Мои группы/ })).toHaveTextContent('Не удалось загрузить');
    screen.getByRole('button', { name: 'Выйти' });
    fake.rpc.coach_workspace = () => ({ rows: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    await screen.findByText('Нет подтвержденных групп');
    expect(screen.queryByRole('button', { name: 'Повторить' })).toBeNull();
  });

  it('П2: выход спрашивает подтверждение', async () => {
    await openMe();
    fireEvent.click(screen.getByRole('button', { name: 'Выйти' }));
    within(await screen.findByRole('dialog')).getByText('Выйти из аккаунта?');
    fireEvent.click(screen.getByRole('button', { name: 'Отмена' }));
  });

  // Условия: docs/acceptance/coach-more-911.md
  it('Е2–Е4: «Учет», заработок и дневник открываются из «Еще», обе «Назад» возвращают туда', async () => {
    fake.rpc.coach_earnings = () => earn();
    fake.rpc.camp_diary_list = () => [{ id: 'camp-1', name: 'Surami', role: 'coach' }];
    await openMore();
    const back = async (how: () => void) => { await act(async () => how()); await screen.findByRole('heading', { name: 'Еще' }); };
    fireEvent.click(screen.getByRole('button', { name: /^Учет/ }));
    await screen.findByRole('heading', { name: 'Учет' });
    expect(screen.getByRole('tab', { name: 'Мои' })).toHaveAttribute('aria-selected', 'true');
    await back(() => fireEvent.click(screen.getByRole('button', { name: /Назад/ })));
    fireEvent.click(screen.getByRole('button', { name: /^Учет/ }));
    await screen.findByRole('heading', { name: 'Учет' });
    await back(() => { backStack().invoke(); });
    fireEvent.click(await screen.findByRole('button', { name: /Мой заработок/ }));
    await screen.findByText('80 ₾');
    await back(() => { backStack().invoke(); });
    screen.getByRole('button', { name: /Дневник сборов/ });
    fireEvent.click(screen.getByRole('button', { name: /Мой профиль/ }));
    await screen.findByRole('button', { name: /Мои группы/ });
    expect(screen.queryByText('Мой заработок')).toBeNull();
  });

  it('Е5: на «Группе» нет профиля и дневника', async () => {
    fake.rpc.camp_diary_list = () => [{ id: 'camp-1', name: 'Surami', role: 'coach' }];
    await openMore();
    await screen.findByRole('button', { name: /Дневник сборов/ });
    fireEvent.click(screen.getByRole('button', { name: 'Группа' }));
    await screen.findByRole('button', { name: /Состав и посещаемость/ });
    expect(screen.queryByRole('button', { name: /Мой профиль|Дневник сборов/ })).toBeNull();
  });

  it.each([['more', 'Еще'], ['ledger', 'Отметки']])('Е7: запомненный раздел %s открывает «%s»', async (root, label) => {
    saveSnapshot('coach-a', 'real', { v: STORAGE_VERSION, active: root, day: localDay(), stacks: { [root]: [{ screen: 'root', params: {}, ui: {}, scrollY: 0 }] } });
    render(<App />);
    const bar = await screen.findByRole('navigation', { name: 'Разделы' });
    await waitFor(() => expect(within(bar).getByRole('button', { name: label })).toHaveAttribute('aria-current', 'page'));
    localStorage.clear();
  });

  it('Е6: сбой заработка назван, остальное работает, повтор; функции нет — строки нет', async () => {
    fake.rpc.coach_earnings = () => ({ error: { message: 'offline' } });
    await openMore();
    await screen.findByText('Не удалось проверить, открыт ли заработок.');
    screen.getByRole('button', { name: /^Учет/ });
    fake.rpc.coach_earnings = missing;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Повторить' })).toBeNull());
    expect(screen.queryByText('Мой заработок')).toBeNull();
  });
});

describe('Мой заработок', () => {
  it('З4–З6: суммы, строки, месяцы; поздний ответ прежнего месяца не показан', async () => {
    let late!: (v: unknown) => void;
    fake.rpc.coach_earnings = ({ p_month }) => p_month === '2026-11-01' ? new Promise(ok => { late = ok; }) : earn();
    nav(<CoachEarnings back={vi.fn()} />);
    await screen.findByText('U10-A, Парк', { exact: false });
    screen.getByText('За тренировки'); screen.getByText('Премия'); screen.getByText('Наличные · аванс');
    const month = screen.getByRole('combobox', { name: 'Месяц' });
    expect(within(month).getAllByRole('option')).toHaveLength(2);
    fireEvent.change(month, { target: { value: '2026-11-01' } });
    expect(screen.queryByText('80 ₾')).toBeNull();
    fireEvent.change(month, { target: { value: '2026-12-01' } });
    await screen.findByText('80 ₾');
    await act(async () => late(earn({ month: '2026-11-01', accrued: 999 })));
    expect(screen.queryByText('999 ₾')).toBeNull();
  });
  it('З3: доступ закрыли, сбой не похож на нули', async () => {
    fake.rpc.coach_earnings = () => ({ error: { message: 'secret' } });
    nav(<CoachEarnings back={vi.fn()} />);
    await screen.findByText('Не удалось загрузить заработок');
    expect(document.body.textContent).not.toMatch(/0 ₾|secret/);
    fake.rpc.coach_earnings = () => ({ state: 'off' });
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    await screen.findByText('Раздел закрыт');
  });
});

describe('Кто видит свой заработок', () => {
  const list = [{ id: 't1', revision: 3, name: 'Паша', staff: 'Паша', account: 'Pasha', on: false }, { id: 't2', revision: 1, name: 'Антон', staff: 'Антон', account: null, on: false }];
  it('З1 и З2: переключатель на каждого, без аккаунта его нет, сбой возвращает прежнее', async () => {
    fake.rpc.owner_coach_earnings_list = () => list;
    fake.rpc.owner_coach_earnings_set = () => true;
    render(<OwnerCoachEarnings />);
    const sw = await screen.findByRole('switch', { name: 'Паша (Pasha)' });
    expect(screen.getAllByRole('switch')).toHaveLength(1);
    screen.getByText('Нет аккаунта в карточке тренера');
    fireEvent.click(sw);
    await waitFor(() => expect(sw).toBeChecked());
    expect(fake.rpcCalls('owner_coach_earnings_set')).toEqual([{ p_trainer: 't1', p_revision: 3, p_on: true }]);
    fake.rpc.owner_coach_earnings_set = () => ({ error: { message: 'trainer changed' } });
    fireEvent.click(sw);
    await screen.findByText(/Карточка тренера изменилась/);
    await waitFor(() => expect(fake.rpcCalls('owner_coach_earnings_list')).toHaveLength(2));
  });
  it('без миграции раздела нет', async () => {
    fake.rpc.owner_coach_earnings_list = missing;
    const { container } = render(<OwnerCoachEarnings />);
    await waitFor(() => expect(fake.rpcCalls('owner_coach_earnings_list')).toHaveLength(1));
    expect(container).toBeEmptyDOMElement();
  });
});

describe('Заметки тренеров', () => {
  const note = { id: 'n1', body: 'Левая нога', day: '2026-12-20', author: 'Паша' };
  const show = () => nav(<PlayerNotes gid="g1" playerId="p1" />);
  it('М3, М4, М8: сбой не теряет текст, повтор идет с тем же ключом', async () => {
    let rows = [note];
    fake.rpc.player_notes_list = () => rows;
    fake.rpc.player_note_add = () => ({ error: { message: 'offline' } });
    show();
    await screen.findByText('Паша · 20.12.2026');
    const add = screen.getByRole('button', { name: 'Добавить заметку' });
    expect(add).toBeDisabled();
    const field = screen.getByRole('textbox', { name: 'Новая заметка' });
    fireEvent.change(field, { target: { value: '  Хвалить чаще ' } });
    fireEvent.click(add);
    await screen.findByRole('alert');
    expect(field).toHaveValue('  Хвалить чаще ');
    fake.rpc.player_note_add = () => { rows = [{ ...note, id: 'n2', body: 'Хвалить чаще' }, note]; return 'n2'; };
    fireEvent.click(screen.getByRole('button', { name: 'Добавить заметку' }));
    await screen.findByText('Хвалить чаще');
    expect(field).toHaveValue('');
    const calls = fake.rpcCalls('player_note_add') as { p_id: string; p_body: string; g: string; p: string }[];
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual(calls[1]);
    expect(calls[0]).toMatchObject({ g: 'g1', p: 'p1', p_body: 'Хвалить чаще' });
  });
  it('М5: удаление только после подтверждения', async () => {
    let rows = [note];
    fake.rpc.player_notes_list = () => rows;
    fake.rpc.player_note_delete = () => { rows = []; return true; };
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Удалить' }));
    const dialog = await screen.findByRole('dialog');
    expect(fake.rpcCalls('player_note_delete')).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Удалить' }));
    await screen.findByText('Заметок пока нет.');
    expect(fake.rpcCalls('player_note_delete')).toEqual([{ g: 'g1', p: 'p1', p_id: 'n1' }]);
  });
  it('#1577: при задержанном ответе формы нет, место занято; потом форма и список', async () => {
    let answer!: (rows: unknown) => void;
    fake.rpc.player_notes_list = () => new Promise(ok => { answer = ok; });
    show();
    const wait = await screen.findByText('Загрузка…');
    expect((wait.closest('.ks-card') as HTMLElement).style.minHeight).not.toBe('');
    expect(screen.queryByRole('textbox', { name: 'Новая заметка' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Добавить заметку' })).toBeNull();
    await act(async () => answer([note]));
    expect(await screen.findByText('Левая нога')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Новая заметка' })).toBeInTheDocument();
    expect(screen.queryByText('Загрузка…')).toBeNull();
  });
  it('#1577: блок недоступен: форма не появляется ни на миг', async () => {
    let answer!: (v: unknown) => void;
    fake.rpc.player_notes_list = () => new Promise(ok => { answer = ok; });
    show();
    await screen.findByText('Загрузка…');
    expect(screen.queryByRole('textbox', { name: 'Новая заметка' })).toBeNull();
    await act(async () => answer(missing()));
    await waitFor(() => expect(screen.queryByText('Заметки тренеров')).toBeNull());
    expect(screen.queryByRole('textbox', { name: 'Новая заметка' })).toBeNull();
  });
  it('#1577: первое чтение не удалось: ошибка в той же карточке, без формы; повтор открывает пустой список', async () => {
    fake.rpc.player_notes_list = () => ({ error: { message: 'offline' } });
    show();
    const err = await screen.findByText('Не удалось загрузить заметки.', { exact: false });
    expect((err.closest('.ks-card') as HTMLElement).style.minHeight).not.toBe('');
    expect(screen.queryByRole('textbox', { name: 'Новая заметка' })).toBeNull();
    fake.rpc.player_notes_list = () => [];
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Заметок пока нет.')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Новая заметка' })).toBeInTheDocument();
    expect(screen.queryByText('Не удалось загрузить заметки.', { exact: false })).toBeNull();
  });
  it('#1577: сбой обновления после сохранения: заметки и форма остаются', async () => {
    let n = 0;
    fake.rpc.player_notes_list = () => (n++ === 0 ? [note] : { error: { message: 'offline' } });
    fake.rpc.player_note_add = () => null;
    show();
    await screen.findByText('Левая нога');
    fireEvent.change(screen.getByRole('textbox', { name: 'Новая заметка' }), { target: { value: 'Правая нога' } });
    fireEvent.click(screen.getByRole('button', { name: 'Добавить заметку' }));
    expect(await screen.findByText('Не удалось загрузить заметки.', { exact: false })).toBeInTheDocument();
    expect(screen.getByText('Левая нога')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'Новая заметка' })).toBeInTheDocument();
  });
  it('М8: сбой загрузки не выдан за пустой список; без миграции блока нет', async () => {
    fake.rpc.player_notes_list = () => ({ error: { message: 'offline' } });
    show();
    await screen.findByText('Не удалось загрузить заметки.', { exact: false });
    expect(screen.queryByText('Заметок пока нет.')).toBeNull();
    fake.rpc.player_notes_list = missing;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    await waitFor(() => expect(screen.queryByText('Заметки тренеров')).toBeNull());
  });
});
