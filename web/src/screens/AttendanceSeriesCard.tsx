import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { tr, trn } from '../i18n';
import { fmtDate } from '../lib/coach';
import './AttendanceSeriesCard.css';

type Series = { current: number; record: number; currentFrom: string | null; next: { count: number; bonus: string; remaining: number } | null };
type Result = { playerId: string; attempt: number; value: Series | null };
type Award = { points: number; threshold: number; date: string };
type AwardResult = { playerId: string; attempt: number; value: Award | null };
const isDay = (x: unknown): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && Number.isFinite(Date.parse(x));

// Read the same server-computed series as PointsLedger. Never calculate attendance, thresholds or awards here.
function parseSeries(data: unknown): Series | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const validCount = (x: unknown): x is number => typeof x === 'number' && Number.isSafeInteger(x) && x >= 0;
  if (!validCount(d.current) || !validCount(d.record) || d.record < d.current) return null;
  const currentFrom = d.current > 0 && isDay(d.current_from) ? d.current_from : null;
  if (d.next_threshold === null && d.next_bonus === null && d.remaining === null) {
    return { current: d.current, record: d.record, currentFrom, next: null };
  }
  if (typeof d.next_threshold !== 'string' || !/^\d+$/.test(d.next_threshold) || typeof d.next_bonus !== 'string' || !/^\d+$/.test(d.next_bonus) || !validCount(d.remaining)) return null;
  const count = Number(d.next_threshold);
  const bonus = Number(d.next_bonus);
  if (!validCount(count) || count <= d.current || !validCount(bonus) || d.remaining !== count - d.current) return null;
  return { current: d.current, record: d.record, currentFrom, next: { count, bonus: d.next_bonus, remaining: d.remaining } };
}

// A confirmed active row is the source of the earned bonus, not the series count or next threshold.
async function loadAward(playerId: string, s: Series): Promise<Award | null> {
  if (!s.currentFrom) return null;
  try {
    const r = await supabase.from('points_ledger').select('event_date, points, source_type, components, status')
      .eq('player_id', playerId).eq('status', 'active').eq('source_type', 'series_bonus')
      .gte('event_date', s.currentFrom).order('event_date', { ascending: false })
      .order('id', { ascending: false }).limit(1).maybeSingle();
    const row = r.data;
    if (r.error || !row || row.status !== 'active' || row.source_type !== 'series_bonus' ||
        !isDay(row.event_date) || row.event_date < s.currentFrom ||
        typeof row.points !== 'number' || !Number.isSafeInteger(row.points) || row.points <= 0) return null;
    const n = row.components?.threshold;
    if (typeof n !== 'number' || !Number.isSafeInteger(n) || n <= 0 || n > s.current) return null;
    return { points: row.points, threshold: n, date: row.event_date };
  } catch { return null; } // A missing bonus read must not hide the confirmed series.
}

const seriesTitle = () => tr('Серия тренировок');
const trainingWord = (n: number) => trn(n, ['тренировка', 'тренировки', 'тренировок'], ['training session', 'training sessions'], 'ვარჯიში');
const pointWord = (n: number) => trn(n, ['балл', 'балла', 'баллов'], ['point', 'points'], 'ქულა');

function SeriesIcon() {
  return <span className="ks-series-icon" aria-hidden="true">
    <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M12 2.5c1.1 4.7 1.6 5.2.9 8 1.7-.7 2.8-2.2 3.2-3.9 3.2 3.4 4.1 5.4 4.1 8.1a8.2 8.2 0 0 1-16.4 0c0-3.1 2-6.3 4.8-9.4-.4 2.7 0 4.2 1.3 5.6.4-3.7 1-5.8 2.1-8.4Z"/>
      <path d="M12 12.7c-2 2-3.7 4-3.7 5.5a3.7 3.7 0 1 0 7.4 0c0-1.4-1.6-3.5-3.7-5.5Z"/>
    </svg>
  </span>;
}

export function AttendanceSeriesSkeleton() {
  return <div className="ks-series-shell ks-series-skeleton" role="status" aria-label={tr('Загрузка')}>
    <div className="ks-series-heading" aria-hidden="true"><i className="ks-series-icon"/><i/><i/></div>
    <div className="ks-series-main" aria-hidden="true"><i className="ks-series-skeleton-number"/><div><i/><i/></div></div>
    <div className="ks-series-goal" aria-hidden="true"><div className="ks-series-goal-line"><i/><i/></div><i className="ks-series-skeleton-track"/><div className="ks-series-goal-line"><i/><i/></div></div>
  </div>;
}

function SeriesHeading({ record }: { record?: number }) {
  return <div className="ks-series-heading">
    <SeriesIcon/>
    <h3>{seriesTitle()}</h3>
    {record !== undefined && <b className="ks-series-record">{tr('Рекорд {n}', { n: record })}</b>}
  </div>;
}

function SeriesGoal({ current, next }: { current: number; next: NonNullable<Series['next']> }) {
  const label = tr('До бонуса за {target} {sessions} (+{bonus})', { target: next.count, sessions: trn(next.count, ['тренировку', 'тренировки', 'тренировок'], ['training session', 'training sessions'], 'ვარჯიში'), bonus: next.bonus });
  return <div className="ks-series-goal">
    <div className="ks-series-goal-line">
      <b className="ks-series-goal-title">{tr('Еще {n} до бонуса', { n: next.remaining })}</b>
      <b className="ks-series-bonus">+{next.bonus} {pointWord(Number(next.bonus))}</b>
    </div>
    <div className="ks-series-progress">
      <progress className="ks-series-native-progress" value={current} max={next.count} aria-label={label}/>
      {next.count === 6
        ? <div className="ks-series-segments" aria-hidden="true">{Array.from({ length: 6 }, (_, i) => <span key={i} data-filled={i < current ? 'true' : undefined}/>)}</div>
        : <div className="ks-series-track" aria-hidden="true"><span style={{ width: `${100 * current / next.count}%` }}/></div>}
    </div>
    <div className="ks-series-goal-line ks-series-goal-footer">
      <b>{tr('{current} из {target} {sessions}', { current, target: next.count, sessions: trn(next.count, ['тренировки', 'тренировок', 'тренировок'], ['session', 'sessions'], 'ვარჯიში') })}</b>
      <span>{tr('Ближайшая цель: {n}', { n: next.count })}</span>
    </div>
  </div>;
}

export default function AttendanceSeriesCard({ playerId, embedded = false }: { playerId: string; embedded?: boolean }) {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Result | null>(null);
  const [awardResult, setAwardResult] = useState<AwardResult | null>(null);
  useEffect(() => {
    let live = true;
    const done = (value: Series | null) => { if (live) setResult({ playerId, attempt, value }); };
    void Promise.resolve(supabase.rpc('points_series_info', { p: playerId }))
      .then(async r => {
        const series = r.error ? null : parseSeries(r.data);
        done(series);
        if (!series || !live) return;
        const award = await loadAward(playerId, series);
        if (live) setAwardResult({ playerId, attempt, value: award });
      })
      .catch(() => done(null));
    return () => { live = false; };
  }, [playerId, attempt]);
  const current = result?.playerId === playerId && result.attempt === attempt ? result : null;
  const s = current?.value ?? null;
  const award = awardResult?.playerId === playerId && awardResult.attempt === attempt ? awardResult.value : null;
  return (
    <section aria-label={seriesTitle()} className={embedded ? 'ks-series-section' : 'ks-card ks-series-section'} style={embedded ? { marginTop: 12 } : undefined}>
      {!current ? <AttendanceSeriesSkeleton/> : !s ? (
        <div className="ks-series-shell ks-series-error">
          <SeriesHeading/>
          <div className="ks-series-goal">
            <p className="error" role="status">{tr('Не удалось загрузить серию посещений.')}</p>
            <button type="button" className="ks-btn secondary sm" aria-label={tr('Повторить загрузку серии')} onClick={() => setAttempt(a => a + 1)}>{tr('Повторить загрузку серии')}</button>
          </div>
        </div>
      ) : (
        <>
          <div className="ks-series-shell">
            <SeriesHeading record={s.record}/>
            <div className="ks-series-main">
              <b className="ks-series-count">{s.current}</b>
              <div className="ks-series-copy">
                <b>{trainingWord(s.current)} {tr('подряд')}</b>
                <p>{s.current === 0 ? tr('Новая серия начнется с ближайшего занятия.') : s.current <= 3 ? tr('Отличный старт!') : tr('Так держать!')}</p>
              </div>
            </div>
            {s.next ? <SeriesGoal current={s.current} next={s.next}/> : <div className="ks-series-goal ks-series-no-goal"><p>{tr('Следующей цели пока нет.')}</p></div>}
          </div>
          {award && (
            <div className="ks-callout" style={{ marginTop: 8, padding: '8px 12px' }}>
              <b>{tr('Поздравляем! Бонус +{points}', { points: award.points })}</b>
              <p style={{ margin: '4px 0 0' }}>{tr('Серия: {n} {sessions} подряд', { n: award.threshold, sessions: trainingWord(award.threshold) })} · {fmtDate(award.date)}</p>
            </div>
          )}
        </>
      )}
    </section>
  );
}
