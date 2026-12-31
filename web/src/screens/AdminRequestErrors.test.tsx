import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Admin from './Admin';

// Условия: docs/ADMIN_LINK_REQUESTS_ACCEPTANCE.md (#1269).
const { reads, from, rpc } = vi.hoisted(() => ({
  reads: { link_requests: vi.fn(), data_requests: vi.fn(), player_guardians: vi.fn() } as Record<string, ReturnType<typeof vi.fn>>,
  from: vi.fn(), rpc: vi.fn(),
}));
vi.mock('../lib/supabase', () => ({ supabase: { from, rpc } }));
vi.mock('./ParentsRoster', () => ({ default: () => <p>Список родителей</p> }));

const link = (id: string, name: string) => ({ id, player_id: `child-${id}`, user_id: `parent-${id}`, users: { display_name: `Родитель ${id}`, telegram_id: 1 }, players: { full_name: name, groups: { name: 'U9' } } });
const del = { id: 'd1', created_at: '2026-12-01', users: { display_name: 'Запрос удаления', telegram_id: 1 } };
const handled = 'Запрос уже обработан. Делать ничего не нужно.';
const decided = 'Запрос уже решен или отменен родителем. Делать ничего не нужно.';
const generic = 'Не удалось выполнить действие. Попробуйте еще раз.';

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
  from.mockImplementation((t: string) => ({ select: () => ({ eq: () => ({ order: () => reads[t]() }), in: () => reads[t]() }) }));
  reads.link_requests.mockResolvedValue({ data: [link('a', 'Первый Игрок'), link('b', 'Второй Игрок')], error: null });
  reads.player_guardians.mockResolvedValue({ data: [], error: null });
  reads.data_requests.mockResolvedValue({ data: [del], error: null });
});

const card = async (name: string) => within((await screen.findByRole('heading', { name })).closest('.ks-card') as HTMLElement);
async function press(name: string, button: string, confirm = button) {
  fireEvent.click((await card(name)).getByRole('button', { name: button }));
  fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: confirm }));
}

describe('Загрузка очереди', () => {
  it.each([
    ['ответ с ошибкой', () => Promise.resolve({ data: null, error: { message: 'boom' } })],
    ['обрыв связи', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('З-1, З-2: %s не похож на пустую очередь и не закрывает остальной экран', async (_, fail) => {
    reads.link_requests.mockImplementationOnce(fail);
    render(<Admin />);
    expect(await screen.findByText('Не удалось загрузить запросы')).toBeInTheDocument();
    expect(screen.queryByText('Новых запросов нет')).toBeNull();
    expect(screen.getByRole('tab', { name: 'Запросы' })).toBeInTheDocument();
    expect(await screen.findByText('Запрос удаления')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Родители' }));
    expect(screen.getByText('Список родителей')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Запросы' }));
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Первый Игрок')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Запросы (2)' })).toBeInTheDocument();
  });

  it('З-6: сбой подсказки не скрывает запросы', async () => {
    reads.player_guardians.mockRejectedValue(new TypeError('Failed to fetch'));
    render(<Admin />);
    expect(await screen.findByText('Первый Игрок')).toBeInTheDocument();
    await waitFor(() => expect(reads.player_guardians).toHaveBeenCalledTimes(2));
    expect(screen.queryByText('Не удалось загрузить запросы')).toBeNull();
    expect(screen.queryByText(/пока нет привязанных/)).toBeNull();
  });
});

describe('Решение по запросу', () => {
  it('длинные имена остаются целиком в своих карточках, обычное имя и действия сохранены (#1472)', async () => {
    const child = 'Первый Тестовый Игрок Александрович ОченьдлиннаяФамилиядляПроверки';
    const parent = 'ТестовыйРодительОченьДлинноеИмяБезПробеловДляПроверки';
    const deletion = 'ОченьДлинноеИмяДляЗапросаУдаленияБезПробелов';
    reads.link_requests.mockResolvedValue({ data: [
      { ...link('a', child), users: { display_name: parent, telegram_id: 1 } },
      link('b', 'Второй Игрок'),
    ], error: null });
    reads.data_requests.mockResolvedValue({ data: [{ ...del, users: { ...del.users, display_name: deletion } }], error: null });
    render(<Admin />);
    const first = await card(child);
    expect(first.getByRole('heading', { name: child })).toHaveClass('ks-admin-request-name');
    expect(first.getByText(parent)).toHaveClass('ks-admin-request-name');
    expect((await card(deletion)).getByRole('heading', { name: deletion })).toHaveClass('ks-admin-request-name');
    expect((await card('Второй Игрок')).getByRole('button', { name: 'Подтвердить' })).toBeEnabled();
  });

  it.each(['Подтвердить', 'Отклонить'])('З-3: «%s» по уже решенному или отмененному запросу', async button => {
    rpc.mockResolvedValue({ error: { message: 'request not found or already decided', code: 'P0001' } });
    render(<Admin />);
    await press('Первый Игрок', button);
    const first = await card('Первый Игрок');
    expect(await first.findByText(decided)).toBeInTheDocument();
    expect(first.queryByRole('button')).toBeNull();
    expect((await card('Второй Игрок')).getByRole('button', { name: 'Подтвердить' })).toBeEnabled();
    expect(screen.getByRole('tab', { name: 'Запросы (1)' })).toBeInTheDocument();
  });

  it.each([
    ['ошибка базы', () => Promise.resolve({ error: { message: 'relation "x" broken' } }), generic],
    ['обрыв связи', () => Promise.reject(new TypeError('Failed to fetch')), 'Нет связи. Проверьте интернет и попробуйте еще раз.'],
  ])('З-4, З-8: %s остается в карточке, повтор возможен', async (_, fail, text) => {
    rpc.mockImplementationOnce(fail).mockResolvedValueOnce({ error: null });
    render(<Admin />);
    await press('Первый Игрок', 'Подтвердить');
    const first = await card('Первый Игрок');
    expect(await first.findByRole('alert')).toHaveTextContent(text);
    expect(screen.getByText('Второй Игрок')).toBeInTheDocument();
    expect(reads.link_requests).toHaveBeenCalledTimes(1);
    expect(first.getByRole('button', { name: 'Подтвердить' })).toBeEnabled();
    reads.link_requests.mockResolvedValue({ data: [link('b', 'Второй Игрок')], error: null });
    await press('Первый Игрок', 'Подтвердить');
    await waitFor(() => expect(screen.queryByText('Первый Игрок')).toBeNull());
    expect(screen.getByRole('tab', { name: 'Запросы (1)' })).toBeInTheDocument();
  });

  it('З-5: предел привязанных родителей объяснен', async () => {
    rpc.mockResolvedValue({ error: { message: 'guardian limit reached', code: '54000' } });
    render(<Admin />);
    await press('Первый Игрок', 'Подтвердить');
    expect(await (await card('Первый Игрок')).findByRole('alert')).toHaveTextContent(/уже четыре привязанных родителя/);
  });
});

describe('З-7: запросы на удаление данных', () => {
  it('ошибка удаления остается в карточке, запросы на связь видны', async () => {
    rpc.mockResolvedValue({ error: { message: 'user is admin or coach' } });
    render(<Admin />);
    await press('Запрос удаления', 'Удалить данные');
    expect(await (await card('Запрос удаления')).findByRole('alert')).toHaveTextContent(/это администратор или тренер/);
    expect(screen.getByText('Первый Игрок')).toBeInTheDocument();
  });

  it.each([['Удалить данные', 'Удалить данные'], ['Отклонить', 'Отклонить запрос']])('«%s» по уже обработанному запросу', async (button, confirm) => {
    rpc.mockResolvedValue({ error: { message: 'request not found or already handled' } });
    render(<Admin />);
    await press('Запрос удаления', button, confirm);
    const c = await card('Запрос удаления');
    expect(await c.findByText(handled)).toBeInTheDocument();
    expect(c.queryByRole('button')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
