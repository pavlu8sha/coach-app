import type { ReactNode } from 'react';
import { Avatar, Pill } from '../ui/components';
import { tr } from '../i18n';

// Подключение происходит в боте клуба. Страница без входа и без данных из базы: без имени бота кнопки нет
// (раньше вела в чат администратора Kickstart, #1236 Э4: чужие контакты не подставляются).
export const connectUrl = () => {
  const bot = (import.meta.env.VITE_TG_BOT_USERNAME as string | undefined)?.trim().replace(/^@/, '');
  return bot ? `https://t.me/${bot}` : null;
};

const Icon = ({ children }: { children: ReactNode }) => (
  <span className="ks-ico" aria-hidden="true">
    <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      {children}
    </svg>
  </span>
);

const BENEFITS = [
  { title: tr('Расписание'), text: tr('Тренировки и важные события клуба.'), icon: (<><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></>) },
  { title: tr('Прогресс ребенка'), text: tr('Баллы за занятия и достижения.'), icon: (<><path d="M3 17l6-6 4 4 8-8" /><path d="M15 7h6v6" /></>) },
  { title: tr('Все для семьи'), text: tr('Оплата и сообщения клуба в одном месте.'), icon: (<><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" /><circle cx="9" cy="7" r="4" /><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" /></>) },
];

// Вымышленный пример: статичный, не связан с базой и не похож на реального воспитанника.
const DEMO = { name: tr('Пример Игрок'), group: 'U10', points: 12, events: [[tr('Тренировка'), '+1'], [tr('Победа команды'), '+2'], [tr('Тренировка'), '+1']] };

// Страница для тех, кто открыл приложение без входа. Данных из базы здесь нет.
export default function Welcome({ onLogin }: { onLogin?: () => void }) {
  const CONNECT_URL = connectUrl();
  return (
    <main className="page">
      <section className="ks-hero">
        <img src="/icon-192.png" alt="" width="72" height="72" />
        <h1>KicksApp</h1>
        <p>{tr('Футбольная жизнь вашего ребенка в одном месте')}</p>
        {CONNECT_URL && (
          <a className="ks-btn" href={CONNECT_URL} target="_blank" rel="noreferrer">
            {tr('Подключиться к школе')}
          </a>
        )}
        {onLogin && (
          <p className="ks-login">
            {tr('Уже есть аккаунт?')}{' '}
            <button type="button" className="link-btn" onClick={onLogin}>
              {tr('Войти')}
            </button>
          </p>
        )}
      </section>
      <section className="ks-card" aria-label={tr('Что внутри')}>
        {BENEFITS.map(b => (
          <div className="ks-benefit" key={b.title}>
            <Icon>{b.icon}</Icon>
            <div>
              <b>{b.title}</b>
              <span className="t">{b.text}</span>
            </div>
          </div>
        ))}
      </section>
      <section className="ks-card ks-demo" aria-label={tr('Пример профиля')}>
        <Pill tone="neutral">{tr('Пример · вымышленные данные')}</Pill>
        <div className="ks-demo-head">
          <Avatar name={DEMO.name} />
          <span className="name">
            {DEMO.name}
            <small>{DEMO.group}</small>
          </span>
          <span className="ks-demo-pts">
            {DEMO.points}
            <small>{tr('баллов')}</small>
          </span>
        </div>
        {DEMO.events.map(([t, p], i) => (
          <div className="ks-demo-ev" key={i}>
            <span>{t}</span>
            <b>{p}</b>
          </div>
        ))}
      </section>
    </main>
  );
}
