import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fake, supabase } from '../test/fakeSupabase';
import { setLangForTests, tr } from '../i18n';
import { DEFAULT_BAR, SECTIONS } from '../lib/adminMenu';
import { NavProvider, NavRoot } from '../nav';
import ClubGroups from './ClubGroups';
import More from './More';
import { type TrialPlanScope } from '../lib/plannedTrials';

const id = (n: number) => '00000000-0000-4000-8000-' + String(n).padStart(12, '0');
const c1 = id(1), c2 = id(2), g1 = id(11), g2 = id(12), g3 = id(13);
const instant = '2026-12-15T08:30:00.123456+00:00';
const future = '2027-01-03T10:00:00+04:00';
const past = '2026-12-15T08:29:59Z';
const staff = (club = c1, admin = true) => ({ id: 'u', club_id: club, is_admin: admin, chosen_role: 'parent' });
const group = (gid: string, club: string, name: string) => ({ id: gid, club_id: club, name, location: 'Synthetic branch' });
const appointment = (n: number, gid = g1, stage = 'confirmed', status = 'trial', starts_at: unknown = future, club = c1) =>
  ({ id: id(n), club_id: club, trial_group: gid, stage, status, starts_at, full_name: 'private-marker', phone: 'private-phone-marker' });
const makeScope = (clubId: string | null = c1, user: string | null = 'u') => ({ id: user, clubId, current: () => true, signal: new AbortController().signal });
const check = () => fireEvent.click(screen.getByRole('button', { name: tr('Проверить предстоящие пробные') }));
const waitError = async (message = tr('Не удалось загрузить данные')) =>
  expect(await screen.findByRole('alert')).toHaveTextContent(message);
const panel = () => screen.getByRole('heading', { name: tr('Предстоящие пробные') }).closest('section')!;
const none = () => screen.queryByText(tr('Нет предстоящих пробных.'));
type QueryAnswer = { data?: any; count?: number | null; error?: unknown };
type Call = { table: string; columns?: string; options?: unknown; eq: unknown[][]; in: unknown[][]; order: unknown[][]; range?: number[]; headers: unknown[][]; signal?: AbortSignal };

function observe(change?: (call: Call, response: QueryAnswer) => QueryAnswer, cap?: number) {
  const logs: Call[] = [];
  const real = supabase.from.bind(supabase);
  const spy = vi.spyOn(supabase, 'from').mockImplementation((table: unknown) => {
    const name = String(table);
    const q = real(name);
    const call: Call = { table: name, eq: [], in: [], order: [], headers: [] };
    logs.push(call);
    const attach = (method: string, record: (...args: any[]) => any[] | void) => {
      const old = q[method].bind(q);
      q[method] = (...args: any[]) => old(...(record(...args) ?? args));
    };
    attach('select', (columns, options) => { call.columns = columns; call.options = options; });
    attach('eq', (...args) => { call.eq.push(args); });
    attach('in', (...args) => { call.in.push(args); });
    attach('order', (...args) => { call.order.push(args); });
    attach('setHeader', (...args) => { call.headers.push(args); });
    attach('abortSignal', signal => { call.signal = signal; });
    attach('range', (first, last) => { call.range = [first,last]; return [first, cap && (name === 'groups' || name === 'trials') ? Math.min(last, first + cap - 1) : last]; });
    if (change) {
      const then = q.then.bind(q);
      q.then = (resolve: any, reject: any) => then((answer: QueryAnswer) => resolve(change(call, answer)), reject);
    }
    return q;
  });
  return { logs, spy, reads: (table: string) => logs.filter(c => c.table === table) };
}

beforeEach(() => {
  fake.db.users = [staff()];
  fake.db.groups = [group(g1, c1, 'Synthetic A'), group(g2, c1, 'Synthetic B'), group(g3, c2, 'Foreign')];
  fake.db.trials = [];
  fake.rpc.group_admin_list = () => [{ ...group(g1, c1, 'Existing group'), has_subscription: true, players: 4, name_locked: false, can_delete: false }];
  fake.rpc.server_now = () => instant;
});
afterEach(() => setLangForTests(null));

describe('1620 explicit upcoming trial read', () => {
  it.each(['ru', 'en', 'ka'] as const)('shows exact offered and confirmed appointments, not occupied seats, in %s', async language => {
    setLangForTests(language);
    const observer = observe();
    fake.db.trials = [
      appointment(101), appointment(102), appointment(103, g1, 'offered', 'contacted'),
      appointment(104, g2, 'offered', 'contacted'),
      appointment(105, g1, 'confirmed', 'trial', past),
      appointment(106, g1, 'offered', 'contacted', instant),
      appointment(107, g1, 'present'), appointment(108, g1, 'reschedule'),
      appointment(109, g1, 'absent'), appointment(110, g1, 'accepted', 'contacted'),
      appointment(111, g1, 'ready'), appointment(112, g1, 'enrolled', 'joined'),
      appointment(113, g1, 'initial', 'trial'), appointment(114, g3, 'confirmed', 'trial', future, c2),
    ];
    render(<ClubGroups trialScope={makeScope()} />);
    await screen.findByText('Existing group');
    expect(fake.rpcCalls('server_now')).toEqual([]);
    expect(observer.reads('groups')).toHaveLength(0);
    expect(observer.reads('trials')).toHaveLength(0);
    check();
    await within(panel()).findByText('Synthetic A');
    const rowA = within(panel()).getByText('Synthetic A').closest('li')!;
    const rowB = within(panel()).getByText('Synthetic B').closest('li')!;
    expect(rowA).toHaveTextContent(tr('Подтвержденные пробные: {n}', { n: 2 }));
    expect(rowA).toHaveTextContent(tr('Приглашения ждут ответа: {n}', { n: 1 }));
    expect(rowB).toHaveTextContent(tr('Подтвержденные пробные: {n}', { n: 0 }));
    expect(rowB).toHaveTextContent(tr('Приглашения ждут ответа: {n}', { n: 1 }));
    expect(within(panel()).getByText(tr('По состоянию на момент проверки. Это заявки, а не занятые места в группе.'))).toBeVisible();
    expect(within(panel()).queryByText('Foreign')).toBeNull();
    expect(screen.queryByText(/private-marker|private-phone-marker/)).toBeNull();
    expect(fake.rpcCalls('server_now')).toHaveLength(1);
    expect(observer.reads('groups')).toHaveLength(1);
    expect(observer.reads('trials')).toHaveLength(1);
    expect(observer.reads('groups')[0]).toMatchObject({
      columns: 'id, club_id, name, location', options: { count: 'exact' }, eq: [['club_id', c1]], order: [['id']],
      headers: [['Authorization', 'Bearer test-token']],
    });
    expect(observer.reads('trials')[0]).toMatchObject({
      columns: 'id, club_id, trial_group, stage, status, starts_at', options: { count: 'exact' }, eq: [['club_id', c1]],
      in: [['stage', ['offered', 'confirmed']]], order: [['id']], headers: [['Authorization', 'Bearer test-token']],
    });
    expect(observer.reads('trials')[0].signal).toBeInstanceOf(AbortSignal);
    expect(fake.calls.filter(c=>c.kind !== 'rpc')).toEqual([]);
    expect(fake.calls.filter(c=>c.kind==='rpc' && /trial_move|lead_submit|notify|booking|send/.test(c.name))).toEqual([]);
    expect(screen.getByText('Existing group')).toBeVisible();
  });

  it('compares exact PostgreSQL microseconds, including offsets and equal instants', async () => {
    fake.rpc.server_now = () => '2026-12-15T08:30:00.123456Z';
    fake.db.trials = [
      appointment(101, g1, 'confirmed', 'trial', '2026-12-15T08:30:00.123457Z'),
      appointment(102, g1, 'offered', 'contacted', '2026-12-15T12:30:00.123457+04:00'),
      appointment(103, g1, 'confirmed', 'trial', '2026-12-15T08:30:00.123455Z'),
      appointment(104, g1, 'offered', 'contacted', '2026-12-15T08:30:00.123456Z'),
      appointment(105, g1, 'confirmed', 'trial', '2026-12-15T03:30:00.123456-05:00'),
      appointment(106, g1, 'offered', 'contacted', '2026-12-15T12:30:00.123455+04:00'),
    ];
    render(<ClubGroups trialScope={makeScope()} />);
    await screen.findByText('Existing group');
    check();
    const row = (await within(panel()).findByText('Synthetic A')).closest('li')!;
    expect(row).toHaveTextContent('Подтвержденные пробные: 1');
    expect(row).toHaveTextContent('Приглашения ждут ответа: 1');
  });

  it.each([
    ['1 digit', '.1'], ['2 digits', '.12'], ['3 digits', '.123'], ['4 digits', '.1234'],
    ['5 digits', '.12345'], ['6 digits', '.123456'], ['no fraction', ''],
  ])('accepts %s and pads the fraction without changing the instant', async (_name, fraction) => {
    fake.rpc.server_now = () => '2026-12-15T08:30:00.' + fraction.slice(1).padEnd(6,'0') + 'Z';
    fake.db.trials = [
      appointment(101, g1, 'confirmed', 'trial', '2026-12-15T12:30:00' + fraction + '+04:00'),
      appointment(102, g1, 'offered', 'contacted', '2026-12-15T08:30:01' + fraction + 'Z'),
    ];
    render(<ClubGroups trialScope={makeScope()} />);
    await screen.findByText('Existing group');
    check();
    const row = (await within(panel()).findByText('Synthetic A')).closest('li')!;
    expect(row).toHaveTextContent('Подтвержденные пробные: 0');
    expect(row).toHaveTextContent('Приглашения ждут ответа: 1');
  });

  it.each([undefined, makeScope(null), makeScope(c1, null), { ...makeScope(), current: () => false }])('unverified/legacy scope never reads the optional panel', async scope => {
    const observer = observe();
    render(<ClubGroups trialScope={scope} />);
    await screen.findByText('Existing group');
    expect(screen.queryByRole('button', { name: tr('Проверить предстоящие пробные') })).toBeNull();
    expect(fake.rpcCalls('server_now')).toHaveLength(0);
    expect(observer.reads('groups')).toHaveLength(0);
    expect(observer.reads('trials')).toHaveLength(0);
  });

  it.each([staff(c2), staff(c1,false), staff(null as unknown as string)])('denies unconfirmed club/administrator before the data read', async profile => {
    fake.db.users = [profile];
    const observer = observe();
    render(<ClubGroups trialScope={makeScope()} />);
    await screen.findByText('Existing group');
    check(); await waitError(tr('Нет прав на это действие.'));
    expect(fake.rpcCalls('server_now')).toHaveLength(0);
    expect(observer.reads('groups')).toHaveLength(0);
    expect(observer.reads('trials')).toHaveLength(0);
    expect(none()).toBeNull();
  });

  it('uses all exact pages including short capped pages, without merging distinct appointments', async () => {
    const observer = observe(undefined, 73);
    fake.db.trials = Array.from({length:1003},(_,i)=>appointment(100+i, i % 2 ? g2 : g1));
    render(<ClubGroups trialScope={makeScope()} />);
    await screen.findByText('Existing group');
    check();
    await within(panel()).findByText('Synthetic A');
    expect(within(panel()).getByText('Synthetic A').closest('li')).toHaveTextContent('Подтвержденные пробные: 502');
    expect(within(panel()).getByText('Synthetic B').closest('li')).toHaveTextContent('Подтвержденные пробные: 501');
    expect(observer.reads('trials')).toHaveLength(14);
    expect(observer.reads('trials').map(a=>a.range?.[0])).toEqual(Array.from({length:14},(_,i)=>i*73));
  });

  it('finds a confirmed appointment for a group past the first capped group page', async () => {
    const observer = observe(undefined,73);
    fake.db.groups=Array.from({length:205},(_,i)=>group(id(1000+i),c1,'Synthetic group '+i));
    fake.db.trials=[appointment(101,id(1204))];
    render(<ClubGroups trialScope={makeScope()} />);
    await screen.findByText('Existing group');
    check();
    expect(await within(panel()).findByText('Synthetic group 204')).toBeVisible();
    expect(observer.reads('groups').map(g=>g.range?.[0])).toEqual([0,73,146]);
  });

  it('rejects a foreign trial row returned despite the explicit club filter', async () => {
    observe((call,r)=>call.table==='trials' ? {...r,data:[{...r.data[0],club_id:c2}]} : r);
    fake.db.trials=[appointment(101)];
    render(<ClubGroups trialScope={makeScope()} />);
    await screen.findByText('Existing group');
    check(); await waitError();
    expect(none()).toBeNull();
    expect(within(panel()).queryByText('Synthetic A')).toBeNull();
  });

  it.each([
    ['missing group', { trial_group: id(9999) }],
    ['null group', { trial_group: null }],
    ['wrong status', { status: 'joined' }],
    ['missing instant', { starts_at: null }],
    ['impossible date', { starts_at: '2027-02-30T12:00:00Z' }],
    ['missing timezone', { starts_at: '2027-01-01T12:00:00' }],
    ['too many fractional digits', { starts_at: '2027-01-01T12:00:00.1234567Z' }],
    ['empty fraction', { starts_at: '2027-01-01T12:00:00.Z' }],
    ['invalid ID', { id: 'invalid-trial' }],
  ])('rejects %s instead of claiming zero', async (_name, patch) => {
    fake.db.trials = [appointment(103), { ...appointment(104), ...patch }];
    render(<ClubGroups trialScope={makeScope()} />);
    await screen.findByText('Existing group');
    check(); await waitError();
    expect(none()).toBeNull();
    expect(within(panel()).queryByText('Synthetic A')).toBeNull();
    expect(screen.getByText('Existing group')).toBeVisible();
  });

  it.each([
    ['foreign row', { club_id: c2 }],
    ['missing id', { id: null }],
    ['missing name', { name: null }],
    ['malformed location', { location: 42 }],
  ])('rejects %s from fresh groups without querying trials', async (_name, patch) => {
    const observer = observe((call,r) => call.table==='groups' ? {...r, data:[{...r.data[0],...patch}]} : r);
    fake.db.groups=[group(g1,c1,'Synthetic A')];
    render(<ClubGroups trialScope={makeScope()} />);
    await screen.findByText('Existing group');
    check(); await waitError();
    expect(none()).toBeNull();
    expect(observer.reads('trials')).toHaveLength(0);
  });

  it.each(['groups', 'trials'])('rejects incomplete exact count and fresh query errors for %s; retry true zero', async table => {
    let partial = true;
    observe((call,r) => partial && call.table===table ? {...r, data:[],count:1} : r);
    fake.db.trials = [appointment(101)];
    render(<ClubGroups trialScope={makeScope()} />);
    await screen.findByText('Existing group');
    check(); await waitError();
    expect(none()).toBeNull();
    partial = false; fake.errors[table]='private-marker';
    fireEvent.click(screen.getByRole('button',{name:tr('Повторить')})); await waitError();
    expect(screen.queryByText('private-marker')).toBeNull();
    delete fake.errors[table]; fake.db.trials=[];
    fireEvent.click(screen.getByRole('button',{name:tr('Повторить')}));
    expect(await screen.findByText(tr('Нет предстоящих пробных.'))).toBeVisible();
  });

  it.each(['groups','trials'])('rejects duplicate/out-of-order %s rows', async table => {
    fake.db.trials=[appointment(101),appointment(102)];
    const phase = observe((call,r) => call.table===table ? {...r,data:[...r.data].reverse()} : r);
    render(<ClubGroups trialScope={makeScope()} />);
    await screen.findByText('Existing group');
    check(); await waitError(); expect(none()).toBeNull();
    phase.spy.mockRestore();
  });

  it.each(['groups','trials'])('rejects duplicate %s rows even with an exact count', async table => {
    fake.db.trials=[appointment(101),appointment(102)];
    observe((call,r) => call.table===table ? {...r,data:[r.data[0],r.data[0]]} : r);
    render(<ClubGroups trialScope={makeScope()} />);
    await screen.findByText('Existing group');
    check(); await waitError(); expect(none()).toBeNull();
  });

  it.each(['groups','trials'])('rejects a changed exact count on a subsequent %s page', async table => {
    fake.db.trials=[appointment(101),appointment(102)];
    const observer=observe((call,r) => call.table===table && call.range?.[0]===1 ? {...r,count:3} : r,1);
    render(<ClubGroups trialScope={makeScope()} />);
    await screen.findByText('Existing group');
    check(); await waitError(); expect(none()).toBeNull();
    expect(observer.reads(table)).toHaveLength(2);
  });

  it('rejects a token whose verified user is another actor, before any planning read', async () => {
    vi.spyOn(supabase.auth,'getUser').mockResolvedValue({data:{user:{id:'another-user'}}});
    const observer=observe();
    render(<ClubGroups trialScope={makeScope()} />);
    await screen.findByText('Existing group');
    check(); await waitError(tr('Нет прав на это действие.'));
    expect(fake.rpcCalls('server_now')).toHaveLength(0);
    expect(observer.reads('groups')).toHaveLength(0);
    expect(observer.reads('trials')).toHaveLength(0);
  });

  it.each(['2026-02-30T08:30:00Z', '2026-12-15T08:30:00.0000001Z', '2026-12-15T08:30:00.Z', '2026-12-15T08:30:00.1+24:00'])('invalid server time %s is unknown, never falls back to local time', async value => {
    const observer = observe();
    fake.rpc.server_now = () => value;
    render(<ClubGroups trialScope={makeScope()} />);
    await screen.findByText('Existing group');
    check(); await waitError();
    expect(observer.reads('groups')).toHaveLength(0);
    expect(observer.reads('trials')).toHaveLength(0);
    expect(none()).toBeNull();
  });

  it.each(['club', 'role', 'actor'])('rejects an authority change after data starts loading (%s)', async mode => {
    const observer = observe();
    const hold = fake.hold('trials');
    fake.db.trials=[appointment(101)];
    render(<ClubGroups trialScope={makeScope()} />);
    await screen.findByText('Existing group');
    check(); await waitFor(()=>expect(observer.reads('trials')).toHaveLength(1));
    if (mode==='club') fake.db.users=[staff(c2)];
    else if (mode==='role') fake.db.users=[staff(c1,false)];
    else fake.user={id:'another-user'};
    await act(async()=>hold.release());
    await waitError(tr('Нет прав на это действие.'));
    expect(none()).toBeNull();
    expect(within(panel()).queryByText('Synthetic A')).toBeNull();
  });

  it('old same-actor club response cannot overwrite new verified scope and a held check cannot duplicate', async () => {
    const observer = observe();
    const hold = fake.hold('trials');
    fake.db.trials=[appointment(101),appointment(102,g3,'confirmed','trial',future,c2)];
    const app = render(<ClubGroups trialScope={makeScope()} />);
    await screen.findByText('Existing group');
    const btn=screen.getByRole('button',{name:tr('Проверить предстоящие пробные')});
    fireEvent.click(btn); fireEvent.click(btn);
    await waitFor(()=>expect(observer.reads('trials')).toHaveLength(1));
    expect(fake.rpcCalls('server_now')).toHaveLength(1);
    fake.db.users=[staff(c2)];
    app.rerender(<ClubGroups trialScope={makeScope(c2)} />);
    check(); await within(panel()).findByText('Foreign');
    await act(async()=>hold.release());
    expect(within(panel()).queryByText('Synthetic A')).toBeNull();
    expect(within(panel()).getByText('Foreign')).toBeVisible();
    expect(fake.rpcCalls('server_now')).toHaveLength(2);
  });

  it('clears the previous result while rechecking; a group read failure stays independent of editor', async () => {
    fake.db.trials=[appointment(101)];
    render(<ClubGroups trialScope={makeScope()} />);
    await screen.findByText('Existing group'); check();
    await within(panel()).findByText('Synthetic A');
    fake.errors.groups='private-marker';
    check();
    expect(within(panel()).queryByText('Synthetic A')).toBeNull();
    await waitError();
    expect(screen.getByRole('button',{name:'Изменить: Existing group'})).toBeEnabled();
    expect(none()).toBeNull();
  });

  it.each([false,true])('route preserves existing More Back and no check on return (native=%s)', async native => {
    let nativeHandler: (() => void) | undefined;
    if (native) vi.stubGlobal('Telegram',{WebApp:{initData:'synthetic',ready(){},expand(){},themeParams:{},
      BackButton:{show:vi.fn(),hide:vi.fn(),onClick:(cb:()=>void)=>{nativeHandler=cb;},offClick:vi.fn()}}});
    const observer=observe();
    // More already loads independent attention badge counters; only the new
    // planning projection must remain lazy on entry or returning from Back.
    const planReads = () => observer.reads('trials').filter(c => c.columns==='id, club_id, trial_group, stage, status, starts_at');
    const actor: TrialPlanScope=makeScope();
    fake.db.trials=[appointment(101)];
    render(<NavProvider initial="more"><NavRoot root="more">
      <More groups={[]} bar={DEFAULT_BAR} onMenuChanged={()=>{}} previewClubId={c1} clubEventActor={actor}/>
    </NavRoot></NavProvider>);
    fireEvent.click(await screen.findByText(SECTIONS.find(s=>s.id==='groups')!.title,{exact:true}));
    await screen.findByText('Existing group');
    expect(planReads()).toHaveLength(0);
    check(); await within(panel()).findByText('Synthetic A');
    expect(within(panel()).queryByRole('button',{name:'Назад'})).toBeNull();
    const backs=screen.getAllByRole('button',{name:'Еще'});
    expect(backs).toHaveLength(1);
    const popped=new Promise<void>(resolve=>window.addEventListener('popstate',()=>resolve(),{once:true}));
    if (native) {
      expect(nativeHandler).toBeTypeOf('function');
      act(()=>nativeHandler!());
    } else fireEvent.click(backs[0]);
    await act(async()=>{await popped;});
    await screen.findByText(SECTIONS.find(s=>s.id==='groups')!.title,{exact:true});
    expect(screen.queryByRole('heading',{name:tr('Предстоящие пробные')})).toBeNull();
    fireEvent.click(screen.getByText(SECTIONS.find(s=>s.id==='groups')!.title,{exact:true}));
    await screen.findByText('Existing group');
    expect(within(panel()).queryByText('Synthetic A')).toBeNull();
    expect(planReads()).toHaveLength(1);
  });
});
