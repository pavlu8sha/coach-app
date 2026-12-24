import { useEffect, useState } from 'react';
import { supabase } from '../lib/supabase';
import { Failure } from './Message';
import AttendanceSeriesCard from './AttendanceSeriesCard';
import HomePlayerHero, { FamilyHomeSkeleton, HomePlayerHeroSkeleton } from './HomePlayerHero';
import { ChildUpcoming } from './FamilyUpcoming';
import { useNav, useSubEntry } from '../nav';
import { useHomeCards } from '../lib/homeCards';
import PlayerCardImage from './PlayerCardImage';
import PlayerProfile from './PlayerProfile';
import { errMsg } from '../lib/coach';
import HomeworkFamily, { useHomeworkForFamily } from './HomeworkFamily';
import { tr } from '../i18n';

export interface ChildPlayer { id: string; name: string; group: string | null }

interface Totals { playerId: string; played: number; goals: number }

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
  const profileEntry = useSubEntry('ch.home.profile');
  const cardEntry = useSubEntry('ch.home.card');
  const { cards, isLoading, updatePhoto } = useHomeCards([player.id], reload);

  useEffect(() => {
    let live = true;
    setError(null);
    void (async () => {
      try {
        const mp = await supabase.from('match_players').select('played, goals').eq('player_id', player.id);
        if (!live) return;
        if (mp.error) return setError(errMsg(mp.error));
        const parts = (mp.data ?? []) as { played: boolean; goals: number }[];
        setT({ playerId: player.id, played: parts.filter(p => p.played).length, goals: parts.reduce((s, p) => s + (p.goals ?? 0), 0) });
      } catch (e) { if (live) setError(errMsg(e)); }
    })();
    return () => { live = false; };
  }, [player.id, reload]);

  if (homeworkOpen) return <HomeworkFamily playerId={player.id} onBack={() => nav.back()} />;
  if (error) return <Failure title={tr('Не удалось загрузить данные')} text={error} onRetry={() => { setError(null); setReload(n => n + 1); }} />;
  if (!t || t.playerId !== player.id) return <FamilyHomeSkeleton title={tr('Главная')} />;
  if (cardEntry && cards[player.id]) return <PlayerCardImage key={player.id} playerId={player.id} input={cards[player.id].input}
    managedBack onBack={() => nav.back()} onPhotoChange={(photo, cut) => updatePhoto(player.id, photo, cut)} />;
  if (profileEntry || cardEntry) return <PlayerProfile key={player.id} playerId={player.id} onBack={() => nav.back()} onPhotoChange={(photo, cut) => updatePhoto(player.id, photo, cut)} />;
  return (
    <main className="page">
      <h1>{tr('Главная')}</h1>
      <div className="ks-home-hero-stack">
        {isLoading(player.id) ? <HomePlayerHeroSkeleton /> : <HomePlayerHero playerId={player.id} name={player.name} group={player.group} data={cards[player.id]}
          onCard={() => nav.push(cards[player.id] ? 'ch.home.card' : 'ch.home.profile')} onProfile={() => nav.push('ch.home.profile')}/>}
        <section className="ks-card">
          <dl className="ks-home-kid-stats"><div><dt>{tr('Сыгранные матчи')}</dt><dd>{t.played}</dd></div><div><dt>{tr('Голы')}</dt><dd>{t.goals}</dd></div></dl>
        <AttendanceSeriesCard playerId={player.id} embedded />
          {homework(player.id) && <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} onClick={() => nav.push('hm.homework')}>{tr('Домашние задания')}</button>}
        </section>
      </div>
      <ChildUpcoming player={player.id}/>
    </main>
  );
}
