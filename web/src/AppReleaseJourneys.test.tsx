import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { fake, supabase } from './test/fakeSupabase';
import { mockShellAuth } from './test/shellAuth';
import { type Trial } from './screens/TrialJourney';
import { type MyChild } from './lib/myChildren';
import { CONSENT_VERSIONS } from './lib/consent';
import { tr, setLangForTests, type Lang } from './i18n';
import { today, addDays } from './lib/coach';
import { ERR_NETWORK } from './lib/userError';

afterEach(() => { setLangForTests(null); vi.useRealTimers(); });
const button = (text: string) => screen.getByRole('button', { name: tr(text) });
const findButton = (text: string) => screen.findByRole('button', { name: tr(text) });
const tab = async (text: string, moduleStatic = false) => {
  const bar = within(await screen.findByRole('navigation', { name: tr('Разделы') }));
  fireEvent.click(bar.getByRole('button', { name: moduleStatic ? text : tr(text) }));
};

describe('#1626A: actual App route, synthetic server only', () => {
  it.each(['ru', 'en', 'ka'] as const)('trial and enrollment never confer profile access without an authoritative child (%s)', async lang => {
    setLangForTests(lang);
    const kid: MyChild = { player_id: 'synthetic-linked-player', full_name: 'Synthetic Trial Child', group_id: 'synthetic-group', group_name: 'U10-A', status: 'active' };
    const other = { ...kid, player_id: 'synthetic-unrelated-player', full_name: 'Synthetic Unrelated Child' };
    let trial: Trial = { id: 'synthetic-trial', revision: 2, stage: 'offered', full_name: kid.full_name, birth_year: 2017, starts_at: '2099-01-02T06:00:00Z', instructions: 'Synthetic field', group_name: kid.group_name! };
    let request: 'pending' | 'approved' | null = null;
    let linked: MyChild[] = [];
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'parent' }];
    fake.db.players = [kid, other].map(c => ({ id: c.player_id, full_name: c.full_name, group_id: c.group_id, groups: { name: c.group_name }, birth_date: '2017-01-01', status: 'active' }));
    // A stale/incorrect table relation is not the server's access decision.
    fake.db.player_guardians = [{ user_id: 'u', player_id: other.player_id, players: { id: other.player_id, full_name: other.full_name, groups: { name: other.group_name } } }];
    fake.rpc.my_trials = () => [{ ...trial, link_state: request ?? undefined }];
    fake.rpc.my_children = () => linked;
    fake.rpc.my_link_requests = () => request ? [{ id: 'synthetic-link-request', status: request, player_id: kid.player_id, full_name: kid.full_name }] : [];
    fake.rpc.parent_match_totals = () => [];
    fake.rpc.my_pending_consents = () => [];
    fake.rpc.player_photo_get = () => null;
    fake.rpc.player_training_history = () => [];
    fake.rpc.trial_move = ({ i, rev, action, details }) => {
      if (i !== trial.id || rev !== trial.revision) return { error: { message: 'refresh trial' } };
      if (action === 'confirm' && trial.stage === 'offered') {
        trial = { ...trial, stage: 'confirmed', revision: 3 };
        return null;
      }
      if (action === 'link' && trial.stage === 'enrolled' && details.consent === CONSENT_VERSIONS[lang] && !request) {
        request = 'pending'; // consent creates a request, not a guardian or player link
        return null;
      }
      return { error: { message: 'check link' } };
    };
    const reads = vi.spyOn(supabase, 'from');
    const noAccess = () => {
      expect(screen.queryByRole('button', { name: tr('Профиль игрока: {name}', { name: kid.full_name }) })).toBeNull();
      expect(screen.queryByRole('button', { name: tr('Карточка игрока: {name}', { name: kid.full_name }) })).toBeNull();
      expect(screen.queryByRole('region', { name: other.full_name })).toBeNull();
      expect(fake.rpcCalls('player_photo_get')).toHaveLength(0);
      expect(fake.rpcCalls('player_training_history')).toHaveLength(0);
      expect(reads.mock.calls.filter(([table]) => table === 'players')).toHaveLength(0);
    };

    render(<App />);
    await screen.findByRole('heading', { name: tr('Подключите профиль ребенка') });
    noAccess();
    fireEvent.click(await findButton('Мои заявки'));
    await screen.findByRole('heading', { name: tr('Мои заявки') });
    fireEvent.click(await findButton('Подтвердить время'));
    await waitFor(() => expect(fake.rpcCalls('trial_move')).toEqual([{ i: trial.id, rev: 2, action: 'confirm', details: {} }]));
    await waitFor(() => expect(screen.queryByRole('button', { name: tr('Подтвердить время') })).toBeNull());
    noAccess();

    // Synthetic staff transition, no real enrollment or notifications.
    trial = { ...trial, stage: 'enrolled', revision: 6 };
    fireEvent.click(button('Обновить'));
    const requestAccess = await findButton('Запросить доступ к профилю');
    expect(requestAccess).toBeDisabled();
    fireEvent.click(requestAccess);
    expect(fake.rpcCalls('trial_move')).toHaveLength(1);
    noAccess();
    fireEvent.click(screen.getByRole('checkbox'));
    expect(requestAccess).toBeEnabled();
    fireEvent.click(requestAccess);
    await screen.findByText(tr('Запрос отправлен'), { exact: true });
    expect(fake.rpcCalls('trial_move')).toEqual([
      { i: trial.id, rev: 2, action: 'confirm', details: {} },
      { i: trial.id, rev: 6, action: 'link', details: { consent: CONSENT_VERSIONS[lang] } },
    ]);
    noAccess();

    fireEvent.click(button('Назад'));
    expect(screen.queryByRole('heading', { name: tr('Мои заявки') })).toBeNull();
    // Reopen the actual parent home after leaving the trial inbox; this reads fresh link state.
    await tab('Расписание');
    await tab('Ребенок');
    await screen.findByRole('heading', { name: tr('Запрос отправлен') });
    noAccess();

    request = 'approved';
    await tab('Расписание');
    await tab('Ребенок');
    await screen.findByRole('heading', { name: tr('Ребенок пока не отображается') });
    const retry = await findButton('Проверить снова');
    fireEvent.click(retry);
    await screen.findByText(tr('Проверили: ребенок пока не отображается.'));
    noAccess();

    // Hold the successful server access check: the prior approval is still not permission.
    let release!: (value: MyChild[]) => void;
    fake.rpc.my_children = () => new Promise(resolve => { release = resolve; });
    fireEvent.click(button('Проверить снова'));
    expect(await screen.findByRole('button', { name: tr('Проверяю…') })).toBeDisabled();
    noAccess();
    linked = [kid];
    fake.rpc.my_children = () => linked;
    await act(async () => release(linked));
    const card = await screen.findByRole('region', { name: kid.full_name });
    const profile = await within(card).findByRole('button', { name: tr('Профиль игрока: {name}', { name: kid.full_name }) });
    expect(profile).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: other.full_name })).toBeNull();
    const photoIds = fake.rpcCalls('player_photo_get').map(a => a.p);
    expect(photoIds.length).toBeGreaterThan(0);
    expect(photoIds.every(id => id === kid.player_id)).toBe(true);
    fireEvent.click(profile);
    expect(await screen.findByRole('heading', { name: kid.full_name })).toBeInTheDocument();
    expect(screen.queryByText(other.full_name)).toBeNull();
    await waitFor(() => expect(fake.rpcCalls('player_training_history').length).toBeGreaterThan(0));
    expect(fake.rpcCalls('player_training_history').every(args => args.p === kid.player_id)).toBe(true);
    fireEvent.click(await findButton('Назад'));
    expect(await screen.findByRole('region', { name: kid.full_name })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: other.full_name })).toBeNull();
    expect(fake.rpcCalls('trial_move')).toHaveLength(2);
    expect(fake.rpcCalls('request_link')).toHaveLength(0); // trial_move owns this on the server
    expect(fake.calls.filter(c => c.kind !== 'rpc')).toEqual([]);
    expect(fake.calls.filter(c => c.kind === 'rpc' && /notify|broadcast|send_message/.test(c.name))).toEqual([]);
  });

  it.each(['ru', 'en', 'ka'] as Lang[])('commit with lost response and repeat through the real cash journal (%s)', async lang => {
    setLangForTests(lang);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-15T09:00:00Z'));
    const day = today();
    const month = day.slice(0, 7) + '-01';
    const actor = 'synthetic-cash-admin';
    const club = 'synthetic-cash-club';
    const player = 'synthetic-cash-player';
    const name = 'Synthetic Cash Child';
    fake.user = { id: actor };
    fake.db.users = [{ id: actor, club_id: club, is_admin: true, chosen_role: 'parent' }];
    fake.db.clubs = [{ id: club }];
    fake.db.groups = [{ id: 'synthetic-cash-group', name: 'U9-A', has_subscription: true }];
    fake.db.players = [{ id: player, full_name: name, group_id: 'synthetic-cash-group', groups: { name: 'U9-A', has_subscription: true }, status: 'active', pay_mode: 'subscription', pay_mode_from: null, pay_mode_until: null }];
    fake.db.prices = [{ group_id: null, kind: 'subscription', amount: 165, valid_from: '2020-01-01', valid_to: null }];
    fake.db.payments = [{ id: 'synthetic-prior-payment', player_id: player, amount: 50, paid_on: addDays(day, -1), method: 'Наличные', for_month: month, recorded_by: actor, players: { full_name: name } }];
    fake.db.subscriptions = [];
    fake.rpc.cash_day_service = () => [];
    // The fixture commits by unique request ID (not by call count). A wrong retry key creates a second fake row and fails the test.
    const committed = new Map<string, string>();
    fake.rpc.payment_add = ({ req, pid, amt, d, fm, mth }) => {
      const previous = committed.get(req);
      if (previous) return { data: { id: previous, duplicate: true } };
      const id = 'synthetic-receipt-' + (committed.size + 1);
      committed.set(req, id);
      fake.db.payments.push({ id, player_id: pid, request_id: req, amount: amt, paid_on: d, for_month: fm, method: mth, recorded_by: actor, recorded_at: new Date().toISOString(), players: { full_name: name } });
      return { error: { message: 'Failed to fetch' } };
    };
    const auth = mockShellAuth();
    try {
      render(<App />);
      // Static admin menu metadata is translated at import in this test runtime.
      await tab('Оплаты', true);
      fireEvent.change(await screen.findByLabelText(tr('Игрок (введите ФИ и выберите из списка)')), { target: { value: 'Synthetic Cash' } });
      fireEvent.click(await screen.findByRole('button', { name: new RegExp('^' + name + '.*U9-A') }));
      fireEvent.click(await findButton('Перевод'));
      const paidText = tr('Внесено {paid} из {due}', { paid: '50 ₾', due: '165 ₾' });
      const sub = (await screen.findByText(paidText, { exact: false })).closest('.ks-due') as HTMLElement;
      fireEvent.click(within(sub).getByRole('button', { name: tr('Принять оплату') }));
      fireEvent.change(within(sub).getByLabelText(new RegExp(tr('Сумма'))), { target: { value: '60' } });
      const submit = async () => {
        fireEvent.click(within(sub).getByRole('button', { name: tr('Записать платеж') }));
        fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: tr('Записать') }));
      };
      await submit();
      // The network error constant is localized at module load, before the test changes language.
      await screen.findByText(ERR_NETWORK, { exact: true });
      expect(fake.rpcCalls('payment_add')).toHaveLength(1);
      const first = fake.rpcCalls('payment_add')[0];
      expect(first).toMatchObject({ pid: player, amt: 60, d: day, fm: month, mth: 'Перевод', req: expect.any(String) });
      expect(first.req).toBeTruthy();
      expect(within(sub).getByLabelText(new RegExp(tr('Сумма')))).toHaveValue('60');
      expect(screen.queryByText(tr('Платеж записан.'), { exact: true })).toBeNull();
      expect(committed.size).toBe(1);
      await submit();
      await waitFor(() => expect(fake.rpcCalls('payment_add')).toEqual([first, first]));
      expect(committed.size).toBe(1);
      expect(fake.db.payments.filter(p => p.paid_on === day)).toHaveLength(1);
      expect(await screen.findByText(tr('Этот платеж уже был записан ранее, второй не создан.'), { exact: true })).toBeInTheDocument();
      fireEvent.click(button('Сменить')); // refresh daily cash report after leaving player card
      const heading = await screen.findByRole('heading', { name: new RegExp('^' + tr('Внесено сегодня')) });
      await waitFor(() => expect(heading).toHaveTextContent('60 ₾'));
      const receiptButton = await screen.findByRole('button', { name: tr('Действия: {name}', { name }) });
      const receipts = screen.getAllByRole('button', { name: tr('Действия: {name}', { name }) });
      expect(receipts).toHaveLength(1);
      const receipt = receiptButton.closest('.ks-row') as HTMLElement;
      expect(receipt).toHaveTextContent(name);
      expect(receipt).toHaveTextContent('60 ₾');
      expect(receipt).toHaveTextContent(tr('Перевод'));
      expect(fake.writes('payments')).toHaveLength(0);
      expect(fake.writes('subscriptions')).toHaveLength(0);
      expect(fake.calls.filter(c => c.kind === 'rpc' && /notify|broadcast|send_message/.test(c.name))).toEqual([]);
    } finally { auth.restore(); }
  });
});
