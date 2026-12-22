import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { coachError, DAYS, fmtShort, isoDow } from '../lib/coach';
import { tbilisiToday } from '../lib/campAttention';
import { useTodayMutations } from '../lib/todayMutationScope';
import { supabase } from '../lib/supabase';
import { Segmented } from '../ui/components';
import { dirtyGuard } from '../nav';
import { Failure, Loading } from './Message';
import { useConfirm } from '../ui/ConfirmSheet';
import { tr } from '../i18n';

// #1020: какое занятие группы отмечается в режиме «Другая группа»: обычное по расписанию, перенесенное (вместо занятия исходного дня) или внеплановое.
export type SessionClass = 'regular' | 'moved' | 'unscheduled';
// rev меняется при подтвержденной смене занятия (тип, уже созданное занятие): список отметок открывается заново.
// Время и исходный день правятся без вопроса: несохраненные отметки остаются, пока такого занятия на сервере нет.
export interface SessionTarget { cls: SessionClass; time: string; from: string | null; rev?: number; existing?: { id: string; key: string } }

const hhmm = (t: string) => t.slice(0, 5).replace(':', '');
/** Ключ занятия на сервере (0366): тот же, что строят open_session и session_special_open. Пусто, пока особое занятие не описано полностью. */
export function sessionKey(date: string, t: SessionTarget): string | null {
  if (t.cls === 'regular') return `ATT|${date}`;
  if (t.existing) return t.existing.key;
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(t.time)) return null;
  if (t.cls === 'unscheduled') return `ATT|${date}|unscheduled|${hhmm(t.time)}`;
  return t.from ? `ATT|${date}|moved|${hhmm(t.time)}|${t.from}` : null;
}

export interface MoveCandidate { day: string; starts: string; state: 'free' | 'cancelled' | 'marked' | 'moved'; moved_to: string | null; session_id: string | null }
interface Special { id: string; class: SessionClass; starts_at: string; moved_from: string | null; source_key: string }

const dayLabel = (d: string) => `${tr(DAYS[isoDow(d)])} ${fmtShort(d)}`;
const hm = (t: string) => t.slice(0, 5);
// время занятия по Тбилиси из ключа (ATT|дата|класс|ЧЧММ…): не зависит от часового пояса телефона
const keyTime = (k: string) => { const m = /^ATT\|[^|]+\|(moved|unscheduled)\|([01]\d|2[0-3])([0-5]\d)(?:\|\d{4}-\d{2}-\d{2})?$/.exec(k); return m ? `${m[2]}:${m[3]}` : ''; };
const validSpecial = (s: Special, date: string) => {
  const time = keyTime(s.source_key ?? '');
  if (!time || (s.class !== 'moved' && s.class !== 'unscheduled')) return false;
  if (s.class === 'moved' && !s.moved_from) return s.source_key === `ATT|${date}|moved|${hhmm(time)}`;
  return sessionKey(date, { cls: s.class, time, from: s.moved_from }) === s.source_key;
};

function candidateLabel(c: MoveCandidate): string {
  const base = `${dayLabel(c.day)} · ${hm(c.starts)}`;
  if (c.state === 'cancelled') return tr('{base} (отменена)', { base });
  if (c.state === 'marked') return tr('{base} — уже отмечена', { base });
  if (c.state === 'moved') return tr('{base} — перенесена на {to}', { base, to: c.moved_to ? fmtShort(c.moved_to) : '' });
  return base;
}

/** Ближайший к дате занятия день, который еще можно перенести: сначала прошедшие (обычно тренировку переносят позже), затем будущие. */
export function defaultFrom(list: MoveCandidate[], date: string): MoveCandidate | undefined {
  const open = list.filter(c => c.state === 'free' || c.state === 'cancelled');
  const before = open.filter(c => c.day < date).sort((a, b) => b.day.localeCompare(a.day));
  return before[0] ?? open.sort((a, b) => a.day.localeCompare(b.day))[0];
}

export default function SessionPick({ gid, date, scheduled, children }: { gid: string; date: string; scheduled: boolean; children: (t: SessionTarget, setRosterBusy: (busy: boolean) => void, bindExisting: (id: string, key: string) => void) => ReactNode }) {
  const { isCurrent, mutate } = useTodayMutations();
  const [t, setT] = useState<SessionTarget>({ cls: scheduled ? 'regular' : 'moved', time: '', from: null, rev: 0 });
  const [cands, setCands] = useState<MoveCandidate[] | null>(null);
  const [specials, setSpecials] = useState<Special[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [notify, setNotify] = useState(false);
  const [busy, setBusy] = useState(false);
  const actionLock = useRef(false);
  const rosterLock = useRef(false);
  const [rosterBusy, setRosterBusyState] = useState(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const setRosterBusy = (value: boolean) => { rosterLock.current = value; if (alive.current) setRosterBusyState(value); };
  const blocked = () => actionLock.current || rosterLock.current || !alive.current || !isCurrent();
  const controlsBusy = busy || rosterBusy;
  const bindExisting = (id: string, key: string) => {
    if (!alive.current || !isCurrent()) return;
    setT(p => sessionKey(date, p) === key && p.cls !== 'regular' ? { ...p, existing: { id, key } } : p);
    setReload(n => n + 1);
  };
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [rejected, setRejected] = useState<string | null>(null);
  const [relinkTo, setRelinkTo] = useState<string | null>(null); // выбор другого исходного дня для уже созданного переноса
  const { ask, dialog } = useConfirm();

  useEffect(() => {
    let off = false;
    setError(null);
    void (async () => {
      if (!isCurrent()) return;
      const c = await supabase.rpc('session_move_candidates', { g: gid, d: date });
      if (off || !isCurrent()) return;
      const s = await supabase.from('sessions').select('id, class, starts_at, moved_from, source_key').eq('group_id', gid).neq('class', 'regular').ilike('source_key', `ATT|${date}|%`).order('starts_at', { ascending: false }).limit(200);
      if (off || !isCurrent()) return;
      // сбой загрузки не равен «переносить нечего»: показываем ошибку и повтор
      const failed = c.error ?? s.error;
      if (failed) return setError(coachError(failed.message));
      const list = (c.data ?? []) as MoveCandidate[];
      setCands(list);
      const found = ((s.data ?? []) as Special[]).filter(x => validSpecial(x, date));
      setSpecials(found);
      // исходный день по умолчанию: ближайший свободный, время — время его слота
      setT(p => {
        const next = p.cls === 'moved' && !p.from && !p.existing ? (d => d ? { ...p, from: d.day, time: p.time || hm(d.starts) } : p)(defaultFrom(list, date)) : p;
        if (next.existing || next.cls === 'regular') return next;
        const row = found.find(s => s.source_key === sessionKey(date, next));
        return row ? { ...next, existing: { id: row.id, key: row.source_key } } : next;
      });
    })().catch(() => { if (!off && isCurrent()) setError(coachError('')); });
    return () => { off = true; };
  }, [gid, date, reload, isCurrent]);

  // смена типа или выбор созданного занятия при несохраненных отметках спрашивает подтверждение, как смена группы и даты
  const change = (next: SessionTarget) => {
    if (blocked()) return;
    dirtyGuard.leave(() => { if (!blocked()) { setNotify(false); setRejected(null); setT(p => ({ ...next, rev: (p.rev ?? 0) + 1 })); } });
  };
  const edit = (next: SessionTarget) => {
    if (blocked() || t.existing) return;
    const k = sessionKey(date, next);
    const existing = specials?.find(s => s.source_key === k);
    if (existing) return openSpecial(existing);
    setT(p => ({ ...next, rev: p.rev }));
  };
  const setCls = (cls: SessionClass) => {
    if (cls === 'moved') {
      const d = cands ? defaultFrom(cands, date) : undefined;
      return change({ cls, from: d?.day ?? null, time: d ? hm(d.starts) : '' });
    }
    change({ cls, from: null, time: '' });
  };
  const pickFrom = (day: string) => {
    const c = cands?.find(x => x.day === day);
    edit({ ...t, from: day || null, time: t.time || (c ? hm(c.starts) : '') });
  };
  const openSpecial = (s: Special) => { if (validSpecial(s, date)) change({ cls: s.class, from: s.moved_from, time: keyTime(s.source_key), existing: { id: s.id, key: s.source_key } }); };

  const items = [
    ...(scheduled ? [{ value: 'regular' as const, label: tr('По расписанию') }] : []),
    { value: 'moved' as const, label: tr('Перенос') },
    { value: 'unscheduled' as const, label: tr('Внеплановая') },
  ];
  const key = sessionKey(date, t);
  const clubDay = tbilisiToday();
  const ahead = date >= clubDay; // сегодня и позже: перенос можно запланировать с сообщением родителям
  const future = date > clubDay; // в будущем отметок нет: только план
  const current = t.existing
    ? specials?.find(x => x.id === t.existing!.id && x.source_key === key) ?? { id: t.existing.id, source_key: t.existing.key, starts_at: '', class: t.cls, moved_from: t.from }
    : specials?.find(x => x.source_key === key) ?? null;
  const identity = current ? `${current.id}|${current.source_key}` : null;
  const stale = Boolean(identity && rejected === identity);
  const selection = useRef(0);
  useLayoutEffect(() => { selection.current += 1; return () => { selection.current += 1; }; },
    [key, t.rev, current?.id, current?.source_key, isCurrent]);
  const capture = () => {
    const generation = selection.current;
    return () => alive.current && isCurrent() && selection.current === generation;
  };
  const verifyCurrent = async (id: string, sourceKey: string, active: () => boolean) => {
    if (!active()) return { data: null, error: { message: tr('Занятие изменилось или больше недоступно') } };
    const r = await supabase.from('sessions').select('id').eq('group_id', gid).eq('source_key', sourceKey).maybeSingle();
    if (!active() || r.error || r.data?.id !== id) return { data: null, error: { message: tr('Занятие изменилось или больше недоступно') } };
    return { data: id, error: null };
  };
  // ответ сервера о рассылке: сколько семей получат сообщение или почему не получат
  const sentText = (r: { queued?: number; notify_enabled?: boolean }, base: string) =>
    !ahead || !notify ? base
      : r.notify_enabled === false ? `${base} ${tr('Рассылка о расписании выключена в настройках клуба: сообщения не ушли.')}`
      : r.queued ? `${base} ${tr('Сообщение получат семей: {n}.', { n: r.queued })}` : base;
  const act = async (active: () => boolean, call: () => PromiseLike<{ data: unknown; error: { message: string } | null }>, ok: (d: Record<string, unknown>) => string, after?: (d: Record<string, unknown>) => void) => {
    if (blocked() || !active()) return;
    actionLock.current = true;
    setBusy(true);
    setNote(null);
    try {
      const r = await Promise.resolve().then(() => active() ? call() : { data: null, error: { message: '' } });
      if (!active()) return;
      if (r.error) {
        const m = r.error.message;
        const changed = ['session changed', 'session not found', tr('Занятие изменилось или больше недоступно')].includes(m);
        if (changed) {
          setRejected(identity);
          setRelinkTo(null);
          setReload(n => n + 1);
        }
        return setNote({ ok: false, text: changed ? tr('Занятие изменилось или больше недоступно') : coachError(m) });
      }
      const data = (r.data ?? {}) as Record<string, unknown>;
      setNote({ ok: true, text: ok(data) });
      after?.(data);
      setNotify(false);
      setReload(n => n + 1);
    } catch { if (alive.current && isCurrent()) setNote({ ok: false, text: coachError('') }); }
    finally { actionLock.current = false; if (alive.current && isCurrent()) setBusy(false); }
  };
  const plan = () => {
    const active = capture();
    return act(active,
    () => mutate('session_move_plan', { g: gid, d: date, t: t.time, from_day: t.from, notify: ahead && notify }, active),
    d => sentText(d, tr('Перенос сохранен.')),
    d => { if (typeof d.id === 'string' && key) bindExisting(d.id, key); },
    );
  };
  const remove = async () => {
    if (!current || stale || blocked()) return;
    const active = capture();
    const what = current.class === 'moved'
      ? tr('Перенос вместо {day} · {time}', { day: current.moved_from ? fmtShort(current.moved_from) : '?', time: keyTime(current.source_key) })
      : tr('Внеплановая · {time}', { time: keyTime(current.source_key) });
    if (!(await ask({ title: tr('Удалить занятие?'), lines: [[tr('Занятие'), what], [tr('Дата'), dayLabel(date)]], note: current.class === 'moved' && current.moved_from ? tr('Исходная тренировка снова будет по расписанию.') : undefined, confirmLabel: tr('Удалить'), danger: true }))) return;
    await act(active, async () => { const v = await verifyCurrent(current.id, current.source_key, active); return v.error ? v : mutate('session_special_delete', { s: current.id, g: gid, expected_source_key: current.source_key, notify: ahead && notify }, active); }, d => sentText(d, tr('Занятие удалено.')),
      () => setT(p => ({ cls: scheduled ? 'regular' : p.cls, time: '', from: null, rev: (p.rev ?? 0) + 1 })));
  };
  const relink = () => {
    if (!current || stale || !current.moved_from || !relinkTo || blocked()) return;
    const to = relinkTo;
    const active = capture();
    return act(active, async () => { const v = await verifyCurrent(current.id, current.source_key, active); return v.error ? v : mutate('session_move_relink', { s: current.id, g: gid, expected_source_key: current.source_key, from_day: to, notify: ahead && notify }, active); }, d => sentText(d, tr('Перенос привязан к другой тренировке.')),
      () => { setRelinkTo(null); setT(p => ({ ...p, from: to, existing: { id: current.id, key: sessionKey(date, { ...p, from: to, existing: undefined })! } })); });
  };
  const hint = t.cls === 'moved' && !t.from && !t.existing ? tr('Выберите, вместо какой тренировки перенос.') : t.cls !== 'regular' && !key ? tr('Укажите время начала занятия.') : null;

  return (
    <>
      <Segmented label={tr('Занятие')} value={t.cls} onChange={setCls} items={items} disabled={controlsBusy} />
      {error ? (
        <Failure title={tr('Не удалось загрузить занятия группы')} text={error} onRetry={() => setReload(n => n + 1)} />
      ) : !cands || !specials ? (t.cls !== 'regular' && <Loading />) : (
        <>
          {specials.length > 0 && (
            <div className="ks-card" role="group" aria-label={tr('Особые занятия в этот день')} style={{ marginBottom: 12 }}>
              <b>{tr('Уже созданы в этот день')}</b>
              <div className="ks-btns" style={{ marginTop: 8 }}>
                {specials.map(s => {
                  const on = key === s.source_key;
                  const label = s.class === 'moved'
                    ? tr('Перенос вместо {day} · {time}', { day: s.moved_from ? fmtShort(s.moved_from) : '?', time: keyTime(s.source_key) })
                    : tr('Внеплановая · {time}', { time: keyTime(s.source_key) });
                  return <button key={s.id} type="button" className={`ks-btn sm${on ? '' : ' secondary'}`} aria-pressed={on} disabled={controlsBusy} onClick={() => openSpecial(s)}>{label}</button>;
                })}
              </div>
            </div>
          )}
          {current ? (
            <div className="ks-card" role="group" aria-label={tr('Выбранное занятие')} style={{ marginBottom: 12 }}>
              <b>{current.class === 'moved'
                ? tr('Перенос вместо {day} · {time}', { day: current.moved_from ? dayLabel(current.moved_from) : '?', time: keyTime(current.source_key) })
                : tr('Внеплановая · {time}', { time: keyTime(current.source_key) })}</b>
              {stale ? <p role="alert">{tr('Занятие изменилось или больше недоступно')}</p> : relinkTo !== null && current.class === 'moved' && !!current.moved_from ? (
                <div className="ks-pair" style={{ marginTop: 8 }}>
                  <select className="ks-input" aria-label={tr('Другой исходный день')} disabled={controlsBusy} value={relinkTo} onChange={e => setRelinkTo(e.target.value)}>
                    <option value="">{tr('Вместо тренировки…')}</option>
                    {cands.filter(c => c.day !== current.moved_from).map(c => (
                      <option key={c.day} value={c.day} disabled={c.state === 'marked' || c.state === 'moved'}>{candidateLabel(c)}</option>
                    ))}
                  </select>
                  <button type="button" className="ks-btn sm" disabled={controlsBusy || !relinkTo} onClick={() => void relink()}>{tr('Сохранить')}</button>
                </div>
              ) : (
                <div className="ks-btns" style={{ marginTop: 8 }}>
                  {current.class === 'moved' && current.moved_from && <button type="button" className="ks-btn secondary sm" disabled={controlsBusy} onClick={() => setRelinkTo('')}>{tr('Другой день')}</button>}
                  <button type="button" className="ks-btn sm danger" disabled={controlsBusy} onClick={() => void remove()}>{tr('Удалить')}</button>
                </div>
              )}
            </div>
          ) : (
            <>
              {t.cls !== 'regular' && <p className="muted" style={{ margin: '0 0 6px' }}>{t.cls === 'moved' ? tr('Вместо какой тренировки и фактическое время начала') : tr('Фактическое время начала')}</p>}
              {t.cls !== 'regular' && (
                <div className="ks-pair" style={{ marginBottom: 12 }}>
                  {t.cls === 'moved' && (
                    <select className="ks-input" aria-label={tr('Вместо тренировки')} disabled={controlsBusy} value={t.from ?? ''} onChange={e => pickFrom(e.target.value)}>
                      <option value="">{tr('Вместо тренировки…')}</option>
                      {cands.map(c => (
                        <option key={c.day} value={c.day} disabled={c.state === 'marked' || (c.state === 'moved' && c.day !== t.from)}>{candidateLabel(c)}</option>
                      ))}
                    </select>
                  )}
                  <input className="ks-input" type="time" aria-label={tr('Время начала')} disabled={controlsBusy} value={t.time} onChange={e => edit({ ...t, time: e.target.value })} />
                </div>
              )}
              {t.cls === 'moved' && ahead && (
                <div className="ks-btns" style={{ marginBottom: 12 }}>
                  <button type="button" className="ks-btn sm" disabled={controlsBusy || !key} onClick={() => void plan()}>{tr('Запланировать перенос')}</button>
                </div>
              )}
              {t.cls === 'unscheduled' && future && <p className="muted">{tr('Внеплановую тренировку отмечают в день занятия.')}</p>}
            </>
          )}
          {ahead && (t.cls === 'moved' || current) && (
            <label className="ks-check" style={{ marginBottom: 12 }}>
              <input type="checkbox" checked={notify} disabled={controlsBusy || stale} onChange={e => setNotify(e.target.checked)} />
              <span>{tr('Оповестить родителей')}</span>
            </label>
          )}
          {note && <p className={note.ok ? 'ks-ok' : 'error'} role="status">{note.text}</p>}
          {t.cls === 'moved' && cands.length === 0 && <p className="muted">{tr('У группы нет тренировок по расписанию за две недели до и после этой даты: перенос не к чему привязать. Отметьте как внеплановую.')}</p>}
          {hint && <p className="muted">{hint}</p>}
        </>
      )}
      {/* список отметок всегда на одном месте дерева: загрузка выбора не пересоздает его и не стирает отметки */}
      {(t.cls === 'regular' || (!error && cands && specials && !future)) && children(t, setRosterBusy, bindExisting)}
      {dialog}
    </>
  );
}
