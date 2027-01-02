import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App';
import Leads from './screens/Leads';
import { fake, supabase } from './test/fakeSupabase';
import { mockShellAuth } from './test/shellAuth';
import { setLangForTests, tr, type Lang } from './i18n';

const a = 'synthetic-enrollment-admin-a', b = 'synthetic-enrollment-admin-b', parent = 'synthetic-enrollment-parent';
const clubA = '11111111-1111-4111-8111-111111111111', clubB = '22222222-2222-4222-8222-222222222222';
const player = '12345678-1234-4567-8123-123456789abc';
const lead = (id: string, status = 'joined', stage = 'enrolled', enrolled_player: unknown = player, club_id = clubA) => ({
  id, status, stage, enrolled_player, club_id, full_name: 'Synthetic ' + id, revision: 3,
  birth_year: null, phone: null, username: null, parent_name: null, starts_at: null,
  note: null, source: 'app', created_at: '2026-12-01T12:00:00Z', updated_at: '2026-12-01T12:00:00Z',
});
const seed = () => {
  fake.user = { id: a };
  fake.db.users = [
    { id: a, club_id: clubA, chosen_role: 'parent', is_admin: true },
    { id: b, club_id: clubB, chosen_role: 'parent', is_admin: true },
    { id: parent, club_id: clubB, chosen_role: 'parent', is_admin: false },
  ];
  fake.db.clubs = [{ id: clubA }, { id: clubB }];
  fake.rpc.my_children = () => [];
  fake.rpc.my_trials = () => [];
  fake.rpc.owner_me = () => ({ is_owner: false, club_ids: [] });
};
const wording = {
  ru: ['Зачисление связано с карточкой игрока.', 'Связь зачисления с карточкой игрока не подтверждена.', 'Это не подтверждает оплату или доступ семьи.'],
  en: ['Enrollment is linked to the player record.', 'The link between enrollment and the player record is unconfirmed.', 'This does not confirm payment or family access.'],
  ka: ['ჩარიცხვა დაკავშირებულია მოთამაშის ბარათთან.', 'ჩარიცხვის კავშირი მოთამაშის ბარათთან არ არის დადასტურებული.', 'ეს არ ადასტურებს გადახდას ან ოჯახის წვდომას.'],
} as const;
const card = (id: string) => within(screen.getByText('Synthetic ' + id).closest('article')!);
const hint = (id: string, lang: Lang, linked: boolean) => {
  const [yes, no, caveat] = wording[lang];
  expect(card(id).getByText((linked ? yes : no) + ' ' + caveat)).toBeVisible();
  expect(card(id).queryByText((linked ? no : yes) + ' ' + caveat)).toBeNull();
};
const count = (n: number) => screen.findByText(tr('Найдено заявок: {n}', { n }));
const all = () => fireEvent.click(screen.getByRole('button', { name: tr('Все') }));
const openLeads = async () => {
  fireEvent.click(within(await screen.findByRole('navigation', { name: tr('Разделы') })).getByRole('button', { name: tr('Еще') }));
  // Static admin menu labels are initialized at module import, as in the adjacent App tests.
  fireEvent.click(await screen.findByRole('button', { name: /^Заявки / }));
};
const noWrites = () => {
  expect(fake.calls.filter(c => c.kind !== 'rpc')).toEqual([]);
  expect(fake.rpcCalls('trial_move')).toEqual([]);
  expect(fake.rpcCalls('lead_set_status')).toEqual([]);
  expect(fake.rpcCalls('request_link')).toEqual([]);
  expect(fake.rpcCalls('parent_payment_history')).toEqual([]);
  expect(fake.rpcCalls('payment_intake_receipt')).toEqual([]);
  expect(fake.rpcCalls('payment_add')).toEqual([]);
};
afterEach(() => setLangForTests(null));

it.each(['ru', 'en', 'ka'] as Lang[])('#1617: records the exact enrolment tuple, never guesses legacy links; same queue and filters (%s)', async lang => {
  setLangForTests(lang);
  fake.db.trials = [
    lead('Recorded'), lead('Legacy', 'joined', 'initial', null),
    lead('Contradictory', 'joined', 'initial'), lead('Deleted', 'joined', 'enrolled', null),
    lead('Malformed', 'joined', 'enrolled', 'not-a-uuid'), lead('Object', 'joined', 'enrolled', { id: player }),
    lead('Trailing', 'joined', 'enrolled', player + '\n'),
    { ...lead('Missing'), enrolled_player: undefined },
    lead('Reopened', 'contacted', 'initial'), lead('NotJoined', 'trial', 'enrolled'),
  ];
  const actualFrom = supabase.from;
  const projection: string[] = [];
  const from = vi.spyOn(supabase, 'from').mockImplementation(table => {
    const query = actualFrom(table);
    if (table === 'trials') {
      const select = query.select;
      query.select = (columns: string, options: unknown) => { projection.push(columns); return select(columns, options); };
    }
    return query;
  });
  render(<Leads />);
  await count(2);
  expect(screen.queryByText('Synthetic Recorded')).toBeNull();
  all();
  await count(10);
  hint('Recorded', lang, true);
  for (const id of ['Legacy','Contradictory','Deleted','Malformed','Object','Trailing','Missing']) hint(id, lang, false);
  for (const id of ['Reopened','NotJoined']) expect(card(id).queryByText(new RegExp(wording[lang][2]))).toBeNull();
  expect(document.body.textContent).not.toContain(player);
  expect(card('Recorded').queryByRole('link')).toBeNull();
  expect(card('Recorded').queryByRole('button')).toBeNull();
  const stage = screen.getByLabelText(tr('Этап заявки'));
  fireEvent.change(stage, { target: { value: 'joined' } });
  await count(8);
  expect(screen.queryByText('Synthetic Reopened')).toBeNull();
  expect(screen.queryByText('Synthetic NotJoined')).toBeNull();
  expect(within(stage).getByRole('option', { name: / · 8$/ })).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText(tr('Найти заявку')), { target: { value: 'Recorded' } });
  await count(1);
  hint('Recorded', lang, true);
  expect(projection).toHaveLength(1);
  expect(projection[0].split(', ').filter(x => x === 'enrolled_player')).toEqual(['enrolled_player']);
  expect(from.mock.calls.map(c => c[0])).toEqual(['trials']);
  expect(fake.calls).toEqual([]);
});

it('refresh removes evidence when the exact stored FK disappears, and retry never shows stale evidence', async () => {
  fake.db.trials = [lead('Reload')];
  render(<Leads />);
  await count(0);
  all(); await count(1); hint('Reload', 'ru', true);
  fake.db.trials = [lead('Reload', 'joined', 'enrolled', null)];
  fake.errorsNext.trials = 'Synthetic read failure';
  fireEvent.click(screen.getByRole('button', { name: tr('Обновить') }));
  await screen.findByText(tr('Не удалось загрузить заявки'));
  expect(screen.queryByText('Synthetic Reload')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: tr('Повторить') }));
  await count(1); hint('Reload', 'ru', false);
  expect(fake.calls).toEqual([]);
});

it('actual App: late previous admin list cannot carry enrollment evidence to another club or parent', async () => {
  seed();
  fake.db.trials = [lead('Old')];
  const auth = mockShellAuth();
  const oldFrom = supabase.from;
  let pending = false;
  let release!: (value: unknown) => void;
  const spy = vi.spyOn(supabase, 'from').mockImplementation(table => {
    const query = oldFrom(table);
    if (table === 'trials' && fake.user?.id === a) {
      const range = query.range;
      query.range = (start: number, end: number) => {
        const result = range(start, end);
        result.then = (resolve: (res: unknown) => unknown, reject: (err: unknown) => unknown) => {
          pending = true;
          return new Promise(r => { release = r; }).then(resolve, reject);
        };
        return result;
      };
    }
    return query;
  });
  try {
    render(<App />);
    await openLeads();
    await waitFor(() => expect(pending).toBe(true));
    fake.db.trials = [lead('Current', 'joined', 'initial', null, clubB)];
    await auth.change('SIGNED_IN', b);
    await openLeads(); await count(0); all(); await count(1);
    hint('Current', 'ru', false);
    await act(async () => { release({ data: [lead('Old')], count: 1, error: null }); });
    expect(screen.queryByText('Synthetic Old')).toBeNull();
    hint('Current', 'ru', false);
    const beforeParent = spy.mock.calls.filter(c => c[0] === 'trials').length;
    await auth.change('SIGNED_IN', parent);
    await waitFor(() => expect(screen.getByRole('navigation', { name: tr('Разделы') })).toBeVisible());
    expect(screen.queryByRole('button', { name: tr('Еще') })).toBeNull();
    expect(screen.queryByText('Synthetic Current')).toBeNull();
    expect(screen.queryByText('Synthetic Old')).toBeNull();
    expect(spy.mock.calls.filter(c => c[0] === 'trials')).toHaveLength(beforeParent);
    noWrites();
  } finally { auth.restore(); spy.mockRestore(); }
});
