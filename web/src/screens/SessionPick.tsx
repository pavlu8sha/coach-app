import { useEffect, useRef, useState, type ReactNode } from 'react';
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
export interface SessionTarget { cls: SessionClass; time: string; from: string | null; rev?: number }

const hhmm = (t: string) => t.slice(0, 5).replace(':', '');
/** Ключ занятия на сервере (0422): тот же, что строят open_session и session_special_open. Пусто, пока особое занятие не описано полностью. */
export function sessionKey(date: string, t: SessionTarget): string | null {
  if (t.cls === 'regular') return `ATT|${date}`;
  if (!/^\d\d:\d\d/.test(t.time)) return null;
  if (t.cls === 'unscheduled') return `ATT|${date}|unscheduled|${hhmm(t.time)}`;
  return t.from ? `ATT|${date}|moved|${hhmm(t.time)}|${t.from}` : null;
}

export interface MoveCandidate { day: string; starts: string; state: 'free' | 'cancelled' | 'marked' | 'moved'; moved_to: string | null; session_id: string | null }
interface Special { id: string; class: SessionClass; starts_at: string; moved_from: string | null; source_key: string }

const dayLabel = (d: string) => `${tr(DAYS[isoDow(d)])} ${fmtShort(d)}`;
const hm = (t: string) => t.slice(0, 5);
// время занятия по Тбилиси из ключа (ATT|дата|класс|ЧЧММ…): не зависит от часового пояса телефона
const keyTime = (k: string) => { const m = /^ATT\|[^|]+\|[a-z]+\|(\d\d)(\d\d)/.exec(k); return m ? `${m[1]}:${m[2]}` : ''; };

const asTarget = (s: Special): SessionTarget => ({ cls: s.class, from: s.moved_from, time: keyTime(s.source_key) });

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

export default function SessionPick({ gid, date, scheduled, children }: { gid: string; date: string; scheduled: boolean; children: (t: SessionTarget) => ReactNode }) {
  const { isCurrent, mutate } = useTodayMutations();
  const [t, setT] = useState<SessionTarget>({ cls: scheduled ? 'regular' : 'moved', time: '', from: null, rev: 0 });
  const [cands, setCands] = useState<MoveCandidate[] | null>(null);
  const [specials, setSpecials] = useState<Special[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [notify, setNotify] = useState(false);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
  const [relinkTo, setRelinkTo] = useState<string | null>(null); // выбор другого исходного дня для уже созданного переноса
  const { ask, dialog } = useConfirm();
  const follow = useRef<string | null>(null); // #1444: занятие, которое изменили в другом окне: после загрузки показываем его текущую версию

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
      const made = ((s.data ?? []) as Special[]).filter(x => x.source_key?.startsWith(`ATT|${date}|`));
      setSpecials(made);
      if (follow.current) {
        const now = made.find(x => x.id === follow.current);
        follow.current = null;
        // несохраненные отметки спрашивают подтверждение, как при выборе другого занятия
        return dirtyGuard.leave(() => { if (isCurrent()) setT(p => ({ ...(now ? asTarget(now) : { cls: scheduled ? 'regular' : p.cls, time: '', from: null }), rev: (p.rev ?? 0) + 1 })); });
      }
      // исходный день по умолчанию: ближайший свободный, время — время его слота
      setT(p => (p.cls === 'moved' && !p.from ? (d => (d ? { ...p, from: d.day, time: p.time || hm(d.starts) } : p))(defaultFrom(list, date)) : p));
    })().catch(() => { if (!off && isCurrent()) setError(coachError('')); });
    return () => { off = true; };
  }, [gid, date, reload, isCurrent, scheduled]);

  // смена типа или выбор созданного занятия при несохраненных отметках спрашивает подтверждение, как смена группы и даты
  const change = (next: SessionTarget) => dirtyGuard.leave(() => { if (isCurrent()) { setNotify(false); setT(p => ({ ...next, rev: (p.rev ?? 0) + 1 })); } });
  const edit = (next: SessionTarget) => setT(p => ({ ...next, rev: p.rev }));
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
  const openSpecial = (s: Special) => change(asTarget(s));

  const items = [
    ...(scheduled ? [{ value: 'regular' as const, label: tr('По расписанию') }] : []),
    { value: 'moved' as const, label: tr('Перенос') },
    { value: 'unscheduled' as const, label: tr('Внеплановая') },
  ];
  const key = sessionKey(date, t);
  const clubDay = tbilisiToday();
  const ahead = date >= clubDay; // сегодня и позже: перенос можно запланировать с сообщением родителям
  const future = date > clubDay; // в будущем отметок нет: только план
  const current = specials?.find(x => x.source_key === key) ?? null; // уже созданное занятие с этим ключом
  // ответ сервера о рассылке: сколько семей получат сообщение или почему не получат
  const sentText = (r: { queued?: number; notify_enabled?: boolean }, base: string) =>
    !ahead || !notify ? base
      : r.notify_enabled === false ? `${base} ${tr('Рассылка о расписании выключена в настройках клуба: сообщения не ушли.')}`
      : r.queued ? `${base} ${tr('Сообщение получат семей: {n}.', { n: r.queued })}` : base;
  const act = async (call: () => PromiseLike<{ data: unknown; error: { message: string } | null }>, ok: (d: Record<string, unknown>) => string, after?: () => void) => {
    if (busy || !isCurrent()) return;
    setBusy(true);
    setNote(null);
    const r = await Promise.resolve().then(call).catch(() => ({ data: null, error: { message: '' } }));
    if (!isCurrent()) return;
    setBusy(false);
    if (r.error) {
      setNote({ ok: false, text: coachError(r.error.message) });
      if (r.error.message.includes('session changed')) {
        follow.current = current?.id ?? null;
        setRelinkTo(null);
        setNotify(false);
        setReload(n => n + 1);
      }
      return;
    }
    setNote({ ok: true, text: ok((r.data ?? {}) as Record<string, unknown>) });
    after?.();
    setNotify(false);
    setReload(n => n + 1);
  };
  const plan = () => act(
    () => mutate('session_move_plan', { g: gid, d: date, t: t.time, from_day: t.from, notify: ahead && notify }),
    d => sentText(d, tr('Перенос сохранен.')),
  );
  const remove = async () => {
    if (!current) return;
    const what = current.class === 'moved'
      ? tr('Перенос вместо {day} · {time}', { day: current.moved_from ? fmtShort(current.moved_from) : '?', time: keyTime(current.source_key) })
      : tr('Внеплановая · {time}', { time: keyTime(current.source_key) });
    if (!(await ask({ title: tr('Удалить занятие?'), lines: [[tr('Занятие'), what], [tr('Дата'), dayLabel(date)]], note: current.class === 'moved' ? tr('Исходная тренировка снова будет по расписанию.') : undefined, confirmLabel: tr('Удалить'), danger: true }))) return;
    await act(() => mutate('session_special_delete', { s: current.id, notify: ahead && notify, g: gid, expected_key: current.source_key }), d => sentText(d, tr('Занятие удалено.')),
      () => setT(p => ({ cls: scheduled ? 'regular' : p.cls, time: '', from: null, rev: (p.rev ?? 0) + 1 })));
  };
  const relink = () => {
    if (!current || !relinkTo) return;
    const to = relinkTo;
    return act(() => mutate('session_move_relink', { s: current.id, from_day: to, notify: ahead && notify, g: gid, expected_key: current.source_key }), d => sentText(d, tr('Перенос привязан к другой тренировке.')),
      () => { setRelinkTo(null); setT(p => ({ ...p, from: to })); });
  };
  const hint = t.cls === 'moved' && !t.from ? tr('Выберите, вместо какой тренировки перенос.') : t.cls !== 'regular' && !key ? tr('Укажите время начала занятия.') : null;

  return (
    <>
      <Segmented mode="filter" label={tr('Занятие')} value={t.cls} onChange={setCls} items={items} />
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
                  return <button key={s.id} type="button" className={`ks-btn sm${on ? '' : ' secondary'}`} aria-pressed={on} onClick={() => openSpecial(s)}>{label}</button>;
                })}
              </div>
            </div>
          )}
          {current ? (
            <div className="ks-card" role="group" aria-label={tr('Выбранное занятие')} style={{ marginBottom: 12 }}>
              <b>{current.class === 'moved'
                ? tr('Перенос вместо {day} · {time}', { day: current.moved_from ? dayLabel(current.moved_from) : '?', time: keyTime(current.source_key) })
                : tr('Внеплановая · {time}', { time: keyTime(current.source_key) })}</b>
              {relinkTo !== null && current.class === 'moved' ? (
                <div className="ks-pair" style={{ marginTop: 8 }}>
                  <select className="ks-input" aria-label={tr('Другой исходный день')} value={relinkTo} onChange={e => setRelinkTo(e.target.value)}>
                    <option value="">{tr('Вместо тренировки…')}</option>
                    {cands.filter(c => c.day !== current.moved_from).map(c => (
                      <option key={c.day} value={c.day} disabled={c.state === 'marked' || c.state === 'moved'}>{candidateLabel(c)}</option>
                    ))}
                  </select>
                  <button type="button" className="ks-btn sm" disabled={busy || !relinkTo} onClick={() => void relink()}>{tr('Сохранить')}</button>
                </div>
              ) : (
                <div className="ks-btns" style={{ marginTop: 8 }}>
                  {current.class === 'moved' && <button type="button" className="ks-btn secondary sm" disabled={busy} onClick={() => setRelinkTo('')}>{tr('Другой день')}</button>}
                  <button type="button" className="ks-btn sm danger" disabled={busy} onClick={() => void remove()}>{tr('Удалить')}</button>
                </div>
              )}
            </div>
          ) : (
            <>
              {t.cls !== 'regular' && <p className="muted" style={{ margin: '0 0 6px' }}>{t.cls === 'moved' ? tr('Вместо какой тренировки и фактическое время начала') : tr('Фактическое время начала')}</p>}
              {t.cls !== 'regular' && (
                <div className="ks-pair" style={{ marginBottom: 12 }}>
                  {t.cls === 'moved' && (
                    <select className="ks-input" aria-label={tr('Вместо тренировки')} value={t.from ?? ''} onChange={e => pickFrom(e.target.value)}>
                      <option value="">{tr('Вместо тренировки…')}</option>
                      {cands.map(c => (
                        <option key={c.day} value={c.day} disabled={c.state === 'marked' || (c.state === 'moved' && c.day !== t.from)}>{candidateLabel(c)}</option>
                      ))}
                    </select>
                  )}
                  <input className="ks-input" type="time" aria-label={tr('Время начала')} value={t.time} onChange={e => edit({ ...t, time: e.target.value })} />
                </div>
              )}
              {t.cls === 'moved' && ahead && (
                <div className="ks-btns" style={{ marginBottom: 12 }}>
                  <button type="button" className="ks-btn sm" disabled={busy || !key} onClick={() => void plan()}>{tr('Запланировать перенос')}</button>
                </div>
              )}
              {t.cls === 'unscheduled' && future && <p className="muted">{tr('Внеплановую тренировку отмечают в день занятия.')}</p>}
            </>
          )}
          {ahead && (t.cls === 'moved' || current) && (
            <label className="ks-check" style={{ marginBottom: 12 }}>
              <input type="checkbox" checked={notify} onChange={e => setNotify(e.target.checked)} />
              <span>{tr('Оповестить родителей')}</span>
            </label>
          )}
          {note && <p className={note.ok ? 'ks-ok' : 'error'} role="status">{note.text}</p>}
          {t.cls === 'moved' && cands.length === 0 && <p className="muted">{tr('У группы нет тренировок по расписанию за две недели до и после этой даты: перенос не к чему привязать. Отметьте как внеплановую.')}</p>}
          {hint && <p className="muted">{hint}</p>}
        </>
      )}
      {/* список отметок всегда на одном месте дерева: загрузка выбора не пересоздает его и не стирает отметки */}
      {(t.cls === 'regular' || (!error && cands && specials && !future)) && children(t)}
      {dialog}
    </>
  );
}
