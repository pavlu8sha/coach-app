import { useEffect, useMemo, useState } from 'react';
import { errMsg, fmtDate } from '../lib/coach';
import { canonicalLocation, useBranchNames } from '../lib/branches';
import { statusLabel, statusTone } from '../lib/playerStatus';
import { supabase } from '../lib/supabase';
import { EmptyState, Pill } from '../ui/components';
import { Failure, Loading } from './Message';
import { gel, monthName } from './MonthPayments';
import { useNavState } from '../nav';
import { tr, trn } from '../i18n';

/** Строка club_dues() (0286): одно открытое обязательство игрока. */
export interface DueRow {
  player_id: string; full_name: string; player_status: string; group_name: string | null;
  kind: string; ref_id: string; detail: string | null; extra: string | null; on_date: string | null; location: string | null;
  due: number; paid: number; debt: number;
}

/** Направления в порядке «Приема оплат». */
export const KINDS = ['sub', 'eq', 'ind', 'extra', 'visit', 'own_visit', 'camp', 'match', 'event', 'club_event'] as const;
export const kindLabel = (k: string): string => ({
  sub: tr('Абонемент'), eq: tr('Экипировка'), ind: tr('Индивидуальные и вратари'), extra: tr('Дополнительные тренировки'),
  visit: tr('Доп. посещения'), own_visit: tr('Оплата за визит'), camp: tr('Сборы'), match: tr('Взносы матчей'),
  event: tr('Взносы событий'), club_event: tr('Мероприятия'),
} as Record<string, string>)[k] ?? k;

const EVENT_KIND: Record<string, () => string> = { championship: () => tr('Чемпионат'), festival: () => tr('Фестиваль'), cup: () => tr('Кубок') };
const NO_GROUP = '\u0000none';
const NO_BRANCH = '\u0000none';

/** Что именно должен игрок: месяц абонемента, заказ, занятие, сбор, матч. */
export function dueTitle(r: DueRow): string {
  const day = r.on_date ? fmtDate(r.on_date) : '';
  switch (r.kind) {
    case 'sub': return r.on_date ? monthName(r.on_date) : tr('Абонемент');
    case 'eq': return [r.detail || tr('Заказ'), day].filter(Boolean).join(' · ');
    case 'ind': return [r.detail === 'gk' ? tr('Вратари') : tr('Индивидуальное'), day].filter(Boolean).join(' ');
    case 'extra': return [tr('Доп. тренировка {x}', { x: day }), r.location].filter(Boolean).join(' · ');
    case 'visit': return [tr('Доп. посещение'), day, r.detail].filter(Boolean).join(' · ');
    case 'own_visit': return [tr('Оплата за визит'), day, r.detail].filter(Boolean).join(' · ');
    case 'match': return [day, r.detail || tr('Матч'), r.extra === 'friendly' ? tr('товарищеская игра') : null].filter(Boolean).join(' · ');
    case 'event': return [r.detail || tr('Событие'), r.extra ? EVENT_KIND[r.extra]?.() : null, day].filter(Boolean).join(' · ');
    default: return [r.detail, day].filter(Boolean).join(' · ');
  }
}

// 0286 возвращает в location как филиалы, так и места занятий, сборов и мероприятий.
const branchOfRow = (r: DueRow, names: readonly string[]) =>
  (r.kind === 'sub' || r.kind === 'eq' || r.kind === 'extra' || r.kind === 'visit' || r.kind === 'own_visit')
    ? names.find(b => b === canonicalLocation(r.location ?? '')) ?? NO_BRANCH
    : NO_BRANCH;
const groupOfRow = (r: DueRow) => r.group_name ?? NO_GROUP;

/** Итоги по направлениям: сумма остатка и число игроков. */
export function totalsByKind(rows: DueRow[]): { kind: string; debt: number; players: number }[] {
  return KINDS.map(k => {
    const xs = rows.filter(r => r.kind === k);
    return { kind: k as string, debt: xs.reduce((s, r) => s + r.debt, 0), players: new Set(xs.map(r => r.player_id)).size };
  }).filter(x => x.debt > 0);
}

// «Все долги»: все открытые долги клуба по всем направлениям в одном месте (#269, решение владельца 01.12.2026; docs/CLUB_DUES_ACCEPTANCE.md).
// Только чтение: деньги принимаются в «Прием оплат», где у игрока те же строки.
export default function AllDebts() {
  const [rows, setRows] = useState<DueRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [kind, setKind] = useNavState('ad.kind', '');
  const [group, setGroup] = useNavState('ad.group', '');
  const branchNames = useBranchNames();
  const [storedBranch, setBranch] = useNavState('ad.branch', '');
  // Старые названия филиалов распознаем; сохраненная площадка больше не фильтр.
  const branch = storedBranch === NO_BRANCH ? NO_BRANCH : branchNames.find(b => b === canonicalLocation(storedBranch)) ?? '';
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      const r = await supabase.rpc('club_dues');
      if (!live) return;
      // ошибка загрузки — не «долгов нет»: показываем ошибку и повтор (#701)
      if (r.error) return setError(r.error.message.includes('Could not find the function') ? tr('Сводка долгов еще не установлена в базе (миграция 0286).') : errMsg(r.error));
      setRows(((r.data ?? []) as DueRow[]).map(x => ({ ...x, due: Number(x.due), paid: Number(x.paid), debt: Number(x.debt) })));
    })();
    return () => { live = false; };
  }, [reload]);

  const shown = useMemo(() => (rows ?? []).filter(r => (!kind || r.kind === kind) && (!group || groupOfRow(r) === group) && (!branch || branchOfRow(r, branchNames) === branch)), [rows, kind, group, branch, branchNames]);
  const players = useMemo(() => {
    const m = new Map<string, { id: string; name: string; status: string; group: string | null; debt: number; items: DueRow[] }>();
    shown.forEach(r => {
      const p = m.get(r.player_id) ?? { id: r.player_id, name: r.full_name, status: r.player_status, group: r.group_name, debt: 0, items: [] };
      p.debt += r.debt;
      p.items.push(r);
      m.set(r.player_id, p);
    });
    return [...m.values()].sort((a, b) => b.debt - a.debt || a.name.localeCompare(b.name));
  }, [shown]);

  if (error) return <Failure embedded title={tr('Все долги')} text={error} onRetry={() => { setError(null); setRows(null); setReload(n => n + 1); }} />;
  if (!rows) return <Loading title={tr('Все долги')} bar />;

  const groups = [...new Set(rows.map(groupOfRow))].sort((a, b) => (a === NO_GROUP ? 1 : b === NO_GROUP ? -1 : a.localeCompare(b)));
  const total = shown.reduce((s, r) => s + r.debt, 0);
  const byKind = totalsByKind(shown);

  return (
    <div>
      <div className="two">
        <select className="ks-select" aria-label={tr('Направление')} value={kind} onChange={e => setKind(e.target.value)}>
          <option value="">{tr('Все направления')}</option>
          {KINDS.map(k => <option key={k} value={k}>{kindLabel(k)}</option>)}
        </select>
        <select className="ks-select" aria-label={tr('Группа')} value={group} onChange={e => setGroup(e.target.value)}>
          <option value="">{tr('Все группы')}</option>
          {groups.map(g => <option key={g} value={g}>{g === NO_GROUP ? tr('Без группы') : g}</option>)}
        </select>
      </div>
      <select className="ks-select" aria-label={tr('Филиал')} value={branch} onChange={e => setBranch(e.target.value)}>
        <option value="">{tr('Все филиалы')}</option>
        {branchNames.map(b => <option key={b} value={b}>{b}</option>)}
        <option value={NO_BRANCH}>{tr('Не определен')}</option>
      </select>
      {players.length === 0 ? (
        <EmptyState icon="users" title={tr('Долгов нет')} text={tr('По выбранным условиям открытых долгов нет.')} />
      ) : (
        <>
          <div className="ks-card" aria-label={tr('Итого')}>
            <div className="ks-line">
              <b>{tr('Всего к получению')}</b>
              <Pill tone="danger" dot>{gel(total)}</Pill>
            </div>
            <div className="ks-muted" style={{ fontSize: 13 }}>{tr('Должны: {n} {word}', { n: players.length, word: trn(players.length, ['игрок', 'игрока', 'игроков'], ['player', 'players']) })}</div>
            {byKind.map(k => (
              <div className="ks-line" key={k.kind} style={{ fontSize: 14, marginTop: 4 }}>
                <span>{kindLabel(k.kind)} <span className="ks-muted">· {k.players}</span></span>
                <span>{gel(k.debt)}</span>
              </div>
            ))}
          </div>
          {players.map(p => (
            <div className="ks-card" key={p.id}>
              <div className="ks-line">
                <b style={{ overflowWrap: 'anywhere' }}>{p.name}</b>
                <Pill tone="danger" dot>{gel(p.debt)}</Pill>
              </div>
              <div className="ks-muted" style={{ fontSize: 13 }}>
                {[p.group ?? tr('Без группы'), tr('позиций: {n}', { n: p.items.length })].join(' · ')}
                {p.status !== 'active' && <> <Pill tone={statusTone(p.status)}>{statusLabel(p.status)}</Pill></>}
              </div>
              <button type="button" className="ks-btn secondary sm" style={{ marginTop: 8 }} aria-expanded={open === p.id} onClick={() => setOpen(open === p.id ? null : p.id)}>
                {open === p.id ? tr('Свернуть') : tr('Подробнее')}
              </button>
              {open === p.id && (
                <ul style={{ listStyle: 'none', padding: 0, margin: '8px 0 0' }}>
                  {p.items.map(r => (
                    <li key={r.kind + r.ref_id} style={{ padding: '6px 0', borderTop: '1px solid var(--ks-line, #e5e7eb)' }}>
                      <div className="ks-line"><span>{kindLabel(r.kind)}: {dueTitle(r)}</span><b>{gel(r.debt)}</b></div>
                      {r.paid > 0 && <div className="ks-muted" style={{ fontSize: 13 }}>{tr('Внесено {x} из {x2}', { x: gel(r.paid), x2: gel(r.due) })}</div>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
          <p className="ks-muted" style={{ fontSize: 13 }}>{tr('Принять оплату можно в «Прием оплат»: там у игрока те же долги.')}</p>
        </>
      )}
    </div>
  );
}
