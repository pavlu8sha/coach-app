import { useEffect, useState, type ReactNode } from 'react';
import { coachError, DAYS, fmtShort, isoDow } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { Segmented } from '../ui/components';
import { dirtyGuard } from '../nav';
import { Failure, Loading } from './Message';
import { tr } from '../i18n';

// #1020: какое занятие группы отмечается в режиме «Другая группа»: обычное по расписанию, перенесенное (вместо занятия исходного дня) или внеплановое.
export type SessionClass = 'regular' | 'moved' | 'unscheduled';
// rev меняется при подтвержденной смене занятия (тип, уже созданное занятие): список отметок открывается заново.
// Время и исходный день правятся без вопроса: несохраненные отметки остаются, пока такого занятия на сервере нет.
export interface SessionTarget { cls: SessionClass; time: string; from: string | null; rev?: number }

const hhmm = (t: string) => t.slice(0, 5).replace(':', '');
/** Ключ занятия на сервере (0344): тот же, что строят open_session и session_special_open. Пусто, пока особое занятие не описано полностью. */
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
  const [t, setT] = useState<SessionTarget>({ cls: scheduled ? 'regular' : 'moved', time: '', from: null, rev: 0 });
  const [cands, setCands] = useState<MoveCandidate[] | null>(null);
  const [specials, setSpecials] = useState<Special[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let off = false;
    setError(null);
    void (async () => {
      const c = await supabase.rpc('session_move_candidates', { g: gid, d: date });
      const s = await supabase.from('sessions').select('id, class, starts_at, moved_from, source_key').eq('group_id', gid).neq('class', 'regular').order('starts_at', { ascending: false }).limit(200);
      if (off) return;
      // сбой загрузки не равен «переносить нечего»: показываем ошибку и повтор
      const failed = c.error ?? s.error;
      if (failed) return setError(coachError(failed.message));
      const list = (c.data ?? []) as MoveCandidate[];
      setCands(list);
      setSpecials(((s.data ?? []) as Special[]).filter(x => x.source_key?.startsWith(`ATT|${date}|`)));
      // исходный день по умолчанию: ближайший свободный, время — время его слота
      setT(p => (p.cls === 'moved' && !p.from ? (d => (d ? { ...p, from: d.day, time: p.time || hm(d.starts) } : p))(defaultFrom(list, date)) : p));
    })();
    return () => { off = true; };
  }, [gid, date, reload]);

  // смена типа или выбор созданного занятия при несохраненных отметках спрашивает подтверждение, как смена группы и даты
  const change = (next: SessionTarget) => dirtyGuard.leave(() => setT(p => ({ ...next, rev: (p.rev ?? 0) + 1 })));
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
  const openSpecial = (s: Special) => change({ cls: s.class, from: s.moved_from, time: keyTime(s.source_key) });

  const items = [
    ...(scheduled ? [{ value: 'regular' as const, label: tr('По расписанию') }] : []),
    { value: 'moved' as const, label: tr('Перенос') },
    { value: 'unscheduled' as const, label: tr('Внеплановая') },
  ];
  const key = sessionKey(date, t);
  const hint = t.cls === 'moved' && !t.from ? tr('Выберите, вместо какой тренировки перенос.') : t.cls !== 'regular' && !key ? tr('Укажите время начала занятия.') : null;

  return (
    <>
      <Segmented label={tr('Занятие')} value={t.cls} onChange={setCls} items={items} />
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
          {t.cls === 'moved' && cands.length === 0 && <p className="muted">{tr('У группы нет тренировок по расписанию за две недели до и после этой даты: перенос не к чему привязать. Отметьте как внеплановую.')}</p>}
          {hint && <p className="muted">{hint}</p>}
        </>
      )}
      {/* список отметок всегда на одном месте дерева: загрузка выбора не пересоздает его и не стирает отметки */}
      {(t.cls === 'regular' || (!error && cands && specials)) && children(t)}
    </>
  );
}
