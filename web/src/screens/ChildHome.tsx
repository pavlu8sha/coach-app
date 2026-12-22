import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { Failure, Loading } from './Message';
import { errMsg } from '../lib/coach';
import { useNav, useSubEntry } from '../nav';
import HomeworkFamily, { useHomeworkForFamily } from './HomeworkFamily';
import { tr } from '../i18n';

export interface ChildPlayer { id: string; name: string; group: string | null }

interface Totals { played: number; goals: number }

// Ввод кода от родителя: связывает аккаунт ребенка с игроком.
export function ChildCode({ onLinked }: { onLinked: () => void }) {
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setError(null);
    const r = await supabase.rpc('redeem_child_code', { c: code });
    setBusy(false);
    if (r.error) return setError(r.error.message.includes('too many attempts') ? tr('Слишком много попыток. Подождите 10 минут и попробуйте снова.') : r.error.message.includes('invalid code') ? tr('Код не подошел или устарел. Попросите родителя создать новый.') : r.error.message.includes('already linked') ? tr('К этому игроку уже привязан другой аккаунт.') : errMsg(r.error));
    if (!r.data) return setError(tr('Код не подошел или устарел. Попросите родителя создать новый.'));
    onLinked();
  };

  return (
    <main className="page">
      <h1>{tr('Главная')}</h1>
      <section className="ks-card">
        <h2>{tr('Введите код')}</h2>
        <p className="muted">{tr('Код создает родитель в приложении: «Профиль», «Мои дети», «Код для ребенка». Он действует 3 дня.')}</p>
        <form
          className="search"
          onSubmit={e => {
            e.preventDefault();
            void submit();
          }}
        >
          <input value={code} onChange={e => setCode(e.target.value.toUpperCase())} placeholder={tr('КОД')} maxLength={8} autoComplete="off" autoCapitalize="characters" aria-label={tr('Код от родителя')} />
          <button className="ks-btn" disabled={busy || code.trim().length < 8}>
            {tr('Привязать')}
          </button>
        </form>
        {error && <p className="error">{error}</p>}
      </section>
    </main>
  );
}

// Главная ребенка: имя, группа и сыгранные матчи. Свой профиль игрока открывается из вкладки «Профиль» (ChildProfile).
export default function ChildHome({ player }: { player: ChildPlayer }) {
  const [t, setT] = useState<Totals | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const nav = useNav();
  const homeworkOpen = Boolean(useSubEntry('hm.homework')); // домашние видеозадания (#265)
  const homework = useHomeworkForFamily();

  useEffect(() => {
    void (async () => {
      const mp = await supabase.from('match_players').select('played, goals').eq('player_id', player.id);
      if (mp.error) return setError(errMsg(mp.error));
      const parts = (mp.data ?? []) as { played: boolean; goals: number }[];
      setT({ played: parts.filter(p => p.played).length, goals: parts.reduce((s, p) => s + (p.goals ?? 0), 0) });
    })();
  }, [player.id, reload]);

  if (homeworkOpen) return <HomeworkFamily playerId={player.id} onBack={() => nav.back()} />;
  if (error) return <Failure title={tr('Не удалось загрузить данные')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  if (!t) return <Loading />;
  return (
    <main className="page">
      <h1>{tr('Главная')}</h1>
      <section className="ks-card">
        <div className="row">
          <div>
            <h2>{player.name}</h2>
            {player.group && <p className="muted">{player.group}</p>}
          </div>
        </div>
        <p className="muted">{tr('Матчей сыграно: {played} · голов: {goals}', { played: t.played, goals: t.goals })}</p>
        {homework && <button type="button" className="ks-btn secondary" onClick={() => nav.push('hm.homework')}>{tr('Домашние задания')}</button>}
      </section>
    </main>
  );
}
