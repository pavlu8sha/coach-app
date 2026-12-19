import { useState } from 'react';
import { useNav, useSubEntry } from '../nav';
import { closeApp, telegramName } from '../lib/telegram';
import { supabase } from '../lib/supabase';
import { getThemePref, saveThemePref, type ThemePref } from '../lib/theme';
import { applyTelegramTheme } from '../ui/telegram-theme';
import { Avatar, ListRow, Segmented } from '../ui/components';
import LangSwitch from '../ui/LangSwitch';
import { useConfirm } from '../ui/ConfirmSheet';
import PlayerProfile from './PlayerProfile';
import type { ChildPlayer } from './ChildHome';
import { tr } from '../i18n';

// Вкладка «Профиль» ребенка: свой профиль игрока, привязка, тема, язык, смена роли, выход.
// Без сравнений детей и рейтингов; уведомления бота и данные родителя сюда не входят.
export default function ChildProfile({ player, onChangeRole }: { player: ChildPlayer | null; onChangeRole: () => void }) {
  const { ask, dialog: confirmDialog } = useConfirm();
  const nav = useNav();
  const open = Boolean(useSubEntry('ch.profile')); // свой профиль игрока (#266, П1.2)
  const [pref, setPref] = useState<ThemePref>(getThemePref());
  const [busy, setBusy] = useState(false);
  if (open && player) return <PlayerProfile playerId={player.id} onBack={() => nav.back()} />;

  const choose = (p: ThemePref) => {
    saveThemePref(p);
    setPref(p);
    applyTelegramTheme('hybrid');
  };
  const logout = async () => {
    if (!(await ask({ title: tr('Выйти из аккаунта?'), note: tr('Приложение закроется. При следующем открытии из Telegram вход произойдет снова.'), confirmLabel: tr('Выйти'), danger: true }))) return;
    setBusy(true);
    await supabase.auth.signOut();
    closeApp();
  };
  const name = telegramName() ?? player?.name ?? tr('Ребенок');

  return (
    <main className="page">
      <h1>{tr('Профиль')}</h1>
      <div className="ks-card" style={{ display: 'flex', alignItems: 'center', gap: 14, padding: 14 }}>
        <Avatar name={name} large />
        <div style={{ minWidth: 0 }}>
          <b style={{ overflowWrap: 'anywhere' }}>{name}</b>
          <div className="ks-muted">{[tr('Ребенок'), player?.group].filter(Boolean).join(' · ')}</div>
        </div>
      </div>

      {player && (
        <>
          <ListRow title={tr('Мой профиль игрока')} sub={[tr('Карточка, матчи, баллы, тренировки')]} onClick={() => nav.push('ch.profile')} />
          <ListRow title={tr('Привязка к игроку')} sub={[tr('Привязан к игроку {name}. Отвязать может родитель.', { name: player.name })]} />
        </>
      )}

      <p className="ks-label">{tr('Тема')}</p>
      <Segmented
        label={tr('Тема оформления')}
        value={pref}
        onChange={choose}
        items={[
          { value: 'auto', label: tr('Авто') },
          { value: 'light', label: tr('Светлая') },
          { value: 'dark', label: tr('Темная') },
        ]}
      />

      <LangSwitch />

      <ListRow title={tr('Сменить роль')} sub={[tr('Родитель, ребенок, гость, тренер')]} onClick={onChangeRole} />
      <button type="button" className="ks-btn secondary" disabled={busy} onClick={() => void logout()}>
        {tr('Выйти')}
      </button>
      {confirmDialog}
    </main>
  );
}
