import { useEffect, useState } from 'react';
import { tr } from '../i18n';
import { canonicalLocation } from '../lib/branches';
import { fmtShort } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { useNavState } from '../nav';
import { EmptyState, ListRow } from '../ui/components';
import { Failure, Loading } from './Message';
import { monthName, nextMonth } from '../lib/monthFormat';
import './CoachHistory.css';

interface Training { day: string; time: string | null; group: string; kind: string; location: string | null }
interface Game { day: string; team: string; opponent: string | null; ours: number; theirs: number | null; roles: string[] }
interface History { day: string; month: string; state: 'ready' | 'unlinked' | 'unnamed'; first?: string | null; trainings?: Training[]; matches?: Game[] }

/** Месяцы от первого своего факта до текущего, новые сверху; выбранный месяц есть в списке всегда. */
const monthsOf = (h: History) => {
  const last = `${h.day.slice(0, 7)}-01`;
  const out: string[] = [];
  for (let m = `${(h.first ?? h.day).slice(0, 7)}-01`; m <= last; m = nextMonth(m)) out.push(m);
  return [...new Set([...out, h.month])].sort().reverse();
};

/** «Моя история» тренера (#911): автора определяет сервер по сессии, экран передает только месяц. */
export default function CoachHistory() {
  const [month, setMonth] = useNavState<string | null>('tl.myMonth', null);
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<History | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<'missing' | 'failed' | null>(null);

  useEffect(() => {
    let active = true; // ответ прежнего месяца не должен заменить новый
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const r = await supabase.rpc('coach_history', { p_month: month });
        if (!active) return;
        if (r.error || !r.data?.state) setError(r.error?.code === 'PGRST202' ? 'missing' : 'failed');
        else setData(r.data as History);
      } catch {
        if (active) setError('failed');
      }
      if (active) setLoading(false);
    })();
    return () => { active = false; };
  }, [month, attempt]);

  if (error === 'missing') return <EmptyState icon="users" title={tr('Личная история пока недоступна')} text={tr('Раздел появится после обновления базы. Остальные вкладки работают как раньше.')} />;
  if (error) return <Failure title={tr('Не удалось загрузить историю')} text={tr('Проверьте связь и попробуйте еще раз.')} onRetry={() => setAttempt(n => n + 1)} />;
  if (!data) return <Loading />;
  if (data.state !== 'ready') return (
    <EmptyState icon="users" title={data.state === 'unlinked' ? tr('Аккаунт не связан с карточкой тренера') : tr('В карточке тренера нет имени в учете')}
      text={tr('Попросите администратора проверить карточку: «Еще → Тренеры → Реестр». После этого здесь появятся ваши занятия и матчи.')} />
  );

  const trainings = data.trainings ?? [];
  const matches = data.matches ?? [];
  return (
    <>
      <select className="ks-select" aria-label={tr('Месяц')} value={month ?? data.month} onChange={e => setMonth(e.target.value)}>
        {monthsOf(data).map(m => <option key={m} value={m}>{monthName(m)}</option>)}
      </select>
      {loading ? <Loading avatar={false} /> : (
        <>
          <div className="coach-history-sum">
            <div className="ks-card"><b>{trainings.length}</b><span>{tr('Проведено занятий')}</span></div>
            <div className="ks-card"><b>{matches.length}</b><span>{tr('Сыграно матчей')}</span></div>
          </div>
          {!trainings.length && !matches.length && <EmptyState icon="users" title={tr('За этот месяц записей нет')} text={tr('Здесь видны только проведенные занятия и сыгранные матчи, где вы записаны.')} />}
          {trainings.length > 0 && <h2>{tr('Занятия')}</h2>}
          {trainings.map((t, i) => (
            <ListRow key={i} title={[fmtShort(t.day), t.time, t.group].filter(Boolean).join(' · ')}
              sub={[[tr(t.kind), t.location && canonicalLocation(t.location)].filter(Boolean).join(' · ')]} />
          ))}
          {matches.length > 0 && <h2>{tr('Матчи')}</h2>}
          {matches.map((g, i) => (
            <ListRow key={i} title={[fmtShort(g.day), g.opponent ? `${g.team} – ${g.opponent}` : g.team].join(' · ')}
              sub={[g.roles.map(r => tr(r)).join(', ')]} end={<b>{g.ours}:{g.theirs ?? '?'}</b>} />
          ))}
        </>
      )}
    </>
  );
}
