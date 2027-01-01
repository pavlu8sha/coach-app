import { clubClock } from '../lib/clubTime';
import './ParentCalendar.css';
import { useEffect, useMemo, useState } from 'react';
import { dirtyGuard, useNavState, useNavStore } from '../nav';
import { canonicalLocation } from '../lib/branches';
import { eventTitle } from '../lib/trainingTitle';
import { tbilisiNow, trainingStarted } from '../lib/extraSessionPhase';
import { loadMyChildren } from '../lib/myChildren';
import { supabase } from '../lib/supabase';
import { ChevronSvg, EmptyState } from '../ui/components';
import { openFamilyInvites } from '../ui/FamilyCompetitionShortcut';
import { inviteDays, loadFamilyInvites, pendingFamilyAnswer, type FamilyCompetition } from '../lib/familyCompetition0478';
import { Failure, Loading } from './Message';
import { AbsenceControl, absenceDate, useAbsenceDays } from './TrainingAbsence';
import NoChildEmpty, { loadNoChildLink, type NoChildLink } from './NoChildEmpty';
import { locale, tr } from '../i18n';
import { upFirst } from '../lib/monthYear';

interface Child {
  id: string;
  name: string;
}
interface CalendarEvent {
  event_id: string;
  event_date: string;
  event_time: string | null;
  event_type: 'match' | 'training' | 'club_event' | 'camp' | 'competition';
  title: string;
  location: string | null;
  event_status: 'past' | 'completed' | 'upcoming' | 'cancelled';
  attendance_status: 'present' | 'absent' | 'excused' | 'played' | 'not_played' | null;
  /** Приглашение на соревнование (#987): ответ семьи хранит сервер, календарь его только показывает. */
  invite?: FamilyCompetition;
}

// Маркеры событий (#734): цвет из токенов (контраст ≥ 3:1 на выбранном и обычном дне в обеих темах), тип еще и формой: матч ромб, тренировка круг
const MARKER = 8;
type EventType = CalendarEvent['event_type'];
const MARKER_LABEL: Record<EventType, [string, string, string]> = {
  match: [tr('матч'), tr('матча'), tr('матчей')],
  training: [tr('тренировка'), tr('тренировки'), tr('тренировок')],
  club_event: [tr('мероприятие'), tr('мероприятия'), tr('мероприятий')],
  camp: [tr('сбор'), tr('сбора'), tr('сборов')],
  competition: [tr('соревнование'), tr('соревнования'), tr('соревнований')],
};
const pluralForm = (n: number, forms: [string, string, string]) => (n % 10 === 1 && n % 100 !== 11 ? forms[0] : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? forms[1] : forms[2]);
// типы, которые есть в дне: матчи, затем тренировки
const markerTypes = (events: CalendarEvent[]): EventType[] => (['match', 'training', 'club_event', 'camp', 'competition'] as const).filter(type => events.some(e => e.event_type === type));
// «, 1 матч, 1 тренировка»; день без событий — пустая строка
const typesLabel = (events: CalendarEvent[]) => markerTypes(events).map(type => { const n = events.filter(e => e.event_type === type).length; return `, ${n} ${pluralForm(n, MARKER_LABEL[type])}`; }).join('');
function Marker({ type, compact = false }: { type: EventType; compact?: boolean }) {
  const size = compact ? 6 : MARKER;
  const match = type === 'match';
  if (type === 'competition') return <i data-marker={type} aria-hidden="true" style={{ display: 'block', flexShrink: 0, boxSizing: 'border-box', width: size, height: size, background: 'transparent', border: '2px solid var(--ks-primary)', borderRadius: '50%', alignSelf: 'center' }} />;
  return <i data-marker={type} aria-hidden="true" style={{ display: 'block', flexShrink: 0,
    width: type === 'camp' ? size + 2 : size, height: type === 'camp' ? size - 2 : size,
    background: match || type === 'camp' ? 'var(--ks-primary)' : 'var(--ks-success)',
    borderRadius: type === 'training' ? '50%' : 1, alignSelf: 'center', transform: match ? 'rotate(45deg)' : undefined }} />;
}
const WEEKDAYS = [tr('Пн'), tr('Вт'), tr('Ср'), tr('Чт'), tr('Пт'), tr('Сб'), tr('Вс')];
const pad = (n: number) => String(n).padStart(2, '0');
const keyOf = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
const dateFromKey = (key: string) => {
  const [year, month, day] = key.split('-').map(Number);
  return new Date(year, month - 1, day);
};
const formatDate = (key: string) => dateFromKey(key).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' });
// Назад листаем до месяца первой отметки ребенка; если отметок нет, до начала сезона (сентябрь 2026): раньше расписание было другим.
const MATCH_KIND_LABEL: Record<string, string> = { championship: tr('Матч чемпионата'), festival: tr('Матч фестиваля'), cup: tr('Матч кубка') };
const SEASON_MONTH = new Date(2026, 8, 1);
// textTransform: capitalize давал «Ноября 2026 Г.»: заглавной должна быть только первая буква
const formatMonth = (date: Date) => date.toLocaleDateString(locale(), { month: 'long', year: 'numeric' });
const formatTime = (time: string | null) => time ? time.slice(0, 5) : null;

function statusLabel(event: CalendarEvent) {
  if (event.invite) {
    const r = event.invite;
    return r.state === 'cancelled' ? tr('Соревнование отменено') : r.state === 'finished' ? tr('Соревнование завершено') : pendingFamilyAnswer(r) ? tr('Ждем ответа')
      : r.answer_state === 'yes' ? tr('Участвуем') : r.answer_state === 'no' ? tr('Не участвуем') : tr('Срок ответа прошел');
  }
  if (event.event_status === 'cancelled') return event.event_type === 'club_event' ? tr('Отменено') : tr('Отменена');
  if (event.event_type === 'match' && event.event_status === 'completed') return tr('Завершен');
  const started = trainingStarted(event);
  if (event.event_status === 'past' || started) {
    if (event.attendance_status === 'present') return tr('Был');
    if (event.attendance_status === 'absent') return tr('Не был');
    if (event.attendance_status === 'excused') return tr('Уважительная причина');
    return started ? tr('Уже началась') : tr('Прошло');
  }
  if (event.event_type === 'match') return tr('Матч');
  if (event.event_type === 'club_event' || event.event_type === 'camp') return tr('Предстоит');
  if (event.title.includes('время изменено')) return tr('Время изменено');
  if (event.title.includes('место изменено')) return tr('Место изменено');
  return event.title.includes('расписанию') ? tr('По расписанию') : tr('Предстоит');
}

// heading=false: заголовок рисует экран-обертка («Расписание» родителя, #1044)
export default function ParentCalendar({ heading = true, competitionInvites = false, onOpenCamp }: { heading?: boolean; competitionInvites?: boolean; onOpenCamp?: (id: string, player: string, day: string) => void } = {}) {
  const [children, setChildren] = useState<Child[]>([]);
  // выбор ребенка, месяц и день живут в записи стека: уход на другую вкладку и возврат ничего не сбрасывают
  const [selectedChild, setPlayerId] = useNavState('pc.child', '', { persist: { kind: 'uuid' } });
  const playerId = children.some(child => child.id === selectedChild) ? selectedChild : '';
  const todayKey = tbilisiNow().day;
  const [monthKey, setMonthKey] = useNavState('pc.month', todayKey.slice(0, 7) + '-01');
  const month = useMemo(() => dateFromKey(monthKey), [monthKey]);
  const setMonth = (d: Date) => setMonthKey(keyOf(d));
  const [minMonth, setMinMonth] = useState(SEASON_MONTH);
  const [matchLabels, setMatchLabels] = useState<Map<string, string>>(new Map());
  const [selectedDate, setSelectedDate] = useNavState('pc.day', todayKey);
  const [baseEvents, setBaseEvents] = useState<{ scope: string; rows: CalendarEvent[] } | null>(null);
  const [additions, setAdditions] = useState<{ scope: string; rows: CalendarEvent[]; error?: boolean } | null>(null);
  const [retryAdditions, setRetryAdditions] = useState(0);
  const scope = `${playerId}:${monthKey}:${retryAdditions}`;
  const baseScope = `${playerId}:${monthKey}`;
  // Приглашения на соревнования (#987): только строки этого ребенка из ответа сервера, без рассылок и без записи
  const store = useNavStore();
  const [invites, setInvites] = useState<{ rows: FamilyCompetition[]; failed: boolean } | null>(null);
  const [retryInvites, setRetryInvites] = useState(0);
  useEffect(() => {
    if (!competitionInvites) return;
    let live = true;
    void loadFamilyInvites((name, args) => supabase.rpc(name, args)).then(
      rows => { if (live) setInvites({ rows, failed: false }); },
      () => { if (live) setInvites(was => ({ rows: was?.rows ?? [], failed: true })); });
    return () => { live = false; };
  }, [competitionInvites, retryInvites]);
  // Ответ и срок могли измениться, пока приложение было свернуто
  useEffect(() => {
    if (!competitionInvites) return;
    const onShow = () => { if (document.visibilityState === 'visible') setRetryInvites(n => n + 1); };
    document.addEventListener('visibilitychange', onShow);
    return () => document.removeEventListener('visibilitychange', onShow);
  }, [competitionInvites]);
  const inviteEvents = useMemo<CalendarEvent[]>(() => {
    if (!competitionInvites || !playerId) return [];
    const last = keyOf(new Date(month.getFullYear(), month.getMonth() + 1, 0));
    return (invites?.rows ?? []).filter(r => r.player_id === playerId).flatMap(r => inviteDays(r, monthKey, last).map(day => ({
      event_id: `competition:${r.competition_id}:${day}`, event_date: day, event_time: day === r.starts_on ? r.starts_time : null, event_type: 'competition' as const,
      title: r.name, location: r.place, event_status: r.state === 'cancelled' ? 'cancelled' as const : 'upcoming' as const, attendance_status: null, invite: r })));
  }, [competitionInvites, invites, playerId, month, monthKey]);
  const events = useMemo(() => [
    ...(baseEvents?.scope === baseScope ? baseEvents.rows : []),
    ...(additions?.scope === scope ? additions.rows : []),
    ...inviteEvents,
  ], [baseEvents, baseScope, additions, scope, inviteEvents]);
  const [childrenLoading, setChildrenLoading] = useState(true);
  const [eventsLoading, setEventsLoading] = useState(false);
  const [childrenError, setChildrenError] = useState(false);
  const [eventsError, setEventsError] = useState(false);
  const [retry, setRetry] = useState(0);
  const [link, setLink] = useState<NoChildLink>('unknown'); // детей нет: статус запросов на привязку для пустого календаря (#730)

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setChildrenLoading(true);
      setChildrenError(false);
      const me = (await supabase.auth.getUser()).data.user?.id;
      if (!me) {
        if (!cancelled) { setChildrenError(true); setChildrenLoading(false); }
        return;
      }
      const mine = await loadMyChildren(); // доступ решает сервер (my_children, 0215), как RLS; порядок по имени
      if (cancelled) return;
      if (mine.error) {
        setChildrenError(true);
      } else {
        const next: Child[] = (mine.kids ?? []).map(k => ({ id: k.player_id, name: k.full_name || tr('Ребенок') }));
        // детей нет: статус запросов грузим до показа, чтобы пустой календарь не мигал (#730)
        const state = next.length ? 'unknown' : await loadNoChildLink(me);
        if (cancelled) return;
        setLink(state);
        setChildren(next);
        setPlayerId(current => next.some(child => child.id === current) ? current : next[0]?.id ?? '');
      }
      setChildrenLoading(false);
    })().catch(() => { if (!cancelled) { setChildrenError(true); setChildrenLoading(false); } });
    return () => { cancelled = true; };
  }, [retry]);

  // Мероприятия/сборы загружаются независимо. Их ответ не должен перезапускать
  // чтение сведений о тех же матчах. Новый ответ основной доски, ребенок или месяц
  // по-прежнему заставляют перечитать сведения, даже если состав матчей совпал.
  const matchIdsKey = JSON.stringify([...new Set(events.filter(event => event.event_type === 'match').map(event => event.event_id.replace(/^match:/, '')))].sort());
  const missingTimeIdsKey = JSON.stringify([...new Set(events.filter(event => event.event_type === 'match' && !event.event_time).map(event => event.event_id.replace(/^match:/, '')))].sort());

  // тип матча по настоящему виду: товарищеский, чемпионат, фестиваль, кубок (как на экране «Матчи»)
  useEffect(() => {
    const ids = JSON.parse(matchIdsKey) as string[];
    if (!ids.length) { setMatchLabels(new Map()); return; }
    let cancelled = false;
    void (async () => {
      const { data, error } = await supabase.rpc('match_tournaments', { p_match_ids: ids });
      if (cancelled) return;
      if (error) { setMatchLabels(new Map()); return; }
      const labels = new Map<string, string>();
      for (const t of (data ?? []) as { match_id: string; tournament_name: string | null; tournament_kind: string | null; match_kind: string | null }[]) {
        const label = t.match_kind === 'friendly' || (!t.tournament_name && !t.tournament_kind) ? tr('Товарищеский матч') : MATCH_KIND_LABEL[t.tournament_kind ?? ''];
        if (label) labels.set(t.match_id, label);
      }
      setMatchLabels(labels);
    })().catch(() => { if (!cancelled) { setMatchLabels(new Map()); } });
    return () => { cancelled = true; };
  }, [baseEvents, baseScope, matchIdsKey]);

  // самая ранняя отметка ребенка задает, с какого месяца показывать календарь
  useEffect(() => {
    if (!playerId) return;
    let cancelled = false;
    setMinMonth(SEASON_MONTH);
    void (async () => {
      const { data, error } = await supabase.rpc('parent_first_attendance', { p_player: playerId });
      if (cancelled || error || typeof data !== 'string') return;
      const first = new Date(`${data.slice(0, 10)}T12:00:00`);
      if (!Number.isNaN(first.getTime())) setMinMonth(new Date(first.getFullYear(), first.getMonth(), 1));
    })().catch(() => { if (!cancelled) { setMinMonth(SEASON_MONTH); } });
    return () => { cancelled = true; };
  }, [playerId]);

  useEffect(() => {
    if (!playerId) return;
    let cancelled = false;
    void (async () => {
      setEventsLoading(true);
      setEventsError(false);
      const from = keyOf(new Date(month.getFullYear(), month.getMonth(), 1));
      const to = keyOf(new Date(month.getFullYear(), month.getMonth() + 1, 0));
      const { data, error } = await supabase.rpc('parent_calendar', {
        p_player: playerId,
        p_from: from,
        p_to: to,
      });
      if (cancelled) return;
      if (error) {
        setEventsError(true);
        setBaseEvents(null);
      } else {
        setBaseEvents({ scope: baseScope, rows: (data ?? []) as CalendarEvent[] });
      }
      setEventsLoading(false);
    })().catch(() => { if (!cancelled) { setEventsError(true); setBaseEvents(null); setEventsLoading(false); } });
    return () => { cancelled = true; };
  }, [playerId, month, retry, baseScope]);

  useEffect(() => {
    if (!playerId) return;
    let cancelled = false;
    void (async () => {
      const from = keyOf(new Date(month.getFullYear(), month.getMonth(), 1));
      const to = keyOf(new Date(month.getFullYear(), month.getMonth() + 1, 0));
      try {
        const { data, error } = await supabase.rpc('parent_calendar_additions', { p_player: playerId, p_from: from, p_to: to });
        if (!cancelled) setAdditions({ scope, rows: error ? [] : (data ?? []) as CalendarEvent[], error: !!error });
      } catch {
        if (!cancelled) setAdditions({ scope, rows: [], error: true });
      }
    })();
    return () => { cancelled = true; };
  }, [playerId, month, scope]);

  // время начала матча: RPC календаря его не отдает, берем из самого матча (родитель видит матчи своей команды)
  const [matchTimes, setMatchTimes] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    const ids = JSON.parse(missingTimeIdsKey) as string[];
    if (ids.length === 0) { setMatchTimes(new Map()); return; }
    let cancelled = false;
    void (async () => {
      const { data, error } = await supabase.from('matches').select('id, starts_at').in('id', ids);
      if (cancelled) return;
      if (error) { setMatchTimes(new Map()); return; }
      const times = new Map<string, string>();
      for (const row of (data ?? []) as { id: string; starts_at: string | null }[]) {
        if (row.starts_at) times.set(row.id, clubClock(row.starts_at));
      }
      setMatchTimes(times);
    })().catch(() => { if (!cancelled) { setMatchTimes(new Map()); } });
    return () => { cancelled = true; };
  }, [baseEvents, baseScope, missingTimeIdsKey]);

  // «Не придем» (0390): только предстоящая групповая тренировка; дни и право менять считает сервер
  const absence = useAbsenceDays(playerId, monthKey, keyOf(new Date(month.getFullYear(), month.getMonth() + 1, 0)));
  const absenceOf = (event: CalendarEvent) => {
    if (event.event_type !== 'training' || event.event_status !== 'upcoming' || !/^(schedule|session):/.test(event.event_id)) return null;
    const day = absence.days.get(event.event_date);
    return day && formatTime(day.starts_at) === formatTime(event.event_time) ? day : null;
  };

  const eventTime = (event: CalendarEvent) => formatTime(event.event_time) ?? matchTimes.get(event.event_id.replace(/^match:/, '')) ?? null;

  const matchLabel = (eventId: string) => matchLabels.get(eventId.replace(/^match:/, '')) ?? tr('Матч');

  const eventDays = useMemo(() => {
    const map = new Map<string, CalendarEvent[]>();
    for (const event of events) map.set(event.event_date, [...(map.get(event.event_date) ?? []), event]);
    return map;
  }, [events]);

  const cells = useMemo(() => {
    const first = new Date(month.getFullYear(), month.getMonth(), 1);
    const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
    const offset = (first.getDay() + 6) % 7;
    return [...Array(offset).fill(null), ...Array.from({ length: count }, (_, i) => keyOf(new Date(month.getFullYear(), month.getMonth(), i + 1)))];
  }, [month]);

  const selectedEvents = eventDays.get(selectedDate) ?? [];
  const dayAdditions = additions?.scope === scope ? additions.rows : [];
  const shiftMonth = (delta: number) => {
    const next = new Date(month.getFullYear(), month.getMonth() + delta, 1);
    if (next < minMonth) return;
    setMonth(next);
    setSelectedDate(keyOf(next));
  };
  const goToday = () => {
    const today = tbilisiNow().day;
    setMonthKey(today.slice(0, 7) + '-01');
    setSelectedDate(today);
  };

  if (childrenLoading) return <Loading />;
  if (childrenError) return <Failure title={tr('Не удалось загрузить календарь')} text={tr('Не получилось проверить связь с ребенком. Повтори попытку.')} onRetry={() => setRetry(n => n + 1)} />;
  if (!children.length) {
    return <main className="page"><NoChildEmpty state={link} scope="calendar" /></main>;
  }

  return (
    <main className="page family-month">
      {heading && <h1>{tr('Календарь ребенка')}</h1>}
      <label htmlFor="parent-calendar-child" style={{ display: 'block', marginBottom: 6, fontSize: 14, fontWeight: 600 }}>{tr('Ребенок')}</label>
      <select
        id="parent-calendar-child"
        aria-label={tr('Ребенок')}
        className="ks-input"
        value={playerId}
        onChange={event => setPlayerId(event.target.value)}
        style={{ width: '100%', minWidth: 0, minHeight: 46, marginBottom: 16 }}
      >
        {children.map(child => <option key={child.id} value={child.id}>{child.name}</option>)}
      </select>

      <section aria-label={tr('Календарь событий')} style={{ maxWidth: 560, margin: '0 auto' }}>
        <div className="family-month-bar">
          <button type="button" className="ks-btn secondary sm" aria-label={tr('Предыдущий месяц')} disabled={month <= minMonth} onClick={() => shiftMonth(-1)}><ChevronSvg dir="left" /></button>
          <h2>{upFirst(formatMonth(month))}</h2>
          <button type="button" className="ks-btn secondary sm" onClick={goToday}>{tr('Сегодня')}</button>
          <button type="button" className="ks-btn secondary sm" aria-label={tr('Следующий месяц')} onClick={() => shiftMonth(1)}><ChevronSvg dir="right" /></button>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 4 }} role="group" aria-label={tr('Дни {x}', { x: formatMonth(month) })}>
          {WEEKDAYS.map(day => <div key={day} aria-hidden="true" style={{ textAlign: 'center', fontSize: 12, color: 'var(--ks-text-muted, #5a6584)', padding: '6px 0' }}>{day}</div>)}
          {cells.map((date, index) => date ? (
            <button
              key={date}
              type="button"
              aria-label={`${formatDate(date)}${typesLabel(eventDays.get(date) ?? [])}`}
              aria-current={date === todayKey ? 'date' : undefined}
              aria-pressed={date === selectedDate}
              onClick={() => setSelectedDate(date)}
              style={{
                minWidth: 0, minHeight: 48, padding: '5px 2px', borderRadius: 10,
                border: date === selectedDate ? '2px solid var(--ks-primary, #25335a)' : '1px solid var(--ks-border, #dadfec)',
                background: date === selectedDate ? 'var(--ks-primary-subtle, #dde4f6)' : 'var(--ks-surface, #fff)',
                color: 'var(--ks-text, #141c33)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 3,
                fontWeight: date === todayKey ? 700 : 500,
              }}
            >
              <span>{dateFromKey(date).getDate()}</span>
              <span aria-hidden="true" style={{ display: 'flex', gap: 1, height: MARKER }}>
                {markerTypes(eventDays.get(date) ?? []).map(type => <Marker key={type} type={type} compact />)}
              </span>
            </button>
          ) : <span key={`empty-${index}`} aria-hidden="true" />)}
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, fontSize: 12, color: 'var(--ks-text-muted, #5a6584)', margin: '10px 0 20px' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Marker type="match" />{tr('Матчи')}</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Marker type="training" />{tr('Тренировки')}</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Marker type="club_event" />{tr('Мероприятия')}</span>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Marker type="camp" />{tr('Сборы')}</span>
          {competitionInvites && <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}><Marker type="competition" />{tr('Соревнования')}</span>}
        </div>
      </section>

      <section aria-live="polite" style={{ maxWidth: 560, margin: '0 auto' }}>
        <h2 style={{ fontSize: 18, marginBottom: 12 }}>{upFirst(formatDate(selectedDate))}</h2>
        {additions?.scope === scope && additions.error && (
          <EmptyState icon="alert" title={tr('Не удалось загрузить мероприятия и сборы')}
            action={{ label: tr('Повторить'), run: () => setRetryAdditions(n => n + 1) }} />
        )}
        {competitionInvites && invites?.failed && (
          <p className="error" role="alert" style={{ margin: '0 0 12px' }}>
            {tr('Не удалось загрузить приглашения на соревнования')} <button type="button" className="ks-link" onClick={() => setRetryInvites(n => n + 1)}>{tr('Повторить')}</button>
          </p>
        )}
        {eventsError && !eventsLoading && (
          <EmptyState icon="alert" title={tr('События не загрузились')} text={tr('Данные не удалось получить. Повтори попытку.')} action={{ label: tr('Повторить'), run: () => setRetry(n => n + 1) }} />
        )}
        {eventsLoading ? <Loading /> : selectedEvents.length ? (
          <div style={{ display: 'grid', gap: 8 }}>
            {selectedEvents.map(event => {
              // Only the current child's server-confirmed addition can provide a route.
              const camp = event.event_type === 'camp' && playerId && dayAdditions.includes(event) &&
                (event.event_status === 'past' || event.event_status === 'upcoming')
                ? /^camp:([\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}):(\d{4}-\d{2}-\d{2})$/i.exec(event.event_id) : null;
              const id = camp?.[2] === selectedDate ? camp[1] : null;
              const open = id && onOpenCamp ? () => onOpenCamp(id, playerId, selectedDate)
                : event.invite ? () => dirtyGuard.leave(() => openFamilyInvites(store, playerId, 'schedule')) : undefined;
              const Card = open ? 'button' : 'article';
              const away = absenceOf(event);
              return (
                <Card key={event.event_id} {...(open ? { type: 'button' as const, onClick: open, 'aria-label': eventTitle(event) } : {})}
                  className={open ? 'family-calendar-event family-calendar-open' : 'family-calendar-event'}>
                  <span className="family-calendar-row">
                    <span className="family-calendar-copy">
                      <span className="family-calendar-name">{eventTitle(event)}</span>
                      <span className="family-calendar-meta">
                        {[event.event_type === 'competition' ? tr('Приглашение на соревнование') : event.event_type === 'camp' ? tr('Сбор') : event.event_type === 'club_event' ? tr('Мероприятие') : null,
                          eventTime(event), event.location ? canonicalLocation(event.location) : null].filter(Boolean).join(' · ') ||
                          (event.event_type === 'match' ? matchLabel(event.event_id) : tr('Тренировка'))}
                      </span>
                    </span>
                    <span className="family-calendar-status">{away?.absent ? tr('Не придем') : statusLabel(event)}</span>
                    {open && <span className="ks-chev family-calendar-arrow" aria-hidden="true" />}
                  </span>
                  {away?.absent && away.until && away.until > away.day && <p className="muted" style={{ margin: '8px 0 0' }}>{tr('Не придем до {x} включительно', { x: absenceDate(away.until) })}</p>}
                  {away && <AbsenceControl key={`${playerId}|${away.day}`} playerId={playerId} childName={children.find(c => c.id === playerId)?.name ?? tr('Ребенок')} day={away} onChanged={absence.reload} />}
                </Card>
              );
            })}
            {absence.failed && selectedEvents.some(e => e.event_type === 'training' && e.event_status === 'upcoming') && (
              <p className="error" role="alert" style={{ margin: 0 }}>
                {tr('Не удалось проверить предупреждения о пропуске.')} <button type="button" className="ks-link" onClick={absence.reload}>{tr('Повторить')}</button>
              </p>
            )}
          </div>
        ) : eventsError ? null : additions?.scope !== scope || (competitionInvites && !invites) ? <Loading rows={1} /> : additions.error || (competitionInvites && invites?.failed) ? null : (
          <EmptyState icon="calendar" title={tr('На этот день событий нет')} text={tr('Выбери другую дату или перейди к следующему месяцу.')} />
        )}
      </section>
    </main>
  );
}
