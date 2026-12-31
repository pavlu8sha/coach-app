import { SectionTabs } from '../ui/SectionTabs';
import { useEffect, useMemo, useState } from 'react';
import { coachError, fmtShort, hm, isoDow, today } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { EmptyState, Pill } from '../ui/components';
import CoachHistory from './CoachHistory';
import { Failure, Loading } from './Message';
import { monthPeriod, StaffGames, StaffStats } from './TrainerStaff';
import { useNavState } from '../nav';
import { BackNav } from '../ui/nav';
import { tr } from '../i18n';
import { splitCoaches as planCoaches, trainerLabel, useTrainerOptions } from '../lib/trainerOptions';
import TrainerNamesError from '../ui/TrainerNamesError';
import { monthYear } from '../lib/monthYear';

interface Slot { weekday: number; starts_at: string; ends_at: string | null; location: string | null; coaches: string | null; kind: string; source_key: string | null; groups?: { name: string } | null }
interface Log { id: string; held_on: string; coach: string; location: string | null; group_label: string; kind: string; starts_at: string | null; ends_at: string | null; hours: number | null; held: boolean }
interface Item { label: string; kind: string; start: string | null; end: string | null; loc: string | null; plan: string[]; rows: Log[] }

const errText = (m: string) =>
  m.includes('date in the future') ? tr('Тренировку, которая еще не прошла, подтвердить нельзя.') : m.includes('coach already in') ? tr('Этот тренер уже записан на тренировку.') :
  m.includes('session exists at new time') ? tr('На это время уже записана другая проведенная тренировка этой группы. Выберите другое время.') : m.includes('ambiguous session') ? tr('В журнале на это время записаны разные тренировки с одним названием, изменить их вместе нельзя.') : m.includes('fields required') ? tr('Заполните все поля.') :
  m.includes('Could not find the function') || m.includes('tl_') ? tr('Функция еще не установлена в базе (миграция 0038).') : coachError(m);
const monthIso = (iso: string) => iso.slice(0, 7);
const monthName = (iso: string) => monthYear(iso);
// До применения миграции 0079 база отдает тренеру пустой журнал без ошибки, поэтому пустой экран объясняем.
const EMPTY_HINT = tr(' Если тренировки были, а журнал пуст, доступ тренерам еще не открыт в базе (миграция 0079): сообщите администратору.');
// Ключ импорта «день|время|группа»; у тренировки, добавленной в приложении, ключа нет: берем название группы.
const slotLabel = (x: Slot) => x.source_key?.split('|')[2] || x.groups?.name || '';

type Tab = 'day' | 'month' | 'games' | 'stats';
type CoachTab = 'mine' | Tab;

// Учет проведенных тренировок и часов тренеров (миграция 0038). Администратор правит; тренер (readOnly) только смотрит (миграция 0079).
const TABS = (): { value: Tab; label: string }[] => [{ value: 'day', label: tr('День') }, { value: 'month', label: tr('Месяц') }, { value: 'games', label: tr('Игры') }, { value: 'stats', label: tr('Статистика') }];

export default function TrainerLog({ readOnly = false, back }: { readOnly?: boolean; back?: () => void }) {
  return readOnly ? <CoachLog back={back} /> : <AdminLog />;
}

function AdminLog() {
  const [tab, setTab] = useNavState<Tab>('tl.tab', 'day', { persist: { kind: 'enum', values: ['day', 'month', 'games', 'stats'] } });
  return (
    <main className="page">
      <h1>{tr('Учет тренеров')}</h1>
      <SectionTabs label={tr('Раздел')} value={tab} onChange={setTab} items={TABS()}>
        <LogTab tab={tab} readOnly={false} />
      </SectionTabs>
    </main>
  );
}

// Тренер: первой открывается своя история (#911), журнал клуба остается рядом только для просмотра
function CoachLog({ back }: { back?: () => void }) {
  const [tab, setTab] = useNavState<CoachTab>('tl.coachTab', 'mine', { persist: { kind: 'enum', values: ['mine', 'day', 'month', 'games', 'stats'] } });
  return (
    <main className="page">
      {back && <BackNav onBack={back} managed />}
      <h1>{tr('Учет')}</h1>
      <SectionTabs label={tr('Раздел')} value={tab} onChange={setTab} items={[{ value: 'mine', label: tr('Мои') }, ...TABS()]}>
        {tab === 'mine' ? <CoachHistory /> : <LogTab tab={tab} readOnly />}
      </SectionTabs>
    </main>
  );
}

function LogTab({ tab, readOnly }: { tab: Tab; readOnly: boolean }) {
  return tab === 'day' ? <Day readOnly={readOnly} /> : tab === 'month' ? <Month readOnly={readOnly} /> : <StaffMonth tab={tab} readOnly={readOnly} />;
}

function Day({ readOnly }: { readOnly: boolean }) {
  const [date, setDate] = useNavState('tl.date', today());
  const [slots, setSlots] = useState<Slot[] | null>(null);
  const [logs, setLogs] = useState<Log[] | null>(null);
  const [logged, setLogged] = useState<string[]>([]);
  const names = useTrainerOptions(!readOnly);
  const known = names.options ? names.options.map(o => o.name) : logged;
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  // правка конкретной тренировки: время, место и (до подтверждения) тренеры; пока не подтверждена, правка хранится на экране
  const [ov, setOv] = useState<Record<string, { start: string; end: string | null; loc: string | null; coaches: string[] }>>({});
  const [editKey, setEditKey] = useState<string | null>(null);
  const [form, setForm] = useState<{ start: string; end: string; loc: string; coaches: string[] }>({ start: '', end: '', loc: '', coaches: [] });

  useEffect(() => {
    void (async () => {
      const s = await supabase.from('weekly_schedule').select('weekday, starts_at, ends_at, location, coaches, kind, source_key, groups(name)').eq('weekday', isoDow(date));
      if (s.error) return setError(errText(s.error.message));
      const l = await supabase.from('training_log').select('id, held_on, coach, location, group_label, kind, starts_at, ends_at, hours, held').eq('held_on', date).order('starts_at');
      if (l.error) return setError(errText(l.error.message));
      const k = await supabase.from('training_log').select('coach').order('held_on', { ascending: false }).limit(1000);
      setSlots((s.data ?? []) as unknown as Slot[]);
      setLogs(((l.data ?? []) as Log[]).map(x => ({ ...x, hours: x.hours === null ? null : Number(x.hours) })));
      setLogged([...new Set([...((k.data ?? []) as { coach: string }[]).map(x => x.coach), ...((s.data ?? []) as unknown as Slot[]).flatMap(x => planCoaches(x.coaches))])].sort((a, b) => a.localeCompare(b, 'ru')));
    })();
  }, [date, reload]);

  const items = useMemo<Item[]>(() => {
    if (!slots || !logs) return [];
    const out: Item[] = [];
    // Слоты одного названия за день (например, U10-A и U10-B с разным временем) — одна тренировка: берем самое раннее время начала,
    // а все записи журнала этого названия подтягиваются к ней, чтобы проведенная тренировка не осталась рядом с «Не отмечена».
    const byLabel = new Map<string, Slot[]>();
    slots.forEach(x => {
      const label = slotLabel(x);
      if (label) byLabel.set(label, [...(byLabel.get(label) ?? []), x]);
    });
    byLabel.forEach((list, label) => {
      const sorted = [...list].sort((p, q) => hm(p.starts_at).localeCompare(hm(q.starts_at)));
      const x = sorted[0];
      const rows = logs.filter(r => r.group_label === label);
      const held = rows.filter(r => r.held && r.starts_at).sort((p, q) => hm(p.starts_at).localeCompare(hm(q.starts_at)));
      const h = held[0];
      // у проведенной тренировки время и место берем из журнала: именно по ним ее находят правка и добавление тренеров
      const plan = [...new Set(sorted.flatMap(y => planCoaches(y.coaches)))];
      out.push(h
        ? { label, kind: h.kind, start: hm(h.starts_at), end: h.ends_at ? hm(h.ends_at) : null, loc: h.location, plan, rows: rows.filter(r => hm(r.starts_at) === hm(h.starts_at)) }
        : { label, kind: x.kind, start: hm(x.starts_at), end: x.ends_at ? hm(x.ends_at) : null, loc: x.location, plan, rows });
    });
    const seen = new Set(out.flatMap(i => i.rows.map(r => r.id)));
    logs.forEach(r => {
      if (seen.has(r.id) || byLabel.has(r.group_label)) return;
      const rows = logs.filter(x => x.group_label === r.group_label && hm(x.starts_at) === hm(r.starts_at));
      rows.forEach(x => seen.add(x.id));
      out.push({ label: r.group_label, kind: r.kind, start: r.starts_at ? hm(r.starts_at) : null, end: r.ends_at ? hm(r.ends_at) : null, loc: r.location, plan: [], rows });
    });
    return out.sort((a, b) => (a.start ?? '').localeCompare(b.start ?? ''));
  }, [slots, logs]);

  const run = async (key: string, f: () => PromiseLike<{ error: { message: string } | null }>) => {
    setBusy(key);
    setMsg(null);
    const r = await f();
    setBusy(null);
    if (r.error) {
      setMsg(errText(r.error.message));
      return false;
    }
    setReload(n => n + 1);
    return true;
  };

  if (error) return <Failure title={tr('Не удалось загрузить тренировки')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  return (
    <>
      <label className="field" style={{ marginBottom: 12 }}>{tr('Дата')}<input type="date" value={date} onChange={e => { setSlots(null); setLogs(null); setDate(e.target.value); }} /></label>
      {msg && <p className="error">{msg}</p>}
      {names.error && <TrainerNamesError text={names.error} onRetry={names.retry} />}
      {!slots || !logs ? <Loading /> : items.length === 0 ? (
        <EmptyState icon="users" title={tr('Тренировок нет')} text={tr('В этот день нет занятий по расписанию и записей в журнале.') + (readOnly ? EMPTY_HINT : '')} />
      ) : items.map(orig => {
        const k = `${orig.label}|${orig.start}`;
        const o = ov[k];
        const it: Item = o ? { ...orig, start: o.start, end: o.end, loc: o.loc, plan: o.coaches } : orig;
        const held = it.rows.filter(r => r.held);
        const startEdit = () => {
          setEditKey(k);
          setForm({ start: it.start ?? '', end: it.end ?? '', loc: it.loc ?? '', coaches: it.plan });
        };
        const saveEdit = () => {
          if (!form.start) return setMsg(tr('Укажите время начала.'));
          if (form.end && form.end <= form.start) return setMsg(tr('Конец должен быть позже начала.'));
          setMsg(null);
          if (held.length > 0) {
            void run(k, () => supabase.rpc('tl_edit_session', { d: date, label: it.label, old_st: orig.start, new_st: form.start, new_en: form.end || null, new_loc: form.loc })).then(ok => ok && setEditKey(null));
          } else {
            setOv(x => ({ ...x, [k]: { start: form.start, end: form.end || null, loc: form.loc.trim() || null, coaches: form.coaches } }));
            setEditKey(null);
          }
        };
        return (
          <div className="ks-card" key={k}>
            <div className="ks-line ks-head-badge"><b>{it.label}<span style={{ display: 'block', fontWeight: 600, fontSize: '0.92em', whiteSpace: 'nowrap' }}>{it.start}{it.end ? `–${it.end}` : ''}</span></b><span><Pill tone={held.length ? 'success' : 'neutral'} dot>{held.length ? tr('Проведена') : tr('Не отмечена')}</Pill></span></div>
            <div className="ks-muted" style={{ fontSize: 13 }}>{tr(it.kind)}{it.loc ? ` · ${it.loc}` : ''}{!held.length && it.plan.length ? tr(' · по плану: {x}', { x: it.plan.join(', ') }) : ''}</div>
            {!readOnly && <button type="button" className="ks-btn secondary sm" style={{ marginTop: 8 }} onClick={() => (editKey === k ? setEditKey(null) : startEdit())}>{editKey === k ? tr('Свернуть') : tr('Изменить время, место') + (held.length ? '' : tr(', тренеров'))}</button>}
            {!readOnly && editKey === k && (
              <div style={{ marginTop: 8 }}>
                <div className="two">
                  <label className="field">{tr('Начало')}<input type="time" value={form.start} onChange={e => setForm({ ...form, start: e.target.value })} /></label>
                  <label className="field">{tr('Конец')}<input type="time" value={form.end} onChange={e => setForm({ ...form, end: e.target.value })} /></label>
                </div>
                <label className="field">{tr('Место')}<input value={form.loc} maxLength={80} onChange={e => setForm({ ...form, loc: e.target.value })} /></label>
                {held.length === 0 && (
                  <>
                    <p className="ks-label">{tr('Кто проводит')}</p>
                    <div className="ks-actions" style={{ flexWrap: 'wrap' }}>
                      {[...new Set([...known, ...form.coaches])].sort((a, b) => a.localeCompare(b, 'ru')).map(n => (
                        <button type="button" key={n} className={form.coaches.includes(n) ? 'ks-btn sm' : 'ks-btn secondary sm'} aria-pressed={form.coaches.includes(n)} onClick={() => setForm({ ...form, coaches: form.coaches.includes(n) ? form.coaches.filter(c => c !== n) : [...form.coaches, n] })}>{trainerLabel(n, names.options)}</button>
                      ))}
                    </div>
                  </>
                )}
                <button type="button" className="ks-btn" style={{ marginTop: 8 }} disabled={busy === k} onClick={saveEdit}>{tr('Сохранить')}</button>
                {held.length > 0 && <p className="ks-muted" style={{ fontSize: 13, marginTop: 6 }}>{tr('Тренеров проведенной тренировки меняют ниже: заменить, добавить или снять.')}</p>}
              </div>
            )}
            {readOnly ? held.map(r => (
              <div className="ks-line" key={r.id} style={{ marginTop: 8 }}><span>{r.coach}{r.hours ? tr(' · {hours} ч', { hours: r.hours }) : ''}</span></div>
            )) : held.length === 0 ? (
              <button type="button" className="ks-btn" style={{ marginTop: 8 }} disabled={busy === k || it.plan.length === 0 || !it.start} onClick={() => void run(k, () => supabase.rpc('tl_confirm', { d: date, label: it.label, kind: it.kind, st: it.start, en: it.end, loc: it.loc, coaches: it.plan }))}>
                {it.plan.length ? tr('Проведена') : tr('В плане нет тренеров')}
              </button>
            ) : (
              <>
                {held.map(r => (
                  <div key={r.id} style={{ marginTop: 8 }}>
                    <div>{r.coach}{r.hours ? tr(' · {hours} ч', { hours: r.hours }) : ''}</div>
                    <span style={{ display: 'flex', gap: 6, marginTop: 4 }}>
                      <select className="ks-select" style={{ minHeight: 40, flex: 1, minWidth: 0, marginBottom: 0 }} aria-label={tr('Заменить тренера {coach}', { coach: r.coach })} value="" disabled={busy === r.id} onChange={e => e.target.value && void run(r.id, () => supabase.rpc('tl_replace_coach', { i: r.id, new_coach: e.target.value }))}>
                        <option value="">{tr('Заменить…')}</option>
                        {known.filter(n => n !== r.coach).map(n => <option key={n} value={n}>{trainerLabel(n, names.options)}</option>)}
                      </select>
                      <button type="button" className="ks-btn secondary" style={{ width: 'auto', minHeight: 40 }} disabled={busy === r.id} onClick={() => void run(r.id, () => supabase.rpc('tl_set_held', { i: r.id, is_held: false }))}>{tr('Снять')}</button>
                    </span>
                  </div>
                ))}
                <select className="ks-select" aria-label={tr('Добавить тренера')} style={{ marginTop: 8, marginBottom: 0 }} value="" disabled={busy === k} onChange={e => e.target.value && void run(k, () => supabase.rpc('tl_add', { d: date, coach: e.target.value, label: it.label, kind: it.kind, st: it.start, en: it.end, loc: it.loc, is_held: true }))}>
                  <option value="">{tr('Добавить тренера…')}</option>
                  {known.filter(n => !held.some(r => r.coach === n)).map(n => <option key={n} value={n}>{trainerLabel(n, names.options)}</option>)}
                </select>
              </>
            )}
          </div>
        );
      })}
    </>
  );
}

// Месяцы для выбора: от первого месяца с данными (журнал тренировок и матчи) до текущего.
function useMonthOptions(): string[] {
  const [first, setFirst] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const [t, m] = await Promise.all([
        supabase.from('training_log').select('held_on').eq('held', true).order('held_on').limit(1),
        supabase.from('matches').select('played_on').order('played_on').limit(1),
      ]);
      const dates = [t.data?.[0]?.held_on, m.data?.[0]?.played_on].filter((d): d is string => typeof d === 'string');
      if (!cancelled && dates.length) setFirst(dates.sort()[0].slice(0, 7));
    })();
    return () => { cancelled = true; };
  }, []);
  return useMemo(() => {
    if (!first) return [monthIso(today())];
    const out: string[] = [];
    const now = new Date();
    for (let i = 0; i < 60; i++) {
      const ym = new Date(now.getFullYear(), now.getMonth() - i, 1).toLocaleDateString('en-CA').slice(0, 7);
      out.push(ym);
      if (ym <= first) break;
    }
    return out;
  }, [first]);
}

function StaffMonth({ tab, readOnly }: { tab: 'games' | 'stats'; readOnly: boolean }) {
  const [ym, setYm] = useNavState('tl.staffMonth', monthIso(today()));
  const months = useMonthOptions();
  return (
    <>
      <select className="ks-select" aria-label={tr('Месяц')} value={ym} onChange={e => setYm(e.target.value)}>
        {months.map(m => <option key={m} value={m}>{monthName(m)}</option>)}
      </select>
      {tab === 'games' ? <StaffGames period={monthPeriod(ym)} admin={!readOnly} /> : <StaffStats period={monthPeriod(ym)} />}
    </>
  );
}

function Month({ readOnly }: { readOnly: boolean }) {
  const [ym, setYm] = useNavState('tl.month', monthIso(today()));
  const [rows, setRows] = useState<Log[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const months = useMonthOptions();

  useEffect(() => {
    void (async () => {
      const [y, m] = ym.split('-').map(Number);
      const next = new Date(y, m, 1).toLocaleDateString('en-CA');
      const r = await supabase.from('training_log').select('id, held_on, coach, location, group_label, kind, starts_at, ends_at, hours, held').gte('held_on', `${ym}-01`).lt('held_on', next).eq('held', true).order('held_on').limit(2000);
      if (r.error) return setError(errText(r.error.message));
      setRows(((r.data ?? []) as Log[]).map(x => ({ ...x, hours: x.hours === null ? null : Number(x.hours) })));
    })();
  }, [ym, reload]);

  if (error) return <Failure title={tr('Не удалось загрузить журнал')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  const byCoach = new Map<string, { n: number; h: number }>();
  (rows ?? []).forEach(r => { const c = byCoach.get(r.coach) ?? { n: 0, h: 0 }; byCoach.set(r.coach, { n: c.n + 1, h: c.h + (r.hours ?? 0) }); });
  return (
    <>
      <select className="ks-select" aria-label={tr('Месяц')} value={ym} onChange={e => { setRows(null); setYm(e.target.value); }}>
        {months.map(m => <option key={m} value={m}>{monthName(m)}</option>)}
      </select>
      {!rows ? <Loading /> : rows.length === 0 ? <EmptyState icon="users" title={tr('Нет проведенных тренировок')} text={readOnly ? EMPTY_HINT.trim() : undefined} /> : (
        <>
          <h3>{tr('Часы по тренерам')}</h3>
          {[...byCoach.entries()].sort((a, b) => a[0].localeCompare(b[0], 'ru')).map(([c, v]) => (
            <div className="ks-card" key={c}><div className="ks-line"><b>{c}</b><Pill tone="primary">{tr('{x} ч', { x: Math.round(v.h * 10) / 10 })}</Pill></div><div className="ks-muted" style={{ fontSize: 13 }}>{tr('Тренировок: {n}', { n: v.n })}</div></div>
          ))}
          <h3>{tr('Тренировки')}</h3>
          {rows.map(r => (
            <div className="ks-card" key={r.id}><div className="ks-line"><span>{fmtShort(r.held_on)} · {r.group_label} · {r.starts_at ? hm(r.starts_at) : ''}</span><span className="ks-muted">{r.coach}{r.hours ? tr(' · {hours} ч', { hours: r.hours }) : ''}</span></div></div>
          ))}
          {!readOnly && <p className="muted">{tr('Кнопка «Снять» на вкладке «День» убирает тренировку из месяца.')}</p>}
        </>
      )}
    </>
  );
}
