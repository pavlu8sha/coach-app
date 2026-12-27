import { clubDay } from '../lib/clubTime';
import { SectionTabs } from '../ui/SectionTabs';
import { useEffect, useState } from 'react';
import { locale, tr } from '../i18n';
import { canonicalLocation } from '../lib/branches';
import { eventTitle } from '../lib/trainingTitle';
import { supabase } from '../lib/supabase';
import { useNavState } from '../nav';
import { ChevronSvg, EmptyState, Pill } from '../ui/components';
import { Failure, Loading } from './Message';
import Schedule from './Schedule';

type CalendarKind = 'match' | 'training' | 'club_event' | 'camp';
type CalendarStatus = 'upcoming' | 'past' | 'completed' | 'cancelled' | 'invited' | 'confirmed' | 'not_coming';
interface CalendarEvent {
  event_id: string;
  event_date: string;
  event_time: string | null;
  event_type: CalendarKind;
  title: string;
  location: string | null;
  event_status: CalendarStatus;
}
const KIND = { match: 'Матч', training: 'Тренировка', club_event: 'Мероприятие', camp: 'Сбор' } as const;
const STATUS = {
  upcoming: 'Предстоит', past: 'Прошло', completed: 'Завершен', cancelled: 'Отменено',
  invited: 'Приглашение', confirmed: 'Подтвержден', not_coming: 'Ответ: не приду',
} as const;
const today = () => clubDay();
const dateOf = (key: string) => new Date(key + 'T12:00:00');
const keyOf = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const DAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'] as const;

export function ChildCalendar() {
  const [monthKey, setMonthKey] = useNavState('childcal.month', today().slice(0, 7) + '-01');
  const [dayKey, setDayKey] = useNavState('childcal.day', today());
  const [retry, setRetry] = useState(0);
  const [result, setResult] = useState<{ key: string; rows: CalendarEvent[]; failed: boolean } | null>(null);
  const month = dateOf(monthKey);
  const year = month.getFullYear(), m = month.getMonth();
  const last = new Date(year, m + 1, 0);
  const to = keyOf(last);
  const requestKey = `${monthKey}:${retry}`;
  const active = result?.key === requestKey ? result : null;
  const events = active?.rows ?? [];
  const selected = events.filter(e => e.event_date === dayKey);
  const offset = (month.getDay() + 6) % 7;
  const label = (day: string) => dateOf(day).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' });
  const shift = (n: number) => {
    const key = keyOf(new Date(year, m + n, 1));
    setMonthKey(key);
    setDayKey(key);
  };

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        // Только диапазон: игрок и права определяются сервером по связи аккаунта.
        const { data, error } = await supabase.rpc('child_calendar', { p_from: monthKey, p_to: to });
        if (live) setResult({ key: requestKey, rows: error ? [] : (data ?? []) as CalendarEvent[], failed: !!error });
      } catch {
        if (live) setResult({ key: requestKey, rows: [], failed: true });
      }
    })();
    return () => { live = false; };
  }, [monthKey, to, requestKey]);

  return (
    <main className="page">
      <section aria-label={tr('Календарь событий')} style={{ maxWidth: 560, margin: '0 auto' }}>
        <div className="ks-line pin-end">
          <button className="ks-btn sm ks-tap" type="button" aria-label={tr('Предыдущий месяц')}
            disabled={monthKey <= '2026-09-01'} onClick={() => shift(-1)} style={{ flex: 'none' }}><ChevronSvg dir="left" /></button>
          <h2 style={{ textAlign: 'center', margin: 0 }}>{month.toLocaleDateString(locale(), { month: 'long', year: 'numeric' })}</h2>
          <button className="ks-btn sm ks-tap" type="button" aria-label={tr('Следующий месяц')}
            onClick={() => shift(1)}><ChevronSvg dir="right" /></button>
        </div>
        <div style={{ textAlign: 'center', margin: '10px 0' }}>
          <button className="ks-btn secondary sm ks-tap" type="button" onClick={() => {
            const date = today(); setMonthKey(date.slice(0, 7) + '-01'); setDayKey(date);
          }}>{tr('Сегодня')}</button>
        </div>
        <div role="group" aria-label={tr('Дни {x}', { x: month.toLocaleDateString(locale(), { month: 'long', year: 'numeric' }) })}
          style={{ display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 4 }}>
          {DAYS.map(day => <span key={day} aria-hidden="true" className="ks-muted" style={{ textAlign: 'center' }}>{tr(day)}</span>)}
          {Array.from({ length: offset }, (_, i) => <span key={i} aria-hidden="true" />)}
          {Array.from({ length: last.getDate() }, (_, i) => {
            const key = keyOf(new Date(year, m, i + 1));
            const kinds = [...new Set(events.filter(event => event.event_date === key).map(event => event.event_type))];
            return <button key={key} type="button" className="ks-btn secondary ks-tap" aria-pressed={dayKey === key}
              aria-label={[label(key), ...kinds.map(k => tr(KIND[k]))].join(', ')} onClick={() => setDayKey(key)}
              style={{ padding: '3px 0', minWidth: 0, outlineOffset: '-2px', outline: dayKey === key ? '2px solid var(--ks-primary)' : undefined }}>
              {i + 1}{kinds.length > 0 && <span aria-hidden="true" style={{ display: 'block', lineHeight: '7px' }}>•</span>}
            </button>;
          })}
        </div>
      </section>
      <section aria-live="polite" style={{ maxWidth: 560, margin: '0 auto' }}>
        <h2 style={{ fontSize: 18, margin: '14px 0 8px' }}>{label(dayKey)}</h2>
        {!active ? <Loading rows={2} /> : active.failed ? (
          <Failure title={tr('Не удалось загрузить календарь')} text={tr('Данные не удалось получить. Повтори попытку.')}
            embedded onRetry={() => setRetry(n => n + 1)} />
        ) : selected.length ? (
          <div style={{ display: 'grid', gap: 8 }}>
            {selected.map(event => (
              <article className="ks-card" key={event.event_id}>
                <div className="ks-line">
                  <b style={{ overflowWrap: 'anywhere' }}>{eventTitle(event)}</b>
                  <Pill tone={event.event_status === 'confirmed' ? 'success' : 'neutral'}>{tr(STATUS[event.event_status])}</Pill>
                </div>
                <div className="ks-muted">{[tr(KIND[event.event_type]), event.event_time?.slice(0, 5), event.location && canonicalLocation(event.location)].filter(Boolean).join(' · ')}</div>
              </article>
            ))}
          </div>
        ) : <EmptyState icon="calendar" title={tr('На этот день событий нет')} />}
      </section>
    </main>
  );
}

export default function ChildSchedule() {
  const [tab, setTab] = useNavState<'calendar' | 'groups'>('childcal.tab', 'calendar', { persist: { kind: 'enum', values: ['calendar', 'groups'] } });
  return <>
    <SectionTabs label={tr('Раздел расписания')} value={tab} onChange={setTab}
      items={[{ value: 'calendar', label: tr('Календарь') }, { value: 'groups', label: tr('Группы') }]}
        header={tabs => (
        <header className="ks-ps-head">
          <h1>{tab === 'calendar' ? tr('Мой календарь') : tr('Группы')}</h1>
          {tabs}
        </header>
        )}
      >
      {tab === 'calendar' ? <ChildCalendar /> : <Schedule all editable={false} heading={false} />}
    </SectionTabs>
  </>;
}
