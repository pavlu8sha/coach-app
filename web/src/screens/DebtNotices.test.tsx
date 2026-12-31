import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import AllDebts from './AllDebts';
import { NOTICE_TPL } from './DebtNotices';

// 0455, условия Н1–Н14: docs/acceptance/debt-notices-2026-12-25.md
const due = (x: object) => ({
  player_id: 'p1', full_name: 'Аня', player_status: 'active', group_name: 'U9', kind: 'extra', ref_id: 's1', detail: null, extra: null,
  on_date: '2026-12-12', location: 'Isani', home_location: 'Isani', due: 25, paid: 0, debt: 25, ...x,
});
const MSG = 'Добрый день!\nАня:\n• Дополнительная тренировка 12.12: 25 ₾';
const plan = [
  { user_id: 'u1', parent_name: 'Мама Ани', player_ids: ['p1'], names: 'Аня', debt: '25', channel: 'bot', reason: null, last_sent_at: null, message: MSG },
  { user_id: 'u3', parent_name: 'Папа Пети', player_ids: ['p3'], names: 'Петя', debt: '50', channel: 'bot', reason: null, last_sent_at: null, message: 'Петя 50' },
  { user_id: null, parent_name: '', player_ids: ['p2'], names: 'Гоша', debt: '40', channel: 'manual', reason: 'no_parent', last_sent_at: null, message: 'Гоша 40' },
  { user_id: 'u4', parent_name: 'Мама Евы', player_ids: ['p4'], names: 'Ева', debt: '10', channel: 'recent', reason: null, last_sent_at: '2026-12-25T08:00:00Z', message: 'x' },
];
beforeEach(() => {
  localStorage.clear();
  fake.rpc.club_dues_home_branch = () => {
    const rows = [due({}), due({ player_id: 'p2', full_name: 'Гоша', group_name: 'U11', kind: 'ind', ref_id: 'i1', due: 40, debt: 40 })];
    return { count: rows.length, rows };
  };
  fake.rpc.debt_notice_log = () => [];
  fake.rpc.debt_notice_preview = () => ({ count: plan.length, rows: plan });
  fake.rpc.debt_notice_send = () => ({ reminder_id: 'r1', bot: 1, manual: 1, recent: 0 });
});
const start = async () => { await act(async () => { render(<AllDebts />); }); };
const preview = async () => { await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Кому уйдет напоминание' })); }); };
const confirm = async () => { await act(async () => { fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отправить' })); }); };

describe('«Все долги»: напоминание через бота (0455)', () => {
  it('Н2, Н9: виден каждый получатель, текст сервера и причина ручной отправки; без подтверждения ничего не уходит', async () => {
    await start(); await preview();
    fireEvent.click(screen.getAllByRole('button', { name: 'Показать сообщение' })[0]);
    expect(screen.getByText((_, e) => e?.tagName === 'P' && e.textContent === MSG)).toBeInTheDocument();
    expect(screen.getByText(/Родителя нет в приложении/)).toBeInTheDocument();
    expect(screen.getByText(/Уже напоминали меньше суток назад/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Отправить через бота: 2' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отмена' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(fake.rpcCalls('debt_notice_send')).toEqual([]);
  });

  it('Н5: сообщение получают только отмеченные', async () => {
    await start(); await preview();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Петя' }));
    fireEvent.click(screen.getByRole('button', { name: 'Отправить через бота: 1' }));
    await confirm();
    expect(screen.getByText('В очереди бота: 1. Вручную: 1. Уже напоминали недавно: 0.')).toBeInTheDocument();
    const [a] = fake.rpcCalls('debt_notice_send');
    expect(a).toMatchObject({ p_kinds: null, p_players: null, p_refs: null, p_users: ['u1'], tpl: NOTICE_TPL });
    expect(a.req).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('Н5: все отметки сняты — отправить нельзя', async () => {
    await start(); await preview();
    fireEvent.click(screen.getByRole('button', { name: 'Снять все отметки' }));
    expect(screen.getByRole('button', { name: 'Отправить через бота: 0' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Отметить всех' }));
    expect(screen.getByRole('button', { name: 'Отправить через бота: 2' })).toBeEnabled();
  });

  it('Н1, Н14: фильтры уходят на сервер, смена фильтра закрывает прежний список', async () => {
    await start(); await preview();
    fireEvent.change(screen.getByRole('combobox', { name: 'Направление' }), { target: { value: 'ind' } });
    expect(screen.queryByText(/Мама Ани/)).toBeNull();
    fireEvent.change(screen.getByRole('combobox', { name: 'Группа' }), { target: { value: 'U11' } });
    await preview();
    expect(fake.rpcCalls('debt_notice_preview')[1]).toMatchObject({ p_kinds: ['ind'], p_players: ['p2'] });
  });

  it('Н16: напоминание только по отмеченным кубкам; смена направления сбрасывает выбор', async () => {
    fake.rpc.club_dues_home_branch = () => {
      const cup = (p: string, name: string, ref: string, detail: string) => due({ player_id: p, full_name: name, kind: 'event', ref_id: ref, detail, extra: 'cup', on_date: '2026-12-23', due: 120, debt: 120 });
      const rows = [cup('p1', 'Аня', 't1', 'Winter cup'), cup('p2', 'Гоша', 't2', 'Winter cup #2'), cup('p3', 'Петя', 't3', 'Другой'), due({ player_id: 'p4', full_name: 'Ева' })];
      return { count: rows.length, rows };
    };
    await start();
    expect(screen.queryByText(/Что именно/)).toBeNull();
    fireEvent.change(screen.getByRole('combobox', { name: 'Направление' }), { target: { value: 'event' } });
    fireEvent.click(screen.getByRole('checkbox', { name: /^Winter cup · / }));
    fireEvent.click(screen.getByRole('checkbox', { name: /^Winter cup #2 · / }));
    expect(screen.queryByText('Петя')).toBeNull();
    await preview();
    expect(fake.rpcCalls('debt_notice_preview')[0]).toMatchObject({ p_kinds: ['event'], p_players: null, p_refs: ['t1', 't2'] });
    fireEvent.change(screen.getByRole('combobox', { name: 'Направление' }), { target: { value: '' } });
    expect(screen.getByText('Петя')).toBeInTheDocument();
    await preview();
    expect(fake.rpcCalls('debt_notice_preview')[1]).toMatchObject({ p_kinds: null, p_refs: null });
  });

  it('Н14: поздний ответ прежнего фильтра не показывается', async () => {
    let release!: (v: unknown) => void;
    fake.rpc.debt_notice_preview = () => new Promise(ok => { release = ok; });
    await start(); await preview();
    fireEvent.change(screen.getByRole('combobox', { name: 'Направление' }), { target: { value: 'ind' } });
    await act(async () => { release({ count: plan.length, rows: plan }); });
    expect(screen.queryByText(/Мама Ани/)).toBeNull();
  });

  it('Н14: ошибка и неполный ответ не выглядят как «напоминать некому»', async () => {
    fake.rpc.debt_notice_preview = () => ({ count: 5, rows: [] });
    await start(); await preview();
    expect(screen.queryByText('Напоминать некому.')).toBeNull();
    expect(screen.getByRole('status')).toHaveClass('error');
    fake.rpc.debt_notice_preview = () => ({ data: null, error: { message: 'Could not find the function' } });
    await preview();
    expect(screen.getByText(/миграция 0455/)).toBeInTheDocument();
  });

  it('Н8: после ошибки отправки повтор идет с тем же ключом', async () => {
    fake.rpc.debt_notice_send = () => ({ data: null, error: { message: 'Failed to fetch' } });
    await start(); await preview();
    for (let i = 0; i < 2; i++) {
      fireEvent.click(screen.getByRole('button', { name: 'Отправить через бота: 2' }));
      await confirm();
    }
    const [a, b] = fake.rpcCalls('debt_notice_send');
    expect(b.req).toBe(a.req);
  });

  it('Н4: без {долги} список не построить; правка текста закрывает прежний список', async () => {
    await start(); await preview();
    fireEvent.change(screen.getByLabelText('Текст сообщения'), { target: { value: 'Оплатите' } });
    expect(screen.queryByText(/Мама Ани/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Кому уйдет напоминание' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Вернуть исходный текст' }));
    expect(screen.getByRole('button', { name: 'Кому уйдет напоминание' })).toBeEnabled();
  });

  it('Н9: сообщение для ручной отправки копируется целиком', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } });
    await start(); await preview();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Скопировать сообщение' })); });
    expect(writeText).toHaveBeenCalledWith('Гоша 40');
    vi.unstubAllGlobals();
  });

  it('Н11: журнал с направлением и доставкой, получатели по нажатию', async () => {
    fake.rpc.debt_notice_log = () => [{ reminder_id: 'r1', created_at: '2026-12-25T08:00:00Z', created_by: 'Павел', kinds: ['extra'], bot: 2, delivered: 1, failed: 1, manual: 0, recent: 0 }];
    fake.rpc.debt_reminder_recipients_list = () => [{ user_id: 'u1', parent_name: 'Мама Ани', names: 'Аня', text: 'x', channel: 'bot', reason: null, state: 'failed' }];
    await start();
    expect(screen.getByText(/Дополнительные тренировки\. Не доставлено: 1/)).toBeInTheDocument();
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: /Павел: доставлено 1 из 2/ })); });
    expect(screen.getByText('Аня · Мама Ани: не доставлено')).toBeInTheDocument();
  });
});
