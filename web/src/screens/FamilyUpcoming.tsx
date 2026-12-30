import { intlZone } from '../lib/clubTime';
import { useEffect, useState } from 'react';
import { dirtyGuard, useNavState, useNavStore } from '../nav';
import { supabase } from '../lib/supabase';
import { canonicalLocation } from '../lib/branches';
import { eventTitle } from '../lib/trainingTitle';
import { tbilisiNow, trainingStarted } from '../lib/extraSessionPhase';
import { locale, tr } from '../i18n';
import { Loading } from './Message';
import { FamilyCompetitionShortcut } from '../ui/FamilyCompetitionShortcut';
import './FamilyUpcoming.css';

interface Entry {
  event_id: string;
  event_type: 'training' | 'match' | 'club_event' | 'camp' | 'competition';
  event_date: string;
  event_time: string | null;
  event_status: string;
  title: string;
  location: string | null;
}
const dayKey = (date: Date) => tbilisiNow(date).day;
const endDay = (today: string) => new Date(Date.parse(today + 'T00:00:00Z') + 7 * 86400000).toISOString().slice(0, 10);
const eventDate = (key: string) => new Date(key + 'T12:00:00Z').toLocaleDateString(locale(), {
  timeZone: 'UTC', day: 'numeric', month: 'short',
});

async function upcoming(player: string, today: string, child = false) {
  const end = endDay(today);
  const args = { p_player: player, p_from: today, p_to: end };
  const sources = child ? [await supabase.rpc('child_calendar', { p_from: today, p_to: end })] : await Promise.all([
    supabase.rpc('parent_calendar', args),
    supabase.rpc('parent_calendar_additions', args),
  ]);
  const events = sources.flatMap(result => {
    if (result.error || !Array.isArray(result.data)) throw new Error('calendar unavailable');
    return result.data as Entry[];
  }).filter(e => (e.event_status === 'upcoming' || (child && ['invited', 'confirmed'].includes(e.event_status))) && e.event_date >= today && e.event_date <= end && !trainingStarted(e));
  // В календаре время матча приходит отдельно в starts_at.
  const ids = [...new Set(events.filter(e => e.event_type === 'match' && !e.event_time && e.event_id.startsWith('match:')).map(e => e.event_id.slice(6)))];
  const times = new Map<string, string>();
  if (!child && ids.length) {
    try {
      const result = await supabase.from('matches').select('id, starts_at').in('id', ids);
      if (!result.error) for (const row of result.data ?? []) {
        if (ids.includes(row.id) && row.starts_at && Number.isFinite(Date.parse(row.starts_at))) {
          times.set(row.id, new Date(row.starts_at).toLocaleTimeString('en-GB', {
            timeZone: intlZone(), hour: '2-digit', minute: '2-digit', hour12: false,
          }));
        }
      }
    } catch { /* Время необязательно: уже полученные разрешенные события остаются. */ }
  }
  return events.map(e => ({
    ...e, time: e.event_time?.slice(0, 5) || (e.event_type === 'match' ? times.get(e.event_id.slice(6)) : undefined),
  })).sort((a, b) => a.event_date.localeCompare(b.event_date) || (a.time ?? '99').localeCompare(b.time ?? '99'));
}

function Agenda({ player, today, child = false, onOpenDay }: { player: string; today: string; child?: boolean; onOpenDay?: (day: string) => void }) {
  const [attempt, retry] = useState(0);
  const [events, setEvents] = useState<Awaited<ReturnType<typeof upcoming>> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    void upcoming(player, today, child).then(rows => { if (live) setEvents(rows); },
      () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [player, today, attempt, child]);

  if (failed) return <div role="alert">
    <p>{tr('События не загрузились')}</p>
    <button className="ks-btn secondary" type="button" onClick={() => { setFailed(false); retry(n => n + 1); }}>{tr('Повторить')}</button>
  </div>;
  if (!events) return <Loading rows={1} />;
  const labels = { training: tr('Тренировка'), match: tr('Матч'), camp: tr('Сбор'), club_event: tr('Мероприятие'),
    competition: tr('День соревнования') };
  return <>
    {[true, false].map(isToday => {
      const rows = events.filter(e => (e.event_date === today) === isToday);
      return <div key={String(isToday)} className="family-period">
        <h3>{isToday ? tr('Сегодня') : tr('В ближайшие 7 дней')}</h3>
        {!rows.length && <p>{tr('Нет запланированных событий')}</p>}
        {rows.map(e => {
          const detail = [
            !isToday && eventDate(e.event_date),
            e.time,
            (e.event_type === 'competition' || !e.location) && labels[e.event_type],
            e.location && canonicalLocation(e.location),
          ].filter(Boolean).join(' · ');
          return onOpenDay ? <button key={e.event_date + e.event_id} type="button" className="family-event-link" onClick={() => onOpenDay(e.event_date)}>
            <span><strong>{eventTitle(e)}</strong><span className="family-event-detail">{detail}</span></span>
            <span aria-hidden="true" className="family-event-chevron">›</span>
          </button> : <div key={e.event_date + e.event_id}>
            <strong>{eventTitle(e)}</strong><p>{detail}</p>
          </div>;
        })}
      </div>;
    })}
  </>;
}

export default function FamilyUpcoming({ kids, competitionInvitesEnabled = false }: { kids: { id: string; name: string; former?: boolean }[]; competitionInvitesEnabled?: boolean }) {
  const store = useNavStore();
  const [choice, choose] = useNavState('home.upcoming', '', { entry: 0 });
  const selected = kids.find(k => k.id === choice) ?? kids[0];
  const player = selected?.id;
  const [today, setToday] = useState(() => dayKey(new Date()));
  useEffect(() => {
    const update = () => setToday(dayKey(new Date()));
    const timer = setInterval(update, 60_000);
    document.addEventListener('visibilitychange', update);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', update); };
  }, []);
  if (!player) return null;
  const open = (tab: 'calendar' | 'booking' | 'payments') => dirtyGuard.leave(() => {
    const root = tab === 'payments' ? 'payments' : 'schedule';
    store.backToRoot(root);
    if (root === 'schedule') {
      store.setUi(root, 0, 'ps.tab', tab);
      store.setUi(root, 0, 'pc.child', player);
      if (tab === 'booking') store.setUi(root, 0, 'booking.child', player);
      if (tab === 'calendar') {
        store.setUi(root, 0, 'pc.month', today.slice(0, 7) + '-01');
        store.setUi(root, 0, 'pc.day', today);
      }
    }
    store.selectRoot(root);
  });
  return <section className="ks-card family-upcoming" aria-label={tr('Ближайшие события')}>
    <h2>{tr('Ближайшие события')}</h2>
    <label>{tr('Ребенок')}
      <select className="ks-input" value={player} onChange={e => choose(e.target.value)}>
        {kids.map(k => <option key={k.id} value={k.id}>{k.name}</option>)}
      </select>
    </label>
    {competitionInvitesEnabled&&<FamilyCompetitionShortcut key={player} player={player}/>}
    <Agenda key={player + today} player={player} today={today} />
    <div className="family-shortcuts" data-former={selected.former}>
      <button type="button" className="ks-btn secondary" onClick={() => open('calendar')}>{tr('Календарь')}</button>
      {!selected.former && <button type="button" className="ks-btn secondary" onClick={() => open('booking')}>{tr('Запись')}</button>}
      <button type="button" className="ks-btn secondary" onClick={() => open('payments')}>{tr('Оплата')}</button>
    </div>
  </section>;
}

// Child calendar already derives the linked player on the server. No parent-only
// child selector, booking or payment actions in the child's home.
export function ChildUpcoming({ player }: { player: string }) {
  const store = useNavStore();
  const [today, setToday] = useState(() => dayKey(new Date()));
  useEffect(() => {
    const update = () => setToday(dayKey(new Date()));
    const timer = setInterval(update, 60_000);
    document.addEventListener('visibilitychange', update);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', update); };
  }, []);
  const open = (day: string) => dirtyGuard.leave(() => {
    store.backToRoot('schedule');
    store.setUi('schedule', 0, 'childcal.tab', 'calendar');
    store.setUi('schedule', 0, 'childcal.month', day.slice(0, 7) + '-01');
    store.setUi('schedule', 0, 'childcal.day', day);
    store.selectRoot('schedule');
  });
  return <section className="ks-card family-upcoming" aria-label={tr('Ближайшие события')}>
    <h2>{tr('Ближайшие события')}</h2><Agenda key={player + today} player={player} today={today} child onOpenDay={open}/>
    <button type="button" className="ks-btn secondary" style={{ marginTop:16 }} onClick={() => open(today)}>{tr('Календарь')}</button>
  </section>;
}
