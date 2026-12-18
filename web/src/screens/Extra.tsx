import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { coachError, fmtDate, groupInOrder, today } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { EmptyState, ListRow, Pill, SearchInput, Segmented } from '../ui/components';
import { BackNav } from '../ui/nav';
import { useDirtyGuard, useNav, useNavState } from '../nav';
import { Failure, Loading } from './Message';
import { useConfirm } from '../ui/ConfirmSheet';
import { clashConfirmed } from './bookingClash';
import WaitlistList from './WaitlistList';
import ExtraTargets, { TargetPicker, useGroups, type Pl } from './ExtraTargets';
import { tr } from '../i18n';

interface Booking { player_id: string; paid: boolean; attended: boolean | null; paid_amount: number | null; method: string | null; players: { full_name: string } | null }
interface Session { id: string; starts_on: string; starts_time: string | null; ends_time: string | null; amount: number; place: string | null; capacity?: number | null; cancelled_at?: string | null; cancel_reason?: string | null; extra_bookings: Booking[] }
interface DebtRow { session_id: string; player_id: string; players: { full_name: string } | null; extra_sessions: { starts_on: string; amount: number; place: string | null } }

const gel = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2)} ₾`;
const METHODS = [tr('Наличные'), tr('Перевод')];
const errText = (m: string) =>
  m.includes('already booked') ? tr('Игрок уже записан.') : m.includes('session full') ? tr('Все места заняты (лимит из настроек).') : m.includes('booking is paid') ? tr('Сначала отмените оплату.') : m.includes('session has payments') ? tr('На тренировке есть оплаты: сумму менять и тренировку удалять нельзя.') : m.includes('session exists') ? tr('Тренировка на эту дату уже есть.') : m.includes('session cancelled') ? tr('Тренировка отменена.') : m.includes('attendance marked') ? tr('У части записей отмечено посещение «Был(а)». Сначала снимите отметки («—»), затем отмените тренировку.') : m.includes('bad capacity') ? tr('Вместимость: число от 1 до 100.') : m.includes('bad amount') ? tr('Сумма указана неверно.') : m.includes('end before start') ? tr('Окончание должно быть позже начала.') : m.includes('start required') ? tr('Укажите время начала.') : coachError(m);

// Время занятия «ЧЧ:ММ–ЧЧ:ММ» (миграция 0070); пусто, если время не указано
const timeSpan = (s: { starts_time: string | null; ends_time: string | null }) => (s.starts_time ? ` ${s.starts_time.slice(0, 5)}${s.ends_time ? `–${s.ends_time.slice(0, 5)}` : ''}` : '');

type Tab = 'next' | 'past' | 'debt';
type RosterStatus = 'ready' | 'updating' | 'stale';

type RosterWork = { pending: Map<string, Promise<void>>; revision: number };
export const createExtraRosterWork = (): RosterWork => ({ pending: new Map(), revision: 0 });
export const ExtraRosterContext = createContext<RosterWork | null>(null);

// Дополнительные тренировки для администратора (миграция 0035): запись, оплата, долги.
export default function Extra() {
  const { ask, dialog: confirmDialog } = useConfirm();
  // Новая тренировка и тренировка — записи стека; вкладка списка возвращается при «Назад»
  const nav = useNav();
  const [tab, setTab] = useNavState<Tab>('ex.tab', 'next', { entry: 0, persist: { kind: 'enum', values: ['next', 'past', 'debt'] } });
  const [list, setList] = useState<{ sessions: Session[]; revision: number } | null>(null);
  const [debts, setDebts] = useState<DebtRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [paying, setPaying] = useState<string | null>(null);
  const sessionWork = useContext(ExtraRosterContext);
  const [localWork] = useState(createExtraRosterWork);
  const rosterWork = sessionWork ?? localWork;

  useEffect(() => {
    void (async () => {
      if (tab === 'debt') {
        const r = await supabase.from('extra_bookings').select('session_id, player_id, players(full_name), extra_sessions!inner(starts_on, amount, place)').eq('paid', false).is('extra_sessions.cancelled_at', null).lte('extra_sessions.starts_on', today()).limit(1000);
        if (r.error) return setError(r.error.message.includes('extra_') ? tr('Модуль еще не установлен в базе (миграция 0035).') : coachError(r.error.message));
        return setDebts((r.data ?? []) as unknown as DebtRow[]);
      }
      const revision = rosterWork.revision;
      const q = supabase.from('extra_sessions').select('id, starts_on, starts_time, ends_time, amount, place, capacity, cancelled_at, cancel_reason, extra_bookings(player_id, paid, attended, paid_amount, method, players(full_name))');
      const r = tab === 'next' ? await q.gt('starts_on', today()).order('starts_on').limit(60) : await q.lte('starts_on', today()).order('starts_on', { ascending: false }).limit(60);
      if (r.error) return setError(r.error.message.includes('extra_') ? tr('Модуль еще не установлен в базе (миграция 0035).') : coachError(r.error.message));
      setList({ sessions: (r.data ?? []) as unknown as Session[], revision });
    })();
  }, [tab, reload, rosterWork]);

  const done = () => { setList(null); setDebts(null); setReload(n => n + 1); };
  if (error) return <Failure title={tr('Не удалось загрузить тренировки')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  if (nav.top.screen === 'new') return <Form onBack={() => nav.back()} onDone={() => { nav.back(); done(); }} />;
  const open = nav.top.screen === 'session' ? list?.sessions.find(s => s.id === nav.top.params.id) : undefined;
  if (open && list) return <View key={open.id} session={open} snapshotRevision={list.revision} rosterWork={rosterWork} onBack={() => { nav.back(); done(); }} />;

  const byPlayer = new Map<string, { name: string; sum: number; n: number; rows: DebtRow[] }>();
  (debts ?? []).forEach(d => {
    const cur = byPlayer.get(d.player_id) ?? { name: d.players?.full_name ?? tr('Игрок'), sum: 0, n: 0, rows: [] };
    byPlayer.set(d.player_id, { ...cur, sum: cur.sum + Number(d.extra_sessions.amount), n: cur.n + 1, rows: [...cur.rows, d] });
  });
  // Оплата тренировки прямо из списка долгов
  const payDebt = async (d: DebtRow, mth: string) => {
    if (!(await ask({ title: tr('Принять оплату?'), lines: [[tr('Игрок'), d.players?.full_name ?? tr('Игрок')], [tr('Сумма'), gel(Number(d.extra_sessions.amount))], [tr('Тренировка'), fmtDate(d.extra_sessions.starts_on)], [tr('Способ'), mth]], confirmLabel: tr('Принять оплату') }))) return;
    setPaying(d.session_id + d.player_id + mth);
    const r = await supabase.rpc('extra_set_paid', { s: d.session_id, p: d.player_id, is_paid: true, mth });
    setPaying(null);
    if (r.error) return setError(coachError(r.error.message));
    setDebts(null);
    setReload(n => n + 1);
  };

  return (
    <main className="page">
      <h1>{tr('Дополнительные')}</h1>
      <Segmented label={tr('Раздел')} value={tab} onChange={v => { setList(null); setDebts(null); setTab(v); }} items={[{ value: 'next', label: tr('Предстоящие') }, { value: 'past', label: tr('Прошедшие') }, { value: 'debt', label: tr('Долги') }]} />
      <div style={{ height: 10 }} />
      {tab !== 'debt' && <button type="button" className="ks-btn" onClick={() => nav.push('new')}>{tr('Новая тренировка')}</button>}
      {tab === 'debt' ? (
        !debts ? <Loading /> : byPlayer.size === 0 ? (
          <EmptyState icon="users" title={tr('Долгов нет')} text={tr('Все записанные на прошедшие тренировки оплатили.')} />
        ) : (
          [...byPlayer.entries()].sort((x, y) => x[1].name.localeCompare(y[1].name, 'ru')).filter(([, v]) => v.sum > 0).map(([id, v]) => (
            <div className="ks-card" key={id}>
              <div className="ks-line"><b style={{ overflowWrap: 'anywhere' }}>{v.name}</b><Pill tone="danger" dot>{gel(v.sum)}</Pill></div>
              {[...v.rows].sort((x, y) => x.extra_sessions.starts_on.localeCompare(y.extra_sessions.starts_on)).map(d => (
                <div key={d.session_id} style={{ marginTop: 8 }}>
                  <span>{fmtDate(d.extra_sessions.starts_on)} · {tr('Дополнительная')}{d.extra_sessions.place ? ` · ${d.extra_sessions.place}` : ''} · {gel(Number(d.extra_sessions.amount))}</span>
                  <div className="ks-line" style={{ marginTop: 4 }}>
                    {[tr('Наличные'), tr('Перевод')].map(m => (
                      <button type="button" key={m} className="ks-btn secondary sm" style={{ flex: 1 }} disabled={paying !== null} aria-label={`${m}: ${v.name}, ${fmtDate(d.extra_sessions.starts_on)}`} onClick={() => void payDebt(d, m)}>{m}</button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          ))
        )
      ) : !list ? (
        <Loading />
      ) : list.sessions.length === 0 ? (
        <EmptyState icon="users" title={tr('Тренировок нет')} text={tab === 'next' ? tr('Создайте тренировку кнопкой выше.') : tr('Прошедших тренировок пока нет.')} />
      ) : (
        groupInOrder(list.sessions, s => s.starts_on).map(([day, items]) => (
          <details className="ks-group" key={day}>
            <summary><div className="ks-line"><b>{fmtDate(day)}</b><span className="muted">{tr('{itemsN} тр.', { itemsN: items.length })}</span></div></summary>
            {items.map(s => (
              <ListRow key={s.id} avatar="Д" title={`${fmtDate(s.starts_on)}${timeSpan(s)} · ${gel(Number(s.amount))}`} sub={[s.place ?? tr('место не указано'), `${tr('Записано: {n}, оплатили:', { n: s.extra_bookings.length })} ${s.extra_bookings.filter(b => b.paid).length}`]} end={s.cancelled_at ? <Pill tone="danger">{tr('Отменена')}</Pill> : undefined} onClick={() => nav.push('session', { id: s.id })} />
            ))}
          </details>
        ))
      )}
      {confirmDialog}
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

function View({ session, snapshotRevision, rosterWork, onBack }: { session: Session; snapshotRevision: number; rosterWork: RosterWork; onBack: () => void }) {
  const [bookings, setBookings] = useState<Booking[]>(session.extra_bookings);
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
  const [copyState, setCopyState] = useState<'idle' | 'pending' | 'copied' | 'error'>('idle');
  // Если вернулись в ту же карточку до завершения операции, исходный список мог устареть.
  const workOnOpen = useRef(rosterWork.pending.get(session.id));
  const refreshOnOpen = useRef(Boolean(workOnOpen.current) || snapshotRevision !== rosterWork.revision);
  const [rosterStatus, setRosterStatus] = useState<RosterStatus>(refreshOnOpen.current ? 'updating' : 'ready');
  const roster = useRef<{ status: RosterStatus; revision: number; read: number }>({ status: rosterStatus, revision: 0, read: 0 });
  const mounted = useRef(true);
  const [gone, setGone] = useState(false);
  const [ineligible, setIneligible] = useState<string[]>([]);
  const { ask, dialog: confirmDialog } = useConfirm();

  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  const loadBookings = async () => {
    try {
      const r = await supabase.from('extra_bookings').select('player_id, paid, attended, paid_amount, method, players(full_name)').eq('session_id', session.id);
      return !r.error && Array.isArray(r.data) ? r.data as unknown as Booking[] : null;
    } catch {
      return null;
    }
  };
  const refresh = async () => {
    const read = ++roster.current.read;
    const { status, revision } = roster.current;
    if (!mounted.current || status !== 'ready') return;
    const next = await loadBookings();
    // Старый ответ после оплаты не подменяет новую версию списка.
    if (next && mounted.current && roster.current.revision === revision && roster.current.read === read) setBookings(next);
  };
  const setRoster = (status: RosterStatus) => {
    roster.current.status = status;
    setRosterStatus(status);
  };
  const beginRosterUpdate = () => {
    if (!mounted.current || roster.current.status === 'updating') return null;
    const revision = ++roster.current.revision;
    setRoster('updating');
    setCopyState('idle');
    return revision;
  };
  const updateRoster = async (revision: number) => {
    while (mounted.current && roster.current.revision === revision) {
      const read = roster.current.read;
      const next = await loadBookings();
      if (!mounted.current || roster.current.revision !== revision) return;
      // Платеж или отметка могли измениться во время чтения. Не теряем их обновление.
      if (roster.current.read !== read) continue;
      if (next === null) return setRoster('stale');
      setBookings(next);
      setRoster('ready');
      return;
    }
  };
  const retryRoster = async () => {
    const revision = beginRosterUpdate();
    if (revision !== null) await updateRoster(revision);
  };
  useEffect(() => {
    if (!refreshOnOpen.current) return;
    let live = true;
    void Promise.resolve(workOnOpen.current).then(() => { if (live) void updateRoster(0); });
    return () => { live = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- карточка перемонтируется при смене session.id
  useEffect(() => { if (gone) onBack(); }, [gone]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (copyState !== 'copied') return;
    const timer = setTimeout(() => setCopyState('idle'), 1800);
    return () => clearTimeout(timer);
  }, [copyState]);

  useEffect(() => {
    if (q.trim().length < 2) return setFound([]);
    const t = setTimeout(() => {
      void supabase.from('players').select('id, full_name').eq('status', 'active').ilike('full_name', `%${q.trim()}%`).order('full_name').limit(8).then(r => {
        if (!r.error) setFound((r.data ?? []) as { id: string; full_name: string }[]);
      });
    }, 250);
    return () => clearTimeout(t);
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

  const runRosterChange = async (...args: Parameters<typeof run>) => {
    const revision = beginRosterUpdate();
    if (revision === null) return false;
    const action = (async () => {
      let ok = false;
      try {
        ok = await run(...args);
      } catch {
        if (mounted.current) {
          setBusy(null);
          setMsg({ ok: false, text: tr('Не удалось выполнить действие. Попробуйте еще раз.') });
        }
      }
      // Даже при сетевой ошибке запрос мог примениться; обновление только читает данные.
      await updateRoster(revision);
      return ok && mounted.current;
    })();
    const work = action.then(() => undefined);
    rosterWork.pending.set(session.id, work);
    try {
      return await action;
    } finally {
      if (rosterWork.pending.get(session.id) === work) rosterWork.pending.delete(session.id);
      // Снимок, начатый до этой операции, требует перечитать список при открытии карточки.
      rosterWork.revision++;
    }
  };

  const deleteSession = async () => {
    if (!(await ask({ title: tr('Удалить тренировку?'), lines: [[tr('Тренировка'), `${fmtDate(session.starts_on)}${timeSpan(session)}`]], note: tr('Тренировка вместе с записями будет удалена. Отменить нельзя.'), confirmLabel: tr('Удалить'), danger: true }))) return;
    if (await runRosterChange('del', () => supabase.rpc('extra_delete_session', { s: session.id }))) setGone(true);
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
    if (!(await ask({ title: tr('Отменить тренировку?'), lines: [[tr('Тренировка'), `${fmtDate(session.starts_on)}${timeSpan(session)}`]], note: tr('Все записи перейдут в историю отмен (раздел «Индивидуальные», вкладка «Отмены»), оплаты не меняются, решение по ним принимаете вы. Если у кого-то стоит отметка «Был(а)», отмена не пройдет: сначала снимите отметку. Новые записи и отметки закроются, баллы не начисляются. Отменить отмену нельзя.'), confirmLabel: tr('Отменить тренировку'), danger: true }))) return;
    if (await runRosterChange('cancel', () => supabase.rpc('extra_cancel_session', { s: session.id, p_reason: reason }))) setGone(true);
  };
  const togglePaid = async (b: Booking) => {
    if (b.paid && !(await ask({ title: tr('Отменить оплату?'), lines: [[tr('Игрок'), b.players?.full_name ?? tr('Игрок')], [tr('Сумма'), gel(Number(b.paid_amount ?? 0))]], note: tr('Тренировка снова станет неоплаченной.'), confirmLabel: tr('Отменить оплату'), danger: true }))) return;
    await run(b.player_id, () => supabase.rpc('extra_set_paid', { s: session.id, p: b.player_id, is_paid: !b.paid, mth: method }));
  };

  if (gone) return null;
  const anyPaid = bookings.some(b => b.paid);
  const cancelled = !!session.cancelled_at;
  const sorted = [...bookings].sort((a, b) => (a.players?.full_name ?? '').localeCompare(b.players?.full_name ?? '', 'ru'));
  const names = sorted.map(b => b.players?.full_name.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const revision = roster.current.revision;
  const canCopy = () => mounted.current && rosterStatus === 'ready' && roster.current.status === 'ready' && roster.current.revision === revision;
  const copyBookings = async () => {
    if (!canCopy()) return;
    setCopyState('pending');
    try {
      const clipboard = navigator.clipboard;
      if (!clipboard?.writeText) return setCopyState('error');
      await clipboard.writeText(names.map((name, i) => tr('{x} — {x2}', { x: i + 1, x2: name })).join('\n'));
      if (canCopy()) setCopyState('copied');
    } catch {
      if (canCopy()) setCopyState('error');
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
        <button type="button" className="ks-btn secondary" style={{ marginBottom: 8 }} disabled={rosterStatus !== 'ready' || copyState === 'pending'} onClick={() => void copyBookings()}>
          {copyState === 'copied' ? tr('Скопировано') : tr('Скопировать список записавшихся')}
        </button>
        <span role="status" className="visually-hidden">{rosterStatus === 'updating' ? tr('Загрузка…') : copyState === 'copied' ? tr('Скопировано') : ''}</span>
        {copyState === 'error' && <p role="alert" className="error">{tr('Не удалось скопировать список.')}</p>}
      </>}
      {!cancelled && rosterStatus === 'stale' && <>
        <p role="alert" className="error">{tr('Не удалось загрузить список')}</p>
        <button type="button" className="ks-btn secondary" style={{ marginBottom: 8 }} onClick={() => void retryRoster()}>{tr('Повторить загрузку')}</button>
      </>}
      <label className="field">{tr('Способ оплаты')}<select value={method} onChange={e => setMethod(e.target.value)}><option value="">{tr('Выберите способ')}</option>{METHODS.map(m => <option key={m}>{m}</option>)}</select></label>
      {sorted.length === 0 ? <p className="muted">{tr('Пока никого.')}</p> : sorted.map(b => (
        <div className="ks-card" key={b.player_id}>
          <div className="ks-line">
            <b style={{ overflowWrap: 'anywhere' }}>{b.players?.full_name ?? tr('Игрок')}</b>
            {ineligible.includes(b.player_id) && <Pill tone="warning">{tr('Не из целевой группы')}</Pill>}
            <Pill tone={b.paid ? 'success' : 'danger'} dot>{b.paid ? `${gel(Number(b.paid_amount ?? session.amount))}${b.method ? ` · ${tr(b.method)}` : ''}` : tr('Не оплачено')}</Pill>
          </div>
          {!cancelled && <div style={{ marginTop: 8 }}>
            <Segmented label={tr('Посещение: {x}', { x: b.players?.full_name ?? '' })} value={b.attended === true ? 'yes' : b.attended === false ? 'no' : 'none'} onChange={v => void run('t' + b.player_id, () => supabase.rpc('extra_set_attended', { s: session.id, p: b.player_id, was: v === 'yes' ? true : v === 'no' ? false : null }))} items={[{ value: 'yes', label: tr('Был(а)') }, { value: 'no', label: tr('Нет') }, { value: 'none', label: '—' }]} />
          </div>}
          {!cancelled && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
            <button type="button" className="ks-btn secondary" style={{ width: 'auto' }} disabled={busy === b.player_id || (!b.paid && !method)} onClick={() => void togglePaid(b)}>
              {b.paid ? tr('Отменить оплату') : tr('Отметить оплату')}
            </button>
            {!b.paid && (
              <button type="button" className="ks-btn secondary" style={{ width: 'auto' }} disabled={rosterStatus === 'updating' || busy === b.player_id} onClick={() => void runRosterChange(b.player_id, () => supabase.rpc('extra_remove_player', { s: session.id, p: b.player_id }))}>{tr('Убрать')}</button>
            )}
          </div>}
        </div>
      ))}

      {cancelled ? null : <>
      <ExtraTargets sessionId={session.id} onIneligible={setIneligible} />

      <WaitlistList sessionId={session.id} />

      <section aria-label={tr('Записать игрока')}>
        <h3 className="ks-section-title">{tr('Записать игрока')}</h3>
        <p className="ks-muted">{tr('Игрок сразу попадет в список записанных, если есть место.')}</p>
        <SearchInput label={tr('Игрок для записи')} placeholder={tr('Записать: от 2 букв')} value={q} onChange={setQ} suggestions={found.map(f => f.full_name)} />
        {found.map(p => (
          <ListRow key={p.id} avatar={p.full_name} title={p.full_name} end={<button type="button" className="ks-btn secondary" style={{ width: 'auto', minHeight: 40 }} disabled={rosterStatus === 'updating' || busy === 'a' + p.id} onClick={() => void clashConfirmed(ask, 'extra', session.id, p.id, p.full_name).then(go => go ? runRosterChange('a' + p.id, () => supabase.rpc('extra_add_player', { s: session.id, p: p.id }), tr('Записан.')).then(ok => { if (ok) setQ(''); }) : undefined)}>{tr('Записать')}</button>} />
        ))}
      </section>

      <h3 className="ks-section-title">{tr('Тренировка')}</h3>
      <label className="field">{tr('Дата')}<input type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
      <label className="field">{tr('Сумма, ₾')}<input inputMode="decimal" value={amount} disabled={anyPaid} onChange={e => setAmount(e.target.value)} /></label>
      <label className="field">{tr('Место')}<input value={place} maxLength={80} onChange={e => setPlace(e.target.value)} /></label>
      <button type="button" className="ks-btn" disabled={busy === 'edit' || !date || Number.isNaN(Number(amount.replace(',', '.')))} onClick={() => void run('edit', () => supabase.rpc('extra_edit_session', { s: session.id, d: date, amt: Number(amount.replace(',', '.')), plc: place }), tr('Сохранено.'))}>{tr('Сохранить')}</button>
      <h3 className="ks-section-title">{tr('Время')}</h3>
      <label className="field">{tr('Начало')}<input type="time" value={tStart} onChange={e => setTStart(e.target.value)} /></label>
      <label className="field">{tr('Окончание')}<input type="time" value={tEnd} onChange={e => setTEnd(e.target.value)} /></label>
      <button type="button" className="ks-btn secondary" disabled={busy === 'time'} onClick={() => void run('time', () => supabase.rpc('extra_set_time', { s: session.id, t_start: tStart || null, t_end: tEnd || null }), tr('Время сохранено.'))}>{tr('Сохранить время')}</button>
      <h3 className="ks-section-title">{tr('Вместимость')}</h3>
      <label className="field">{tr('Мест (пусто — как в настройках клуба)')}<input inputMode="numeric" value={cap} onChange={e => setCap(e.target.value)} /></label>
      <button type="button" className="ks-btn secondary" disabled={busy === 'cap'} onClick={() => void saveCapacity()}>{tr('Сохранить вместимость')}</button>
      <h3 className="ks-section-title">{tr('Отмена')}</h3>
      <label className="field">{tr('Причина (необязательно)')}<input value={reason} maxLength={200} onChange={e => setReason(e.target.value)} /></label>
      <button type="button" className="ks-btn secondary" disabled={rosterStatus === 'updating' || busy === 'cancel'} onClick={() => void cancelSession()}>{tr('Отменить тренировку')}</button>
      <div style={{ height: 8 }} />
      <button type="button" className="ks-btn secondary" disabled={anyPaid || rosterStatus === 'updating' || busy === 'del'} onClick={() => void deleteSession()}>{anyPaid ? tr('Удалить нельзя: есть оплаты') : tr('Удалить тренировку')}</button>
      </>}
      {confirmDialog}
    </main>
  );
}
