import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { tr } from '../i18n';
import { fmtDate } from '../lib/coach';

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
  const title = tr('Серия посещений');
  const nextLabel = s?.next ? tr('До бонуса за {next_threshold} тренировок (+{next_bonus})', { next_threshold: String(s.next.count), next_bonus: s.next.bonus }) : '';
  return (
    <section aria-label={title} className={embedded ? undefined : 'ks-card'} style={embedded ? { marginTop: 12, minWidth: 0 } : { minWidth: 0 }}>
      <h3 style={{ margin: '0 0 8px' }}>{title}</h3>
      {!current ? embedded ? <div className="ks-home-series-skeleton" role="status" aria-label={tr('Загрузка')}>
        <i aria-hidden="true"/><i aria-hidden="true"/><i aria-hidden="true"/><i aria-hidden="true"/>
      </div> : <p className="muted" role="status">{tr('Загрузка…')}</p> : !s ? (
        <>
          <p className="error" role="status">{tr('Не удалось загрузить серию посещений.')}</p>
          <button type="button" className="ks-btn secondary sm" aria-label={tr('Повторить загрузку серии')} onClick={() => setAttempt(a => a + 1)}>{tr('Повторить загрузку серии')}</button>
        </>
      ) : (
        <>
          <div className="ks-slot" style={{ padding: '3px 0' }}><span className="ks-slot-main">{tr('Посещено подряд')}</span><b>{s.current}</b></div>
          <div className="ks-slot" style={{ padding: '3px 0' }}><span className="ks-slot-main">{tr('Личный рекорд')}</span><b>{s.record}</b></div>
          {award && (
            <div className="ks-callout" style={{ marginTop: 8, padding: '8px 12px' }}>
              <b>{tr('Поздравляем! Бонус +{points}', { points: award.points })}</b>
              <p style={{ margin: '4px 0 0' }}>{tr('Серия: {n} тренировок подряд', { n: award.threshold })} · {fmtDate(award.date)}</p>
            </div>
          )}
          {s.current === 0 && <p className="muted" style={{ margin: '4px 0' }}>{tr('Новая серия начнется с ближайшего занятия.')}</p>}
          {s.next && <>
            <div className="ks-slot" style={{ padding: '3px 0' }}><span className="ks-slot-main">{nextLabel}</span><b style={{ textAlign: 'right', flexShrink: 0 }}>{tr('осталось {remaining}', { remaining: s.next.remaining })}</b></div>
            <progress value={s.current} max={s.next.count} aria-label={nextLabel} style={{ width: '100%', maxWidth: '100%' }} />
          </>}
        </>
      )}
    </section>
  );
}
