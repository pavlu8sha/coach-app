import { currencySign } from '../lib/currency';
import { PaymentMethodOptions } from '../ui/PaymentMethodOptions';
import { PAYMENT_METHODS } from '../lib/paymentMethods';
import { SectionTabs } from '../ui/SectionTabs';
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { coachError, fmtDate, groupInOrder, today } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { EmptyState, ListRow, Pill, SearchInput, SkeletonRows } from '../ui/components';
import { BackNav } from '../ui/nav';
import { useDirtyGuard, useNav, useNavState, useNavStore } from '../nav';
import Message, { Failure, Loading } from './Message';
import { useConfirm } from '../ui/ConfirmSheet';
import { clashConfirmed } from './bookingClash';
import WaitlistList from './WaitlistList';
import ExtraTargets, { TargetPicker, useGroups, type Pl } from './ExtraTargets';
import { tr } from '../i18n';
import AttendanceMarkButtons from '../ui/AttendanceMarkButtons';
import { extraPhase, isExtraPast, tbilisiNow } from '../lib/extraSessionPhase';
import { useWaive, waivedLine, waiveError } from '../ui/WaiveSheet';
import { completePaymentSnapshot, isServiceReadAuthDenied, paymentKnown, paymentOf, paymentsFor, readServiceWaives, waiverManageable, waiverOf, type WaivePayment, type WaiveState } from '../lib/serviceWaiveState';

interface Booking extends WaivePayment { player_id: string; attended: boolean | null; players: { full_name: string } | null }
interface Session { id: string; starts_on: string; starts_time: string | null; ends_time: string | null; amount: number; place: string | null; capacity?: number | null; cancelled_at?: string | null; cancel_reason?: string | null; extra_bookings: Booking[] }
interface DebtRow { session_id: string; player_id: string; players: { full_name: string } | null; extra_sessions: { starts_on: string; amount: number; place: string | null } }

const gel = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2)} ${currencySign()}`;
const BOOKING_COLS = 'player_id, paid, attended, paid_amount, method, players(full_name)';
type ReadError = { message: string; code?: string; status?: number };
// Don't infer that a migration is missing from an unrelated error or stale relationship cache.
const loadError = (e: ReadError) =>
  e.code === '42P01' && /relation "(?:public\.)?extra_(?:sessions|bookings)" does not exist/i.test(e.message)
    ? tr('Модуль еще не установлен в базе (миграция 0035).')
    : coachError(e.message);
const errText = (m: string): string => waiveError(m, errBase);
const errBase = (m: string) =>
  m.includes('already booked') ? tr('Игрок уже записан.') : m.includes('session full') ? tr('Все места заняты (лимит из настроек).') : m.includes('booking is paid') ? tr('Сначала отмените оплату.') : m.includes('session has payments') ? tr('На тренировке есть оплаты: сумму менять и тренировку удалять нельзя.') : m.includes('session exists') ? tr('Тренировка на эту дату уже есть.') : m.includes('session cancelled') ? tr('Тренировка отменена.') : m.includes('attendance marked') ? tr('У части записей отмечено посещение «Был». Сначала нажмите «Без отметки», затем отмените тренировку.') : m.includes('bad capacity') ? tr('Вместимость: число от 1 до 100.') : m.includes('bad amount') ? tr('Сумма указана неверно.') : m.includes('end before start') ? tr('Окончание должно быть позже начала.') : m.includes('start required') ? tr('Укажите время начала.') : coachError(m);

// Время занятия «ЧЧ:ММ–ЧЧ:ММ» (миграция 0070); пусто, если время не указано
const timeSpan = (s: { starts_time: string | null; ends_time: string | null }) => (s.starts_time ? ` ${s.starts_time.slice(0, 5)}${s.ends_time ? `–${s.ends_time.slice(0, 5)}` : ''}` : '');

function SessionRow({ session, breakdown, running, onOpen }: { session: Session; breakdown: string; running: boolean; onOpen: () => void }) {
  const time = timeSpan(session).trim();
  return (
    <button type="button" className="ks-row extra-session-row" onClick={onOpen}>
      <span className="visually-hidden">{`${fmtDate(session.starts_on)}${timeSpan(session)} · ${gel(Number(session.amount))}`}</span>
      <span className="extra-session-line extra-session-title" aria-hidden="true">
        {time && <span>{time}</span>}
        <span>{time && <span>· </span>}{gel(Number(session.amount))}</span>
      </span>
      <span className="extra-session-line extra-session-meta">
        <span className="extra-session-place">{session.place ?? tr('место не указано')}</span>
        {session.cancelled_at ? <Pill tone="danger">{tr('Отменена')}</Pill> : running ? <Pill tone="success">{tr('Идет')}</Pill> : null}
      </span>
      <span className="extra-session-line extra-session-counts"><span>{breakdown}</span></span>
      <span className="ks-chev" aria-hidden="true" />
    </button>
  );
}

type Tab = 'next' | 'past' | 'debt';

// In-flight writes survive tab navigation, but never outlive the authenticated account shell.
export const createExtraRosterWork = () => ({ pending: new Map<string, Promise<void>>(), closed: new Set<string>(), verifyClosure: new Set<string>() });
type RosterWork = ReturnType<typeof createExtraRosterWork>;
export const ExtraRosterContext = createContext<RosterWork | null>(null);

// Дополнительные тренировки для администратора (миграция 0035): запись, оплата, долги.
export default function Extra() {
  // App sets the user+role scope before mounting the admin route. A token may
  // change without leaving that route, so never reuse its list for another user.
  const scope = useNavStore().getScope();
  const [gate, setGate] = useState<{ scope: string; allowed: boolean; epoch: number } | null>(null);
  useLayoutEffect(() => {
    if (!scope) return;
    const owner = scope.split(':', 1)[0];
    let live = true;
    const verify = (id: string | undefined) => {
      if (!live) return;
      const allowed = id === owner;
      setGate(prev => prev?.scope === scope && prev.allowed === allowed
        ? prev : { scope, allowed, epoch: (prev?.epoch ?? 0) + 1 });
    };
    const sub = supabase.auth.onAuthStateChange?.((ev, session) => verify(ev === 'SIGNED_OUT' ? undefined : session?.user.id));
    // Test stand-ins and older clients without an auth subscription can still verify the initial scope.
    if (!sub) void supabase.auth.getSession().then(r => verify(r.data.session?.user.id), () => verify(undefined));
    return () => { live = false; sub?.data.subscription.unsubscribe(); };
  }, [scope]);

  if (scope && gate?.scope !== scope) return <Loading />;
  if (scope && gate?.allowed !== true) return <Message title={tr('Профиль недоступен')} text={tr('Не удалось подтвердить вход. Закройте приложение и откройте его заново.')} />;
  return <ExtraBody key={`${scope}:${gate?.epoch ?? 0}`} />;
}

function ExtraBody() {
  const sharedWork = useContext(ExtraRosterContext);
  const [localWork] = useState(createExtraRosterWork);
  const rosterWork = sharedWork ?? localWork;
  const { ask, dialog: confirmDialog } = useConfirm();
  // Новая тренировка и тренировка — записи стека; вкладка списка возвращается при «Назад»
  const nav = useNav();
  const [tab, setTab] = useNavState<Tab>('ex.tab', 'next', { entry: 0, persist: { kind: 'enum', values: ['next', 'past', 'debt'] } });
  const [listing, setListing] = useState<{ rows: Session[]; scope: WaiveState } | null>(null);
  const list = listing?.rows ?? null;
  const [debts, setDebts] = useState<DebtRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [paying, setPaying] = useState<string | null>(null);
  const [debtWaivers, setDebtWaivers] = useState<WaiveState | null>(null);
  const { askWaive, waiveDialog } = useWaive();

  useEffect(() => {
    let active = true;
    const failRead = (error: ReadError, status = error.status) => {
      if (isServiceReadAuthDenied(error, status)) {
        setListing(null);
        setDebts(null);
        setDebtWaivers(null);
      }
      setError(loadError(error));
    };
    void (async () => {
      if (tab === 'debt') {
        const r = await supabase.from('extra_bookings').select('session_id, player_id, players(full_name), extra_sessions!inner(starts_on, amount, place)').eq('paid', false).is('extra_sessions.cancelled_at', null).lte('extra_sessions.starts_on', today()).limit(1000);
        if (!active) return;
        if (r.error || isServiceReadAuthDenied(null, r.status)) return failRead(r.error ?? { message: '' }, r.status);
        const rows = (r.data ?? []) as unknown as DebtRow[];
        const state = await readServiceWaives('extra', rows.map(d => d.session_id), false, false);
        if (!active) return;
        if (state.mode === 'error') return failRead(state.error);
        setDebtWaivers(state);
        return setDebts(rows.filter(d => !waiverOf(state, d.session_id, d.player_id)));
      }
      const q = supabase.from('extra_sessions').select(`id, starts_on, starts_time, ends_time, amount, place, capacity, cancelled_at, cancel_reason, extra_bookings(${BOOKING_COLS})`);
      // Сегодняшние приходят в обе вкладки, делим их по времени окончания (#1303)
      const day = tbilisiNow().day;
      const r = await (tab === 'next' ? q.gte('starts_on', day).order('starts_on').order('starts_time').limit(60) : q.lte('starts_on', day).order('starts_on', { ascending: false }).order('starts_time', { ascending: false }).limit(60));
      if (!active) return;
      if (r.error || isServiceReadAuthDenied(null, r.status)) return failRead(r.error ?? { message: '' }, r.status);
      const now = new Date();
      const rows = ((r.data ?? []) as unknown as Session[]).filter(s => isExtraPast(s, now) === (tab === 'past'));
      const state = await readServiceWaives('extra', rows.map(x => x.id), false);
      if (!active) return;
      if (state.mode === 'error') return failRead(state.error);
      setListing({ rows, scope: state });
    })().catch(() => { if (active) setError(coachError('')); });
    return () => { active = false; };
  }, [tab, reload]);

  const done = () => { setListing(null); setDebts(null); setReload(n => n + 1); };
  if (error) return <Failure title={tr('Не удалось загрузить тренировки')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  if (nav.top.screen === 'new') return <Form onBack={() => nav.back()} onDone={() => { nav.back(); done(); }} />;
  const open = nav.top.screen === 'session' ? list?.find(s => s.id === nav.top.params.id) : undefined;
  if (open) {
    const back = () => { nav.back(); done(); };
    // The list and its scope came from the same load. Never show cached names
    // for a session that its own scoped response already excluded.
    if (listing?.scope.mode === 'active' && !listing.scope.readable.has(open.id)) {
      return <Failure title={tr('Записанные')} text={tr('Нет доступа к списку участников')} onRetry={done} back={<BackNav onBack={back} managed />} />;
    }
    return <View key={open.id} session={open} work={rosterWork} onBack={back} />;
  }

  const paymentBreakdown = (session: Session) => {
    const waivers = listing?.scope ?? null;
    const all = waivers?.mode === 'legacy' ? session.extra_bookings : paymentsFor(waivers, session.id);
    if (!all) return tr('Записано: {n}', { n: session.extra_bookings.length });
    const closed = all.filter(b => waiverOf(waivers, session.id, b.player_id)).length;
    return `${tr('Записано: {n}, оплатили:', { n: all.length })} ${all.filter(b => b.paid && !waiverOf(waivers, session.id, b.player_id)).length}${closed ? tr(', без оплаты: {n}', { n: closed }) : ''}`;
  };
  const byPlayer = new Map<string, { name: string; sum: number; n: number; rows: DebtRow[] }>();
  (debts ?? []).forEach(d => {
    const cur = byPlayer.get(d.player_id) ?? { name: d.players?.full_name ?? tr('Игрок'), sum: 0, n: 0, rows: [] };
    byPlayer.set(d.player_id, { ...cur, sum: cur.sum + Number(d.extra_sessions.amount), n: cur.n + 1, rows: [...cur.rows, d] });
  });
  // Оплата тренировки прямо из списка долгов
  const payDebt = async (d: DebtRow, mth: string) => {
    if (!(await ask({ title: tr('Принять оплату?'), lines: [[tr('Игрок'), d.players?.full_name ?? tr('Игрок')], [tr('Сумма'), gel(Number(d.extra_sessions.amount))], [tr('Тренировка'), fmtDate(d.extra_sessions.starts_on)], [tr('Способ'), tr(mth)]], confirmLabel: tr('Принять оплату') }))) return;
    setPaying(d.session_id + d.player_id + mth);
    const r = await supabase.rpc('extra_set_paid', { s: d.session_id, p: d.player_id, is_paid: true, mth });
    setPaying(null);
    if (r.error) return setError(coachError(r.error.message));
    setDebts(null);
    setReload(n => n + 1);
  };
  // Закрыть без оплаты прямо из списка долгов (#723): основание и причина в окне, деньги не пишутся
  const waiveDebt = async (d: DebtRow) => {
    const a = await askWaive({ title: tr('Закрыть без оплаты?'), lines: [[tr('Игрок'), d.players?.full_name ?? tr('Игрок')], [tr('Сумма'), gel(Number(d.extra_sessions.amount))], [tr('Тренировка'), fmtDate(d.extra_sessions.starts_on)]] });
    if (!a) return;
    setPaying(d.session_id + d.player_id + 'waive');
    const r = await supabase.rpc('extra_waive', { s: d.session_id, p: d.player_id, reason: a.reason, cmt: a.comment || null });
    setPaying(null);
    if (r.error) return setError(errText(r.error.message));
    setDebts(null);
    setReload(n => n + 1);
  };

  return (
    <main className="page">
      <h1>{tr('Дополнительные')}</h1>
      <SectionTabs label={tr('Раздел')} value={tab} onChange={v => { setListing(null); setDebts(null); setTab(v); }} items={[{ value: 'next', label: tr('Предстоящие') }, { value: 'past', label: tr('Прошедшие') }, { value: 'debt', label: tr('Долги') }]}>
      <div style={{ height: 10 }} />
      {tab !== 'debt' && <button type="button" className="ks-btn" style={{ marginBottom: 12 }} onClick={() => nav.push('new')}>{tr('Новая тренировка')}</button>}
      {tab === 'debt' ? (
        !debts ? <Loading /> : byPlayer.size === 0 ? (
          <EmptyState icon="users" title={tr('Долгов нет')} text={tr('По прошедшим тренировкам нет открытых долгов.')} />
        ) : (
          [...byPlayer.entries()].sort((x, y) => x[1].name.localeCompare(y[1].name, 'ru')).filter(([, v]) => v.sum > 0).map(([id, v]) => (
            <div className="ks-card" key={id}>
              <div className="ks-line"><b style={{ overflowWrap: 'anywhere' }}>{v.name}</b><Pill tone="danger" dot>{gel(v.sum)}</Pill></div>
              {[...v.rows].sort((x, y) => x.extra_sessions.starts_on.localeCompare(y.extra_sessions.starts_on)).map(d => (
                <div key={d.session_id} style={{ marginTop: 8 }}>
                  <span>{fmtDate(d.extra_sessions.starts_on)} · {tr('Дополнительная')}{d.extra_sessions.place ? ` · ${d.extra_sessions.place}` : ''} · {gel(Number(d.extra_sessions.amount))}</span>
                  {paymentKnown(debtWaivers, d.session_id) ? <div className="ks-line" style={{ marginTop: 4 }}>
                    {PAYMENT_METHODS.map(m => (
                      <button type="button" key={m} className="ks-btn secondary sm" style={{ flex: 1 }} disabled={paying !== null} aria-label={`${tr(m)}: ${v.name}, ${fmtDate(d.extra_sessions.starts_on)}`} onClick={() => void payDebt(d, m)}>{tr(m)}</button>
                    ))}
                    {waiverManageable(debtWaivers, d.session_id) && <button type="button" className="ks-btn secondary sm" style={{ flex: 1 }} disabled={paying !== null} aria-label={`${tr('Без оплаты')}: ${v.name}, ${fmtDate(d.extra_sessions.starts_on)}`} onClick={() => void waiveDebt(d)}>{tr('Без оплаты')}</button>}
                  </div> : <p className="muted">{tr('Статус оплаты недоступен')}</p>}
                </div>
              ))}
            </div>
          ))
        )
      ) : !list ? (
        <Loading />
      ) : list.length === 0 ? (
        <EmptyState icon="users" title={tr('Тренировок нет')} text={tab === 'next' ? tr('Создайте тренировку кнопкой выше.') : tr('Прошедших тренировок пока нет.')} />
      ) : (
        groupInOrder(list, s => s.starts_on).map(([day, items]) => (
          <details className="ks-group" key={day}>
            <summary><div className="ks-line"><b>{fmtDate(day)}</b><span className="muted">{tr('{itemsN} тр.', { itemsN: items.length })}</span></div></summary>
            {items.map(s => (
              <SessionRow key={s.id} session={s} breakdown={paymentBreakdown(s)} running={tab === 'next' && extraPhase(s) === 'running'} onOpen={() => nav.push('session', { id: s.id })} />
            ))}
          </details>
        ))
      )}
      {confirmDialog}
      {waiveDialog}
      </SectionTabs>
    </main>
  );
}

function Form({ onBack, onDone }: { onBack: () => void; onDone: () => void }) {
  const [date, setDate] = useState(today());
  const [amount, setAmount] = useState('');
  const [place, setPlace] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const groups = useGroups();
  const [sel, setSel] = useState<string[]>([]);
  const [invited, setInvited] = useState<Pl[]>([]);
  useDirtyGuard(date !== today() || amount.trim() !== '' || place.trim() !== '' || sel.length > 0 || invited.length > 0);
  const save = async () => {
    setBusy(true);
    setErr(null);
    const r = await supabase.rpc('extra_create_session', { d: date, amt: Number(amount.replace(',', '.')), plc: place, grps: sel, pls: invited.map(i => i.id) });
    setBusy(false);
    if (r.error) return setErr(errText(r.error.message));
    onDone();
  };
  return (
    <main className="page">
      <BackNav onBack={onBack} managed />
      <h1>{tr('Новая тренировка')}</h1>
      <label className="field">{tr('Дата')}<input type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
      <label className="field">{tr('Сумма с игрока, ₾')}<input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>
      <label className="field">{tr('Место (необязательно)')}<input value={place} maxLength={80} onChange={e => setPlace(e.target.value)} /></label>
      <TargetPicker groups={groups} selected={sel} onToggle={id => setSel(x => x.includes(id) ? x.filter(i => i !== id) : [...x, id])} invited={invited}
        onInvite={p => setInvited(x => x.some(i => i.id === p.id) ? x : [...x, p])} onUninvite={id => setInvited(x => x.filter(i => i.id !== id))} />
      {sel.length + invited.length === 0 && <p className="ks-muted" style={{ fontSize: 13 }}>{tr('Выберите хотя бы одну группу или пригласите игрока.')}</p>}
      {err && <p className="error">{err}</p>}
      <button type="button" className="ks-btn" disabled={busy || !date || amount.trim() === '' || Number.isNaN(Number(amount.replace(',', '.'))) || sel.length + invited.length === 0} onClick={() => void save()}>{tr('Создать')}</button>
    </main>
  );
}

function View({ session, work, onBack }: { session: Session; work: RosterWork; onBack: () => void }) {
  // Only names are shown from this instance's list snapshot; a payment or
  // attendance control always requires a fresh and matched detail snapshot.
  const [bookings, setBookings] = useState<Booking[] | null>(() => session.extra_bookings.length ? session.extra_bookings : null);
  const [rosterState, setRosterState] = useState<'loading' | 'ready' | 'error' | 'denied'>('loading');
  const [waivers, setWaivers] = useState<WaiveState | null>(null);
  const [closureUnknown, setClosureUnknown] = useState(false);
  const [exportAllowed, setExportAllowed] = useState(false);
  const [copy, setCopy] = useState<'idle' | 'pending' | 'copied' | 'error'>('idle');
  const readId = useRef(0);
  const mounted = useRef(false);
  const canWaive = waiverManageable(waivers, session.id);
  const known = paymentKnown(waivers, session.id);
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ id: string; full_name: string }[]>([]);
  const [date, setDate] = useState(session.starts_on);
  const [amount, setAmount] = useState(String(session.amount));
  const [place, setPlace] = useState(session.place ?? '');
  const [tStart, setTStart] = useState(session.starts_time?.slice(0, 5) ?? '');
  const [tEnd, setTEnd] = useState(session.ends_time?.slice(0, 5) ?? '');
  const [method, setMethod] = useState('');
  const [cap, setCap] = useState(session.capacity ? String(session.capacity) : '');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [gone, setGone] = useState(false);
  const [ineligible, setIneligible] = useState<string[]>([]);
  const { ask, dialog: confirmDialog } = useConfirm();
  const { askWaive, waiveDialog } = useWaive();

  const refresh = async () => {
    if (!mounted.current) return;
    const id = ++readId.current;
    const isCurrent = () => mounted.current && id === readId.current;
    setCopy('idle');
    setExportAllowed(false);
    setClosureUnknown(false);
    setRosterState('loading');
    setWaivers(null);
    // Start both reads together. A scoped denial is authoritative even if the
    // older table policy returns rows or its pending request never settles.
    let rosterVerified = false;
    let scopeDenied = false;
    const deny = () => {
      scopeDenied = true;
      setBookings(null);
      setRosterState('denied');
    };
    // Never read a pre-mutation roster when returning to the card from another tab.
    const pending = work.pending.get(session.id);
    if (pending) {
      await pending;
      if (!isCurrent()) return;
    }
    const paymentRead = readServiceWaives('extra', [session.id], true).then(payment => {
      if (!isCurrent()) return payment;
      if ((payment.mode === 'error' && isServiceReadAuthDenied(payment.error, payment.error.status))
          || (payment.mode === 'active' && !payment.readable.has(session.id))) {
        deny();
      } else if (payment.mode === 'error' && !rosterVerified) {
        // A transient status error doesn't suppress a current authorized roster,
        // but the list snapshot alone is not enough to keep showing names.
        setBookings(null);
      }
      return payment;
    });
    let fresh: Booking[];
    try {
      const r = await supabase.from('extra_bookings').select(BOOKING_COLS).eq('session_id', session.id);
      if (!isCurrent() || scopeDenied) return;
      if (isServiceReadAuthDenied(r.error, r.status)) return deny();
      if (r.error || !Array.isArray(r.data)) {
        setBookings(null);
        return setRosterState('error');
      }
      fresh = r.data as unknown as Booking[];
      rosterVerified = true;
      setBookings(fresh);
      setRosterState('ready');
    } catch {
      if (isCurrent() && !scopeDenied) {
        setBookings(null);
        setRosterState('error');
      }
      return;
    }

    const payment = await paymentRead;
    if (!isCurrent() || scopeDenied) return;
    const state = completePaymentSnapshot(payment, session.id, fresh.map(b => b.player_id));
    setWaivers(paymentKnown(state, session.id) ? state : { mode: 'error', error: { message: '' } });
    // An ambiguous cancel/delete may have reached the server. Never use the
    // old session flag to export then; retry only reads metadata.
    if (work.verifyClosure.has(session.id)) {
      try {
        const meta = await supabase.from('extra_sessions').select('id,cancelled_at').eq('id', session.id).maybeSingle();
        if (!isCurrent()) return;
        if (meta.error || (meta.data && meta.data.id !== session.id)) return setClosureUnknown(true);
        if (!meta.data || meta.data.cancelled_at) work.closed.add(session.id);
        work.verifyClosure.delete(session.id);
      } catch {
        if (isCurrent()) setClosureUnknown(true);
        return;
      }
    }
    setExportAllowed(paymentKnown(payment, session.id));

  };
  useLayoutEffect(() => {
    mounted.current = true;
    void refresh();
    return () => { mounted.current = false; readId.current += 1; };
  }, [session.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (gone) onBack(); }, [gone]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (q.trim().length < 2) return setFound([]);
    let live = true; // ответ на прежний запрос не показываем
    const t = setTimeout(() => {
      void supabase.from('players').select('id, full_name').eq('status', 'active').ilike('full_name', `%${q.trim()}%`).order('full_name').limit(8).then(r => {
        if (live && !r.error) setFound((r.data ?? []) as { id: string; full_name: string }[]);
      });
    }, 250);
    return () => { live = false; clearTimeout(t); };
  }, [q]);

  const run = async (key: string, f: () => PromiseLike<{ error: { message: string } | null }>, ok?: string) => {
    if (!mounted.current) return false;
    setBusy(key);
    setMsg(null);
    const r = await f();
    if (!mounted.current) return false;
    setBusy(null);
    if (r.error) { setMsg({ ok: false, text: errText(r.error.message) }); return false; }
    if (ok) setMsg({ ok: true, text: ok });
    await refresh();
    return true;
  };

  // Serialize changes to membership. Store only the write promise, never names or payment data.
  const changeRoster = async (key: string, f: () => PromiseLike<{ error: { message: string } | null }>, ok?: string) => {
    if (!mounted.current || work.pending.has(session.id)) return false;
    const closes = key === 'cancel' || key === 'del';
    ++readId.current;
    setCopy('idle');
    setExportAllowed(false);
    setBusy(key);
    setMsg(null);
    if (closes) work.verifyClosure.add(session.id);
    const result = Promise.resolve().then(f).then(r => {
      if (closes && !r.error) { work.closed.add(session.id); work.verifyClosure.delete(session.id); }
      return { ok: !r.error, text: r.error ? errText(r.error.message) : ok };
    }, () => ({ ok: false, text: tr('Не удалось выполнить действие. Попробуйте еще раз.') }));
    const pending = result.then(() => {});
    work.pending.set(session.id, pending);
    const outcome = await result;
    work.pending.delete(session.id);
    if (!mounted.current) return false;
    setBusy(null);
    if (outcome.text) setMsg({ ok: outcome.ok, text: outcome.text });
    if (!closes || !outcome.ok) await refresh();
    return outcome.ok && mounted.current;
  };
  const deleteSession = async () => {
    if (!(await ask({ title: tr('Удалить тренировку?'), lines: [[tr('Тренировка'), `${fmtDate(session.starts_on)}${timeSpan(session)}`]], note: tr('Тренировка вместе с записями будет удалена. Отменить нельзя.'), confirmLabel: tr('Удалить'), danger: true }))) return;
    if (await changeRoster('del', () => supabase.rpc('extra_delete_session', { s: session.id }))) setGone(true);
  };
  const saveCapacity = async () => {
    const v = cap.trim() === '' ? null : Number(cap);
    if (v !== null && (!Number.isInteger(v) || v < 1 || v > 100)) return setMsg({ ok: false, text: errText('bad capacity') });
    setBusy('cap');
    setMsg(null);
    const r = await supabase.rpc('extra_set_capacity', { s: session.id, cap: v });
    setBusy(null);
    if (r.error) return setMsg({ ok: false, text: errText(r.error.message) });
    const over = Number(r.data ?? 0);
    setMsg({ ok: over === 0, text: over > 0 ? tr('Вместимость сохранена, но записано на {over} больше лимита. Записи не удалены: решите, кого убрать.', { over }) : tr('Вместимость сохранена.') });
  };
  const cancelSession = async () => {
    if (!(await ask({ title: tr('Отменить тренировку?'), lines: [[tr('Тренировка'), `${fmtDate(session.starts_on)}${timeSpan(session)}`]], note: tr('Все записи перейдут в историю отмен (раздел «Индивидуальные», вкладка «Отмены»), оплаты не меняются, решение по ним принимаете вы. Если у кого-то стоит отметка «Был», отмена не пройдет: сначала нажмите «Без отметки». Новые записи и отметки закроются, баллы не начисляются. Отменить отмену нельзя.'), confirmLabel: tr('Отменить тренировку'), danger: true }))) return;
    if (await changeRoster('cancel', () => supabase.rpc('extra_cancel_session', { s: session.id, p_reason: reason }))) setGone(true);
  };
  const waive = async (b: Booking) => {
    const a = await askWaive({ title: tr('Закрыть без оплаты?'), lines: [[tr('Игрок'), b.players?.full_name ?? tr('Игрок')], [tr('Сумма'), gel(Number(session.amount))], [tr('Тренировка'), `${fmtDate(session.starts_on)}${timeSpan(session)}`]] });
    if (!a) return;
    await run(b.player_id, () => supabase.rpc('extra_waive', { s: session.id, p: b.player_id, reason: a.reason, cmt: a.comment || null }));
  };
  const unwaive = async (b: Booking) => {
    if (!(await ask({ title: tr('Снять закрытие без оплаты?'), lines: [[tr('Игрок'), b.players?.full_name ?? tr('Игрок')], [tr('Сумма'), gel(Number(session.amount))]], note: tr('Тренировка снова станет неоплаченной и попадет в долг. Касса не меняется.'), confirmLabel: tr('Снять закрытие') }))) return;
    await run(b.player_id, () => supabase.rpc('extra_set_paid', { s: session.id, p: b.player_id, is_paid: false }));
  };
  const togglePaid = async (b: Booking, payment: WaivePayment) => {
    if (payment.paid && !(await ask({ title: tr('Отменить оплату?'), lines: [[tr('Игрок'), b.players?.full_name ?? tr('Игрок')], [tr('Сумма'), gel(Number(payment.paid_amount ?? 0))]], note: tr('Тренировка снова станет неоплаченной.'), confirmLabel: tr('Отменить оплату'), danger: true }))) return;
    await run(b.player_id, () => supabase.rpc('extra_set_paid', { s: session.id, p: b.player_id, is_paid: !payment.paid, mth: method }));
  };

  useEffect(() => {
    if (copy !== 'copied') return;
    const timer = setTimeout(() => setCopy('idle'), 1800);
    return () => clearTimeout(timer);
  }, [copy]);

  if (gone) return null;
  if (rosterState === 'denied') return (
    <Failure title={tr('Записанные')} text={tr('Нет доступа к списку участников')} onRetry={() => void refresh()} back={<BackNav onBack={onBack} managed />} />
  );
  // The existing server guard protects closed bookings from amount edits/deletion, including waivers.
  const hasClosure = bookings?.some(b => paymentOf(waivers, session.id, b)?.paid);
  const hasPayment = bookings?.some(b => paymentOf(waivers, session.id, b)?.paid && !waiverOf(waivers, session.id, b.player_id));
  const cancelled = !!session.cancelled_at || work.closed.has(session.id);
  const sorted = [...(bookings ?? [])].sort((a, b) => (a.players?.full_name ?? '').localeCompare(b.players?.full_name ?? '', 'ru'));
  const names = sorted.flatMap(b => {
    const name = b.players?.full_name?.replace(/\s+/g, ' ').trim();
    return name ? [name] : [];
  });
  const changingRoster = work.pending.has(session.id);
  const copyReady = exportAllowed && rosterState === 'ready' && !work.pending.has(session.id);
  const copyBookings = async () => {
    if (!copyReady || cancelled || !names.length || copy === 'pending') return;
    const generation = readId.current;
    const current = () => mounted.current && readId.current === generation;
    setCopy('pending');
    try {
      await navigator.clipboard.writeText(names.map((name, i) => tr('{x} — {x2}', { x: i + 1, x2: name })).join('\n'));
      if (current()) setCopy('copied');
    } catch {
      if (current()) setCopy('error');
    }
  };
  return (
    <main className="page">
      <BackNav onBack={onBack} managed />
      <h1>{fmtDate(session.starts_on)}{timeSpan(session)} · {gel(Number(session.amount))}</h1>
      <p className="muted">{session.place ?? tr('Место не указано')}</p>
      {cancelled && <p className="error">{session.cancel_reason ? tr('Тренировка отменена: {reason}. Записи перенесены в историю отмен, оплаты не менялись.', { reason: session.cancel_reason }) : tr('Тренировка отменена. Записи перенесены в историю отмен, оплаты не менялись.')}</p>}
      {msg && <p className={msg.ok ? 'muted' : 'error'}>{msg.text}</p>}

      <h3 className="ks-section-title">{tr('Записанные')}</h3>
      {!cancelled && names.length > 0 && <>
        <button type="button" className="ks-btn secondary" style={{ marginBottom: 8 }} disabled={!copyReady || copy === 'pending'} onClick={() => void copyBookings()}>
          {copy === 'copied' ? tr('Скопировано') : tr('Скопировать список записавшихся')}
        </button>
        {copy === 'copied' && <span role="status" className="visually-hidden">{tr('Скопировано')}</span>}
        {closureUnknown && <p role="alert" className="ks-callout">{tr('Не удалось обновить список участников')} <button type="button" className="ks-link" onClick={() => void refresh()}>{tr('Повторить')}</button></p>}
        {copy === 'error' && <p role="alert" className="error">{tr('Не удалось скопировать список.')}</p>}
      </>}
      {rosterState === 'loading' && <>
        <p className="muted" role="status">{tr('Загружаем список участников…')}</p>
        {sorted.length === 0 && <SkeletonRows count={2} card />}
      </>}
      {rosterState === 'error' && <div role="alert" className="ks-callout">{tr('Не удалось обновить список участников')} <button type="button" className="ks-link" onClick={() => void refresh()}>{tr('Повторить')}</button></div>}
      {rosterState === 'ready' && !known && (waivers?.mode === 'error'
        ? <div role="alert" className="ks-callout">{tr('Статус оплаты недоступен')} <button type="button" className="ks-link" onClick={() => void refresh()}>{tr('Повторить')}</button></div>
        : <p className="muted" role="status">{tr('Проверяем статусы оплаты…')}</p>)}
      {known && <label className="field">{tr('Способ оплаты')}<select value={method} onChange={e => setMethod(e.target.value)}><option value="">{tr('Выберите способ')}</option><PaymentMethodOptions /></select></label>}
      {sorted.length === 0 ? (rosterState === 'ready' && <p className="muted">{tr('Пока никого.')}</p>) : sorted.map(b => {
        const waived = waiverOf(waivers, session.id, b.player_id);
        const payment = paymentOf(waivers, session.id, b);
        return <div className="ks-card" key={b.player_id}>
          <div className="extra-booking-head">
            <b className="extra-booking-name">{b.players?.full_name ?? tr('Игрок')}</b>
            {payment && <div className="extra-booking-payment">
              <Pill tone={payment.paid || waived ? 'success' : 'danger'} dot>
                {waived ? tr('Без оплаты') : payment.paid ? (
                  <span><span className="extra-booking-amount">{gel(Number(payment.paid_amount ?? session.amount))}</span>{payment.method ? ` ·\u00a0${tr(payment.method)}` : ''}</span>
                ) : tr('Не оплачено')}
              </Pill>
            </div>}
            {known && ineligible.includes(b.player_id) && <div className="extra-booking-note"><Pill tone="warning">{tr('Не из целевой группы')}</Pill></div>}
          </div>
          {waived?.waived_reason && <p className="ks-muted" style={{ fontSize: 13, margin: '4px 0 0', overflowWrap: 'anywhere' }}>{waivedLine(waived)}</p>}
          {known && !cancelled && <div className="ks-mark ks-coach-attendance-mark ks-mark-inline" role="group" aria-label={tr('Посещение: {x}', { x: b.players?.full_name ?? '' })}>
            {/* #1309: кнопки как в «Отметки → Группы»; отметка сохраняется сразу, повторное нажатие ничего не меняет */}
            <AttendanceMarkButtons value={b.attended === true ? 'present' : b.attended === false ? 'absent' : null} disabled={busy === 't' + b.player_id}
              onSelect={m => { if ((m === 'present') !== b.attended) void run('t' + b.player_id, () => supabase.rpc('extra_set_attended', { s: session.id, p: b.player_id, was: m === 'present' })); }} />
            {b.attended != null && <button type="button" className="ks-link" disabled={busy === 't' + b.player_id} onClick={() => void run('t' + b.player_id, () => supabase.rpc('extra_set_attended', { s: session.id, p: b.player_id, was: null }))}>{tr('Без отметки')}</button>}
          </div>}
          {known && !cancelled && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
            {payment && (waived ? (
              canWaive && <button type="button" className="ks-btn secondary" style={{ width: 'auto' }} disabled={busy === b.player_id} onClick={() => void unwaive(b)}>{tr('Снять закрытие')}</button>
            ) : (
              <button type="button" className="ks-btn secondary" style={{ width: 'auto' }} disabled={busy === b.player_id || (!payment.paid && !method)} onClick={() => void togglePaid(b, payment)}>
                {payment.paid ? tr('Отменить оплату') : tr('Отметить оплату')}
              </button>
            ))}
            {canWaive && payment && !waived && !payment.paid && Number(session.amount) > 0 && (
              <button type="button" className="ks-btn secondary" style={{ width: 'auto' }} disabled={busy === b.player_id} onClick={() => void waive(b)}>{tr('Закрыть без оплаты')}</button>
            )}
            {payment && !payment.paid && !waived && (
              <button type="button" className="ks-btn secondary" style={{ width: 'auto' }} disabled={changingRoster || busy === b.player_id} onClick={() => void changeRoster(b.player_id, () => supabase.rpc('extra_remove_player', { s: session.id, p: b.player_id }))}>{tr('Убрать')}</button>
            )}
          </div>}
        </div>;
      })}

      {cancelled ? null : <>
      <ExtraTargets sessionId={session.id} onIneligible={setIneligible} />

      <WaitlistList sessionId={session.id} />

      <section aria-label={tr('Записать игрока')}>
        <h3 className="ks-section-title">{tr('Записать игрока')}</h3>
        <p className="ks-muted">{tr('Игрок сразу попадет в список записанных, если есть место.')}</p>
        <SearchInput label={tr('Игрок для записи')} placeholder={tr('Записать: от 2 букв')} value={q} onChange={setQ} suggestions={found.map(f => f.full_name)} />
        {found.map(p => (
          <ListRow key={p.id} avatar={p.full_name} title={p.full_name} end={<button type="button" className="ks-btn secondary" style={{ width: 'auto', minHeight: 40 }} disabled={changingRoster || busy === 'a' + p.id} onClick={() => void clashConfirmed(ask, 'extra', session.id, p.id, p.full_name).then(go => go ? changeRoster('a' + p.id, () => supabase.rpc('extra_add_player', { s: session.id, p: p.id }), tr('Записан.')).then(ok => { if (ok) setQ(''); }) : undefined)}>{tr('Записать')}</button>} />
        ))}
      </section>

      <h3 className="ks-section-title">{tr('Тренировка')}</h3>
      <label className="field">{tr('Дата')}<input type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
      <label className="field">{tr('Сумма, ₾')}<input inputMode="decimal" value={amount} disabled={!known || hasClosure} onChange={e => setAmount(e.target.value)} /></label>
      <label className="field">{tr('Место')}<input value={place} maxLength={80} onChange={e => setPlace(e.target.value)} /></label>
      <button type="button" className="ks-btn" disabled={!known || busy === 'edit' || !date || Number.isNaN(Number(amount.replace(',', '.')))} onClick={() => void run('edit', () => supabase.rpc('extra_edit_session', { s: session.id, d: date, amt: Number(amount.replace(',', '.')), plc: place }), tr('Сохранено.'))}>{tr('Сохранить')}</button>
      <h3 className="ks-section-title">{tr('Время')}</h3>
      <label className="field">{tr('Начало')}<input type="time" value={tStart} onChange={e => setTStart(e.target.value)} /></label>
      <label className="field">{tr('Окончание')}<input type="time" value={tEnd} onChange={e => setTEnd(e.target.value)} /></label>
      <button type="button" className="ks-btn secondary" disabled={busy === 'time'} onClick={() => void run('time', () => supabase.rpc('extra_set_time', { s: session.id, t_start: tStart || null, t_end: tEnd || null }), tr('Время сохранено.'))}>{tr('Сохранить время')}</button>
      <h3 className="ks-section-title">{tr('Вместимость')}</h3>
      <label className="field">{tr('Мест (пусто — как в настройках клуба)')}<input inputMode="numeric" value={cap} onChange={e => setCap(e.target.value)} /></label>
      <button type="button" className="ks-btn secondary" disabled={busy === 'cap'} onClick={() => void saveCapacity()}>{tr('Сохранить вместимость')}</button>
      <h3 className="ks-section-title">{tr('Отмена')}</h3>
      <label className="field">{tr('Причина (необязательно)')}<input value={reason} maxLength={200} onChange={e => setReason(e.target.value)} /></label>
      <button type="button" className="ks-btn secondary" disabled={changingRoster || busy === 'cancel'} onClick={() => void cancelSession()}>{tr('Отменить тренировку')}</button>
      <div style={{ height: 8 }} />
      <button type="button" className="ks-btn secondary" disabled={changingRoster || !known || hasClosure || busy === 'del'} onClick={() => void deleteSession()}>{known && hasClosure ? (hasPayment ? tr('Удалить нельзя: есть оплаты') : tr('Удалить нельзя: есть закрытые записи')) : tr('Удалить тренировку')}</button>
      </>}
      {confirmDialog}
      {waiveDialog}
    </main>
  );
}
