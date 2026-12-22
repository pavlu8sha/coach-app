import { useCallback, useEffect, useRef, useState } from 'react';
import { coachError, errMsg } from '../lib/coach';
import { isFormerChild, loadMyChildren } from '../lib/myChildren';
import { telegramHaptic } from '../lib/telegram';
import { supabase } from '../lib/supabase';
import { EmptyState, Pill } from '../ui/components';
import { Failure, Loading } from './Message';
import { locale, tr } from '../i18n';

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
const gel = (n: number | string | null) => (n === null ? '' : `${Number(n)} ₾`);
const when = (iso: string, kind: Kind, endIso?: string | null) => {
  const d = new Date(iso);
  const day = d.toLocaleDateString(locale(), { weekday: 'short', day: '2-digit', month: '2-digit' });
  // у дополнительной тренировки время бывает не указано: тогда приходит полночь дня
  const timed = kind !== 'extra' || d.getHours() !== 0 || d.getMinutes() !== 0;
  const hm = (x: Date) => x.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
  if (!timed) return day;
  return endIso ? `${day}, ${hm(d)}–${hm(new Date(endIso))}` : `${day}, ${hm(d)}`;
};

// Запись детей на индивидуальные, вратарские и дополнительные тренировки (миграция 0045). Оплату вносит администратор.
export default function Booking() {
  const [rows, setRows] = useState<Row[] | null>(null);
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
  // Только предупреждение о пересечении или неудачная проверка: запись родитель подтверждает сам
  const [clash, setClash] = useState<{ key: string; list: Clash[] | null } | null>(null); // list === null: проверка не удалась
  const seq = useRef(0); // номер последней загрузки: ответы более ранних не применяются
  const user = useRef<string | null | undefined>(undefined); // пользователь, для которого загружен экран
  const lock = useRef(false); // запись/проверка идет: повторное нажатие не запускает вторую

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
      let kidsNext: Kid[] | null = null;
      let kidsErr: string | null = null;
      let formerNext = false;
      {
        try {
          const g = await loadMyChildren();
          if (g.error) kidsErr = errMsg(g.error);
          else {
            const all = g.kids ?? [];
            kidsNext = all.filter(x => !isFormerChild(x)).map(x => ({ id: x.player_id, name: x.full_name })); // бывшего не записывают (#707)
            formerNext = all.length > 0 && kidsNext.length === 0;
          }
        } catch (e) { kidsErr = errMsg(e); }
      }
      if (!live()) return;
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
      let infoNext = false;
      try { const ip = await supabase.rpc('booking_info_pending'); infoNext = !ip.error && ip.data === true; } catch { infoNext = false; }
      if (!live()) return;
      let waitsNext: Wait[] | null = null;
      let waitsErr: string | null = null;
      try {
        const w = await supabase.rpc('waitlist_board');
        if (w.error) waitsErr = errMsg(w.error);
        else waitsNext = (w.data ?? []) as Wait[];
      } catch (e) { waitsErr = errMsg(e); }
      if (!live()) return;
      // все применяется разом: экран не показывает промежуточное «очереди нет»
      setKids(kidsNext); setKidsError(kidsErr); setFormerOnly(formerNext);
      setWaits(waitsNext); setWaitsError(waitsErr);
      setInfo(infoNext);
      setRows(board);
    } finally {
      if (live()) setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load();
    // смена пользователя: прежнее состояние сбрасывается, ответы прежних загрузок отбрасываются; обновление токена того же пользователя не перезагружает
    const sub = supabase.auth.onAuthStateChange?.((_ev: string, session: { user?: { id?: string } } | null) => {
      const id = session?.user?.id ?? null;
      if (user.current === undefined || id === user.current) return;
      user.current = id;
      setRows(null); setKids(null); setKidsError(null); setWaits(null); setWaitsError(null); setClash(null); setMsg(null); setError(null);
      void load();
    });
    return () => { seq.current++; sub?.data?.subscription?.unsubscribe(); };
  }, [load]);

  // Перед записью проверяем пересечения ребенка с другими занятиями: только предупреждение, запись не блокируется.
  // Если проверка не удалась, запись сама не начинается: родитель выбирает, повторить, продолжить без проверки или отказаться.
  const trySignup = async (r: Row, kid: Kid) => {
    if (lock.current) return;
    lock.current = true;
    const key = r.session_id + kid.id;
    setMsg(null);
    setBusy(key);
    try {
      let list: Clash[] | null;
      try {
        const c = await supabase.rpc('booking_conflicts', { k: r.kind, s: r.session_id, p: kid.id });
        list = c.error ? null : ((c.data ?? []) as Clash[]);
      } catch { list = null; }
      if (list === null) { setBusy(null); return setClash({ key, list: null }); }
      if (list.length === 0) return await run('booking_signup', r, kid);
      setBusy(null);
      setClash({ key, list });
    } finally { lock.current = false; }
  };

  const act = async (fn: 'booking_signup' | 'booking_cancel' | 'waitlist_join' | 'waitlist_leave' | 'waitlist_claim', r: Row, kid: Kid) => {
    if (lock.current) return;
    lock.current = true;
    try { await run(fn, r, kid); } finally { lock.current = false; }
  };

  const run = async (fn: 'booking_signup' | 'booking_cancel' | 'waitlist_join' | 'waitlist_leave' | 'waitlist_claim', r: Row, kid: Kid) => {
    setBusy(r.session_id + kid.id);
    setMsg(null);
    const current = seq.current;
    const booking = (fn === 'booking_signup' || fn === 'waitlist_claim') && r.kind !== 'extra';
    const feedback = (kind: 'success' | 'error') => {
      if (booking && seq.current === current) telegramHaptic(kind);
    };
    let res: { error: { message: string } | null };
    try { res = await supabase.rpc(fn, { k: r.kind, s: r.session_id, p: kid.id }); }
    catch (e) { feedback('error'); setBusy(null); return setMsg(errMsg(e)); }
    setBusy(null);
    if (res.error) { feedback('error'); return setMsg(err(res.error.message)); }
    feedback('success');
    setClash(null);
    await load();
  };

  if (error) return <Failure title={tr('Не удалось загрузить занятия')} text={error} onRetry={() => { setError(null); setRows(null); void load(); }} />;
  if (!rows) return <Loading />;
  if (rows.length === 0) return <EmptyState icon="box" title={tr('Занятий для записи пока нет')} text={tr('Когда клуб объявит индивидуальные, вратарские или дополнительные тренировки, они появятся здесь.')} />;
  return (
    <>
      {info && (
        <section className="ks-card" role="note">
          <b>{tr('Запись на тренировки теперь здесь')}</b>
          <p style={{ margin: '6px 0' }}>{tr('Индивидуальные, вратарские и дополнительные тренировки: записывайте ребенка на свободные места. Уведомления о новых тренировках включаются и выключаются в профиле.')}</p>
          <button type="button" className="ks-btn secondary" onClick={() => { setInfo(false); void supabase.rpc('booking_info_seen').then(() => undefined); }}>{tr('Понятно')}</button>
        </section>
      )}
      <p className="muted">{tr('Запишите ребенка на свободное место. Оплату вносит администратор клуба, статус виден здесь.')}</p>
      {msg && <p className="error" role="alert">{msg}</p>}
      {kidsError && (
        <section className="ks-card" role="alert">
          <b>{tr('Не удалось загрузить список детей')}</b>
          <p style={{ margin: '6px 0' }}>{tr('{kidsError} Пока список не загружен, записывать детей нельзя.', { kidsError })}</p>
          <button type="button" className="ks-btn secondary" disabled={loading} onClick={() => void load()}>{loading ? tr('Загружаю…') : tr('Повторить')}</button>
        </section>
      )}
      {waitsError && (
        <section className="ks-card" role="alert">
          <b>{tr('Не удалось загрузить очередь ожидания')}</b>
          <p style={{ margin: '6px 0' }}>{tr('{waitsError} Пока неизвестно, стоит ли ребенок в очереди, записаться или встать в очередь нельзя.', { waitsError })}</p>
          <button type="button" className="ks-btn secondary" disabled={loading} onClick={() => void load()}>{loading ? tr('Загружаю…') : tr('Повторить')}</button>
        </section>
      )}
      {kids && kids.length === 0 && <p className="muted">{formerOnly
        ? tr('Нет активных детей для записи: бывших игроков записать нельзя, их история сохраняется в «Мои дети».')
        : tr('К профилю не привязан ни один ребенок, записывать некого.')}</p>}
      {rows.map(r => {
        const left = r.capacity === null ? null : Math.max(0, r.capacity - r.booked.length);
        return (
          <section className="ks-card" key={r.kind + r.session_id}>
            <b>{KIND_LABEL[r.kind]}: {when(r.starts_at, r.kind, r.ends_at)}</b>
            {left !== null && <div style={{ margin: '6px 0 0' }}><Pill tone={left > 0 ? 'success' : 'neutral'}>{left > 0 ? tr('Мест: {left}', { left }) : tr('Мест нет')}</Pill></div>}
            <div className="ks-muted" style={{ fontSize: 13 }}>{[r.title, r.place, r.amount !== null && Number(r.amount) > 0 ? gel(r.amount) : null].filter(Boolean).join(' · ')}</div>
            {r.booked.length ? (
              <div style={{ margin: '8px 0' }}>
                <div>{tr('Записаны:')}</div>
                <ol style={{ margin: '4px 0 0', paddingLeft: 22 }}>{r.booked.map((n, i) => <li key={i}>{n}</li>)}</ol>
              </div>
            ) : (
              <p style={{ margin: '8px 0' }}>{tr('Записаны: пока никого')}</p>
            )}
            {(kids ?? []).map(k => {
              const mine = r.mine.find(m => m.player_id === k.id);
              return mine ? (
                <div key={k.id} style={{ marginTop: 8 }}>
                  <div className="ks-line"><span>{k.name}</span>{mine.waived ? <Pill tone="success">{tr('Без оплаты')}</Pill> : mine.paid ? <Pill tone="success">{tr('Оплачено')}</Pill> : <Pill tone="warning">{tr('Не оплачено {x}', { x: gel(mine.amount) })}</Pill>}</div>
                  <button type="button" className="ks-btn secondary" style={{ marginTop: 6 }} disabled={busy !== null} onClick={() => void act('booking_cancel', r, k)}>{tr('Отменить запись: {name}', { name: k.name })}</button>
                  {mine.paid && !mine.waived && <p className="ks-muted" style={{ fontSize: 13, margin: '4px 0 0' }}>{tr('Оплата сохранится: администратор решит, оставить ее клубу, перенести на другое занятие или вернуть.')}</p>}
                </div>
              ) : r.eligible && !r.eligible.includes(k.id) ? null : (() => {
                if (waits === null) return null; // очередь неизвестна: не предполагаем, что ребенка в ней нет
                const w = waits.find(x => x.session_id === r.session_id && x.player_id === k.id);
                if (w) {
                  return (
                    <div key={k.id} style={{ marginTop: 8 }}>
                      <div className="ks-line"><span>{k.name}</span><Pill tone={w.offer ? 'success' : 'neutral'}>{w.offer ? tr('Есть место') : tr('В очереди: {pos} из {total}', { pos: w.pos, total: w.total })}</Pill></div>
                      {w.offer && <button type="button" className="ks-btn" style={{ marginTop: 6 }} disabled={busy !== null} onClick={() => void act('waitlist_claim', r, k)}>{tr('Занять место: {name}', { name: k.name })}</button>}
                      <button type="button" className="ks-btn secondary" style={{ marginTop: 6 }} disabled={busy !== null} onClick={() => void act('waitlist_leave', r, k)}>{tr('Выйти из очереди: {name}', { name: k.name })}</button>
                      {!w.offer && <p className="ks-muted" style={{ fontSize: 13, margin: '4px 0 0' }}>{tr('Когда место освободится, уведомление получат все из очереди. Место достанется тому, кто подтвердит первым, до начала занятия.')}</p>}
                    </div>
                  );
                }
                return left === 0
                  ? <button key={k.id} type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={busy !== null} onClick={() => void act('waitlist_join', r, k)}>{tr('Встать в очередь: {name}', { name: k.name })}</button>
                  : clash?.key === r.session_id + k.id ? (
                    <div key={k.id} style={{ marginTop: 8 }} role="alert">
                      {clash.list === null ? (
                        <>
                          <p className="error" style={{ margin: '0 0 6px' }}>{tr('Не удалось проверить, есть ли у {name} другие занятия в это время.', { name: k.name })}</p>
                          <button type="button" className="ks-btn secondary" disabled={busy !== null} onClick={() => void trySignup(r, k)}>{tr('Повторить проверку: {name}', { name: k.name })}</button>
                          <button type="button" className="ks-btn" style={{ marginTop: 6 }} disabled={busy !== null} onClick={() => void act('booking_signup', r, k)}>{tr('Продолжить без проверки: {name}', { name: k.name })}</button>
                        </>
                      ) : (
                        <>
                          <p className="error" style={{ margin: '0 0 6px' }}>{tr('В это время у {name} уже есть: {list}.', { name: k.name, list: clash.list.map(c => `${c.label} (${clockOf(c.starts_at)}${c.ends_at ? `–${clockOf(c.ends_at)}` : ''})`).join(', ') })}</p>
                          <button type="button" className="ks-btn" disabled={busy !== null} onClick={() => void act('booking_signup', r, k)}>{tr('Все равно записать: {name}', { name: k.name })}</button>
                        </>
                      )}
                      <button type="button" className="ks-btn secondary" style={{ marginTop: 6 }} onClick={() => setClash(null)}>{tr('Не записывать')}</button>
                    </div>
                  )
                  : <button key={k.id} type="button" className="ks-btn" style={{ marginTop: 8 }} disabled={busy !== null} onClick={() => void trySignup(r, k)}>{tr('Записать: {name}', { name: k.name })}</button>;
              })();
            })}
          </section>
        );
      })}
    </>
  );
}
