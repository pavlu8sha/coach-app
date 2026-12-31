import { currencySign } from '../lib/currency';
import { PaymentMethodOptions } from '../ui/PaymentMethodOptions';
import { SectionTabs } from '../ui/SectionTabs';
import { useEffect, useRef, useState } from 'react';
import { useDirtyGuard } from '../nav';
import { coachError, fmtDate, groupInOrder, hm, today } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { EmptyState, ListRow, Pill, SearchInput, Segmented } from '../ui/components';
import { BackNav } from '../ui/nav';
import { useNav, useNavState } from '../nav';
import { useConfirm } from '../ui/ConfirmSheet';
import { clashConfirmed } from './bookingClash';
import FirstWave from './FirstWave';
import WeekendPlacesPreview from './WeekendPlacesPreview';
import WaitlistList from './WaitlistList';
import { Failure, Loading } from './Message';
import IndRegulars from './IndRegulars';
import IndTemplates from './IndTemplates';
import BookingCancellations from './BookingCancellations';
import IndSignupList from './IndSignupList';
import { tr } from '../i18n';

interface Booking { player_id: string; paid: boolean; attended: boolean | null; amount: number; players: { full_name: string } | null }
interface Session { id: string; starts_at: string; ends_at?: string | null; topic: string | null; goalkeepers: boolean; capacity?: number | null; individual_bookings: Booking[] }
interface DebtRow { session_id: string; player_id: string; amount: number; players: { full_name: string } | null; individual_sessions: { starts_at: string; goalkeepers: boolean; topic: string | null } }

const gel = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2)} ${currencySign()}`;
const dayOf = (ts: string) => ts.slice(0, 10);
const timeOf = (ts: string) => hm(ts.slice(11, 16));
const title = (s: { starts_at: string; ends_at?: string | null; goalkeepers: boolean }) => `${fmtDate(dayOf(s.starts_at))} ${timeOf(s.starts_at)}${s.ends_at ? `–${timeOf(s.ends_at)}` : ''} · ${s.goalkeepers ? tr('Вратари') : tr('Индивидуальные')}`;
const nowLocal = () => `${today()}T${new Date().toTimeString().slice(0, 5)}`;

type Tab = 'next' | 'past' | 'debt' | 'lists' | 'regular' | 'templates' | 'cancel' | 'wave' | 'weekend';

const PAGE = 60;

// Индивидуальные и вратарские занятия для администратора (миграция 0034): запись на каждое занятие отдельно, оплата, посещение.
export default function Individual({ previewClubId = null }: { previewClubId?: string | null } = {}) {
  const { ask, dialog: confirmDialog } = useConfirm();
  // Новое занятие и занятие — записи стека; вкладка списка и «Показать еще» возвращаются при «Назад»
  const nav = useNav();
  const [tab, setTab] = useNavState<Tab>('ind.tab', 'next', { entry: 0, persist: { kind: 'enum', values: ['next', 'past', 'debt', 'lists', 'regular', 'templates', 'cancel', 'wave', 'weekend'] } });
  const [list, setList] = useState<Session[] | null>(null);
  const [debts, setDebts] = useState<DebtRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [paying, setPaying] = useState<string | null>(null);
  const [debtTotal, setDebtTotal] = useState<{ n: number; sum: number } | null>(null);
  const [limit, setLimit] = useNavState('ind.limit', PAGE, { entry: 0 });
  const [hasMore, setHasMore] = useState(false);
  const [method, setMethod] = useState('');
  const [payDate, setPayDate] = useState(today());
  // Ошибки оплаты из «Долгов» живут отдельно от ошибки загрузки: экран загрузки их не подменяет
  const [payErr, setPayErr] = useState<string | null>(null);
  const methodRef = useRef<HTMLSelectElement>(null);

  // сводка «Должники» над списком занятий, как в прежнем приложении
  useEffect(() => {
    void supabase.from('individual_bookings').select('player_id, amount, individual_sessions!inner(starts_at)').eq('paid', false).lt('individual_sessions.starts_at', nowLocal()).limit(1000).then(r => {
      if (r.error) return;
      const rows = (r.data ?? []) as unknown as { player_id: string; amount: number }[];
      setDebtTotal({ n: new Set(rows.map(x => x.player_id)).size, sum: rows.reduce((a, x) => a + Number(x.amount), 0) });
    });
  }, [reload]);

  useEffect(() => {
    let active = true;
    void (async () => {
      const now = nowLocal();
      if (tab === 'lists' || tab === 'regular' || tab === 'templates' || tab === 'cancel' || tab === 'wave' || tab === 'weekend') return;
      if (tab === 'debt') {
        const r = await supabase.from('individual_bookings').select('session_id, player_id, amount, players(full_name), individual_sessions!inner(starts_at, goalkeepers, topic)').eq('paid', false).lt('individual_sessions.starts_at', now).limit(1000);
        if (!active) return;
        if (r.error) return setError(coachError(r.error.message));
        return setDebts((r.data ?? []) as unknown as DebtRow[]);
      }
      const q = supabase.from('individual_sessions').select('id, starts_at, ends_at, topic, goalkeepers, capacity, individual_bookings(player_id, paid, attended, amount, players(full_name))');
      const r = tab === 'next' ? await q.gte('starts_at', now).order('starts_at').limit(limit + 1) : await q.lt('starts_at', now).order('starts_at', { ascending: false }).limit(limit + 1);
      if (!active) return;
      if (r.error) return setError(r.error.message.includes('goalkeepers') ? tr('Модуль еще не установлен в базе (миграция 0034).') : coachError(r.error.message));
      const rows = (r.data ?? []) as unknown as Session[];
      setList(rows.slice(0, limit));
      setHasMore(rows.length > limit);
    })();
    return () => { active = false; };
  }, [tab, reload, limit]);

  const done = () => { setList(null); setDebts(null); setReload(n => n + 1); };
  // Занятие или форма закрылись любым способом (кнопка «Назад» Telegram, жест, наша кнопка): список перечитывается,
  // иначе правки темы и времени видны только после перезагрузки страницы.
  const subScreen = nav.top.screen === 'session' || nav.top.screen === 'new';
  const wasSub = useRef(false);
  useEffect(() => {
    if (wasSub.current && !subScreen) done();
    wasSub.current = subScreen;
  }, [subScreen]); // eslint-disable-line react-hooks/exhaustive-deps
  if (error) return <Failure title={tr('Не удалось загрузить занятия')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  if (nav.top.screen === 'new') return <SessionForm onBack={() => nav.back()} onDone={() => { nav.back(); done(); }} />;
  const open = nav.top.screen === 'session' ? list?.find(s => s.id === nav.top.params.id) : undefined;
  if (open) return <SessionView session={open} onBack={() => { nav.back(); done(); }} />;

  const byPlayer = new Map<string, { name: string; sum: number; n: number; rows: DebtRow[] }>();
  (debts ?? []).forEach(d => {
    const cur = byPlayer.get(d.player_id) ?? { name: d.players?.full_name ?? tr('Игрок'), sum: 0, n: 0, rows: [] };
    byPlayer.set(d.player_id, { ...cur, sum: cur.sum + Number(d.amount), n: cur.n + 1, rows: [...cur.rows, d] });
  });
  // Оплата занятия прямо из списка долгов
  const payDebt = async (d: DebtRow) => {
    setPayErr(null);
    if (!method) {
      setPayErr(tr('Выберите способ оплаты.'));
      methodRef.current?.focus();
      return;
    }
    if (payDate > today()) return setPayErr(tr('Дата платежа не может быть в будущем.'));
    if (!(await ask({ title: tr('Принять оплату?'), lines: [[tr('Игрок'), d.players?.full_name ?? tr('Игрок')], [tr('Сумма'), gel(Number(d.amount))], [tr('Занятие'), title(d.individual_sessions)], [tr('Дата платежа'), fmtDate(payDate)], [tr('Способ'), tr(method)]], confirmLabel: tr('Принять оплату') }))) return;
    setPaying(d.session_id + d.player_id);
    const r = await supabase.rpc('ind_set_paid', { s: d.session_id, p: d.player_id, is_paid: true, mth: method, d: payDate });
    setPaying(null);
    if (r.error) return setPayErr(coachError(r.error.message));
    setDebts(null);
    setReload(n => n + 1);
  };

  return (
    <main className="page">
      <h1>{tr('Индивидуальные')}</h1>
      <SectionTabs wrap label={tr('Раздел')} value={tab} onChange={v => { setList(null); setDebts(null); setPayErr(null); setLimit(PAGE); setHasMore(false); setTab(v); }} items={[{ value: 'next', label: tr('Предстоящие') }, { value: 'past', label: tr('Прошедшие') }, { value: 'debt', label: tr('Долги') }, { value: 'lists', label: tr('Списки') }, { value: 'regular', label: tr('Постоянные') }, { value: 'templates', label: tr('Шаблоны') }, { value: 'cancel', label: tr('Отмены') }, { value: 'wave', label: tr('Первая волна') }, { value: 'weekend', label: tr('Места на выходных') }]}>
        <div style={{ height: 10 }} />
        {tab === 'lists' && <IndSignupList />}
        {tab === 'regular' && <IndRegulars />}
        {tab === 'templates' && <IndTemplates />}
        {tab === 'cancel' && <BookingCancellations />}
        {tab === 'wave' && <FirstWave />}
        {tab === 'weekend' && <WeekendPlacesPreview key={previewClubId ?? 'unconfirmed-club'} expectedClubId={previewClubId} />}
        {tab === 'debt' && (
          <>
            <div className="two">
              <label className="field">{tr('Способ оплаты')}<select ref={methodRef} value={method} aria-invalid={payErr !== null && !method} aria-describedby={payErr && !method ? 'pay-method-err' : undefined} onChange={e => { setMethod(e.target.value); if (e.target.value) setPayErr(null); }}><option value="">{tr('Выберите способ')}</option><PaymentMethodOptions /></select></label>
              <label className="field">{tr('Дата платежа')}<input type="date" value={payDate} max={today()} onChange={e => e.target.value && setPayDate(e.target.value)} /></label>
            </div>
            {payErr && <p id="pay-method-err" className="error" role="alert">{payErr}</p>}
          </>
        )}
        {(tab === 'next' || tab === 'past') && debtTotal && debtTotal.n > 0 && (
          <ListRow title={tr('Должники')} sub={[tr('Игроков: {n}', { n: debtTotal.n })]} end={<Pill tone="danger" dot>{gel(debtTotal.sum)}</Pill>} onClick={() => { setList(null); setDebts(null); setLimit(PAGE); setHasMore(false); setTab('debt'); }} />
        )}
        {(tab === 'next' || tab === 'past') && <button type="button" className="ks-btn" onClick={() => nav.push('new')}>{tr('Новое занятие')}</button>}
        {tab === 'lists' || tab === 'regular' || tab === 'templates' || tab === 'cancel' || tab === 'wave' || tab === 'weekend' ? null : tab === 'debt' ? (
          !debts ? <Loading /> : byPlayer.size === 0 ? (
            <EmptyState icon="users" title={tr('Долгов нет')} text={tr('Все записанные на прошедшие занятия оплатили.')} />
          ) : (
            [...byPlayer.entries()].sort((a, b) => a[1].name.localeCompare(b[1].name, 'ru')).map(([id, v]) => (
              <details className="ks-group" key={id}>
                <summary><div className="ks-line"><b style={{ overflowWrap: 'anywhere' }}>{v.name}</b><Pill tone="danger" dot>{gel(v.sum)}</Pill></div></summary>
                {[...v.rows].sort((a, b) => a.individual_sessions.starts_at.localeCompare(b.individual_sessions.starts_at)).map(d => (
                  <div className="ks-line" key={d.session_id} style={{ marginTop: 8 }}>
                    <span style={{ flex: 1, minWidth: 0 }}>{title(d.individual_sessions)}{d.individual_sessions.topic ? ` · ${d.individual_sessions.topic}` : ''}<br /><span className="muted">{gel(Number(d.amount))}</span></span>
                    <button type="button" className="ks-btn secondary sm" disabled={paying === d.session_id + d.player_id} aria-label={tr('Принять оплату: {name}, {x}', { name: v.name, x: title(d.individual_sessions) })} onClick={() => void payDebt(d)}>{tr('Оплачено')}</button>
                  </div>
                ))}
              </details>
            ))
          )
        ) : !list ? (
          <Loading />
        ) : list.length === 0 ? (
          <EmptyState icon="users" title={tr('Занятий нет')} text={tab === 'next' ? tr('Создайте занятие кнопкой выше.') : tr('Прошедших занятий пока нет.')} />
        ) : (
          <>
            {groupInOrder(list, s => dayOf(s.starts_at)).map(([day, items]) => (
              <details className="ks-group" key={day}>
                <summary><div className="ks-line"><b>{fmtDate(day)}</b><span className="muted">{tr('{itemsN} зан.', { itemsN: items.length })}</span></div></summary>
                {items.map(s => {
                  const paid = s.individual_bookings.filter(b => b.paid).length;
                  return <ListRow key={s.id} avatar={s.goalkeepers ? tr('В') : tr('И')} title={title(s)} sub={[s.topic ?? tr('без темы'), tr('Записано: {individual_bookingsN}, оплатили: {paid}', { individual_bookingsN: s.individual_bookings.length, paid })]} end={paid > 0 ? <Pill tone="success">{gel(s.individual_bookings.filter(b => b.paid).reduce((a, b) => a + Number(b.amount), 0))}</Pill> : undefined} onClick={() => nav.push('session', { id: s.id })} />;
                })}
              </details>
            ))}
            {hasMore && <button type="button" className="ks-btn secondary" onClick={() => setLimit(n => n + PAGE)}>{tr('Показать еще')}</button>}
          </>
        )}
        {confirmDialog}
      </SectionTabs>
    </main>
  );
}

function SessionForm({ onBack, onDone }: { onBack: () => void; onDone: () => void }) {
  const [date, setDate] = useState(today());
  const [time, setTime] = useState('12:00');
  const [end, setEnd] = useState('');
  const [gk, setGk] = useState(false);
  const [theme, setTheme] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useDirtyGuard(date !== today() || time !== '12:00' || end !== '' || gk || theme.trim() !== '');
  const save = async () => {
    setBusy(true);
    setErr(null);
    const r = await supabase.rpc('ind_create_session', { d: date, t: time, gk, theme, t_end: end || null });
    setBusy(false);
    if (r.error) return setErr(r.error.message.includes('session exists') ? tr('Такое занятие уже есть.') : r.error.message.includes('end before start') ? tr('Окончание должно быть позже начала.') : coachError(r.error.message));
    onDone();
  };
  return (
    <main className="page">
      <BackNav onBack={onBack} managed />
      <h1>{tr('Новое занятие')}</h1>
      <Segmented mode="filter" label={tr('Тип')} value={gk ? 'gk' : 'ind'} onChange={v => setGk(v === 'gk')} items={[{ value: 'ind', label: tr('Индивидуальные') }, { value: 'gk', label: tr('Вратари') }]} />
      <label className="field">{tr('Дата')}<input type="date" value={date} onChange={e => setDate(e.target.value)} /></label>
      <label className="field">{tr('Начало')}<input type="time" value={time} onChange={e => setTime(e.target.value)} /></label>
      <label className="field">{tr('Окончание (необязательно)')}<input type="time" value={end} onChange={e => setEnd(e.target.value)} /></label>
      <label className="field">{tr('Тема (необязательно)')}<input value={theme} maxLength={80} onChange={e => setTheme(e.target.value)} /></label>
      <p className="muted">{tr('Занятие создается пустым: игроков записывайте на каждое занятие отдельно.')}</p>
      {err && <p className="error">{err}</p>}
      <button type="button" className="ks-btn" disabled={busy || !date || !time} onClick={() => void save()}>{tr('Создать')}</button>
    </main>
  );
}

function SessionView({ session, onBack }: { session: Session; onBack: () => void }) {
  const [bookings, setBookings] = useState<Booking[]>(session.individual_bookings);
  const [method, setMethod] = useState('');
  const [payDate, setPayDate] = useState(today());
  const [q, setQ] = useState('');
  const [found, setFound] = useState<{ id: string; full_name: string }[]>([]);
  const [date, setDate] = useState(dayOf(session.starts_at));
  const [time, setTime] = useState(timeOf(session.starts_at));
  const [end, setEnd] = useState(session.ends_at ? timeOf(session.ends_at) : '');
  const [theme, setTheme] = useState(session.topic ?? '');
  const [gk, setGk] = useState(session.goalkeepers); // тип занятия: выбранный в форме
  const [saved, setSaved] = useState({ starts_at: session.starts_at, goalkeepers: session.goalkeepers, topic: session.topic });
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [gone, setGone] = useState(false);
  const [cap, setCap] = useState(session.capacity == null ? '' : String(session.capacity)); // свое число мест; пусто — из настроек клуба
  const [copied, setCopied] = useState(false);
  const { ask, dialog: confirmDialog } = useConfirm();

  const refresh = async () => {
    const r = await supabase.from('individual_bookings').select('player_id, paid, attended, amount, players(full_name)').eq('session_id', session.id);
    if (!r.error) setBookings((r.data ?? []) as unknown as Booking[]);
  };
  useEffect(() => { void refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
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
    setBusy(key);
    setMsg(null);
    const r = await f();
    setBusy(null);
    if (r.error) {
      const m = r.error.message;
      setMsg({ ok: false, text: m.includes('already booked') ? tr('Игрок уже записан.') : m.includes('session full') ? tr('Все места заняты.') : m.includes('booking is paid') ? tr('Сначала отмените оплату.') : m.includes('session has payments') ? tr('На занятии есть оплаты: дату и время менять и удалять нельзя.') : m.includes('session exists') ? tr('Занятие в это время уже есть.') : coachError(m) });
      return false;
    }
    if (ok) setMsg({ ok: true, text: ok });
    await refresh();
    return true;
  };

  const deleteSession = async () => {
    if (!(await ask({ title: tr('Удалить занятие?'), lines: [[tr('Занятие'), title(session)]], note: tr('Занятие вместе с записями будет удалено. Отменить нельзя.'), confirmLabel: tr('Удалить'), danger: true }))) return;
    if (await run('del', () => supabase.rpc('ind_delete_session', { s: session.id }))) setGone(true);
  };
  // Свое число мест занятия (0289, условия docs/acceptance/ind-session-capacity-2026-12-14.md): пусто — лимит из настроек клуба
  const saveCapacity = async () => {
    const v = cap.trim() === '' ? null : Number(cap);
    if (v !== null && (!Number.isInteger(v) || v < 1 || v > 100)) return setMsg({ ok: false, text: tr('Число мест: целое от 1 до 100.') });
    setBusy('cap');
    setMsg(null);
    const r = await supabase.rpc('ind_set_capacity', { s: session.id, cap: v });
    setBusy(null);
    if (r.error) return setMsg({ ok: false, text: r.error.message.includes('bad capacity') ? tr('Число мест: целое от 1 до 100.') : coachError(r.error.message) });
    const over = Number(r.data ?? 0);
    setMsg({ ok: over === 0, text: over > 0 ? tr('Число мест сохранено, но записано на {over} больше. Записи не удалены: решите, кого убрать.', { over }) : tr('Число мест сохранено.') });
  };
  const togglePaid = async (b: Booking) => {
    if (b.paid && !(await ask({ title: tr('Отменить оплату?'), lines: [[tr('Игрок'), b.players?.full_name ?? tr('Игрок')], [tr('Сумма'), gel(Number(b.amount))]], note: tr('Занятие снова станет неоплаченным.'), confirmLabel: tr('Отменить оплату'), danger: true }))) return;
    await run(b.player_id, () => supabase.rpc('ind_set_paid', { s: session.id, p: b.player_id, is_paid: !b.paid, mth: method, d: b.paid ? undefined : payDate }));
  };

  if (gone) return null;
  const anyPaid = bookings.some(b => b.paid);
  const sorted = [...bookings].sort((a, b) => (a.players?.full_name ?? '').localeCompare(b.players?.full_name ?? '', 'ru'));
  return (
    <main className="page">
      <BackNav onBack={onBack} managed />
      <h1>{title(saved)}</h1>
      <p className="muted">{saved.topic ?? tr('Тема не указана')}</p>
      {msg && <p className={msg.ok ? 'muted' : 'error'}>{msg.text}</p>}

      <div className="two"><label className="field">{tr('Способ оплаты')}<select value={method} onChange={e => setMethod(e.target.value)}><option value="">{tr('Выберите способ')}</option><PaymentMethodOptions /></select></label><label className="field">{tr('Дата платежа')}<input type="date" value={payDate} max={today()} onChange={e => e.target.value && setPayDate(e.target.value)} /></label></div>
      <h3 className="ks-section-title">{tr('Записанные')}</h3>
      {sorted.length > 0 && (
        <button type="button" className="ks-btn secondary" style={{ marginBottom: 8 }} onClick={() => {
          const text = sorted.map((b, i) => tr('{x} — {x2}', { x: i + 1, x2: b.players?.full_name ?? tr('Игрок') })).join('\n');
          void navigator.clipboard?.writeText(text).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1800); }, () => setMsg({ ok: false, text: tr('Не удалось скопировать список.') }));
        }}>{copied ? tr('Скопировано') : tr('Скопировать список записавшихся')}</button>
      )}
      {sorted.length === 0 ? <p className="muted">{tr('Пока никого.')}</p> : sorted.map(b => (
        <div className="ks-card" key={b.player_id}>
          <div className="ks-line">
            <b style={{ overflowWrap: 'anywhere' }}>{b.players?.full_name ?? tr('Игрок')}</b>
            <Pill tone={b.paid ? 'success' : 'danger'} dot>{b.paid ? tr('Оплачено') : gel(Number(b.amount))}</Pill>
          </div>
          <div style={{ marginTop: 8 }}>
            <Segmented mode="filter" label={tr('Посещение: {x}', { x: b.players?.full_name ?? '' })} value={b.attended === true ? 'yes' : b.attended === false ? 'no' : 'none'} onChange={v => void run('t' + b.player_id, () => supabase.rpc('ind_set_attended', { s: session.id, p: b.player_id, was: v === 'yes' ? true : v === 'no' ? false : null }))} items={[{ value: 'yes', label: tr('Был(а)') }, { value: 'no', label: tr('Нет') }, { value: 'none', label: '—' }]} />
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 8 }}>
            <button type="button" className="ks-btn secondary" style={{ width: 'auto' }} disabled={busy === b.player_id || (!b.paid && !method)} onClick={() => void togglePaid(b)}>
              {b.paid ? tr('Отменить оплату') : tr('Отметить оплату')}
            </button>
            {!b.paid && (
              <button type="button" className="ks-btn secondary" style={{ width: 'auto' }} disabled={busy === b.player_id} onClick={() => void run(b.player_id, () => supabase.rpc('ind_remove_player', { s: session.id, p: b.player_id }))}>
                {tr('Убрать')}
              </button>
            )}
          </div>
        </div>
      ))}

      <WaitlistList sessionId={session.id} />

      <h3 className="ks-section-title">{tr('Записать игрока')}</h3>
      <SearchInput label={tr('Найти игрока')} placeholder={tr('Фамилия или имя (от 2 букв)')} value={q} onChange={setQ} suggestions={found.map(f => f.full_name)} />
      {found.map(p => (
        <ListRow key={p.id} avatar={p.full_name} title={p.full_name} end={<button type="button" className="ks-btn secondary" style={{ width: 'auto', minHeight: 40 }} disabled={busy === 'a' + p.id} onClick={() => void clashConfirmed(ask, gk ? 'goalkeeper' : 'individual', session.id, p.id, p.full_name).then(go => go ? run('a' + p.id, () => supabase.rpc('ind_add_player', { s: session.id, p: p.id }), tr('Записан.')).then(ok => { if (ok) setQ(''); }) : undefined)}>{tr('Записать')}</button>} />
      ))}

      <h3 className="ks-section-title">{tr('Занятие')}</h3>
      <Segmented mode="filter" label={tr('Тип занятия')} value={gk ? 'gk' : 'ind'} onChange={v => setGk(v === 'gk')} items={[{ value: 'ind', label: tr('Индивидуальное') }, { value: 'gk', label: tr('Вратари') }]} />
      <label className="field">{tr('Дата')}<input type="date" value={date} disabled={anyPaid} onChange={e => setDate(e.target.value)} /></label>
      <label className="field">{tr('Начало')}<input type="time" value={time} disabled={anyPaid} onChange={e => setTime(e.target.value)} /></label>
      <label className="field">{tr('Окончание (необязательно)')}<input type="time" value={end} onChange={e => setEnd(e.target.value)} /></label>
      <label className="field">{tr('Тема')}<input value={theme} maxLength={80} onChange={e => setTheme(e.target.value)} /></label>
      <button type="button" className="ks-btn" disabled={busy === 'edit' || !date || !time} onClick={() => void run('edit', () => supabase.rpc('ind_edit_session', { s: session.id, d: date, t: time, theme, gk, t_end: end || null }), tr('Сохранено.')).then(ok => { if (ok) setSaved({ starts_at: `${date}T${time}:00`, goalkeepers: gk, topic: theme.trim() || null }); })}>{tr('Сохранить')}</button>
      <label className="field">{tr('Мест на этом занятии')}<input type="number" inputMode="numeric" min={1} max={100} step={1} value={cap} onChange={e => setCap(e.target.value)} /></label>
      <p className="muted">{tr('Пусто: лимит из настроек клуба.')}</p>
      <button type="button" className="ks-btn secondary" disabled={busy === 'cap'} onClick={() => void saveCapacity()}>{tr('Сохранить места')}</button>
      <div style={{ height: 8 }} />
      <button type="button" className="ks-btn secondary" disabled={anyPaid || busy === 'del'} onClick={() => void deleteSession()}>{anyPaid ? tr('Удалить нельзя: есть оплаты') : tr('Удалить занятие')}</button>
      {confirmDialog}
    </main>
  );
}
