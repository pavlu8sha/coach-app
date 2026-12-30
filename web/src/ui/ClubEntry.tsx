import { useCallback, useEffect, useState } from 'react';
import { tr } from '../i18n';
import { botLink, inviteLink, SHARED_BOT } from '../lib/clubProfile';
import { tgApp } from '../lib/telegram';
import './ClubEntry.css';

type Page = 'home' | 'owner' | 'coach' | 'family' | 'demo';

export function invitation(input: string) {
  const value = input.trim();
  const link = /^https:\/\/t\.me\/myfcapp_bot\?start(?:app)?=club_([a-z0-9-]+)$/i.exec(value);
  return inviteLink(SHARED_BOT, link ? link[1] : value);
}

function Demo() {
  const [team, select] = useState(0);
  const [marks, mark] = useState<boolean[][]>([[true, false, true], [false, true, false]]);
  const players = team ? ['Nika', 'Leo', 'Ana'] : ['Alex', 'Mia', 'Luka'];
  return <>
    <h2>FC Nova · {tr('Демо')}</h2>
    <p>{tr('Выберите группу и отметьте игроков. Это пример, данные не сохраняются.')}</p>
    <div className="fc-tabs">{['U10', 'U12'].map((name, i) =>
      <button key={name} aria-pressed={i === team} onClick={() => select(i)}>{name}</button>)}</div>
    <section className="ks-card">
      <h3>{team ? '18:30' : '16:00'} · {tr('Тренировка')}</h3>
      <p role="status">{tr('Присутствуют')} · {marks[team].filter(Boolean).length} / {players.length}</p>
      {players.map((name, i) => <label className="fc-row" key={name}>{name}
        <input type="checkbox" checked={marks[team][i]} onChange={() => mark(prev => prev.map((row, t) =>
          t !== team ? row : row.map((v, k) => i === k ? !v : v)))} />
      </label>)}
    </section>
  </>;
}

export function ownerInvitation(input: string) {
  const match = /^https:\/\/t\.me\/myfcapp_bot\?startapp=(new_[0-9a-f]{32})$/.exec(input.trim());
  return match ? botLink(SHARED_BOT, match[1]) : null;
}

function Request({ inactive }: { inactive: boolean }) {
  const [hasLink, chooseLink] = useState(false);
  const [link, setLink] = useState('');
  const url = ownerInvitation(link);
  const [club, setClub] = useState('');
  const [city, setCity] = useState('');
  const recipient = (import.meta.env.VITE_MYFCAPP_CONTACT as string | undefined)?.trim().replace(/^@/, '');
  const direct = recipient && /^[a-zA-Z][a-zA-Z0-9_]{4,31}$/.test(recipient) && !/bot$/i.test(recipient);
  const message = [tr('Хочу подключить клуб к MyFCApp'), club.trim(), city.trim()].join('\n');
  const target = direct && club.trim() && city.trim() ? 'https://t.me/' + recipient + '?text=' + encodeURIComponent(message) : undefined;
  return <>
    <h2>{tr('Я владелец клуба')}</h2>
    {inactive && <p role="alert">{tr('Ссылка больше не действует')}. {tr('Клуб по этой ссылке уже создан, либо ее срок вышел. Попросите новую ссылку у того, кто ее прислал.')}</p>}
    <p>{tr('Настройте группы, цены и расписание. Для создания клуба нужно одноразовое приглашение MyFCApp.')}</p>
    <div className="fc-tabs">
      <button aria-pressed={!hasLink} onClick={() => chooseLink(false)}>{tr('Запросить приглашение')}</button>
      <button aria-pressed={hasLink} onClick={() => chooseLink(true)}>{tr('У меня есть ссылка')}</button>
    </div>
    {hasLink ? <section className="ks-card">
      <p>{tr('Откройте личную ссылку в Telegram или вставьте ее сюда. Не пересылайте ее другим людям.')}</p>
      <label className="field">{tr('Ссылка для создания клуба')}
        <input value={link} type="url" maxLength={150} autoComplete="off" autoCapitalize="none" spellCheck={false} onChange={e => setLink(e.target.value)} />
      </label>
      {link.trim() && !url && <p role="alert">{tr('Нужна одноразовая ссылка от владельца MyFCApp.')}</p>}
      {url && <a className="ks-btn" href={url}>{tr('Открыть приглашение')}</a>}
    </section> : <section className="ks-card">
      <label className="field">{tr('Название клуба')}<input maxLength={80} value={club} onChange={e => setClub(e.target.value)} /></label>
      <label className="field">{tr('Город')}<input maxLength={60} value={city} onChange={e => setCity(e.target.value)} /></label>
      {club.trim() && city.trim() && <p className="fc-preview">{message}</p>}
      {direct ? <>
        <p>{tr('Проверьте текст и отправьте его в Telegram.')} <strong>@{recipient}</strong></p>
        <a className="ks-btn" aria-disabled={!target} href={target}>{tr('Продолжить в Telegram')}</a>
      </> : <p role="status">{tr('Прием заявок временно недоступен. Если у вас есть приглашение, откройте его в Telegram.')}</p>}
    </section>}
  </>;
}

export default function ClubEntry({ retry, inactive = false }: { retry?: () => void; inactive?: boolean }) {
  const [path, setPath] = useState<Page[]>(inactive ? ['home', 'owner'] : ['home']);
  const page = path[path.length - 1];
  const go = (next: Page) => setPath(prev => [...prev, next]);
  const back = useCallback(() => setPath(prev => prev.length > 1 ? prev.slice(0, -1) : prev), []);
  const [value, setValue] = useState('');
  const url = invitation(value);
  const home = page === 'home';
  useEffect(() => {
    if (home) return;
    const button = tgApp()?.BackButton;
    if (!button) return;
    button.onClick(back);
    button.show();
    return () => { button.offClick(back); button.hide(); };
  }, [back, home]);
  const choices = [
    ['owner', tr('Я владелец клуба'), tr('Заявка на подключение')],
    ['coach', tr('Я тренер'), tr('Тренировки и матчи')],
    ['family', tr('Я родитель или игрок'), tr('Вход по приглашению')],
  ] as const;
  return <main className="page fc-entry">
    {!home && <button className="link-btn" onClick={back}>‹ {tr('Назад')}</button>}
    {home && <>
      <section className="fc-pitch">
        <h1>MyFCApp</h1><p>{tr('Ваш футбольный клуб в Telegram')}</p>
        <button onClick={() => go('demo')}>{tr('Посмотреть демоверсию')} →</button>
      </section>
      <section className="ks-card">{choices.map(([id, title, sub]) =>
        <button className="fc-row" key={id} onClick={() => go(id)}>
          <span>{title}<small>{sub}</small></span><span aria-hidden="true">›</span>
        </button>)}</section>
      {retry ? <button className="ks-btn secondary" onClick={retry}>{tr('Повторить вход')}</button>
        : <a className="ks-btn secondary" href={'https://t.me/' + SHARED_BOT}>{tr('Подключиться к школе')}</a>}
    </>}
    {page === 'owner' && <Request inactive={inactive} />}
    {page === 'demo' && <Demo />}
    {page === 'coach' && <>
      <h2>{tr('Я тренер')}</h2>
      <p>{tr('Смотрите расписание клуба, отмечайте посещаемость и ведите матчи своих групп. Доступ назначает администратор.')}</p>
      <button className="ks-btn" onClick={() => go('demo')}>{tr('Попробовать отметки')}</button>
      <button className="ks-btn secondary" onClick={() => go('family')}>{tr('Вход по приглашению')}</button>
    </>}
    {page === 'family' && <>
      <h2>{tr('Вход по приглашению')}</h2>
      <p>{tr('Попросите ссылку у администратора клуба. Откройте ее в Telegram или вставьте ниже. Связь с игроком подтверждается отдельно.')}</p>
      <label className="field">{tr('Ссылка или код клуба')}<input maxLength={180} autoCapitalize="none" value={value} onChange={e => setValue(e.target.value)} /></label>
      {value.trim() && !url && <p role="alert">{tr('Проверьте ссылку или код клуба.')}</p>}
      {url && <a className="ks-btn" href={url}>{tr('Открыть приглашение')}</a>}
    </>}
  </main>;
}
