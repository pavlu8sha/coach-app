import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Admin from './Admin';

const { reads, from, rpc } = vi.hoisted(() => {
  const reads: Record<string, ReturnType<typeof vi.fn>> = {
    link_requests: vi.fn(), data_requests: vi.fn(), player_guardians: vi.fn(),
  };
  const from = vi.fn((table: string) => ({
    select: () => ({
      eq: () => ({ order: () => reads[table]() }),
      in: () => reads[table](),
    }),
  }));
  return { reads, from, rpc: vi.fn() };
});
vi.mock('../lib/supabase', () => ({ supabase: { from, rpc } }));
vi.mock('../nav', () => ({ useNavState: () => ['requests', vi.fn()] }));

const del = { id: 'deletion', created_at: '2026-12-01', users: { display_name: 'Запрос удаления', telegram_id: 1 } };
const link = { id: 'link', player_id: 'child', user_id: 'parent', players: { full_name: 'Игрок для привязки' } };

beforeEach(() => {
  vi.resetAllMocks();
  from.mockImplementation((table: string) => ({
    select: () => ({ eq: () => ({ order: () => reads[table]() }), in: () => reads[table]() }),
  }));
  reads.link_requests.mockResolvedValue({ data: [link], error: null });
  reads.player_guardians.mockResolvedValue({ data: [], error: null });
  reads.data_requests.mockResolvedValue({ data: [del], error: null });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
});

describe('Запросы на удаление данных', () => {
  it('различает ошибку, загрузку и пустой список, повторяя только удаление', async () => {
    let resolve!: (x: { data: never[]; error: null }) => void;
    reads.data_requests.mockResolvedValueOnce({ error: { message: 'network' } })
      .mockImplementationOnce(() => new Promise(r => { resolve = r; }));
    render(<Admin />);
    const retry = await screen.findByRole('button', { name: 'Повторить' });
    expect(screen.getByText('Игрок для привязки')).toBeTruthy();
    expect(screen.queryByText('Запросов на удаление данных нет')).toBeNull();
    fireEvent.click(retry);
    expect(screen.getByRole('status', { name: 'Загрузка' })).toBeTruthy();
    expect(screen.getByText('Игрок для привязки')).toBeTruthy();
    expect(reads.link_requests).toHaveBeenCalledTimes(1);
    resolve({ data: [], error: null });
    expect(await screen.findByText('Запросов на удаление данных нет')).toBeTruthy();
  });

  it('отмена не пишет, ошибка сохраняет введенную причину, повтор обновляет только удаление', async () => {
    let finish!: (x: { error: { message: string } }) => void;
    rpc.mockImplementationOnce(() => new Promise(r => { finish = r; })).mockResolvedValueOnce({ error: null });
    render(<Admin />);
    const card = (await screen.findByText('Запрос удаления')).closest('article')!;
    const open = () => fireEvent.click(within(card).getByRole('button', { name: 'Отклонить' }));
    open();
    let dialog = within(screen.getByRole('dialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Отмена' }));
    expect(rpc).not.toHaveBeenCalled();
    open();
    dialog = within(screen.getByRole('dialog'));
    const reason = dialog.getByRole('textbox', { name: 'Причина отказа (необязательно)' });
    fireEvent.change(reason, { target: { value: 'Причина' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Отклонить запрос' }));
    expect((dialog.getByRole('button', { name: 'Отклоняем…' }) as HTMLButtonElement).disabled).toBe(true);
    finish({ error: { message: 'Ошибка' } });
    await dialog.findByRole('alert');
    expect((reason as HTMLTextAreaElement).value).toBe('Причина');
    fireEvent.click(dialog.getByRole('button', { name: 'Отклонить запрос' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc).toHaveBeenLastCalledWith('reject_data_request', { r: 'deletion', why: 'Причина' });
    expect(reads.link_requests).toHaveBeenCalledTimes(1);
  });

  it('подтверждает отказ без причины', async () => {
    rpc.mockResolvedValue({ error: null });
    render(<Admin />);
    const card = (await screen.findByText('Запрос удаления')).closest('article')!;
    fireEvent.click(within(card).getByRole('button', { name: 'Отклонить' }));
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    expect(within(screen.getByRole('dialog')).queryByRole('button', { name: 'Развернуть на весь экран' })).toBeNull();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Отклонить запрос' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(rpc).toHaveBeenCalledWith('reject_data_request', { r: 'deletion', why: '' });
  });
  it('после Escape возвращает фокус на кнопку и снимает блокировку прокрутки', async () => {
    render(<Admin />);
    const card = (await screen.findByText('Запрос удаления')).closest('article')!;
    const button = within(card).getByRole('button', { name: 'Отклонить' });
    fireEvent.click(button);
    expect(document.body.style.position).toBe('fixed');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(button);
    expect(document.body.style.position).not.toBe('fixed');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('при уходе с экрана с открытым отказом не оставляет страницу заблокированной', async () => {
    const view = render(<Admin />);
    const card = (await screen.findByText('Запрос удаления')).closest('article')!;
    fireEvent.click(within(card).getByRole('button', { name: 'Отклонить' }));
    expect(document.body.style.position).toBe('fixed');
    view.unmount();
    expect(document.body.style.position).not.toBe('fixed');
  });

});
