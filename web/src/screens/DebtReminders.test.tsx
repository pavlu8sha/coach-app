import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import Debtors from './Debtors';

// #988 (0288): напоминание должникам через бота из «Должники»
vi.useFakeTimers({ toFake: ['Date'] });
vi.setSystemTime(new Date(2026, 10, 15, 12, 0, 0));

function seed() {
  fake.rpc.debtors = () => [
    { group_name: 'U9', player_id: 'p1', full_name: 'Аня', tariff: 100, paid: 0, debt: 100 },
    { group_name: 'U11', player_id: 'p2', full_name: 'Гоша', tariff: 100, paid: 0, debt: 100 },
  ];
  fake.db.subscriptions = [];
  fake.db.clubs = [{ id: 'c1' }];
  fake.db.club_settings = [];
  fake.rpc.debt_reminder_log = () => [];
  fake.rpc.debt_reminder_preview = () => [
    { user_id: 'u1', parent_name: 'Мама Ани', player_ids: ['p1'], names: 'Аня', debt: '100', channel: 'bot', reason: null, last_sent_at: null },
    { user_id: null, parent_name: '', player_ids: ['p2'], names: 'Гоша', debt: '100', channel: 'manual', reason: 'no_parent', last_sent_at: null },
  ];
}
afterEach(() => vi.restoreAllMocks());

describe('«Должники»: напоминание через бота (0288)', () => {
  it('показывает, кому уйдет, и без подтверждения ничего не отправляет', async () => {
    seed();
    render(<Debtors />);
    fireEvent.click(await screen.findByRole('button', { name: 'Кому уйдет напоминание' }));
    expect(await screen.findByText('Аня · Мама Ани')).toBeInTheDocument();
    expect(screen.getByText(/Родителя нет в приложении/)).toBeInTheDocument();
    expect(screen.getByText(/Пример: Добрый день\s+У вас не оплачен абонемент за ноябрь/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Отправить через бота: 1' }));
    const dlg = within(await screen.findByRole('dialog'));
    fireEvent.click(dlg.getByRole('button', { name: 'Отмена' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(fake.rpcCalls('debt_reminder_send')).toEqual([]);
  });

  it('после подтверждения отправляет с ключом запроса, месяцем и текстом; итог виден', async () => {
    seed();
    fake.rpc.debt_reminder_send = () => [{ reminder_id: 'r1', bot: 1, manual: 1, recent: 0 }];
    render(<Debtors />);
    fireEvent.click(await screen.findByRole('button', { name: 'Кому уйдет напоминание' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Отправить через бота: 1' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отправить' }));
    expect(await screen.findByText('В очереди бота: 1. Вручную: 1. Уже напоминали недавно: 0.')).toBeInTheDocument();
    const [a] = fake.rpcCalls('debt_reminder_send');
    expect(a).toMatchObject({ m: '2026-11-01', month_label: 'ноябрь', only_players: null, tpl: 'Добрый день\nУ вас не оплачен абонемент за {месяц}' });
    expect(a.req).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('с фильтром группы отправляет только детям этой группы', async () => {
    seed();
    fake.rpc.debt_reminder_send = () => [{ reminder_id: 'r1', bot: 1, manual: 0, recent: 0 }];
    render(<Debtors />);
    fireEvent.change(await screen.findByLabelText('Группа'), { target: { value: 'U9' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Кому уйдет напоминание' }));
    expect(await screen.findByText('Аня · Мама Ани')).toBeInTheDocument();
    expect(screen.queryByText(/Родителя нет в приложении/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Отправить через бота: 1' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отправить' }));
    await waitFor(() => expect(fake.rpcCalls('debt_reminder_send')[0]).toMatchObject({ only_players: ['p1'] }));
  });

  it('родитель привязан, но согласие отозвано: своя причина, а не «нет родителя» (0291)', async () => {
    seed();
    fake.rpc.debt_reminder_preview = () => [
      { user_id: null, parent_name: '', player_ids: ['p2'], names: 'Гоша', debt: '100', channel: 'manual', reason: 'no_access', last_sent_at: null },
    ];
    render(<Debtors />);
    fireEvent.click(await screen.findByRole('button', { name: 'Кому уйдет напоминание' }));
    expect(await screen.findByText(/Нет действующего доступа родителя для отправки через бота/)).toBeInTheDocument();
    expect(screen.queryByText(/Родителя нет в приложении/)).not.toBeInTheDocument();
  });

  it('без миграции понятное сообщение', async () => {
    seed();
    fake.rpc.debt_reminder_preview = () => ({ error: { code: 'PGRST202', message: 'Could not find the function public.debt_reminder_preview(m) in the schema cache' } });
    render(<Debtors />);
    fireEvent.click(await screen.findByRole('button', { name: 'Кому уйдет напоминание' }));
    expect(await screen.findByText('Напоминания еще не установлены в базе (миграция 0288).')).toBeInTheDocument();
  });

  it('журнал: доставка по рассылке и получатели по нажатию', async () => {
    seed();
    fake.rpc.debt_reminder_log = () => [{ reminder_id: 'r1', created_at: '2026-11-10T08:00:00Z', created_by: 'Админ', template: 't', bot: 2, delivered: 1, failed: 1, manual: 1, recent: 0 }];
    fake.rpc.debt_reminder_recipients_list = () => [
      { user_id: 'u1', parent_name: 'Мама Ани', names: 'Аня', text: 't', channel: 'bot', reason: null, state: 'sent' },
      { user_id: 'u2', parent_name: 'Папа Бори', names: 'Боря', text: 't', channel: 'bot', reason: null, state: 'skipped' },
    ];
    render(<Debtors />);
    const btn = await screen.findByRole('button', { name: /Админ: доставлено 1 из 2/ });
    fireEvent.click(btn);
    expect(await screen.findByText('Аня · Мама Ани: доставлено')).toBeInTheDocument();
    expect(screen.getByText('Боря · Папа Бори: нет согласия, не отправлено')).toBeInTheDocument();
    expect(fake.rpcCalls('debt_reminder_recipients_list')).toEqual([{ rid: 'r1' }]);
  });

  it('ответ предпросмотра, пришедший после смены группы, отбрасывается', async () => {
    seed();
    let answer: (v: unknown) => void = () => {};
    fake.rpc.debt_reminder_preview = () => new Promise(r => { answer = r; });
    render(<Debtors />);
    fireEvent.click(await screen.findByRole('button', { name: 'Кому уйдет напоминание' }));
    fireEvent.change(screen.getByLabelText('Группа'), { target: { value: 'U9' } });
    answer([{ user_id: 'u1', parent_name: 'Мама Ани', player_ids: ['p1'], names: 'Аня', debt: '100', channel: 'bot', reason: null, last_sent_at: null }]);
    await new Promise(r => setTimeout(r, 0));
    expect(screen.queryByText('Аня · Мама Ани')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Отправить через бота/ })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Кому уйдет напоминание' })).toBeEnabled();
  });

  it('журнал: ответ по первой рассылке не перезаписывает получателей второй', async () => {
    seed();
    fake.rpc.debt_reminder_log = () => [
      { reminder_id: 'r1', created_at: '2026-11-10T08:00:00Z', created_by: 'Первый', template: 't', bot: 1, delivered: 1, failed: 0, manual: 0, recent: 0 },
      { reminder_id: 'r2', created_at: '2026-11-11T08:00:00Z', created_by: 'Второй', template: 't', bot: 1, delivered: 1, failed: 0, manual: 0, recent: 0 },
    ];
    let first: (v: unknown) => void = () => {};
    fake.rpc.debt_reminder_recipients_list = (a: { rid: string }) => a.rid === 'r1'
      ? new Promise(r => { first = r; })
      : [{ user_id: 'u2', parent_name: 'Папа Бори', names: 'Боря', text: 't', channel: 'bot', reason: null, state: 'sent' }];
    render(<Debtors />);
    fireEvent.click(await screen.findByRole('button', { name: /Первый: доставлено/ }));
    fireEvent.click(screen.getByRole('button', { name: /Второй: доставлено/ }));
    expect(await screen.findByText('Боря · Папа Бори: доставлено')).toBeInTheDocument();
    first([{ user_id: 'u1', parent_name: 'Мама Ани', names: 'Аня', text: 't', channel: 'bot', reason: null, state: 'sent' }]);
    await new Promise(r => setTimeout(r, 0));
    expect(screen.queryByText('Аня · Мама Ани: доставлено')).not.toBeInTheDocument();
    expect(screen.getByText('Боря · Папа Бори: доставлено')).toBeInTheDocument();
  });
});
