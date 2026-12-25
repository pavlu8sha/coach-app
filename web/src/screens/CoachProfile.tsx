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

/** groups null: назначения не загрузились; earnings null: неизвестно, открыт ли заработок. */
export type ProfileInfo = { groups: string[] | null; earnings: boolean | null };

async function loadInfo(): Promise<ProfileInfo> {
  const call = (name: string, args: object) => Promise.resolve(supabase.rpc(name, args)).catch(() => null);
  const [w, e] = await Promise.all([call('coach_workspace', { p_audit: false }), call('coach_earnings', { p_month: null })]);
  return {
    groups: w && !w.error && Array.isArray(w.data?.rows) ? [...new Set((w.data.rows as { name: string }[]).map(r => r.name))] : null,
    earnings: e?.error?.code === 'PGRST202' ? false : e && !e.error && e.data?.state ? e.data.state === 'ready' : null,
  };
}

/** «Мой профиль» тренера (#911): свои группы, заработок, если его открыл владелец, и личные настройки. */
export default function CoachProfile({ info, onInfo, back }: { info: ProfileInfo | null; onInfo: (v: ProfileInfo) => void; back: () => void }) {
  const nav = useNav();
  const { ask, dialog } = useConfirm();
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const name = telegramName();
  useEffect(() => {
    let active = true;
    void loadInfo().then(v => { if (active) onInfo(v); });
    return () => { active = false; };
  }, [attempt, onInfo]);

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
      {!info ? <Loading /> : <>
        <div className="ks-card" style={{ display: 'flex', alignItems: 'center', gap: 14, padding: 14 }}>
          <Avatar name={name ?? tr('Тренер')} large />
          <div style={{ minWidth: 0 }}>
            <b style={{ overflowWrap: 'anywhere' }}>{name ?? tr('Тренер')}</b>
            {name && <div className="ks-muted">{tr('Тренер')}</div>}
          </div>
        </div>
        <ListRow title={tr('Мои группы')} sub={[info.groups === null ? tr('Не удалось загрузить') : info.groups.join(', ') || tr('Нет подтвержденных групп')]} onClick={() => nav.push('myGroups')} />
        {info.earnings && <ListRow title={tr('Мой заработок')} sub={[tr('Начисления и выплаты по месяцам')]} onClick={() => nav.push('myEarnings')} />}
        {(info.groups === null || info.earnings === null) && <p className="muted" role="alert">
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
