import { useCallback, useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { errMsg, fmtDate } from '../lib/coach';
import { monthLabel } from '../lib/pointsLedger';
import { formatAvg, ratingLetter } from '../lib/rating';
import { attendanceByMonth, ownTrend, ratedMatches, tournamentLine, type TournamentRow } from '../lib/progress';
import { EmptyState, SkeletonRows } from '../ui/components';
import TestHistory from './TestHistory';
import { tr } from '../i18n';

// Вкладка «Прогресс» профиля игрока (этап 3, условия П1-П7 в docs/MATCH_GRADES_PROGRESS_ACCEPTANCE.md).
// Только данные этого игрока: оценки его матчей, рейтинги его турниров, его посещаемость; сравнение только с его собственным прошлым.
// Других игроков, мест и таблиц голов здесь нет. Доступ решает сервер (RLS и player_tournament_ratings).

interface Raw {
  matches: { played: boolean; performance_rating: number | null; matches: { played_on: string; opponent: string | null } | null }[];
  tournaments: TournamentRow[];
  train: { day: string; status: string }[];
}

// Память между открытиями вкладки: данные показываются сразу, свежие подтягиваются тихо. Сбрасывается при выходе и смене пользователя;
// ответ, начатый до сброса, после него не принимается (чужие данные в первый кадр не попадают).
const cache = new Map<string, Raw>();
let epoch = 0;
let lastUser: string | undefined;
export function resetProgressCache(): void { epoch += 1; cache.clear(); lastUser = undefined; }
export function progressAuthEvent(ev: string, session: { user?: { id?: string } } | null): void {
  const id = session?.user?.id;
  if (ev === 'SIGNED_OUT' || (id && lastUser && id !== lastUser)) resetProgressCache();
  if (ev === 'SIGNED_OUT') lastUser = undefined;
  else if (id) lastUser = id;
}

const todayTbilisi = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tbilisi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const daysAgo = (iso: string, d: number) => { const t = new Date(`${iso}T00:00:00Z`); t.setUTCDate(t.getUTCDate() - d); return t.toISOString().slice(0, 10); };

async function fetchProgress(playerId: string): Promise<Raw> {
  const today = todayTbilisi();
  const [mp, tt, th] = await Promise.all([
    supabase.from('match_players').select('played, performance_rating, matches(played_on, opponent)').eq('player_id', playerId),
    supabase.rpc('player_tournament_ratings', { p: playerId }),
    supabase.rpc('player_training_history', { p: playerId, p_from: daysAgo(today, 92), p_to: today }),
  ]);
  const err = mp.error ?? tt.error ?? th.error;
  if (err) throw err;
  return {
    matches: (mp.data ?? []) as unknown as Raw['matches'],
    tournaments: (tt.data ?? []) as unknown as TournamentRow[],
    train: ((th.data ?? []) as { day: string; status: string }[]),
  };
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="ks-slot" style={{ padding: '6px 0' }}>
      <span className="ks-slot-main">{label}</span>
      <b style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>{value}</b>
    </div>
  );
}

export default function PlayerProgress({ playerId }: { playerId: string }) {
  return <><ProgressSummary key={playerId} playerId={playerId} /><TestHistory key={'tests:' + playerId} playerId={playerId} /></>;
}

function ProgressSummary({ playerId }: { playerId: string }) {
  const [raw, setRaw] = useState<Raw | null>(() => cache.get(playerId) ?? null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const start = epoch;
    let live = true;
    setRaw(cache.get(playerId) ?? null);
    setError(null);
    fetchProgress(playerId).then(
      d => { if (!live || start !== epoch) return; cache.set(playerId, d); setRaw(d); },
      e => { if (!live || start !== epoch) return; setError(errMsg(e)); },
    );
    return () => { live = false; };
  }, [playerId, reload]);

  if (!raw) {
    if (error) {
      return (
        <section className="ks-card" aria-label={tr('Прогресс')}>
          <p style={{ marginTop: 0 }}><b>{tr('Не удалось загрузить прогресс')}</b></p>
          <p className="muted">{error}</p>
          <button type="button" className="ks-btn secondary" onClick={() => setReload(n => n + 1)}>{tr('Повторить')}</button>
        </section>
      );
    }
    return <section className="ks-card" aria-label={tr('Прогресс')} aria-busy="true"><SkeletonRows count={4} avatar={false} /></section>;
  }

  const list = ratedMatches(raw.matches);
  const trend = ownTrend(list);
  const tours = raw.tournaments.map(tournamentLine);
  const att = attendanceByMonth(raw.train, todayTbilisi());

  return (
    <div aria-label={tr('Прогресс')}>
      {error && <p className="muted" role="status">{tr('Не удалось обновить, показаны сохраненные данные.')}</p>}
      <section className="ks-card" aria-label={tr('Оценки матчей')}>
        <h2 style={{ marginTop: 0 }}>{tr('Оценки матчей')}</h2>
        {!trend ? (
          <EmptyState icon="calendar" title={tr('Оценок пока нет')} text={tr('Они появятся после матчей, где тренер выставит оценку.')} />
        ) : (
          <>
            <Row label={tr('Последние матчи ({n})', { n: trend.n })} value={`${trend.lastLetter} · ${trend.lastAvg}`} />
            {trend.prevLetter && <Row label={tr('Предыдущие матчи ({n})', { n: trend.prevN })} value={`${trend.prevLetter} · ${trend.prevAvg}`} />}
            <ul className="ks-list" style={{ listStyle: 'none', margin: '8px 0 0', padding: 0 }}>
              {list.slice(0, 10).map((m, i) => (
                <li key={`${m.played_on}-${i}`}>
                  <Row label={`${fmtDate(m.played_on)}${m.opponent ? ` · ${m.opponent}` : ''}`} value={ratingLetter(m.rating) as string} />
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      <section className="ks-card" aria-label={tr('Турниры')}>
        <h2 style={{ marginTop: 0 }}>{tr('Турниры')}</h2>
        {!tours.length ? (
          <p className="muted" style={{ margin: 0 }}>{tr('Оценок за турниры пока нет.')}</p>
        ) : tours.map(t => (
          <Row
            key={t.id}
            label={t.name ?? tr('Турнир')}
            value={t.rating.kind === 'rating'
              ? `${t.rating.letter} · ${formatAvg(t.rating.avg)}`
              : t.singleLetter ? tr('Оценен 1 матч: {letter}', { letter: t.singleLetter }) : '—'}
          />
        ))}
      </section>

      <section className="ks-card" aria-label={tr('Посещаемость')}>
        <h2 style={{ marginTop: 0 }}>{tr('Посещаемость')}</h2>
        {att.map(a => <Row key={a.month} label={monthLabel(a.month)} value={tr('Был: {n}', { n: a.present })} />)}
      </section>
    </div>
  );
}
