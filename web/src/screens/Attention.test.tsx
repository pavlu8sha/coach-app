// «Требует внимания» вверху «Еще» (#1004, первая версия): заявки, отмены без решения, долги.
import { failNth } from '../test/failNth';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { DirtyGuardHost, NavProvider, NavRoot } from '../nav';
import More from './More';
import { attentionAuthEvent, loadSignals, notifyTarget, resetAttentionCache, TARGETS } from './Attention';

const inApp = (ui: React.ReactNode) => (
  <NavProvider initial="more">
    <NavRoot root="more">{ui}</NavRoot>
    <DirtyGuardHost />
  </NavProvider>
);
const more = () => render(inApp(<More groups={[]} bar={[]} onMenuChanged={() => {}} />));
const block = async () => {
  const label = await screen.findByText('Требует внимания');
  return label.parentElement as HTMLElement;
};

const due = (player_id: string, full_name: string, debt: number, kind = 'sub') => ({
  player_id, full_name, player_status: 'active', group_name: 'U9-A', kind, ref_id: kind + player_id + debt, detail: null, extra: null,
  on_date: '2026-11-01', location: null, home_location: null, due: debt, paid: 0, debt,
});
const summary = (count: number, total: number) => [{ debtor_count: count, debt_total: total }];
const missed = (player_id: string, away_until: string | null) => ({ player_id, full_name: 'Пропал ' + player_id, group_name: 'U9-A', missed: 4, last_present: null, away_until, parents: [] });
const DUES = [due('p1', 'Аня', 100), due('p1', 'Аня', 50.5, 'eq'), due('p2', 'Боря', 30), due('p3', 'Вера', 0)];

beforeEach(() => {
  resetAttentionCache();
  fake.db.trials = [{ id: 't1', status: 'new' }, { id: 't2', status: 'new' }, { id: 't3', status: 'contacted' }];
  fake.db.booking_cancellations = [{ id: 'c1', status: 'awaiting' }, { id: 'c2', status: 'refunded' }];
  fake.rpc.club_dues_home_branch = () => ({ count: 3, rows: DUES.filter(d => d.debt > 0) }); // список по клику, не источник для итогового числа
  fake.rpc.attention_debt_summary = () => summary(2, 180.5);
  fake.rpc.notifications_failed_recent = () => 3;
  fake.rpc.missed_trainings_list = () => [missed('m1', null), missed('m2', '2027-01-10')];
});

describe('loadSignals: счет из уже хранимых данных', () => {
  it('новые заявки, отмены «ждет решения», игроки с долгом и сумма, недошедшие уведомления', async () => {
    const s = await loadSignals();
    expect(s.map(x => [x.id, x.count, x.error])).toEqual([['leads', 2, null], ['cancel', 1, null], ['debts', 2, null], ['notify', 3, null], ['missed', 1, null], ['trialDecision', 0, null], ['equipmentReady', 0, null]]);
    expect(s[2].sum).toBe(180.5);
  });

  it('итог свыше 1000 строк приходит одним агрегатом, а не из обрезанного списка', async () => {
    fake.rpc.club_dues = () => Array.from({ length: 1000 }, (_, i) => due(String(i), 'Игрок', 1.25));
    fake.rpc.attention_debt_summary = () => [{ debtor_count: '1001', debt_total: '1253.60' }];
    expect((await loadSignals())[2]).toMatchObject({ id: 'debts', count: 1001, sum: 1253.6, error: null });
    expect(fake.rpcCalls('club_dues')).toHaveLength(0);
    expect(fake.rpcCalls('club_dues_home_branch')).toHaveLength(0);
  });

  it('до миграции 0350 явно показывает недоступную сводку без неполного HTTP-списка и нуля', async () => {
    fake.rpc.attention_debt_summary = () => ({ error: { code: 'PGRST202', message: 'missing RPC' } });
    more();
    const b = await block();
    expect(await within(b).findByText(/сводка долгов еще не установлена в базе \(миграция 0350\)/)).toBeInTheDocument();
    expect(within(b).getByText('Новые заявки')).toBeInTheDocument();
    expect(fake.rpcCalls('club_dues')).toHaveLength(0);
    expect(fake.rpcCalls('club_dues_home_branch')).toHaveLength(0);
  });

  it.each([null, [], [{ debtor_count: 2, debt_total: null }], summary(0, 2)].map(response => [response] as const))('неверный ответ сводки %j не превращается в нулевой итог', async (response) => {
    fake.rpc.attention_debt_summary = () => response;
    expect((await loadSignals())[2]).toMatchObject({ count: null, error: 'Нет данных' });
  });

  it('сбой одного источника — ошибка этой строки, а не ноль; остальные считаются', async () => {
    fake.errors.trials = 'permission denied for table trials';
    fake.rpc.attention_debt_summary = () => ({ error: { message: 'boom' } });
    const s = await loadSignals();
    expect(s[0]).toMatchObject({ id: 'leads', count: null });
    expect(s[0].error).toBeTruthy();
    expect(s[1]).toMatchObject({ id: 'cancel', count: 1, error: null });
    expect(s[2]).toMatchObject({ id: 'debts', count: null });
    expect(s[2].error).toBeTruthy();
  });

  it('уведомления: миграция 0336 не применена — понятная ошибка, а не ноль; пустой ответ — тоже ошибка', async () => {
    fake.rpc.notifications_failed_recent = () => ({ error: { code: 'PGRST202', message: 'Could not find the function public.notifications_failed_recent in the schema cache' } });
    expect((await loadSignals())[3]).toMatchObject({ count: null, error: 'счетчик еще не установлен в базе (миграция 0336)' });
    fake.rpc.notifications_failed_recent = () => null;
    expect((await loadSignals())[3].count).toBeNull();
  });

  it('сбой сети (исключение) тоже показывается как ошибка', async () => {
    fake.rejects.booking_cancellations = 'network';
    const s = await loadSignals();
    expect(s[1].count).toBeNull();
    expect(s[1].error).toBeTruthy();
  });

  it('сводка долгов держится 5 минут: повторное открытие не пересчитывает сводку, «повторить» пересчитывает', async () => {
    await loadSignals();
    await loadSignals();
    expect(fake.rpcCalls('attention_debt_summary')).toHaveLength(1);
    await loadSignals(true);
    expect(fake.rpcCalls('attention_debt_summary')).toHaveLength(2);
  });

  it('выход и смена пользователя забывают сводку долгов: новый администратор не видит чужие числа', async () => {
    attentionAuthEvent('SIGNED_IN', { user: { id: 'admin-a' } });
    expect((await loadSignals())[2]).toMatchObject({ count: 2 });
    attentionAuthEvent('SIGNED_OUT', null);
    fake.rpc.attention_debt_summary = () => summary(1, 10);
    attentionAuthEvent('SIGNED_IN', { user: { id: 'admin-b' } });
    expect((await loadSignals())[2]).toMatchObject({ count: 1, sum: 10 });
    expect(fake.rpcCalls('attention_debt_summary')).toHaveLength(2);
    // смена пользователя без события выхода тоже сбрасывает кэш
    fake.rpc.attention_debt_summary = () => summary(2, 180.5);
    attentionAuthEvent('SIGNED_IN', { user: { id: 'admin-a' } });
    expect((await loadSignals())[2]).toMatchObject({ count: 2 });
    expect(fake.rpcCalls('attention_debt_summary')).toHaveLength(3);
  });

  it('ответ, пришедший после выхода, не попадает в кэш следующего пользователя', async () => {
    attentionAuthEvent('SIGNED_IN', { user: { id: 'admin-a' } });
    fake.rpc.attention_debt_summary = () => { attentionAuthEvent('SIGNED_OUT', null); return summary(2, 180.5); };
    await loadSignals();
    fake.rpc.attention_debt_summary = () => summary(0, 0);
    attentionAuthEvent('SIGNED_IN', { user: { id: 'admin-b' } });
    expect((await loadSignals())[2]).toMatchObject({ count: 0 });
    expect(fake.rpcCalls('attention_debt_summary')).toHaveLength(2);
  });

  it('ошибка сводки долгов не кэшируется', async () => {
    fake.rpc.attention_debt_summary = () => ({ error: { message: 'boom' } });
    await loadSignals();
    fake.rpc.attention_debt_summary = () => summary(2, 180.5);
    expect((await loadSignals())[2]).toMatchObject({ count: 2, error: null });
  });
});

describe('блок в «Еще»', () => {
  it('показывает только строки, где есть дела, с числом', async () => {
    fake.db.booking_cancellations = [];
    more();
    const b = await block();
    expect(await within(b).findByText('Новые заявки')).toBeInTheDocument();
    expect(within(b).getByText('Долги игроков')).toBeInTheDocument();
    expect(within(b).getByText('Игроков с долгом: 2, всего 180.50 ₾', { exact: false })).toBeInTheDocument();
    expect(within(b).queryByText('Отмены записей ждут решения')).not.toBeInTheDocument();
  });

  it('дел нет — короткая строка, а не пустота', async () => {
    fake.db.trials = [];
    fake.db.booking_cancellations = [];
    fake.rpc.attention_debt_summary = () => summary(0, 0);
    fake.rpc.notifications_failed_recent = () => 0;
    fake.rpc.missed_trainings_list = () => [missed('m2', '2027-01-10')]; // предупредивший в число не входит (ДН-05)
    more();
    const b = await block();
    expect(await within(b).findByText('Нет дел, требующих внимания')).toBeInTheDocument();
  });

  it('ошибка источника видна, нажатие повторяет загрузку', async () => {
    fake.errorsNext.trials = 'boom';
    more();
    const b = await block();
    const row = await within(b).findByText('Новые заявки');
    expect(within(b).getByText(/Не удалось проверить/)).toBeInTheDocument();
    fireEvent.click(row);
    await waitFor(() => expect(within(b).queryByText(/Не удалось проверить/)).not.toBeInTheDocument());
    expect(within(b).getByText('Ждут первого контакта')).toBeInTheDocument();
  });

  it('«Уведомления не дошли»: число видно, нажатие открывает журнал failed', async () => {
    more();
    const b = await block();
    const row = await within(b).findByText('Уведомления не дошли');
    expect(within(b).getByText('3')).toBeInTheDocument();
    fake.rpc.notification_journal_page = () => ({ updated: '2026-12-25T12:00Z', summary: { total: 3, failed: 3, pending: 0, sent: 0, skipped: 0, old: 0, stalled: 0 }, rows: [], kinds: [], people: [], next_cursor: null });
    fireEvent.click(row);
    expect(screen.getByRole('heading', { name: 'Журнал уведомлений' })).toBeInTheDocument();
    await waitFor(() => expect(fake.rpcCalls('notification_journal_page').at(-1)).toMatchObject({ from_day: null, to_day: null, p_state: 'failed' }));
  });

  it('ДН-08: «Давно не были» считает только непредупредивших и открывает раздел', async () => {
    more();
    const b = await block();
    const row = (await within(b).findByText('Давно не были')).closest('button') as HTMLElement;
    expect(within(row).getByText('1')).toBeInTheDocument();
    fireEvent.click(row);
    expect(await screen.findByText('Пропал m1')).toBeInTheDocument(); // сначала данные: заголовок загрузки заменяется заголовком экрана
    expect(screen.getByRole('heading', { name: 'Давно не были' })).toBeInTheDocument();
  });

  it('ДН-08: нет миграции 0391 или неверный ответ: ошибка строки, а не ноль', async () => {
    fake.rpc.missed_trainings_list = () => ({ error: { code: 'PGRST202', message: 'missing' } });
    expect((await loadSignals())[4]).toMatchObject({ count: null, error: 'список пропусков еще не установлен в базе (миграция 0391)' });
    fake.rpc.missed_trainings_list = () => null;
    expect((await loadSignals())[4]).toMatchObject({ count: null, error: 'Нет данных' });
  });

  it('«Новые заявки» открывает раздел «Заявки»', async () => {
    fake.db.trials = [{ id: 't1', status: 'new', full_name: 'Ира Новая', created_at: '2026-12-10T10:00:00Z' }];
    more();
    fireEvent.click(await within(await block()).findByText('Новые заявки'));
    expect(await screen.findByRole('heading', { name: 'Заявки' })).toBeInTheDocument();
  });

  it('«Долги игроков» открывает «Оплаты» → «Должники» → «Все долги»', async () => {
    more();
    fireEvent.click(await within(await block()).findByText('Долги игроков'));
    expect(await screen.findByRole('heading', { name: 'Должники' })).toBeInTheDocument();
    expect(await screen.findByText('Аня')).toBeInTheDocument();
  });

  it('«Отмены записей» открывает «Индивидуальные» на вкладке отмен', async () => {
    fake.db.booking_cancellations = [{ id: 'c1', kind: 'individual', session_id: 's1', starts_at: '2026-12-20T10:00:00', label: null, amount: 40, status: 'awaiting', cancelled_at: '2026-12-15T09:00:00Z', decided_at: null, note: null, players: { full_name: 'Гоша Отмена' } }];
    more();
    fireEvent.click(await within(await block()).findByText('Отмены записей ждут решения'));
    expect(await screen.findByRole('heading', { name: 'Индивидуальные' })).toBeInTheDocument();
    expect(await screen.findByText('Гоша Отмена', { exact: false })).toBeInTheDocument();
  });

  it('из счетчика открывается именно failed за последние 7 суток, из меню — сегодня и все', async () => {
    fake.rpc.notification_journal_page = () => ({ updated: '2026-12-25T12:00Z', summary: { total: 3, failed: 3, pending: 0, sent: 0, skipped: 0, old: 0, stalled: 0 }, rows: [], kinds: [], people: [], next_cursor: null });
    more();
    fireEvent.click(await within(await block()).findByText('Уведомления не дошли'));
    expect(await screen.findByRole('heading', { name: 'Журнал уведомлений' })).toBeInTheDocument();
    await waitFor(() => expect(fake.rpcCalls('notification_journal_page').at(-1)).toMatchObject({ from_day: null, to_day: null, p_state: 'failed', p_cursor: null }));
    expect(screen.getByText(/Последние 7 дней/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Еще' }));
    fireEvent.click(await screen.findByText('Журнал уведомлений'));
    await waitFor(() => expect(fake.rpcCalls('notification_journal_page').at(-1)).toMatchObject({ from_day: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), to_day: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), p_state: null, p_cursor: null }));
  });

  it('уведомления: переход в журнал появляется, только когда раздел «Журнал уведомлений» есть в меню', () => {
    expect(notifyTarget(() => false)).toBeUndefined();
    expect(notifyTarget(id => id === 'journal')).toEqual({ section: 'journal', ui: [{ key: 'journal.origin', value: 'failed7', entry: 'section' }] });
    expect(TARGETS.notify).toEqual(notifyTarget());
  });
});

describe('без прыжка при загрузке (18.12.2026)', () => {
  const status = () => screen.getByRole('status', { name: 'Проверяю заявки, отмены, долги и уведомления…' });

  it('первое открытие: заглушка из двух строк геометрии ListRow, а не строка текста; потом сами строки', async () => {
    more();
    const s = status();
    expect(s.querySelectorAll('.ks-skel')).toHaveLength(2);
    expect(s.closest('.ks-attention')).not.toBeNull();
    const b = await block();
    expect(await within(b).findByText('Долги игроков')).toBeInTheDocument();
    expect(within(b).queryByRole('status')).not.toBeInTheDocument();
  });

  it('повторное открытие «Еще»: строки видны в первом кадре и тихо обновляются', async () => {
    const first = more();
    expect(await screen.findByText('Долги игроков')).toBeInTheDocument();
    first.unmount();
    fake.rpc.notifications_failed_recent = () => 5;
    more();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(screen.getByText('Долги игроков')).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(await screen.findByText('5')).toBeInTheDocument();
  });

  it('выход и вход другим администратором: строк прежнего нет ни в одном кадре', async () => {
    attentionAuthEvent('SIGNED_IN', { user: { id: 'admin-a' } });
    const first = more();
    expect(await screen.findByText('Новые заявки')).toBeInTheDocument();
    first.unmount();
    attentionAuthEvent('SIGNED_OUT', null);
    fake.db.trials = [];
    attentionAuthEvent('SIGNED_IN', { user: { id: 'admin-b' } });
    more();
    expect(status()).toBeInTheDocument();
    expect(screen.queryByText('Новые заявки')).not.toBeInTheDocument();
    expect(await screen.findByText('Долги игроков')).toBeInTheDocument();
    expect(screen.queryByText('Новые заявки')).not.toBeInTheDocument();
  });

  it('ответ, пришедший после выхода, не запоминается для следующего пользователя', async () => {
    attentionAuthEvent('SIGNED_IN', { user: { id: 'admin-a' } });
    fake.rpc.notifications_failed_recent = () => { attentionAuthEvent('SIGNED_OUT', null); return 3; };
    const first = more();
    expect(await screen.findByText('Новые заявки')).toBeInTheDocument();
    first.unmount();
    fake.rpc.notifications_failed_recent = () => 3;
    attentionAuthEvent('SIGNED_IN', { user: { id: 'admin-b' } });
    more();
    expect(status()).toBeInTheDocument();
    expect(screen.queryByText('Новые заявки')).not.toBeInTheDocument();
  });
});

it('отделяет старые новые заявки от обработанных и считает детей, а не родителей', async () => {
  fake.db.trials = [
    { status: 'new', created_at: '2020-01-01T00:00:00Z' },
    { status: 'new', created_at: new Date().toISOString() },
    { status: 'contacted', created_at: '2020-01-01T00:00:00Z' },
  ];
  fake.rpc.missed_trainings_list = () => [missed('a', null), missed('b', '2027-01-01'),
    { ...missed('c', null), parents: [{ username: 'test1', name: null }, { username: 'test2', name: null }] }];
  const signals = await loadSignals();
  expect(signals[0]).toMatchObject({ count: 2, overdue: 1 });
  expect(signals[4]).toMatchObject({ count: 2, unreachable: 1 });
});

it('при сбое детализации сохраняет число заявок и позволяет обновить сводку', async () => {
  fake.db.trials = [{ id: 't1', status: 'new', created_at: '2020-01-01T00:00:00Z' }];
  // Two independent head counts (new and trial decision), then age detail.
  const failure = failNth('trials', 3);
  try {
    more();
    const b = within(await block());
    const hint = await b.findByText('Срок ожидания неизвестен. Обновите сводку.');
    expect(hint.closest('button')).toHaveTextContent('1');
    fireEvent.click(b.getByRole('button', { name: 'Обновить сводку' }));
    expect(await b.findByText('Ждут первого контакта более суток: 1')).toBeVisible();
    expect(fake.rpcCalls('attention_debt_summary')).toHaveLength(2);
  } finally {
    failure.restore();
  }
});
