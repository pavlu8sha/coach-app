import { currencySign } from '../lib/currency';
import { useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { coachError, errMsg } from '../lib/coach';
import { isFormerChild, loadMyChildren } from '../lib/myChildren';
import { DiaryActorScope, diaryRequest, useDiaryAuthorization, type DiaryAuthorization } from '../lib/diaryAuthorization';
import { telegramHaptic } from '../lib/telegram';
import { supabase } from '../lib/supabase';
import { EmptyState, Pill } from '../ui/components';
import { Failure, Loading } from './Message';
import { locale, tr } from '../i18n';

import { useNavState } from '../nav';
import './Booking.css';

type Kind = 'individual' | 'goalkeeper' | 'extra';
// waived: закрыто без оплаты (#723, 0351); до миграции ключа нет
interface Mine { player_id: string; name: string; paid: boolean; amount: number | string; waived?: boolean }
interface Row { kind: Kind; session_id: string; starts_at: string; ends_at?: string | null; title: string; place: string | null; capacity: number | null; amount: number | string | null; booked: string[]; mine: Mine[]; eligible?: string[] | null }
interface Kid { id: string; name: string }
interface Clash { kind: string; label: string; starts_at: string; ends_at: string | null }
interface Wait { kind: Kind; session_id: string; player_id: string; pos: number; total: number; offer: boolean }

const err = (m: string) =>
  m.includes('session full') ? tr('Мест уже нет: место успел занять другой родитель. Вы остаетесь в очереди.')
  : m.includes('seat available') ? tr('Появилось свободное место, обновите список и запишитесь.')
  : m.includes('not in waitlist') ? tr('Ребенка уже нет в очереди.')
  : m.includes('already booked') ? tr('Ребенок уже записан.')
  : m.includes('session in the past') ? tr('Занятие уже прошло.')
  : m.includes('not eligible') ? tr('Эта тренировка не для группы ребенка. Если нужно записаться, напишите администратору.')
  : m.includes('player not active') ? tr('Запись недоступна: ребенок сейчас не в статусе «Активный». Напишите администратору.')
  : m.includes('session already started') ? tr('Занятие уже началось, отменить запись нельзя. Напишите администратору.')
  : m.includes('attendance marked') ? tr('На занятии уже отмечена посещаемость. Отменить запись может администратор, напишите ему.')
  : m.includes('too late') ? tr('Слишком поздно отменять через приложение. Напишите администратору.')
  : m.includes('Could not find the function') ? tr('Запись пока недоступна (миграция 0045).')
  : coachError(m);
const KIND_LABEL: Record<Kind, string> = { individual: tr('Индивидуальная'), goalkeeper: tr('Вратарская'), extra: tr('Дополнительная') };
const clockOf = (iso: string) => iso.slice(11, 16);
const gel = (n: number | string | null) => (n === null ? '' : `${Number(n)} ${currencySign()}`);
const rowKey = (r: Row) => r.kind + ':' + r.session_id;
const actionKey = (r: Row, k: Kid) => rowKey(r) + ':' + k.id;

// booking_board возвращает местное время клуба без часового пояса.
function sessionDate(r: Row) {
  const day = new Date(r.starts_at.slice(0, 10) + 'T12:00:00Z');
  const label = (options: Intl.DateTimeFormatOptions) =>
    day.toLocaleDateString(locale(), { ...options, timeZone: 'UTC' });
  const start = clockOf(r.starts_at);
  const timed = start && (r.kind !== 'extra' || start !== '00:00');
  const time = timed ? start + (r.ends_at ? '–' + clockOf(r.ends_at) : '') : '';
  return { date: label({ day: 'numeric', month: 'short' }), weekday: label({ weekday: 'long' }), time };
}

// Only an explicit acknowledgement can write the existing account flag. The
// shell generation also retires it on an observed club change or preview.
type BannerPhase = 'checking' | 'read-error' | 'ready' | 'saving' | 'error' | 'closed' | 'changed';
type BannerState = { generation: object; phase: BannerPhase; clubId?: string | null };
class BannerClubChanged extends Error {}

async function readBannerClub(pin: DiaryAuthorization): Promise<string | null> {
  const r = await diaryRequest(pin, () => supabase.from('users').select('id, club_id').eq('id', pin.actor)).maybeSingle();
  if (r.error || r.data?.id !== pin.actor ||
      (r.data.club_id !== null && (typeof r.data.club_id !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(r.data.club_id)))) throw new Error('Banner scope unavailable');
  return r.data.club_id;
}
async function checkBannerClub(pin: DiaryAuthorization, expected: string | null) {
  if (await readBannerClub(pin) !== expected) throw new BannerClubChanged();
}
async function readBannerPending(pin: DiaryAuthorization): Promise<boolean> {
  const r = await diaryRequest(pin, () => supabase.rpc('booking_info_pending'));
  if (r.error || typeof r.data !== 'boolean') throw new Error('Pending state unavailable');
  return r.data;
}

function BookingInfo({ pending }: { pending: boolean }) {
  const scope = useContext(DiaryActorScope);
  const actorId = scope?.actor.expected() ?? '';
  const generation = useMemo(() => ({}), [scope, actorId]);
  const auth = useDiaryAuthorization(actorId, generation, () => true);
  const ticket = useRef<object | null>(null);
  const [state, setState] = useState<BannerState | null>(null);
  useLayoutEffect(() => () => { ticket.current = null; }, [generation]);
  const active = state?.generation === generation ? state : null;
  const phase = active?.phase;
  const allowed = Boolean(scope?.enabled && actorId && scope.actor.isCurrent(scope.epoch) && !scope.actor.signal().aborted);

  // Only a positive legacy pending read needs these additional scope checks.
  // The normal board is already rendered and never waits for this panel.
  const inspect = async () => {
    if (ticket.current || !auth.current()) return;
    const operation = {};
    ticket.current = operation;
    setState({ generation, phase: 'checking' });
    const current = () => ticket.current === operation && auth.current();
    try {
      const pin = await auth.start();
      if (!current() || !pin.current()) return;
      const clubId = await readBannerClub(pin);
      if (!current() || !pin.current()) return;
      const waiting = await readBannerPending(pin);
      if (!current() || !pin.current()) return;
      await checkBannerClub(pin, clubId);
      if (current() && pin.current()) setState({ generation, phase: waiting ? 'ready' : 'closed', clubId });
    } catch (e) {
      if (current()) setState({ generation, phase: e instanceof BannerClubChanged ? 'changed' : 'read-error' });
    } finally {
      if (ticket.current === operation) ticket.current = null;
    }
  };

  useEffect(() => {
    if (allowed && pending && !phase) void inspect();
    // The inspection is scoped to this shell generation. A later board reload
    // must not replace a successful acknowledgement with its earlier read.
  }, [allowed, pending, phase, generation, inspect]);

  if (!allowed || !pending || !phase || phase === 'checking' || phase === 'closed') return null;
  if (phase === 'changed') return <p className="error" role="alert">{tr('Не удалось подтвердить вход. Закройте приложение и откройте его заново.')}</p>;
  if (phase === 'read-error') return <section className="ks-card">
    <p className="error" role="alert">{tr('Не удалось загрузить данные')}</p>
    <button type="button" className="ks-btn secondary" onClick={() => void inspect()}>{tr('Повторить')}</button>
  </section>;

  const acknowledge = async () => {
    const clubId = active?.clubId;
    if (clubId === undefined || ticket.current || !auth.current()) return;
    const operation = {};
    ticket.current = operation;
    setState({ generation, phase: 'saving', clubId });
    const current = () => ticket.current === operation && auth.current();
    try {
      const pin = await auth.start();
      if (!current() || !pin.current()) return;
      await checkBannerClub(pin, clubId);
      if (!current() || !pin.current()) return;
      // A lost successful response may already have saved the flag.
      const waiting = await readBannerPending(pin);
      if (!current() || !pin.current()) return;
      await checkBannerClub(pin, clubId);
      if (!current() || !pin.current()) return;
      if (waiting) {
        // The existing RPC is account-scoped, not an atomic
        // compare-and-set for a club; do not claim that guarantee.
        const r = await diaryRequest(pin, () => supabase.rpc('booking_info_seen'));
        if (!current() || !pin.current()) return;
        if (r.error) throw r.error;
        await checkBannerClub(pin, clubId);
      }
      // false can also mean no longer an eligible parent, not a saved stamp.
      if (current() && pin.current()) setState({ generation, phase: 'closed', clubId });
    } catch (e) {
      if (current()) setState({ generation, phase: e instanceof BannerClubChanged ? 'changed' : 'error', clubId });
    } finally {
      if (ticket.current === operation) ticket.current = null;
    }
  };

  return <section className="ks-card" role="note">
    <b>{tr('Запись на тренировки теперь здесь')}</b>
    <p style={{ margin: '6px 0' }}>{tr('Индивидуальные, вратарские и дополнительные тренировки: записывайте ребенка на свободные места. Уведомления о новых тренировках включаются и выключаются в профиле.')}</p>
    {phase === 'error' && <p className="error" role="alert">{tr('Не удалось сохранить изменения. Повторите попытку.')}</p>}
    <button type="button" className="ks-btn secondary" disabled={phase === 'saving'} onClick={() => void acknowledge()}>
      {phase === 'saving' ? tr('Загрузка…') : phase === 'error' ? tr('Повторить') : tr('Понятно')}
    </button>
  </section>;
}

// Запись детей на индивидуальные, вратарские и дополнительные тренировки (миграция 0045). Оплату вносит администратор.
export default function Booking() {
  const [child, setChild] = useNavState('booking.child', '', { entry: 0 });
  const [selected, setSelected] = useState('');
  const [boardRows, setRows] = useState<Row[] | null>(null);
  // null = состояние неизвестно (идет загрузка или она не удалась); [] = успешно пусто (#765, #766)
  const [kids, setKids] = useState<Kid[] | null>(null);
  const [kidsError, setKidsError] = useState<string | null>(null);
  const [formerOnly, setFormerOnly] = useState(false); // дети привязаны, но все бывшие: записывать некого, но «не привязан» неверно (#1295)
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [waits, setWaits] = useState<Wait[] | null>(null);
  const [waitsError, setWaitsError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [info, setInfo] = useState(false); // однократное информационное сообщение (миграция 0151)
  const bannerScope = useContext(DiaryActorScope);
  // Только предупреждение о пересечении или неудачная проверка: запись родитель подтверждает сам
  const [clash, setClash] = useState<{ key: string; list: Clash[] | null } | null>(null); // list === null: проверка не удалась
  const seq = useRef(0); // номер последней загрузки: ответы более ранних не применяются
  const user = useRef<string | null | undefined>(undefined); // пользователь, для которого загружен экран
  const lock = useRef<object | null>(null); // отдельный токен операции: старый ответ не снимает блокировку новой сессии

  const select = (key: string) => {
    setSelected(key);
    setMsg(null);
    setClash(null);
  };

  const load = useCallback(async () => {
    const mine = ++seq.current;
    const live = () => mine === seq.current;
    setLoading(true);
    try {
      let me: string | undefined;
      try { me = (await supabase.auth.getUser()).data.user?.id; } catch { me = undefined; }
      if (!live()) return;
      user.current = me ?? null;
      if (!me) return setError(errMsg({ message: 'not authenticated' })); // как сервер: без пользователя booking_board отвечает forbidden
      // После подтверждения пользователя четыре независимых чтения не ждут друг друга.
      // Доска, дети и очередь применяются разом; необязательная подсказка отдельно.
      const kidsRequest = (async () => {
        let kidsNext: Kid[] | null = null;
        let kidsErr: string | null = null;
        let formerNext = false;
        try {
          const g = await loadMyChildren();
          if (g.error) kidsErr = errMsg(g.error);
          else {
            const all = g.kids ?? [];
            kidsNext = all.filter(x => !isFormerChild(x)).map(x => ({ id: x.player_id, name: x.full_name })); // бывшего не записывают (#707)
            formerNext = all.length > 0 && kidsNext.length === 0;
          }
        } catch (e) { kidsErr = errMsg(e); }
        return { kidsNext, kidsErr, formerNext };
      })();
      const infoRequest = (async () => {
        const current = () => live() && (!bannerScope || (bannerScope.enabled &&
          bannerScope.actor.isCurrent(bannerScope.epoch) && bannerScope.actor.expected() === me &&
          !bannerScope.actor.signal().aborted));
        if (!current()) return null;
        try {
          const ip = await supabase.rpc('booking_info_pending');
          return current() && !ip.error && typeof ip.data === 'boolean' ? ip.data : null;
        } catch { return null; }
      })();
      // Optional information is never a prerequisite for booking controls.
      void infoRequest.then(infoNext => {
        if (live() && infoNext !== null && (!bannerScope ||
            (bannerScope.enabled && bannerScope.actor.isCurrent(bannerScope.epoch) &&
             bannerScope.actor.expected() === me && !bannerScope.actor.signal().aborted))) setInfo(infoNext);
      });
      const waitsRequest = (async () => {
        let waitsNext: Wait[] | null = null;
        let waitsErr: string | null = null;
        try {
          const w = await supabase.rpc('waitlist_board');
          if (w.error) waitsErr = errMsg(w.error);
          else waitsNext = (w.data ?? []) as Wait[];
        } catch (e) { waitsErr = errMsg(e); }
        return { waitsNext, waitsErr };
      })();
      let board: Row[];
      try {
        const r = await supabase.rpc('booking_board');
        if (!live()) return;
        if (r.error) return setError(err(r.error.message));
        board = (r.data ?? []) as Row[];
      } catch (e) {
        if (live()) setError(errMsg(e));
        return;
      }
      const [{ kidsNext, kidsErr, formerNext }, { waitsNext, waitsErr }] = await Promise.all([kidsRequest, waitsRequest]);
      if (!live()) return;
      // все применяется разом: экран не показывает промежуточное «очереди нет»
      setKids(kidsNext); setKidsError(kidsErr); setFormerOnly(formerNext);
      setWaits(waitsNext); setWaitsError(waitsErr);
      setRows(board);
      if (kidsNext) {
        const ids = kidsNext.map(k => k.id);
        setChild(id => ids.includes(id) ? id : '');
      }
      setSelected(key => board.some(row => rowKey(row) === key) ? key : '');
    } finally {
      if (live()) setLoading(false);
    }
  }, [bannerScope, setChild]);
  useEffect(() => {
    setInfo(false);
    void load();
    // смена пользователя: прежнее состояние сбрасывается, ответы прежних загрузок отбрасываются; обновление токена того же пользователя не перезагружает
    const sub = supabase.auth.onAuthStateChange?.((_ev: string, session: { user?: { id?: string } } | null) => {
      const id = session?.user?.id ?? null;
      if (user.current === undefined || id === user.current) return;
      user.current = id;
      lock.current = null;
      setChild(''); setSelected(''); setBusy(null); setInfo(false);
      setRows(null); setKids(null); setKidsError(null); setWaits(null); setWaitsError(null); setClash(null); setMsg(null); setError(null);
      void load();
    });
    return () => { seq.current++; sub?.data?.subscription?.unsubscribe(); };
  }, [load, setChild]);

  // Перед записью проверяем пересечения ребенка с другими занятиями: только предупреждение, запись не блокируется.
  // Если проверка не удалась, запись сама не начинается: родитель выбирает, повторить, продолжить без проверки или отказаться.
  const trySignup = async (r: Row, kid: Kid) => {
    if (lock.current || loading) return;
    const token = {};
    lock.current = token;
    select(rowKey(r));
    const current = seq.current;
    const key = actionKey(r, kid);
    setBusy(key);
    try {
      let list: Clash[] | null;
      try {
        const c = await supabase.rpc('booking_conflicts', { k: r.kind, s: r.session_id, p: kid.id });
        list = c.error ? null : ((c.data ?? []) as Clash[]);
      } catch { list = null; }
      if (current !== seq.current) return;
      if (list === null) { setBusy(null); return setClash({ key, list: null }); }
      if (list.length === 0) return await run('booking_signup', r, kid);
      setBusy(null);
      setClash({ key, list });
    } finally { if (lock.current === token) lock.current = null; }
  };

  const act = async (fn: 'booking_signup' | 'booking_cancel' | 'waitlist_join' | 'waitlist_leave' | 'waitlist_claim', r: Row, kid: Kid) => {
    if (lock.current || loading) return;
    const token = {};
    lock.current = token;
    setSelected(rowKey(r));
    try { await run(fn, r, kid); } finally { if (lock.current === token) lock.current = null; }
  };

  const run = async (fn: 'booking_signup' | 'booking_cancel' | 'waitlist_join' | 'waitlist_leave' | 'waitlist_claim', r: Row, kid: Kid) => {
    setBusy(actionKey(r, kid));
    setMsg(null);
    const current = seq.current;
    const booking = (fn === 'booking_signup' || fn === 'waitlist_claim') && r.kind !== 'extra';
    const feedback = (kind: 'success' | 'error') => {
      if (booking && seq.current === current) telegramHaptic(kind);
    };
    let res: { error: { message: string } | null };
    try { res = await supabase.rpc(fn, { k: r.kind, s: r.session_id, p: kid.id }); }
    catch (e) { if (current !== seq.current) return; feedback('error'); setBusy(null); return setMsg(errMsg(e)); }
    if (current !== seq.current) return;
    setBusy(null);
    if (res.error) {
      feedback('error');
      const m = res.error.message;
      setMsg(m.includes('session full') && fn === 'booking_signup'
        ? tr('Мест уже нет: последнее место заняли. Запись не состоялась.')
        : err(m));
      if (/session full|seat available|already booked|not in waitlist/.test(m)) {
        setClash(null);
        await load();
      }
      return;
    }
    feedback('success');
    setClash(null);
    await load();
  };

  if (error) return <Failure title={tr('Не удалось загрузить занятия')} text={error} onRetry={() => { setError(null); setRows(null); void load(); }} />;
  if (!boardRows) return <Loading />;
  if (!kidsError && !waitsError && boardRows.length === 0) return (
    <>
      {msg && <p className="error" role="alert">{msg}</p>}
      <EmptyState icon="box" title={tr('Занятий для записи пока нет')} text={tr('Когда клуб объявит индивидуальные, вратарские или дополнительные тренировки, они появятся здесь.')} />
    </>
  );
  const visibleKids = (kids ?? []).filter(k => !child || k.id === child);
  const rows = boardRows.filter(r => !kids || !child || !r.eligible || r.eligible.includes(child)
    || r.mine.some(m => m.player_id === child)
    || waits?.some(w => w.kind === r.kind && w.session_id === r.session_id && w.player_id === child));
  const picked = rows.find(r => rowKey(r) === selected) ?? rows[0];
  return (
    <>
      <BookingInfo pending={info} />
      <p className="muted">{tr('Запишите ребенка на свободное место. Оплату вносит администратор клуба, статус виден здесь.')}</p>
      {kids && kids.length > 1 && (
        <div className="booking-kids" role="group" aria-label={tr('Выбор ребенка')}>
          {[{ id: '', name: tr('Все дети') }, ...kids].map(k =>
            <button key={k.id} type="button" disabled={busy !== null || loading} aria-pressed={child === k.id}
              onClick={() => { if (child !== k.id) { setChild(k.id); select(''); } }}>{k.name}</button>
          )}
        </div>
      )}
      {msg && !rows.some(r => rowKey(r) === selected) && <p className="error" role="alert">{msg}</p>}
      {child && kids && !rows.length && <p className="muted">{tr('Для этого ребенка пока нет доступных занятий.')}</p>}
      {picked && (
        <>
          <div className="ks-card booking-quote" aria-live="polite">
            <strong>{picked.amount === null ? tr('Цена не указана') : gel(picked.amount)}</strong>
            <span>{picked.title || KIND_LABEL[picked.kind]}</span>
          </div>
          <h2 className="booking-heading">{tr('Выберите занятие')}</h2>
        </>
      )}
      <div className="booking-list">
      {kidsError && (
        <section className="ks-card" role="alert">
          <b>{tr('Не удалось загрузить список детей')}</b>
          <p style={{ margin: '6px 0' }}>{tr('{kidsError} Пока список не загружен, записывать детей нельзя.', { kidsError })}</p>
          <button type="button" className="ks-btn secondary" disabled={loading || busy !== null} onClick={() => void load()}>{loading ? tr('Загружаю…') : tr('Повторить')}</button>
        </section>
      )}
      {waitsError && (
        <section className="ks-card" role="alert">
          <b>{tr('Не удалось загрузить очередь ожидания')}</b>
          <p style={{ margin: '6px 0' }}>{tr('{waitsError} Пока неизвестно, стоит ли ребенок в очереди, записаться или встать в очередь нельзя.', { waitsError })}</p>
          <button type="button" className="ks-btn secondary" disabled={loading || busy !== null} onClick={() => void load()}>{loading ? tr('Загружаю…') : tr('Повторить')}</button>
        </section>
      )}
      {kids && kids.length === 0 && <p className="muted">{formerOnly
        ? tr('Нет активных детей для записи: бывших игроков записать нельзя, их история сохраняется в «Мои дети».')
        : tr('К профилю не привязан ни один ребенок, записывать некого.')}</p>}
      {rows.map(r => {
        const key = rowKey(r);
        const active = picked === r;
        const stamp = sessionDate(r);
        const left = r.capacity === null ? null : Math.max(0, r.capacity - r.booked.length);
        return (
          <section className="booking-slot" data-selected={active} key={key}>
            <button className="booking-pick" type="button" aria-pressed={active}
              disabled={busy !== null || loading} onClick={() => { if (!active) select(key); }}>
              <span className="booking-check" aria-hidden="true" />
              <span className="booking-main">
                <strong>{stamp.weekday} · {stamp.date}</strong>
                <b>{stamp.time ? KIND_LABEL[r.kind] + ': ' + stamp.time : KIND_LABEL[r.kind]}</b>
                {r.place && <span>{r.place}</span>}
                {!active && <span>{r.title}{r.amount !== null && ' · ' + gel(r.amount)}</span>}
              </span>
              {left !== null && <Pill tone={left > 0 ? 'success' : 'neutral'}>{left > 0 ? tr('Мест: {left}', { left }) : tr('Мест нет')}</Pill>}
            </button>
            {active && <div className="booking-actions">
            {msg && selected === key && <p className="error" role="alert">{msg}</p>}
            {r.booked.length ? (
              <div style={{ margin: '8px 0' }}>
                <div>{tr('Записаны:')}</div>
                <ol style={{ margin: '4px 0 0', paddingLeft: 22 }}>{r.booked.map((n, i) => <li key={i}>{n}</li>)}</ol>
              </div>
            ) : (
              <p style={{ margin: '8px 0' }}>{tr('Записаны: пока никого')}</p>
            )}
            {visibleKids.map(k => {
              const mine = r.mine.find(m => m.player_id === k.id);
              const eligible = !r.eligible || r.eligible.includes(k.id);
              return mine ? (
                <div key={k.id} style={{ marginTop: 8 }}>
                  <div className="ks-line"><span>{k.name}</span>{mine.waived ? <Pill tone="success">{tr('Без оплаты')}</Pill> : mine.paid ? <Pill tone="success">{tr('Оплачено')}</Pill> : <Pill tone="warning">{tr('Не оплачено {x}', { x: gel(mine.amount) })}</Pill>}</div>
                  <button type="button" className="ks-btn secondary" style={{ marginTop: 6 }} disabled={busy !== null || loading} onClick={() => void act('booking_cancel', r, k)}>{tr('Отменить запись: {name}', { name: k.name })}</button>
                  {mine.paid && !mine.waived && <p className="ks-muted" style={{ fontSize: 13, margin: '4px 0 0' }}>{tr('Оплата сохранится: администратор решит, оставить ее клубу, перенести на другое занятие или вернуть.')}</p>}
                </div>
              ) : (() => {
                if (waits === null) return null; // очередь неизвестна: не предполагаем, что ребенка в ней нет
                const w = waits.find(x => x.kind === r.kind && x.session_id === r.session_id && x.player_id === k.id);
                if (w) {
                  return (
                    <div key={k.id} style={{ marginTop: 8 }}>
                      <div className="ks-line"><span>{k.name}</span><Pill tone={w.offer && eligible ? 'success' : 'neutral'}>{w.offer && eligible ? tr('Есть место') : tr('В очереди: {pos} из {total}', { pos: w.pos, total: w.total })}</Pill></div>
                      {w.offer && eligible && <button type="button" className="ks-btn" style={{ marginTop: 6 }} disabled={busy !== null || loading} onClick={() => void act('waitlist_claim', r, k)}>{tr('Занять место: {name}', { name: k.name })}</button>}
                      <button type="button" className="ks-btn secondary" style={{ marginTop: 6 }} disabled={busy !== null || loading} onClick={() => void act('waitlist_leave', r, k)}>{tr('Выйти из очереди: {name}', { name: k.name })}</button>
                      {!eligible && <p className="ks-muted" style={{ fontSize: 13, margin: '4px 0 0' }}>{tr('Эта тренировка не для группы ребенка. Если нужно записаться, напишите администратору.')}</p>}
                      {eligible && !w.offer && <p className="ks-muted" style={{ fontSize: 13, margin: '4px 0 0' }}>{tr('Когда место освободится, уведомление получат все из очереди. Место достанется тому, кто подтвердит первым, до начала занятия.')}</p>}
                    </div>
                  );
                }
                if (!eligible) return null;
                return left === 0
                  ? <button key={k.id} type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={busy !== null || loading} onClick={() => void act('waitlist_join', r, k)}>{tr('Встать в очередь: {name}', { name: k.name })}</button>
                  : clash?.key === actionKey(r, k) ? (
                    <div key={k.id} style={{ marginTop: 8 }} role="alert">
                      {clash.list === null ? (
                        <>
                          <p className="error" style={{ margin: '0 0 6px' }}>{tr('Не удалось проверить, есть ли у {name} другие занятия в это время.', { name: k.name })}</p>
                          <button type="button" className="ks-btn secondary" disabled={busy !== null || loading} onClick={() => void trySignup(r, k)}>{tr('Повторить проверку: {name}', { name: k.name })}</button>
                          <button type="button" className="ks-btn" style={{ marginTop: 6 }} disabled={busy !== null || loading} onClick={() => void act('booking_signup', r, k)}>{tr('Продолжить без проверки: {name}', { name: k.name })}</button>
                        </>
                      ) : (
                        <>
                          <p className="error" style={{ margin: '0 0 6px' }}>{tr('В это время у {name} уже есть: {list}.', { name: k.name, list: clash.list.map(c => `${c.label} (${clockOf(c.starts_at)}${c.ends_at ? `–${clockOf(c.ends_at)}` : ''})`).join(', ') })}</p>
                          <button type="button" className="ks-btn" disabled={busy !== null || loading} onClick={() => void act('booking_signup', r, k)}>{tr('Все равно записать: {name}', { name: k.name })}</button>
                        </>
                      )}
                      <button type="button" className="ks-btn secondary" style={{ marginTop: 6 }} disabled={busy !== null || loading} onClick={() => setClash(null)}>{tr('Не записывать')}</button>
                    </div>
                  )
                  : <button key={k.id} type="button" className="ks-btn" style={{ marginTop: 8 }} disabled={busy !== null || loading} onClick={() => void trySignup(r, k)}>{tr('Записать: {name}', { name: k.name })}</button>;
              })();
            })}
            </div>}
          </section>
        );
      })}
      </div>
    </>
  );
}
