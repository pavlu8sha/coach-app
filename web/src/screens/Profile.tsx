import Competition from './Competition';
import { useState } from 'react';
import { useNav } from '../nav';
import { closeApp, telegramName } from '../lib/telegram';
import { supabase } from '../lib/supabase';
import { getThemePref, saveThemePref, type ThemePref } from '../lib/theme';
import { applyTelegramTheme } from '../ui/telegram-theme';
import { Avatar, ListRow, Segmented } from '../ui/components';
import LangSwitch from '../ui/LangSwitch';
import HomeScreenPrompt from '../ui/HomeScreenPrompt';
import NotifyToggle from '../ui/NotifyToggle';
import About from './About';
import ClubArticles from './ClubArticles';
import { SECTION_HINT } from '../lib/articles';
import MyData from './MyData';
import MyKids from './MyKids';
import ParentCamps from './ParentCamps';
import ParentEquipment from './ParentEquipment';
import { useConfirm } from '../ui/ConfirmSheet';
import { tr } from '../i18n';

// Профиль родителя. Имя берется из Telegram и видно только владельцу. Уведомления в Telegram — миграция 0026, docs/NOTIFICATIONS.md.
export default function Profile() {
  const { ask, dialog: confirmDialog } = useConfirm();
  type View = 'main' | 'kids' | 'equipment' | 'camps' | 'data' | 'articles' | 'news' | 'tournaments' | 'about';
  const nav = useNav();
  // подэкран профиля — запись стека: «Назад» и системная кнопка возвращают в профиль на прежнее место
  // последняя запись стека: из раздела «О клубе» можно перейти к заказу экипировки (следом идет вторая запись p.view), «Назад» возвращает в раздел
  const view = ((nav.entries.filter(e => e.screen === 'p.view').at(-1)?.params?.v as View | undefined) ?? 'main') as View;
  const setView = (v: View) => (v === 'main' ? nav.back() : nav.push('p.view', { v }));
  const [pref, setPref] = useState<ThemePref>(getThemePref());
  const [busy, setBusy] = useState(false);
  const name = telegramName();
  if (nav.top.screen === 'competition') return <Competition />;
  if (view === 'kids') return <MyKids onBack={() => setView('main')} />;
  if (view === 'equipment') return <ParentEquipment onBack={() => setView('main')} />;
  if (view === 'camps') return <ParentCamps onBack={() => setView('main')} />;
  if (view === 'data') return <MyData onBack={() => setView('main')} />;
  if (view === 'about') return <About role="parent" cabinet onOrder={() => nav.push('p.view', { v: 'equipment' })} onChangeRole={() => undefined} onBack={() => setView('main')} />;
  if (view === 'news' || view === 'tournaments') return <ClubArticles role="parent" section={view} onBack={() => setView('main')} />;
  if (view === 'articles') return <ClubArticles role="parent" onBack={() => setView('main')} />;

  const choose = (p: ThemePref) => {
    saveThemePref(p);
    setPref(p);
    applyTelegramTheme('hybrid');
  };
  const askLogout = async () => {
    if (!(await ask({ title: tr('Выйти из аккаунта?'), note: tr('Приложение закроется. При следующем открытии из Telegram вход произойдет снова.'), confirmLabel: tr('Выйти'), danger: true }))) return;
    await logout();
  };
  const logout = async () => {
    setBusy(true);
    await supabase.auth.signOut();
    closeApp();
  };

  return (
    <main className="page">
      <h1>{tr('Профиль')}</h1>
      <button className="ks-btn secondary" onClick={() => nav.push('competition')}>{tr('Приглашения')}</button>
      <div className="ks-card" style={{ display: 'flex', alignItems: 'center', gap: 14, padding: 14 }}>
        <Avatar name={name ?? tr('Родитель')} large />
        <div style={{ minWidth: 0 }}>
          <b style={{ overflowWrap: 'anywhere' }}>{name ?? tr('Родитель')}</b>
          {name && <div className="ks-muted">{tr('Родитель')}</div>}
        </div>
      </div>

      <ListRow title={tr('Мои дети')} onClick={() => setView('kids')} />
      <ListRow title={tr('Мои данные')} sub={[tr('Скачать, удалить')]} onClick={() => setView('data')} />

      <p className="ks-label">{tr('Заказы и записи')}</p>
      <ListRow title={tr('Экипировка')} sub={[tr('Заказы и их история')]} onClick={() => setView('equipment')} />
      <ListRow title={tr('Сборы')} sub={[tr('Записи и платежи по сборам')]} onClick={() => setView('camps')} />

      <p className="ks-label">{tr('О клубе')}</p>
      <ListRow title={tr('О клубе')} sub={[tr('Филиалы, чемпионаты, экипировка, сборы')]} onClick={() => setView('about')} />
      <ListRow title={tr('Новости клуба')} sub={[SECTION_HINT.news]} onClick={() => setView('news')} />
      <ListRow title={tr('Турниры и матчи')} sub={[SECTION_HINT.tournaments]} onClick={() => setView('tournaments')} />
      <ListRow title={tr('Материалы клуба')} sub={[tr('Цели, правила и полезная информация')]} onClick={() => setView('articles')} />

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

      <HomeScreenPrompt />
      <NotifyToggle directions hint={tr('Бот пришлет сообщение, когда администратор ответит на запрос о ребенке, при оплате и при баллах от тренера. Чтобы сообщения приходили, один раз нажмите «Старт» в чате с ботом клуба.')} />

      <button type="button" className="ks-btn secondary" onClick={() => void askLogout()}>
        {tr('Выйти')}
      </button>
      {confirmDialog}
    </main>
  );
}
