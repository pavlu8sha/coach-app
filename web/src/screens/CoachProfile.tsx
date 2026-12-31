import { useEffect, useState } from 'react';
import { tr } from '../i18n';
import { supabase } from '../lib/supabase';
import { closeApp, telegramName } from '../lib/telegram';
import { useNav } from '../nav';
import { Avatar, ListRow } from '../ui/components';
import { useConfirm } from '../ui/ConfirmSheet';
import HomeScreenPrompt from '../ui/HomeScreenPrompt';
import LangSwitch from '../ui/LangSwitch';
import { BackNav } from '../ui/nav';
import NotifyToggle from '../ui/NotifyToggle';
import ThemePreference from '../ui/ThemePreference';
import { Loading } from './Message';

async function loadGroups(): Promise<string[] | null> {
  const w = await Promise.resolve(supabase.rpc('coach_workspace', { p_audit: false })).catch(() => null);
  return w && !w.error && Array.isArray(w.data?.rows) ? [...new Set((w.data.rows as { name: string }[]).map(r => r.name))] : null;
}

/** «Мой профиль» тренера (#911): свои группы и личные настройки. groups: undefined — еще грузятся, null — не загрузились. */
export default function CoachProfile({ groups, onGroups, back }: { groups: string[] | null | undefined; onGroups: (v: string[] | null) => void; back: () => void }) {
  const nav = useNav();
  const { ask, dialog } = useConfirm();
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const name = telegramName();
  useEffect(() => {
    let active = true;
    void loadGroups().then(v => { if (active) onGroups(v); });
    return () => { active = false; };
  }, [attempt, onGroups]);

  const logout = async () => {
    if (!(await ask({ title: tr('Выйти из аккаунта?'), note: tr('Приложение закроется. При следующем открытии из Telegram вход произойдет снова.'), confirmLabel: tr('Выйти') }))) return;
    setBusy(true);
    await supabase.auth.signOut();
    closeApp();
  };

  return (
    <main className="page">
      <BackNav onBack={back} managed />
      <h1>{tr('Мой профиль')}</h1>
      {groups === undefined ? <Loading /> : <>
        <div className="ks-card" style={{ display: 'flex', alignItems: 'center', gap: 14, padding: 14 }}>
          <Avatar name={name ?? tr('Тренер')} large />
          <div style={{ minWidth: 0 }}>
            <b style={{ overflowWrap: 'anywhere' }}>{name ?? tr('Тренер')}</b>
            {name && <div className="ks-muted">{tr('Тренер')}</div>}
          </div>
        </div>
        <ListRow title={tr('Мои группы')} sub={[groups === null ? tr('Не удалось загрузить') : groups.join(', ') || tr('Нет подтвержденных групп')]} onClick={() => nav.push('myGroups')} />
        {groups === null && <p className="muted" role="alert">
          {tr('Часть данных не загрузилась.')}{' '}
          <button type="button" className="ks-back" onClick={() => setAttempt(n => n + 1)}>{tr('Повторить')}</button>
        </p>}
        <ThemePreference />
        <LangSwitch />
        <HomeScreenPrompt />
        <NotifyToggle hint={tr('Бот пришлет сообщение, когда вам назначат группу, а если клуб включил, и об изменениях расписания, матчах и неотмеченных тренировках. Чтобы сообщения приходили, один раз нажмите «Старт» в чате с ботом клуба.')} />
        <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void logout()}>{tr('Выйти')}</button>
      </>}
      {dialog}
    </main>
  );
}
