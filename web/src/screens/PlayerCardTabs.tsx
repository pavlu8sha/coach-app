import { useEffect, useState } from 'react';
import { coachError, fmtDate, plural, errMsg } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { EmptyState, Pill } from '../ui/components';
import { Loading } from './Message';
import PointsLedger from './PointsLedger';
import { formatGroupedClubAmount as gel } from '../lib/currency';
import { isCancelled, issueUnits, lastStatusDate, orderDue, orderStatusLabel, useEquipmentRequirement, type StatusEvent } from '../lib/equipment';
import { tr } from '../i18n';

// Вкладки карточки игрока (только просмотр; платежи — вкладки «Абонемент» и «К оплате»). Каждая вкладка читает свои таблицы по player_id.
function useRows<T>(load: () => PromiseLike<{ data: unknown; error: { message: string } | null }>, deps: unknown[]) {
  const [rows, setRows] = useState<T[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setRows(null);
    setError(null);
    void load().then(r => (r.error ? setError(errMsg(r.error)) : setRows((r.data ?? []) as T[])));
  }, deps); // eslint-disable-line react-hooks/exhaustive-deps
  return { rows, error };
}
const Err = ({ text }: { text: string }) => <p className="error">{coachError(text)}</p>;

interface Ind { session_id: string; amount: number; paid: boolean; attended: boolean | null; individual_sessions: { starts_at: string; goalkeepers: boolean; topic: string | null } | null }
interface Ext { session_id: string; paid: boolean; paid_amount: number | null; attended: boolean | null; extra_sessions: { starts_on: string; amount: number; place: string | null } | null }

export function SessionsTab({ playerId }: { playerId: string }) {
  const ind = useRows<Ind>(() => supabase.from('individual_bookings').select('session_id, amount, paid, attended, individual_sessions(starts_at, goalkeepers, topic)').eq('player_id', playerId).limit(300), [playerId]);
  const ext = useRows<Ext>(() => supabase.from('extra_bookings').select('session_id, paid, paid_amount, attended, extra_sessions(starts_on, amount, place)').eq('player_id', playerId).limit(300), [playerId]);
  if (ind.error || ext.error) return <Err text={(ind.error ?? ext.error)!} />;
  if (!ind.rows || !ext.rows) return <Loading />;
  const items = [
    ...ind.rows.filter(b => b.individual_sessions).map(b => ({ key: 'i' + b.session_id, date: b.individual_sessions!.starts_at.slice(0, 10), title: b.individual_sessions!.goalkeepers ? tr('Вратари') : tr('Индивидуальное'), sub: b.individual_sessions!.topic, due: Number(b.amount), paid: b.paid, attended: b.attended })),
    ...ext.rows.filter(b => b.extra_sessions).map(b => ({ key: 'e' + b.session_id, date: b.extra_sessions!.starts_on, title: tr('Дополнительная тренировка'), sub: b.extra_sessions!.place, due: Number(b.extra_sessions!.amount), paid: b.paid, attended: b.attended })),
  ].sort((a, b) => b.date.localeCompare(a.date));
  if (items.length === 0) return <EmptyState icon="users" title={tr('Занятий нет')} text={tr('Игрок не записан на индивидуальные, вратарские и дополнительные тренировки.')} />;
  return (
    <>
      <p className="muted" style={{ marginBottom: 8 }}>{tr('Всего: {n} · не оплачено: {unpaid}', { n: items.length, unpaid: items.filter(i => !i.paid && i.due > 0).length })}</p>
      {items.map(i => (
        <div className="ks-card" key={i.key}>
          <div className="ks-line pin-end ks-player-payment"><b>{fmtDate(i.date)} · {i.title}</b><Pill tone={i.paid ? 'success' : i.due > 0 ? 'danger' : 'neutral'} dot>{i.paid ? tr('Оплачено') : i.due > 0 ? gel(i.due) : tr('Без оплаты')}</Pill></div>
          <div className="ks-muted" style={{ fontSize: 13 }}>{[i.sub, i.attended === true ? tr('был') : i.attended === false ? tr('не был') : null].filter(Boolean).join(' · ')}</div>
        </div>
      ))}
    </>
  );
}

interface Ord { id: string; ordered_on: string | null; total: number; paid: number; installment: boolean; number: string | null; status: string; equipment_order_status_history: StatusEvent[]; equipment_order_lines: { kit: string; size: string | null; quantity: number }[]; equipment_issues: { kit: string; issued_on: string }[] }

// staff: администратору и тренеру требование к форме не показываем, оно написано для родителя
export function EquipmentTab({ playerId, staff = false }: { playerId: string; staff?: boolean }) {
  const requirement = useEquipmentRequirement();
  const { rows, error } = useRows<Ord>(() => supabase.from('equipment_orders').select('id, ordered_on, total, paid, installment, number, status, equipment_order_status_history(status, changed_at, changed_by_name), equipment_order_lines(kit, size, quantity), equipment_issues(kit, issued_on)').eq('player_id', playerId).order('ordered_on', { ascending: false }), [playerId]);
  if (error) return <Err text={error} />;
  if (!rows) return <Loading />;
  const note = staff || !requirement ? null : <p className="ks-callout" style={{ marginTop: 0, whiteSpace: 'pre-line' }}>{requirement.split('\n').map(line => tr(line)).join('\n')}</p>;
  if (rows.length === 0) return <>{note}<EmptyState icon="box" title={tr('Заказов нет')} text={tr('У игрока нет заказов экипировки.')} /></>;
  const playerNumber = [...rows].filter(o => !isCancelled(o)).sort((x, y) => (y.ordered_on ?? '').localeCompare(x.ordered_on ?? '')).map(o => (o.number ?? '').trim()).find(Boolean);
  return (
    <>
      {note}
      {playerNumber && <p style={{ marginBottom: 8 }}>{tr('Номер игрока:')} <b>{playerNumber}</b></p>}
      {rows.map(o => {
        const kits = [...new Set(o.equipment_order_lines.map(l => l.kit))];
        const { issued, total: units, full } = issueUnits(o.equipment_order_lines, o.equipment_issues);
        const left = orderDue(o); // у отмененного заказа к оплате 0 (0185)
        const pill = isCancelled(o)
          ? <Pill tone="neutral" dot>{Number(o.paid) > 0 ? tr('Отменен, оплачено {x}', { x: gel(Number(o.paid)) }) : tr('Отменен')}</Pill>
          : <Pill tone={left <= 0 ? 'success' : 'danger'} dot>{left <= 0 ? tr('Оплачен') : tr('{x} из {x2}', { x: gel(Number(o.paid)), x2: gel(Number(o.total)) })}</Pill>;
        return (
          <div className="ks-card" key={o.id}>
            <div className="ks-line pin-end ks-player-payment"><b>{kits.join(' + ') || tr('Заказ')}</b>{pill}</div>
            <div className="ks-muted" style={{ fontSize: 13 }}>{[o.ordered_on ? fmtDate(o.ordered_on) : tr('без даты'), o.number ? `№ ${o.number}` : null, o.installment ? tr('рассрочка') : null].filter(Boolean).join(' · ')}</div>
            <div className="ks-muted" style={{ fontSize: 13 }}>{tr('Статус:')} <b>{orderStatusLabel(o.status)}</b>{lastStatusDate(o.equipment_order_status_history) ? tr(' · с {x}', { x: fmtDate(lastStatusDate(o.equipment_order_status_history) as string) }) : ''}</div>
            <div className="ks-muted" style={{ fontSize: 13 }}>{tr('Выдано: {issued} из {units}', { issued, units })}{full ? tr(' (все)') : ''}</div>
          </div>
        );
      })}
    </>
  );
}

interface Mp { played: boolean; goals: number; matches: { played_on: string; team: string; opponent: string | null; goals_for: number | null; goals_against: number | null } | null }

export function MatchesTab({ playerId }: { playerId: string }) {
  const { rows, error } = useRows<Mp>(() => supabase.from('match_players').select('played, goals, matches(played_on, team, opponent, goals_for, goals_against)').eq('player_id', playerId).limit(300), [playerId]);
  if (error) return <Err text={error} />;
  if (!rows) return <Loading />;
  const list = rows.filter(r => r.matches && (r.played || r.goals > 0)).sort((a, b) => b.matches!.played_on.localeCompare(a.matches!.played_on));
  if (list.length === 0) return <EmptyState icon="trophy" title={tr('Матчей нет')} text={tr('Игрок еще не выходил в матчах.')} />;
  const goals = list.reduce((s, r) => s + Number(r.goals), 0);
  return (
    <>
      <p className="muted" style={{ marginBottom: 8 }}>{tr('Матчей: {n} · голов: {goals}', { n: list.filter(r => r.played).length, goals })}</p>
      {list.map((r, i) => {
        const m = r.matches!;
        const score = m.goals_for !== null && m.goals_against !== null ? `${m.goals_for}:${m.goals_against}` : '—';
        return (
          <div className="ks-card" key={i}>
            <div className="ks-line ks-head-badge"><b>{fmtDate(m.played_on)} · {m.team}{m.opponent ? ` — ${m.opponent}` : ''}</b><span><Pill tone="primary">{score}</Pill></span></div>
            <div className="ks-muted" style={{ fontSize: 13 }}>{r.played ? tr('играл') : tr('не играл')}{r.goals > 0 ? tr(' · голов: {goals}', { goals: r.goals }) : ''}</div>
          </div>
        );
      })}
    </>
  );
}

export function PointsTab({ playerId }: { playerId: string }) {
  return <PointsLedger playerId={playerId} showEmpty />;
}
