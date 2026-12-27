import { useEffect, useState } from 'react';
import { tr } from '../i18n';
import { sortGroups } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { BackNav } from '../ui/nav';
import { useNavState } from '../nav';
import { ListRow, Pill, SearchInput, Segmented, SkeletonRows } from '../ui/components';

interface Group { id: string; name: string }
interface Player extends Group { group_id: string | null; child_active: boolean; linked: boolean }
interface Team extends Group { players: Player[]; children: number; linked: number }
type Filter = 'all' | 'linked' | 'missing';

function named(row: unknown): row is Group {
  return !!row && typeof row === 'object' && 'id' in row && typeof row.id === 'string' && !!row.id
    && 'name' in row && typeof row.name === 'string';
}

// Do not silently turn a truncated or inconsistent response into a coverage figure.
function teamsFrom(data: { groups?: unknown; players?: unknown } | null): Team[] {
  if (!Array.isArray(data?.groups) || !Array.isArray(data.players)) throw new Error();
  const teams = new Map<string, Team>();
  for (const g of data.groups) {
    if (!named(g) || teams.has(g.id)) throw new Error();
    teams.set(g.id, { ...g, players: [], children: 0, linked: 0 });
  }
  const other: Team = { id: 'none', name: tr('Без группы'), players: [], children: 0, linked: 0 };
  const seen = new Set<string>();
  for (const p of data.players) {
    if (!named(p) || seen.has(p.id) || !('linked' in p) || typeof p.linked !== 'boolean' || !('group_id' in p)) throw new Error();
    if (!('child_active' in p) || typeof p.child_active !== 'boolean' || (p.child_active && !p.linked)) throw new Error();
    seen.add(p.id);
    const group = p.group_id;
    const team = group === null ? other : typeof group === 'string' && teams.get(group);
    if (!team) throw new Error();
    team.players.push({ id: p.id, name: p.name, group_id: team === other ? null : team.id, linked: p.linked, child_active: p.child_active });
    if (p.child_active) team.children++;
    if (p.linked) team.linked++;
  }
  const sorted = sortGroups([...teams.values()]);
  if (other.players.length) sorted.push(other);
  return sorted;
}

function TeamBlock({ team, visible, expanded }: { team: Team; visible: Player[]; expanded: boolean }) {
  const [open, setOpen] = useState(expanded);
  return (
    <details className="ks-group" open={open} onToggle={e => setOpen(e.currentTarget.open)}>
      <summary>
        <div className="ks-line">
          <b style={{ overflowWrap: 'anywhere', minWidth: 0 }}>{team.name}</b>
          <span className="muted">{tr('Активных игроков: {n}', { n: team.players.length })}</span>
        </div>
        <div className="coverage-counts">
          <span>{tr('С родителем')} · <b>{team.linked} / {team.players.length}</b></span>
          <span>{tr('Детский доступ')} · {team.children} / {team.players.length}</span>
        </div>
      </summary>
      {open && (visible.length ? visible.map(p => (
        <ListRow key={p.id} title={p.name} sub={[p.child_active ? tr('Детский доступ активен') : tr('Нет детского доступа')]} end={p.linked
          ? <Pill tone="success" dot>{tr('Есть привязка')}</Pill>
          : <Pill tone="warning" dot>{tr('Без привязки')}</Pill>} />
      )) : <p className="muted">{tr('Нет активных игроков')}</p>)}
    </details>
  );
}

/** Заглушка на месте сводки, фильтров и групп; та же, пока «Дети без привязки» проверяет права (Players.tsx). */
export function CoverageLoading() {
  return (
    <div role="status" aria-label={tr('Загрузка')}>
      <SkeletonRows count={1} card />
      <SkeletonRows count={5} avatar={false} bar />
    </div>
  );
}

const standaloneScope = () => true;

export default function GuardianCoverage({ back, isScopeActive = standaloneScope, fromRequests = false }: { back: () => void; isScopeActive?: () => boolean; fromRequests?: boolean }) {
  const [teams, setTeams] = useState<Team[] | null>(null);
  const [error, setError] = useState(false);
  const [version, setVersion] = useState(0);
  // State belongs to this one coverage navigation entry, not the Players list.
  // No persistence: a child's search/name stays in memory only.
  const [filter, setFilter] = useNavState<Filter>('coverage.filter', fromRequests ? 'missing' : 'all');
  const [group, setGroup] = useNavState('coverage.group', '');
  const [child, setChild] = useNavState('coverage.child', '');
  const [search, setSearch] = useNavState('coverage.search', '');

  useEffect(() => {
    let active = true;
    async function load() {
      if (!isScopeActive()) return;
      const result = await supabase.rpc('player_access_coverage');
      if (!active || !isScopeActive()) return;
      if (result.error) throw result.error;
      const rows = teamsFrom(result.data);
      if (active && isScopeActive()) {
        setGroup(id => rows.some(t => t.id === id) ? id : '');
        setTeams(rows);
      }
    }
    void load().catch(() => { if (active && isScopeActive()) setError(true); });
    return () => { active = false; };
  }, [version, isScopeActive, setGroup]);

  const reload = () => {
    setTeams(null);
    setError(false);
    setVersion(v => v + 1);
  };
  const selected = (teams ?? []).filter(t => !group || t.id === group);
  const total = selected.reduce((n, t) => n + t.players.length, 0);
  const linked = selected.reduce((n, t) => n + t.linked, 0);
  const children = selected.reduce((n, t) => n + t.children, 0);
  const needle = search.trim().toLowerCase();
  const filtering = filter !== 'all' || !!child || !!needle;
  const shown = selected.map(team => ({
    team,
    visible: team.players.filter(p => (filter === 'all' || p.linked === (filter === 'linked')) && (!child || p.child_active === (child === 'active')) && p.name.toLowerCase().includes(needle)),
  })).filter(x => !filtering || x.visible.length);

  return (
    <main className={fromRequests ? 'page guardian-coverage ks-calm' : 'page guardian-coverage'}>
      <BackNav managed onBack={back} />
      <h1>{fromRequests ? tr('Игроки · Привязки родителей') : tr('Привязки родителей')}</h1>
      {error ? <section className="ks-card">
        <p role="alert">{tr('Не удалось загрузить привязки родителей.')}</p>
        <button className="ks-btn" type="button" onClick={reload}>{tr('Повторить')}</button>
      </section> : !teams ? <CoverageLoading /> : <>
        <section className="ks-card">
          <div className="ks-line">
            <strong>{tr('Привязано')} · {linked} / {total}</strong>
            <button type="button" className="link-btn" onClick={reload}>{tr('Обновить')}</button>
          </div>
          <strong>{tr('Детский доступ')} · {children} / {total}</strong>
          <p className="muted note">{tr('Детский доступ учитывается после активации, пока действует согласие родителя.')}</p>
          <p className="muted note">{tr('Считаем активных игроков, у которых есть хотя бы один родитель с действующим доступом.')}</p>
        </section>
        <label className="ks-label" htmlFor="coverage-group">{tr('Группа')}</label>
        <select className="ks-select" id="coverage-group" value={group} onChange={e => setGroup(e.target.value)}>
          <option value="">{tr('Все группы')}</option>
          {teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
        <label className="ks-label" htmlFor="coverage-child">{tr('Детский доступ')}</label>
        <select className="ks-select" id="coverage-child" value={child} onChange={e => setChild(e.target.value)}>
          <option value="">{tr('Все')}</option>
          <option value="active">{tr('Детский доступ активен')}</option>
          <option value="missing">{tr('Нет детского доступа')}</option>
        </select>
        <SearchInput label={tr('Поиск игроков')} value={search} onChange={setSearch} placeholder={tr('Имя или фамилия')} />
        <Segmented mode="filter" value={filter} onChange={setFilter} label={tr('Статус привязки')} items={[
          { value: 'all', label: tr('Все') },
          { value: 'linked', label: tr('Привязаны') },
          { value: 'missing', label: tr('Без привязки') },
        ]} />
        {filtering && <p role="status" className="muted note">{tr('Найдено игроков: {n}', { n: shown.reduce((n, x) => n + x.visible.length, 0) })}</p>}
        {!shown.length && <p>{filtering ? tr('Никого не нашли') : tr('Нет активных игроков')}</p>}
        {shown.map(({ team, visible }) => (
          <TeamBlock key={[team.id, filter, child, group, !!needle].join(':')} team={team} visible={visible} expanded={filtering || !!group} />
        ))}
      </>}
    </main>
  );
}
