import { useEffect, useRef, useState } from 'react';
import { errMsg, fmtDate } from '../lib/coach';
import { canonicalLocation } from '../lib/branches';
import { supabase } from '../lib/supabase';
import { ListRow, Pill } from '../ui/components';
import { Loading } from './Message';
import { formatGroupedClubAmount as gel } from '../lib/currency';
import { tr } from '../i18n';

// Абонементы месяца по группам (#1356, 0444). Условия Г1-Г8: docs/acceptance/owner-subscription-groups-1356.md.
// Группа — та, что записана в абонементе. Платеж относится к месяцу, за который внесен. Считает и пускает только сервер.
interface Op { id: string; paid_on: string; amount: number; method: string | null }
interface Row { id: string; player_name: string; due: number; paid: number; closed: boolean; ops: Op[] }
interface Grp { group_id: string | null; group_name: string | null; count: number; due_sum: number; paid_sum: number; left_sum: number; over_sum: number; closed_count: number; rows: Row[] }
interface Info { left_sum: number; over_sum: number; groups: Grp[] }
/** Филиал группы (groups.location), как в разрезе «Поступлений» (income_dims). null: филиалы не прочитаны. */
type Branches = Map<string, string> | null;
const NO_BRANCH = '';
type State = { kind: 'loading' } | { kind: 'ready'; info: Info; branches: Branches } | { kind: 'absent' } | { kind: 'error'; text: string };

function Player({ row }: { row: Row }) {
  const left = Math.max(Number(row.due) - Number(row.paid), 0);
  return (
    <li style={{ padding: '6px 0' }}>
      <div className="ks-line">
        <b style={{ overflowWrap: 'anywhere' }}>{row.player_name}</b>
        {row.closed ? <Pill tone="neutral">{tr('Закрыт вручную')}</Pill> : <Pill tone={left > 0 ? 'danger' : 'success'}>{left > 0 ? tr('Осталось {x}', { x: gel(left) }) : tr('Оплачено')}</Pill>}
      </div>
      <div className="ks-muted" style={{ fontSize: 13 }}>{tr('Начислено {x}, получено {y}', { x: gel(Number(row.due)), y: gel(Number(row.paid)) })}</div>
      {row.ops.map(o => <div key={o.id} className="ks-muted" style={{ fontSize: 13 }}>{fmtDate(o.paid_on)} · {gel(Number(o.amount))}{o.method ? ` · ${tr(o.method)}` : ''}</div>)}
    </li>
  );
}

function GroupCard({ g, branch }: { g: Grp; branch: string | null }) {
  const [open, setOpen] = useState(false);
  const name = g.group_name ?? tr('Группа не записана');
  return (
    <section className="ks-card" aria-label={name}>
      <div className="ks-line"><b style={{ overflowWrap: 'anywhere' }}>{name}</b><Pill tone={Number(g.left_sum) > 0 ? 'danger' : 'success'}>{tr('Осталось {x}', { x: gel(Number(g.left_sum)) })}</Pill></div>
      {branch !== null && <p className="ks-muted" style={{ margin: '4px 0 0' }}>{tr('Филиал')}: {branch || tr('Не определен')}</p>}
      <p className="ks-muted" style={{ margin: '4px 0' }}>{tr('Начислено {x}, получено {y}', { x: gel(Number(g.due_sum)), y: gel(Number(g.paid_sum)) })}</p>
      {(Number(g.over_sum) > 0 || g.closed_count > 0) && (
        <p className="ks-muted" style={{ margin: '4px 0', fontSize: 13 }}>
          {[Number(g.over_sum) > 0 ? tr('Переплата {x}', { x: gel(Number(g.over_sum)) }) : null, g.closed_count > 0 ? tr('Закрыто вручную: {n}', { n: g.closed_count }) : null].filter(Boolean).join(' · ')}
        </p>
      )}
      <button type="button" className="ks-btn secondary sm" style={{ width: 'auto' }} aria-expanded={open} aria-label={open ? tr('Скрыть игроков: {x}', { x: name }) : tr('Показать игроков: {x}', { x: name })} onClick={() => setOpen(v => !v)}>
        {open ? tr('Скрыть игроков') : tr('Игроки: {n}', { n: g.rows.length })}
      </button>
      {open && <ul style={{ listStyle: 'none', margin: '8px 0 0', padding: 0 }}>{g.rows.map(r => <Player key={r.id} row={r} />)}</ul>}
    </section>
  );
}

/** Раскрывается по кнопке: до нажатия ничего не загружается. Вызывающий ставит key={month}. */
export default function OwnerSubsGroups({ month }: { month: string }) {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [reload, setReload] = useState(0);
  const [picked, setPicked] = useState<string | null>(null); // null: все филиалы
  const token = useRef(0);
  useEffect(() => {
    if (!open) return;
    const my = ++token.current;
    setState({ kind: 'loading' });
    // Филиалы вспомогательные: их сбой не прячет суммы. Строка «Группа не записана» филиала не получает.
    const branches = Promise.resolve(supabase.from('groups').select('id, location')).then(
      b => (b.error ? null : new Map(((b.data ?? []) as { id: string; location: string | null }[]).map(x => [x.id, x.location?.trim() ? canonicalLocation(x.location) : NO_BRANCH]))), () => null);
    void Promise.all([supabase.rpc('owner_income_subscription_groups', { p_month: month }), branches]).then(
      ([r, b]) => {
        if (my !== token.current) return;
        if (r.error) return setState(r.error.code === 'PGRST202' ? { kind: 'absent' } : { kind: 'error', text: errMsg(r.error) });
        setState({ kind: 'ready', info: r.data as Info, branches: b });
      },
      e => { if (my === token.current) setState({ kind: 'error', text: errMsg(e) }); },
    );
    return () => { token.current += 1; };
  }, [open, month, reload]);
  const branchOf = (g: Grp) => (state.kind === 'ready' && state.branches ? (g.group_id && state.branches.get(g.group_id)) || NO_BRANCH : null);
  const all = state.kind === 'ready' ? state.info.groups : [];
  const names = state.kind === 'ready' && state.branches ? [...new Set(all.map(g => branchOf(g) ?? NO_BRANCH))].sort((a, b) => (a === NO_BRANCH ? 1 : b === NO_BRANCH ? -1 : a.localeCompare(b))) : [];
  const chosen = picked !== null && names.includes(picked) ? picked : null; // филиала нет в этом месяце: показываем все
  const shown = chosen === null ? all : all.filter(g => branchOf(g) === chosen);
  const sum = (key: 'due_sum' | 'paid_sum' | 'left_sum') => shown.reduce((n, g) => n + Number(g[key]), 0);
  return (
    <>
      <button type="button" className="ks-btn secondary" style={{ margin: '8px 0' }} aria-expanded={open} onClick={() => setOpen(v => !v)}>{open ? tr('Скрыть группы') : tr('По группам')}</button>
      {open && state.kind === 'loading' && <Loading />}
      {open && state.kind === 'absent' && <p className="ks-muted" role="note">{tr('Раздел еще не установлен в базе (миграция 0444).')}</p>}
      {open && state.kind === 'error' && (
        <>
          <p className="error" role="alert">{state.text}</p>
          <button type="button" className="ks-btn secondary" onClick={() => setReload(n => n + 1)}>{tr('Повторить')}</button>
        </>
      )}
      {open && state.kind === 'ready' && (state.info.groups.length === 0 ? <p className="ks-muted">{tr('Абонементов за этот месяц нет.')}</p> : (
        <>
          {names.length > 1 && (
            <label className="field">{tr('Филиал')}
              <select value={chosen === null ? 'all' : `b:${chosen}`} onChange={e => setPicked(e.target.value === 'all' ? null : e.target.value.slice(2))}>
                <option value="all">{tr('Все филиалы')}</option>
                {names.map(n => <option key={n} value={`b:${n}`}>{n || tr('Не определен')}</option>)}
              </select>
            </label>
          )}
          <ListRow title={tr('Осталось получить за месяц')} sub={chosen === null ? undefined : [tr('Начислено {x}, получено {y}', { x: gel(sum('due_sum')), y: gel(sum('paid_sum')) })]} end={<b>{gel(chosen === null ? Number(state.info.left_sum) : sum('left_sum'))}</b>} />
          {state.branches === null && <p className="ks-muted" role="note">{tr('Филиалы групп не загрузились, суммы показаны без них.')}</p>}
          {shown.map(g => <GroupCard key={g.group_id ?? 'none'} g={g} branch={branchOf(g)} />)}
          <p className="ks-muted" role="note" style={{ margin: '4px 0' }}>{tr('Группа указана по абонементу этого месяца, а не по нынешней группе игрока. Филиал указан по этой группе, как в «Поступлениях»; место приема денег на него не влияет.')}</p>
        </>
      ))}
    </>
  );
}
