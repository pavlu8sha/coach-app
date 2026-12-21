import { useEffect, useState } from 'react';
import { useNavState } from '../nav';
import { supabase } from '../lib/supabase';
import { EmptyState, ListRow, Pill, Segmented } from '../ui/components';
import MatchResultRow from '../ui/MatchResultRow';
import { firstRecordDate, participation, type Part } from '../lib/parentMatches';
import { Failure, Loading } from './Message';
import type { ChildPlayer } from './ChildHome';
import { errMsg } from '../lib/coach';
import { loadPlayerSex, type Sex } from '../lib/playerSex';
import { tr } from '../i18n';

interface Match { id: string; team: string; played_on: string; opponent: string | null; goals_for: number | null; goals_against: number | null }
type Filter = 'upcoming' | 'past';
interface Invite { event_id: string; event_date: string; event_time: string | null; event_type: string; title: string | null; event_status: string }

const fmtDate = (iso: string) => iso.split('-').reverse().join('.');
const today = () => new Date().toLocaleDateString('en-CA');

// Матчи группы ребенка: предстоящие и результаты, с его участием и голами.
export default function ChildMatches({ player }: { player: ChildPlayer }) {
  const [matches, setMatches] = useState<Match[] | null>(null);
  const [invites, setInvites] = useState<Invite[]>([]); // предстоящие матчи по приглашению или составу (child_calendar, 0298)
  const [parts, setParts] = useState<Map<string, Part>>(new Map());
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useNavState<Filter>('cm.filter', 'upcoming', { persist: { kind: 'enum', values: ['upcoming', 'past'] } });
  const [reload, setReload] = useState(0);
  const [sex, setSex] = useState<Sex | null>(null); // #864: у девочек «Играла / Не играла»

  useEffect(() => {
    void (async () => {
      void loadPlayerSex([player.id]).then(s => setSex(s.get(player.id) ?? null));
      const mp = await supabase.from('match_players').select('match_id, played, goals, best, performance_rating').eq('player_id', player.id);
      if (mp.error) return setError(errMsg(mp.error));
      const map = new Map<string, Part>();
      for (const r of (mp.data ?? []) as { match_id: string; played: boolean; goals: number; best?: boolean; performance_rating?: number | null }[]) map.set(r.match_id, { played: r.played, goals: r.goals, best: r.best, rating: r.performance_rating });
      setParts(map);
      const q = supabase.from('matches').select('id, team, played_on, opponent, goals_for, goals_against').order('played_on', { ascending: false }).limit(100);
      const m = await (player.group ? q.eq('team', player.group) : q.in('id', [...map.keys()]));
      if (m.error) return setError(errMsg(m.error));
      // «Предстоящие»: только матчи, куда ребенка пригласили (или он в составе), а не все матчи команды (правило Павла 18.12)
      const from = today();
      const toD = new Date(); toD.setDate(toD.getDate() + 180);
      const cal = await supabase.rpc('child_calendar', { p_from: from, p_to: toD.toLocaleDateString('en-CA') });
      if (cal.error) return setError(errMsg(cal.error));
      setInvites(((cal.data ?? []) as Invite[]).filter(e => e.event_type === 'match' && !['completed', 'past', 'cancelled'].includes(e.event_status)));
      setMatches((m.data ?? []) as Match[]);
    })();
  }, [player.id, player.group, reload]);

  if (error) return <Failure title={tr('Не удалось загрузить матчи')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  if (!matches) return <Loading />;

  const past = matches.filter(m => m.goals_for !== null && m.goals_against !== null);
  const firstOn = firstRecordDate(matches.filter(m => parts.has(m.id)).map(m => m.played_on));
  const mine = (m: Match) => { const r = parts.get(m.id); return [{ status: participation(r, m.played_on, firstOn), goals: r?.goals, best: r?.best, rating: r?.rating, sex }]; };
  return (
    <main className="page">
      <h1>{tr('Матчи')}</h1>
      <Segmented mode="filter" label={tr('Фильтр матчей')} value={filter} onChange={setFilter} items={[{ value: 'upcoming', label: tr('Предстоящие') }, { value: 'past', label: tr('Результаты') }]} />
      {filter === 'upcoming' &&
        (invites.length ? (
          invites.map(e => <ListRow key={e.event_id} title={e.title ?? tr('Соперник уточняется')} sub={[[fmtDate(e.event_date), e.event_time?.slice(0, 5)].filter(Boolean).join(' · ')]} end={<Pill tone={e.event_status === 'confirmed' ? 'success' : 'primary'}>{e.event_status === 'confirmed' ? tr('Подтвержден') : tr('Предстоит')}</Pill>} />)
        ) : (
          <EmptyState icon="trophy" title={tr('Нет ближайших матчей')} text={tr('Когда тебя пригласят на матч, он появится здесь.')} />
        ))}
      {filter === 'past' &&
        (past.length ? (
          past.map(m => <MatchResultRow key={m.id} title={m.opponent ?? tr('Матч')} meta={fmtDate(m.played_on)} gf={m.goals_for} ga={m.goals_against} kids={mine(m)} />)
        ) : (
          <EmptyState icon="trophy" title={tr('Нет результатов')} text={tr('Сыгранных матчей пока нет.')} />
        ))}
    </main>
  );
}
