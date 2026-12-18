// «Требует внимания» вверху «Еще» (#1004, первая версия): заявки, отмены без решения, долги.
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
  on_date: '2026-11-01', location: null, due: debt, paid: 0, debt,
});
const DUES = [due('p1', 'Аня', 100), due('p1', 'Аня', 50.5, 'eq'), due('p2', 'Боря', 30), due('p3', 'Вера', 0)];

beforeEach(() => {
  resetAttentionCache();
  fake.db.trials = [{ id: 't1', status: 'new' }, { id: 't2', status: 'new' }, { id: 't3', status: 'contacted' }];
  fake.db.booking_cancellations = [{ id: 'c1', status: 'awaiting' }, { id: 'c2', status: 'refunded' }];
  fake.rpc.club_dues = () => DUES;
  fake.rpc.notifications_failed_recent = () => 3;
});

describe('loadSignals: счет из уже хранимых данных', () => {
  it('новые заявки, отмены «ждет решения», игроки с долгом и сумма, недошедшие уведомления', async () => {
    const s = await loadSignals();
    expect(s.map(x => [x.id, x.count, x.error])).toEqual([['leads', 2, null], ['cancel', 1, null], ['debts', 2, null], ['notify', 3, null]]);
    expect(s[2].sum).toBe(180.5);
  });

  it('сбой одного источника — ошибка этой строки, а не ноль; остальные считаются', async () => {
    fake.errors.trials = 'permission denied for table trials';
    fake.rpc.club_dues = () => ({ error: { message: 'boom' } });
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

  it('сводка долгов держится 5 минут: повторное открытие не пересчитывает club_dues, «повторить» пересчитывает', async () => {
    await loadSignals();
    await loadSignals();
    expect(fake.rpcCalls('club_dues')).toHaveLength(1);
    await loadSignals(true);
    expect(fake.rpcCalls('club_dues')).toHaveLength(2);
  });

  it('выход и смена пользователя забывают сводку долгов: новый администратор не видит чужие числа', async () => {
    attentionAuthEvent('SIGNED_IN', { user: { id: 'admin-a' } });
    expect((await loadSignals())[2]).toMatchObject({ count: 2 });
    attentionAuthEvent('SIGNED_OUT', null);
    fake.rpc.club_dues = () => [due('p9', 'Гоша', 10)];
    attentionAuthEvent('SIGNED_IN', { user: { id: 'admin-b' } });
    expect((await loadSignals())[2]).toMatchObject({ count: 1, sum: 10 });
    expect(fake.rpcCalls('club_dues')).toHaveLength(2);
    // смена пользователя без события выхода тоже сбрасывает кэш
    fake.rpc.club_dues = () => DUES;
    attentionAuthEvent('SIGNED_IN', { user: { id: 'admin-a' } });
    expect((await loadSignals())[2]).toMatchObject({ count: 2 });
    expect(fake.rpcCalls('club_dues')).toHaveLength(3);
  });

  it('ответ, пришедший после выхода, не попадает в кэш следующего пользователя', async () => {
    attentionAuthEvent('SIGNED_IN', { user: { id: 'admin-a' } });
    fake.rpc.club_dues = () => { attentionAuthEvent('SIGNED_OUT', null); return DUES; };
    await loadSignals();
    fake.rpc.club_dues = () => [];
    attentionAuthEvent('SIGNED_IN', { user: { id: 'admin-b' } });
    expect((await loadSignals())[2]).toMatchObject({ count: 0 });
    expect(fake.rpcCalls('club_dues')).toHaveLength(2);
  });

  it('ошибка сводки долгов не кэшируется', async () => {
    fake.rpc.club_dues = () => ({ error: { message: 'boom' } });
    await loadSignals();
    fake.rpc.club_dues = () => DUES;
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
    fake.rpc.club_dues = () => [];
    fake.rpc.notifications_failed_recent = () => 0;
    more();
    const b = await block();
    expect(await within(b).findByText('Новых заявок, отмен без решения, долгов и недошедших уведомлений нет')).toBeInTheDocument();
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

  it('«Уведомления не дошли»: число видно, экрана журнала пока нет, нажатие никуда не ведет', async () => {
    more();
    const b = await block();
    const row = await within(b).findByText('Уведомления не дошли');
    expect(within(b).getByText('3')).toBeInTheDocument();
    fireEvent.click(row);
    expect(screen.getByRole('heading', { name: 'Еще' })).toBeInTheDocument();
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

  it('уведомления: переход в журнал появляется, только когда раздел «Журнал уведомлений» есть в меню', () => {
    expect(notifyTarget(() => false)).toBeUndefined();
    expect(notifyTarget(id => id === 'journal')).toEqual({ section: 'journal', ui: [] });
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
