import { useEffect, useState } from 'react';
import { tr } from '../i18n';
import { supabase } from '../lib/supabase';
import { useNav } from '../nav';
import { ListRow } from '../ui/components';
import { CampDiary, DiaryLinks } from './CampDiary';
import CoachEarnings from './CoachEarnings';
import CoachProfile from './CoachProfile';
import CoachWorkspace from './CoachWorkspace';
import TrainerLog from './TrainerLog';

/** Открыт ли тренеру заработок: null, если узнать не удалось. */
async function earningsOpen(): Promise<boolean | null> {
  const e = await Promise.resolve(supabase.rpc('coach_earnings', { p_month: null })).catch(() => null);
  return e?.error?.code === 'PGRST202' ? false : e && !e.error && e.data?.state ? e.data.state === 'ready' : null;
}

/** «Еще» у тренера (#911): то, что не относится к отметкам, матчам и детям группы. Условия: docs/acceptance/coach-more-911.md. */
export default function CoachMore() {
  const nav = useNav();
  const [groups, setGroups] = useState<string[] | null | undefined>(undefined); // живет дольше профиля: «Назад» в него не мигает загрузкой
  const [earnings, setEarnings] = useState<boolean | null | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    void earningsOpen().then(v => { if (active) setEarnings(v); });
    return () => { active = false; };
  }, [attempt]);

  const back = () => nav.back();
  const { screen, params } = nav.top;
  if (screen === 'coachLog') return <TrainerLog readOnly back={back} />;
  if (screen === 'coachMe') return <CoachProfile groups={groups} onGroups={setGroups} back={back} />;
  if (screen === 'myGroups') return <CoachWorkspace back={back} />;
  if (screen === 'myEarnings') return <CoachEarnings back={back} />;
  if (screen === 'diary.staff' && params.id) return <CampDiary key={params.id} cid={params.id} />;
  return (
    <main className="page">
      <h1>{tr('Еще')}</h1>
      <ListRow icon="user" title={tr('Мой профиль')} sub={[tr('Группы, уведомления, тема, язык')]} onClick={() => nav.push('coachMe')} />
      <ListRow icon="clock" title={tr('Учет')} sub={[tr('Мои тренировки и матчи, журнал клуба')]} onClick={() => nav.push('coachLog')} />
      {/* Ниже строки, которые ждут сервер: появляясь, они не сдвигают верхние. */}
      <DiaryLinks />
      {earnings && <ListRow icon="wallet" title={tr('Мой заработок')} sub={[tr('Начисления и выплаты по месяцам')]} onClick={() => nav.push('myEarnings')} />}
      {earnings === null && <p className="muted" role="alert">
        {tr('Не удалось проверить, открыт ли заработок.')}{' '}
        <button type="button" className="ks-back" onClick={() => setAttempt(n => n + 1)}>{tr('Повторить')}</button>
      </p>}
    </main>
  );
}
