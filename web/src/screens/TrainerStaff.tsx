import { useEffect, useState } from 'react';
import { coachError, fmtShort } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { EmptyState, ListRow, Pill, SwitchRow } from '../ui/components';
import { Failure, Loading } from './Message';
import { tr } from '../i18n';
import { trainerLabel, useTrainerOptions } from '../lib/trainerOptions';
import TrainerNamesError from '../ui/TrainerNamesError';

export interface Period { f: string; t: string }
interface Staff { coach: string; role: 'Тренер' | 'Тренер на стажировке' | 'Оператор'; reg: boolean }
interface GameRow { match_id: string; played_on: string; team: string; opponent: string | null; goals_for: number | null; goals_against: number | null; staff: Staff[] }
interface StatRow { coach: string; trainings: number; hours: number | null; as_coach: number; as_operator: number; parts: number; reg_pct: number | null }

const errText = (m: string) =>
  m.includes('Could not find the function') ? tr('Функция еще не установлена в базе (миграция 0043).') : m.includes('bad role') ? tr('Неизвестная роль.') : m.includes('fields required') ? tr('Выберите сотрудника.') : coachError(m);

/** Период месяца «YYYY-MM» → первый и последний день. */
export function monthPeriod(ym: string): Period {
  const [y, m] = ym.split('-').map(Number);
  return { f: `${ym}-01`, t: new Date(y, m, 0).toLocaleDateString('en-CA') };
}

// Игры периода со штатом (тренер, оператор). Администратор правит штат; тренер только смотрит (миграция 0043).
export function StaffGames({ period, admin }: { period: Period; admin: boolean }) {
  const [rows, setRows] = useState<GameRow[] | null>(null);
  const [logged, setLogged] = useState<string[]>([]);
  const list = useTrainerOptions(admin);
  const names = list.options ? list.options.map(o => o.name) : logged;
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [edit, setEdit] = useState<{ id: string; staff: Staff[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const r = await supabase.rpc('match_staff_list', { p_from: period.f, p_to: period.t });
      if (r.error) return setError(errText(r.error.message));
      setRows((r.data ?? []) as GameRow[]);
      if (admin) {
        const k = await supabase.from('training_log').select('coach').order('held_on', { ascending: false }).limit(1000);
        setLogged([...new Set(((k.data ?? []) as { coach: string }[]).map(x => x.coach))].sort((a, b) => a.localeCompare(b, 'ru')));
      }
    })();
  }, [period.f, period.t, reload, admin]);

  async function save() {
    if (!edit) return;
    setBusy(true);
    setMsg(null);
    const r = await supabase.rpc('match_staff_set', { m: edit.id, staff: edit.staff });
    setBusy(false);
    if (r.error) return setMsg(errText(r.error.message));
    setEdit(null);
    setRows(null);
    setReload(n => n + 1);
  }
  const patch = (i: number, p: Partial<Staff>) => setEdit(e => (e ? { ...e, staff: e.staff.map((s, j) => (j === i ? { ...s, ...p } : s)) } : e));

  if (error) return <Failure title={tr('Не удалось загрузить игры')} text={error} onRetry={() => { setError(null); setRows(null); setReload(n => n + 1); }} />;
  if (!rows) return <Loading />;
  if (rows.length === 0) return <EmptyState icon="users" title={tr('Нет игр')} text={tr('За выбранный период нет сыгранных игр со счетом.')} />;
  return (
    <>
      {msg && <p className="error" role="alert">{msg}</p>}
      {list.error && <TrainerNamesError text={list.error} onRetry={list.retry} />}
      {rows.map(g => {
        const editing = edit?.id === g.match_id;
        return (
          <div className="ks-card" key={g.match_id}>
            <div className="ks-line"><b>{fmtShort(g.played_on)} · {g.team}</b><span>{g.goals_for}:{g.goals_against}</span></div>
            {g.opponent && <div className="ks-muted" style={{ fontSize: 13 }}>{g.opponent}</div>}
            {!editing && (g.staff.length === 0 ? <div className="ks-muted" style={{ fontSize: 13 }}>{tr('Сотрудники не указаны')}</div> : g.staff.map(s => (
              <div className="ks-line" key={s.coach + s.role}><span>{s.coach} ({tr(s.role)})</span>{!s.reg && <Pill tone="warning">{tr('регламент не выполнен')}</Pill>}</div>
            )))}
            {admin && !editing && <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} onClick={() => { setMsg(null); setEdit({ id: g.match_id, staff: g.staff.map(s => ({ ...s })) }); }}>{tr('Изменить')}</button>}
            {editing && edit && (
              <>
                {edit.staff.map((s, i) => (
                  <div key={i} style={{ marginTop: 8 }}>
                    <select className="ks-select" aria-label={tr('Сотрудник')} value={s.coach} onChange={e => patch(i, { coach: e.target.value })}>
                      <option value="">{tr('Сотрудник…')}</option>
                      {[...new Set([...names, s.coach].filter(Boolean))].map(n => <option key={n} value={n}>{trainerLabel(n, list.options)}</option>)}
                    </select>
                    <select className="ks-select" aria-label={tr('Роль')} value={s.role} onChange={e => patch(i, { role: e.target.value as Staff['role'] })}>
                      <option value="Тренер">{tr('Тренер')}</option>
                      <option value="Тренер на стажировке">{tr('Тренер на стажировке')}</option>
                      <option value="Оператор">{tr('Оператор')}</option>
                    </select>
                    <SwitchRow id={`reg-${g.match_id}-${i}`} label={tr('Регламент выполнен')} checked={s.reg} onChange={v => patch(i, { reg: v })} />
                    <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} onClick={() => setEdit(e => (e ? { ...e, staff: e.staff.filter((_, j) => j !== i) } : e))}>{tr('Убрать')}</button>
                  </div>
                ))}
                <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} onClick={() => setEdit(e => (e ? { ...e, staff: [...e.staff, { coach: '', role: e.staff.some(x => x.role === 'Тренер') ? 'Оператор' : 'Тренер', reg: true }] } : e))}>{tr('+ сотрудник')}</button>
                <button type="button" className="ks-btn" style={{ marginTop: 8 }} disabled={busy} onClick={() => void save()}>{tr('Сохранить')}</button>
                <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={busy} onClick={() => setEdit(null)}>{tr('Отмена')}</button>
              </>
            )}
          </div>
        );
      })}
    </>
  );
}

// Статистика по тренерам за период: проведенные тренировки, игры как тренер и как оператор, % выполнения регламента.
export function StaffStats({ period }: { period: Period }) {
  const [rows, setRows] = useState<StatRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    void (async () => {
      const r = await supabase.rpc('trainer_stats', { p_from: period.f, p_to: period.t });
      if (r.error) return setError(errText(r.error.message));
      setRows(((r.data ?? []) as StatRow[]).map(x => ({ ...x, hours: x.hours === null ? null : Number(x.hours) })));
    })();
  }, [period.f, period.t, reload]);

  if (error) return <Failure title={tr('Не удалось загрузить статистику')} text={error} onRetry={() => { setError(null); setRows(null); setReload(n => n + 1); }} />;
  if (!rows) return <Loading />;
  if (rows.length === 0) return <EmptyState icon="users" title={tr('Нет данных')} text={tr('За выбранный период нет проведенных тренировок и игр.')} />;
  return (
    <>
      {rows.map(s => <StaffRow key={s.coach} s={s} period={period} />)}
      <p className="muted">{tr('Процент — доля игр, где выполнен регламент.')}</p>
    </>
  );
}

interface Held { id: string; held_on: string; group_label: string; hours: number | null }
const fmtHours = (h: number) => tr('{x} ч', { x: String(Math.round(h * 100) / 100).replace('.', ',') });

// Строка тренера: сводка; если у него есть проведенные тренировки, раскрывается в список по датам (журнал читается при первом раскрытии).
// Часы в списке показываются, только если база отдала их в сводке (администратору).
function StaffRow({ s, period }: { s: StatRow; period: Period }) {
  const [open, setOpen] = useState(false);
  // загруженный список привязан к тренеру и периоду; при смене периода он считается устаревшим и читается заново
  const key = `${s.coach}|${period.f}|${period.t}`;
  const [loaded, setLoaded] = useState<{ key: string; list: Held[] | null; err: string | null } | null>(null);
  const sub = tr('Тренировок: {trainings}{hours} · игр как тренер: {as_coach} · как оператор: {as_operator}', { trainings: s.trainings, hours: s.hours === null ? '' : tr(' ({h} ч)', { h: s.hours }), as_coach: s.as_coach, as_operator: s.as_operator });
  const end = s.reg_pct === null ? undefined : <Pill tone={s.reg_pct === 100 ? 'success' : 'warning'}>{s.reg_pct}%</Pill>;
  useEffect(() => {
    if (!open) return;
    let stale = false; // ответ прежнего периода не должен перезаписать новый
    void (async () => {
      const r = await supabase.from('training_log').select('id, held_on, group_label, hours').eq('coach', s.coach).eq('held', true).gte('held_on', period.f).lte('held_on', period.t).order('held_on').limit(500);
      if (stale) return;
      if (r.error) return setLoaded({ key, list: null, err: errText(r.error.message) });
      setLoaded({ key, list: ((r.data ?? []) as Held[]).map(x => ({ ...x, hours: x.hours === null ? null : Number(x.hours) })), err: null });
    })();
    return () => { stale = true; };
  }, [open, key, s.coach, period.f, period.t]);
  const cur = loaded?.key === key ? loaded : null;
  const list = cur?.list ?? null;
  const err = cur?.err ?? null;
  const head = (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      <div style={{ flex: '1 1 0', minWidth: 0, overflowWrap: 'anywhere' }}>
        <b style={{ overflowWrap: 'anywhere' }}>{s.coach}</b>
        <div className="ks-muted" style={{ fontSize: 13, marginTop: 2 }}>{sub}</div>
      </div>
      {end && <span style={{ flex: 'none' }}>{end}</span>}
    </div>
  );
  if (s.trainings === 0) return <div className="ks-card">{head}</div>;
  return (
    <details className="ks-card" open={open}>
      <summary className="ks-disclosure" aria-expanded={open} onClick={e => { e.preventDefault(); setOpen(o => !o); }}>{head}</summary>
      {open && (err ? <p className="error">{err}</p> : (
        <div className="ks-held-list" aria-busy={!list} role={!list ? 'status' : undefined} aria-label={!list ? tr('Загрузка') : undefined}>
          {!list ? Array.from({ length: Math.min(s.trainings, 500) }, (_, i) => (
            <div className="ks-held-row" aria-hidden="true" key={i}>
              <span><i className="ks-held-line date" /></span>
              {s.hours !== null && <b><i className="ks-held-line hrs" /></b>}
            </div>
          )) : <ul>{list.map(x => (
            <li className="ks-held-row" key={x.id}>
              <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{fmtShort(x.held_on)} · {x.group_label}</span>
              {s.hours !== null && x.hours ? <b>{fmtHours(x.hours)}</b> : null}
            </li>
          ))}</ul>}
        </div>
      ))}
    </details>
  );
}
