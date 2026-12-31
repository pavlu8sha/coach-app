// «Загрузить из таблицы» (0426). Условия: docs/CLUB_IMPORT_EXPORT_ACCEPTANCE.md, З2–З14, О3, О4.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { resetOwnerRequestKeys } from '../lib/ownerRequestKey';
import { backStack } from '../nav';
import { fake } from '../test/fakeSupabase';
import Players from './Players';
import PlayersImport from './PlayersImport';

const groups = [{ id: 'g1', name: 'U10-A' }, { id: 'g2', name: 'U7' }];
type Args = { p_request: string; p_rows: { n: number; name?: string; force?: true }[]; p_commit: boolean };
/** Сервер: все строки годны, итог по заданным состояниям. */
const server = (states: Record<number, { state: string; problems?: string[]; same?: unknown }> = {}) => (a: Args) => {
  const rows = a.p_rows.map(r => ({ n: r.n, problems: [], same: null, state: 'add', ...(r.force ? {} : states[r.n]) }));
  const count = (s: string) => rows.filter(r => r.state === s).length;
  const ok = a.p_commit && count('error') === 0;
  return { data: { ok, repeated: false, id: ok ? 'i1' : null, add: count('add'), skip: count('skip'), error: count('error'), rows }, error: null };
};
const props = () => ({ groups, onBack: vi.fn(), onChanged: vi.fn(), onDone: vi.fn() });
const paste = (text: string) => {
  fireEvent.change(screen.getByLabelText('Или вставьте строки из Excel или Google Таблиц'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Продолжить' }));
};
const check = () => fireEvent.click(screen.getByRole('button', { name: 'Проверить список' }));
// в jsdom у File нет arrayBuffer
const file = (data: BlobPart, name: string) => Object.assign(new File([data], name), { arrayBuffer: async () => (typeof data === 'string' ? new TextEncoder().encode(data) : (data as Uint8Array)).slice().buffer });
const calls = () => fake.rpcCalls('players_import') as Args[];

beforeEach(() => {
  resetOwnerRequestKeys();
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  fake.rpc.players_import_list = () => [];
  fake.rpc.players_import = server();
});

describe('«Загрузить из таблицы»', () => {
  it('З6, З9, З11: просмотр ничего не пишет, запись тем же ключом, итог и напоминание об абонементах', async () => {
    const p = props();
    render(<PlayersImport {...p} />);
    paste('ФИО\tДата рождения\tГруппа\nЗайцев Лука\t04.03.2018\tu10-a\nБелов Ян\t\t');
    check();
    const go = await screen.findByRole('button', { name: 'Добавить игроков: 2' });
    expect(calls().map(c => c.p_commit)).toEqual([false]);
    fireEvent.click(go);
    expect(await screen.findByText('Добавлено игроков: 2')).toBeInTheDocument();
    expect(screen.getByText(/игроки уже видны в разделе/)).toBeInTheDocument();
    const c = calls();
    expect(c.map(x => x.p_commit)).toEqual([false, true]);
    expect(c[1].p_rows).toEqual([{ n: 2, name: 'Зайцев Лука', birth: '2018-03-04', group: 'g1' }, { n: 3, name: 'Белов Ян' }]);
    expect(p.onChanged).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'К списку игроков' }));
    expect(p.onDone).toHaveBeenCalled();
  });

  it('З9: обрыв связи при записи: повтор уходит с тем же ключом', async () => {
    let fail = true;
    fake.rpc.players_import = a => { if (a.p_commit && fail) { fail = false; throw new TypeError('Failed to fetch'); } return server()(a); };
    render(<PlayersImport {...props()} />);
    paste('Зайцев Лука');
    check();
    fireEvent.click(await screen.findByRole('button', { name: 'Добавить игроков: 1' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Нет связи');
    fireEvent.click(screen.getByRole('button', { name: 'Добавить игроков: 1' }));
    await screen.findByText('Добавлено игроков: 1');
    const w = calls().filter(c => c.p_commit);
    expect(w).toHaveLength(2);
    expect(w[1].p_request).toBe(w[0].p_request);
  });

  it('З6: ошибки с номером строки и причиной, загрузка закрыта, пока строки не исключены', async () => {
    fake.rpc.players_import = server({ 2: { state: 'error', problems: ['birth'] }, 3: { state: 'error', problems: ['number_group', 'sex'] } });
    render(<PlayersImport {...props()} />);
    paste('ФИО\tДата рождения\tПол\tНомер\nЗайцев Лука\t03/04/2018\tм\t\nБелов Ян\t\tда\t7\nСомов Лев\t\t\t');
    check();
    const card = (await screen.findByText('Строка 2: Зайцев Лука')).closest('article') as HTMLElement;
    expect(within(card).getByText(/непонятно, где день, а где месяц/)).toBeInTheDocument();
    expect(screen.getByText('номер: у игрока нет командной группы')).toBeInTheDocument();
    expect(screen.getByText('пол: напишите «м» или «ж»')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Добавить игроков: 1' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Исключить строку 2' }));
    await waitFor(() => expect(screen.queryByText('Строка 2: Зайцев Лука')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Исключить строку 3' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Добавить игроков: 1' })).toBeEnabled());
    expect(calls().at(-1)?.p_rows.map(r => r.n)).toEqual([4]);
    expect(screen.getByText('Исключено вами: 2')).toBeInTheDocument();
  });

  it('З7: точный повтор пропущен, совпавшее имя решает администратор', async () => {
    fake.rpc.players_import = server({
      1: { state: 'skip' },
      2: { state: 'error', problems: ['same_name'], same: { name: 'Белов Ян', birth: '2017-01-02', status: 'inactive', group: 'U7' } },
    });
    render(<PlayersImport {...props()} />);
    paste('Зайцев Лука\nБелов Ян');
    check();
    expect(await screen.findByText(/Такое имя уже есть: Белов Ян, 02.01.2017, U7/)).toBeInTheDocument();
    expect(screen.getByText('Уже есть, пропустим: 1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Это другой игрок, строка 2' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Добавить игроков: 1' })).toBeEnabled());
    expect(calls().at(-1)?.p_rows).toEqual([{ n: 1, name: 'Зайцев Лука' }, { n: 2, name: 'Белов Ян', force: true }]);
  });

  it('З5: незнакомую группу нужно выбрать, группы не создаются', async () => {
    render(<PlayersImport {...props()} />);
    paste('ФИО\tГруппа\nЗайцев Лука\tСтаршие');
    check();
    expect(screen.getByRole('alert')).toHaveTextContent('Выберите группу для каждого незнакомого названия.');
    expect(calls()).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('Старшие'), { target: { value: 'g2' } });
    check();
    await screen.findByRole('button', { name: 'Добавить игроков: 1' });
    expect(calls()[0].p_rows).toEqual([{ n: 2, name: 'Зайцев Лука', group: 'g2' }]);
  });

  it('З3, З14: незнакомые колонки и контакты родителей названы, колонку имени можно назначить вручную', async () => {
    render(<PlayersImport {...props()} />);
    paste('Фамилия\tИмя\tТелефон мамы\tШкола\nЗайцев\tЛука\t555123\t7');
    expect(screen.getByRole('note')).toHaveTextContent('Контакты родителей не загружаются: Телефон мамы.');
    expect(screen.getByText(/Незнакомые колонки: Школа/)).toBeInTheDocument();
    check();
    await screen.findByRole('button', { name: 'Добавить игроков: 1' });
    expect(JSON.stringify(calls()[0].p_rows)).not.toContain('555123');
    act(() => { backStack().invoke(); });
    act(() => { backStack().invoke(); });
    paste('Зайцев Лука\t04.03.2018');
    check();
    expect(screen.getByRole('alert')).toHaveTextContent('Укажите, в какой колонке имя игрока.');
    fireEvent.change(screen.getByLabelText('Колонка 1: Зайцев Лука'), { target: { value: 'name' } });
    check();
    await screen.findByRole('button', { name: 'Добавить игроков: 1' });
    expect(calls().at(-1)?.p_rows).toEqual([{ n: 1, name: 'Зайцев Лука' }]);
  });

  it('З8: дата вступления старше года требует подтверждения', async () => {
    render(<PlayersImport {...props()} />);
    paste('ФИО\tДата вступления\nЗайцев Лука\t01.09.2021');
    check();
    fireEvent.click(await screen.findByRole('button', { name: 'Добавить игроков: 1' }));
    const d = await screen.findByRole('dialog');
    expect(d).toHaveTextContent('01.09.2021');
    fireEvent.click(within(d).getByRole('button', { name: 'Исправить дату' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls().some(c => c.p_commit)).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: 'Добавить игроков: 1' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Все верно' }));
    expect(await screen.findByText('Добавлено игроков: 1')).toBeInTheDocument();
  });

  it('З2, З9: файл .csv читается, больше 500 строк и старый .xls не отправляются', async () => {
    render(<PlayersImport {...props()} />);
    const input = screen.getByLabelText('Файл .xlsx или .csv');
    fireEvent.change(input, { target: { files: [file(new Uint8Array([0xd0, 0xcf, 0x11, 0xe0]), 'a.xls')] } });
    expect(await screen.findByText(/Старый формат .xls или файл с паролем/)).toBeInTheDocument();
    fireEvent.change(input, { target: { files: [file('ФИО\n' + Array.from({ length: 501 }, (_, i) => `Игрок Номер${i}`).join('\n'), 'a.csv')] } });
    expect(await screen.findByText('Проверьте, что где записано. Строк: 501.')).toBeInTheDocument();
    check();
    expect(screen.getByRole('alert')).toHaveTextContent('Строк: 501. За один раз можно загрузить не больше 500.');
    expect(calls()).toHaveLength(0);
  });

  it('З9: пока смотрели, данные изменились: ошибки показаны, ничего не добавлено', async () => {
    fake.rpc.players_import = a => (a.p_commit ? server({ 1: { state: 'error', problems: ['same_name'], same: { name: 'Зайцев Лука', birth: null, status: 'active', group: null } } }) : server())(a);
    const p = props();
    render(<PlayersImport {...p} />);
    paste('Зайцев Лука');
    check();
    fireEvent.click(await screen.findByRole('button', { name: 'Добавить игроков: 1' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('данные клуба изменились');
    expect(screen.getByText(/Такое имя уже есть/)).toBeInTheDocument();
    expect(p.onChanged).not.toHaveBeenCalled();
  });

  it('З12: отмена после подтверждения, отказ называет число игроков с записями', async () => {
    let undone: string | null = null;
    let used = 2;
    fake.rpc.players_import_list = () => [{ id: 'i1', created_at: '2026-12-23T08:00:00Z', added: 3, remaining: undone ? 0 : 3, undone_at: undone }];
    fake.rpc.players_import_undo = () => { if (used) return { ok: false, used, deleted: 0 }; undone = 'x'; return { ok: true, used: 0, deleted: 3 }; };
    const p = props();
    render(<PlayersImport {...p} />);
    const go = async () => { fireEvent.click(await screen.findByRole('button', { name: 'Отменить загрузку' })); fireEvent.click(await screen.findByRole('button', { name: 'Удалить игроков' })); };
    await go();
    expect(await screen.findByText(/уже есть записи: 2\. Никто не удален/)).toBeInTheDocument();
    expect(p.onChanged).not.toHaveBeenCalled();
    used = 0;
    await go();
    expect(await screen.findByText('Загрузка отменена. Удалено игроков: 3.')).toBeInTheDocument();
    expect(await screen.findByText('Отменена')).toBeInTheDocument();
    expect(fake.rpcCalls('players_import_undo')).toEqual([{ p_import: 'i1' }, { p_import: 'i1' }]);
    expect(p.onChanged).toHaveBeenCalledTimes(1);
  });

  it('О3: функция еще не установлена: понятный текст, введенное остается', async () => {
    fake.rpc.players_import = () => ({ data: null, error: { code: 'PGRST202', message: 'Could not find the function public.players_import in the schema cache' } });
    render(<PlayersImport {...props()} />);
    paste('Зайцев Лука');
    check();
    expect(await screen.findByRole('alert')).toHaveTextContent('Эта функция еще не установлена в базе.');
    expect(screen.getByRole('button', { name: 'Проверить список' })).toBeEnabled();
  });

  it('О4: «Назад» идет по шагам через общий стек и снимается при уходе', async () => {
    const p = props();
    const { unmount } = render(<PlayersImport {...p} />);
    const base = backStack().size();
    const register = vi.spyOn(backStack(), 'register');
    paste('Зайцев Лука');
    expect(register).toHaveBeenCalledTimes(1);
    check();
    await screen.findByRole('button', { name: 'Добавить игроков: 1' });
    expect(backStack().size()).toBe(base + 1);
    // Переход между шагами сохраняет одну запись стека, а не запускает
    // лишний асинхронный history.go при смене обработчика.
    expect(register).toHaveBeenCalledTimes(1);
    act(() => { expect(backStack().invoke()).toBe(true); });
    expect(screen.getByRole('button', { name: 'Проверить список' })).toBeInTheDocument();
    expect(backStack().size()).toBe(base + 1);
    expect(register).toHaveBeenCalledTimes(1);
    act(() => { expect(backStack().invoke()).toBe(true); });
    expect(screen.getByRole('button', { name: 'Продолжить' })).toBeInTheDocument();
    expect(screen.getByLabelText('Или вставьте строки из Excel или Google Таблиц')).toHaveValue('Зайцев Лука');
    expect(backStack().size()).toBe(base);
    expect(p.onBack).not.toHaveBeenCalled();
    expect(calls().map(c => c.p_commit)).toEqual([false]);
    unmount();
    expect(backStack().size()).toBe(base);
  });

  it('открывается из «Игроков»', async () => {
    fake.db.groups = [{ id: 'g1', name: 'U10-A', club_id: 'c1' }];
    fake.db.players = [];
    fake.db.prices = []; fake.db.payments = []; fake.db.subscriptions = [];
    render(<Players />);
    fireEvent.click(await screen.findByRole('button', { name: 'Загрузить из таблицы' }));
    expect(await screen.findByRole('heading', { name: 'Загрузить из таблицы' })).toBeInTheDocument();
  });
});
