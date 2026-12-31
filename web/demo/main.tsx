import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { lang, setLang, tr } from '../src/i18n';
import { NavProvider, useActiveRoot, dirtyGuard, DirtyGuardHost } from '../src/nav';
import { MobileTabs } from '../src/ui/MobileTabs';
import { Pill, NavSvg, type NavIcon } from '../src/ui/components';
import Home from '../src/screens/Home';
import ChildHome from '../src/screens/ChildHome';
import ParentSchedule from '../src/screens/ParentSchedule';
import ChildSchedule from '../src/screens/ChildSchedule';
import Matches from '../src/screens/Matches';
import Sessions from '../src/screens/Sessions';
import Schedule from '../src/screens/Schedule';
import { VerifiedPlayers } from '../src/screens/Players';
import MonthPayments from '../src/screens/MonthPayments';
import OwnerReport from '../src/screens/OwnerReport';
import Payments from '../src/screens/Payments';
import ParentEquipment, { resetParentEquipmentCache } from '../src/screens/ParentEquipment';
import { resetProgressCache } from '../src/screens/PlayerProgress';
import { resetPointsCache } from '../src/screens/PointsLedger';
import { resetMyKidsCache } from '../src/screens/MyKids';
import { demoChild, groups, role, roles, seedDemo, selectRole, guestSubmitted, mockGuestApply, type DemoRole } from './fixtures';
import '../src/ui/tokens.css';
import '../src/ui/kit.css';
import '../src/styles.css';
import '../src/ui/responsive.css';
import './demo.css';

const t=(ru:string,en:string)=>lang()==='en'?en:ru;
const roleLabel=(r:DemoRole)=>({parent:tr('Родитель'),child:tr('Ребенок'),coach:tr('Тренер'),admin:tr('Администратор'),owner:t('Владелец','Owner'),guest:tr('Гость')})[r];
type Tab='home'|'schedule'|'matches'|'payments'|'profile'|'sessions'|'players'|'report';
type Item={value:Tab;label:string;icon:NavIcon};
const allTabs=():Record<DemoRole,Item[]>=>({
 parent:[{value:'home',label:tr('Ребенок'),icon:'child'},{value:'schedule',label:tr('Расписание'),icon:'calendar'},{value:'matches',label:tr('Матчи'),icon:'trophy'},{value:'payments',label:tr('Оплата'),icon:'wallet'},{value:'profile',label:tr('Экипировка'),icon:'package'}],
 child:[{value:'home',label:tr('Главная'),icon:'child'},{value:'schedule',label:tr('Расписание'),icon:'calendar'}],
 coach:[{value:'sessions',label:tr('Отметки'),icon:'clipboard-check'},{value:'schedule',label:tr('Расписание'),icon:'calendar'}],
 admin:[{value:'players',label:tr('Игроки'),icon:'users'},{value:'payments',label:tr('Оплаты'),icon:'wallet'},{value:'sessions',label:tr('Отметки'),icon:'clipboard-check'},{value:'schedule',label:tr('Расписание'),icon:'calendar'}],
 owner:[{value:'report',label:t('Итоги','Overview'),icon:'wallet'},{value:'schedule',label:tr('Расписание'),icon:'calendar'}],
 guest:[{value:'home',label:t('О клубе','About'),icon:'info'},{value:'schedule',label:tr('Расписание'),icon:'calendar'}],
});
const activeInitial=(r:DemoRole)=>allTabs()[r][0].value;
function GuestDemo() {
  const [open,setOpen]=useState(false);
  const [sent,setSent]=useState(guestSubmitted);
  return <main className="page">
    <section className="ks-card demo-guest">
      <span className="demo-mark"><NavSvg icon="trophy" size={28}/></span>
      <Pill tone="primary">{t('Пример академии','Example academy')}</Pill>
      <h1>Demo Academy</h1>
      <p>{t('Детский футбол, понятное расписание и прогресс каждого игрока. Попробуйте, как это устроено в приложении.','Youth football, clear schedules and every player’s progress. Explore how it works in the app.')}</p>
      <div className="ks-pair"><div className="ks-tile"><b>U10 / U12</b>{t('Возрастные группы','Age groups')}</div><div className="ks-tile"><b>2</b>{t('Тренировочные поля','Training pitches')}</div></div>
    </section>
    <section className="ks-card">
      <h2>{t('Пробная тренировка','Trial session')}</h2>
      <p>{t('Попробуйте заполнить вымышленную заявку, которую увидел бы администратор. Не вводите личные данные.','Try a fictional application of the kind an administrator would see. Do not enter personal information.')}</p>
      {sent?<p role="status" className="demo-done">{t('Демо-заявка сохранена только в этом браузере. Ничего не отправлено.','Demo application saved in this browser only. Nothing was sent.')}</p>:!open?<button className="ks-btn" onClick={()=>setOpen(true)}>{t('Попробовать запись','Try an application')}</button>:<form onSubmit={e=>{e.preventDefault();mockGuestApply();setSent(true);}}>
        <div className="ks-slot"><span className="ks-slot-main">{tr('Ребенок')}</span><b>Taylor Demo</b></div>
        <div className="ks-slot"><span className="ks-slot-main">{t('Группа','Group')}</span><b>U10-A</b></div>
        <div className="ks-slot"><span className="ks-slot-main">{tr('Дата')}</span><b>{t('Следующая тренировка','Next session')}</b></div>
        <button type="submit" className="ks-btn">{t('Сохранить демо-заявку','Save demo application')}</button>
        <button type="button" className="ks-btn secondary" onClick={()=>setOpen(false)}>{tr('Назад')}</button>
      </form>}
    </section>
  </main>;
}
function DemoCabinet({r}:{r:DemoRole}) {
  const items=allTabs()[r];
  const [tab,setTab]=useActiveRoot<Tab>(activeInitial(r));
  const selected=items.some(x=>x.value===tab)?tab:activeInitial(r);
  let view;
  switch(selected) {
    case 'home': view=r==='parent'?<Home/>:r==='child'?<ChildHome player={demoChild}/>:<GuestDemo/>;break;
    case 'schedule': view=r==='parent'?<ParentSchedule/>:r==='child'?<ChildSchedule/>:<Schedule all editable={false}/>;break;
    case 'matches': view=<Matches/>;break;
    case 'profile': view=<ParentEquipment onBack={()=>setTab('home')}/>;break;
    case 'sessions': view=<Sessions groups={groups} admin={r==='admin'}/>;break;
    case 'players': view=<VerifiedPlayers/>;break;
    case 'payments': view=r==='admin'?<MonthPayments/>:<Payments/>;break;
    case 'report': view=<OwnerReport/>;break;
  }
  return <MobileTabs label={tr('Разделы')} value={selected} onChange={v=>dirtyGuard.leave(()=>setTab(v))} items={items}>{view}</MobileTabs>;
}
const hint=(r:DemoRole)=>({
 parent:t('Откройте профиль игрока или расписание и попробуйте записать ребёнка на занятие.','Open the player profile or schedule and try booking a session.'),
 child:t('Загляните в карточку и прогресс игрока, посмотрите серию посещений.','Explore your player card, progress and attendance streak.'),
 coach:t('Отметьте посещаемость группы и сохраните демо-отметки.','Mark group attendance and save the demo records.'),
 admin:t('Посмотрите список игроков и учёт абонементов. Все суммы условные.','Explore the player register and subscription accounting. All amounts are fictional.'),
 owner:t('Выберите период отчёта и подтвердите полноту демо-источников.','Choose a report period and mark demo sources as complete.'),
 guest:t('Посмотрите открытую информацию и макет заявки на пробную.','Explore the public information and sample trial application.'),
})[r];
function resetCaches(){resetParentEquipmentCache();resetProgressCache();resetPointsCache();resetMyKidsCache();}
seedDemo();
const savedTheme=()=>{try{return sessionStorage.getItem('academy-demo-theme')==='dark'?'dark':'light';}catch{return 'light';}};
function App() {
  const [r,setR]=useState(role),[epoch,setEpoch]=useState(0);
  const [theme,setTheme]=useState(savedTheme);
  document.documentElement.dataset.theme=theme;document.documentElement.lang=lang();
  const pick=(next:DemoRole)=>dirtyGuard.leave(()=>{selectRole(next);resetCaches();setR(next);setEpoch(n=>n+1);window.scrollTo({top:0});});
  const reset=()=>{dirtyGuard.reset();seedDemo(true);resetCaches();try{localStorage.removeItem('ks.card.opts.demo-p1');}catch{};setR(role());setEpoch(n=>n+1);window.scrollTo({top:0});};
  return <>
    <div className="demo-ribbon"><span className="demo-dot" aria-hidden="true"/>DEMO · {t('Данные вымышлены','Fictional data')}</div>
    <header className="demo-header">
      <div className="demo-brandline"><div className="demo-brand-icon"><NavSvg icon="trophy" size={25}/></div><div><b>{t('Демо футбольной академии','Football academy demo')}</b><small>{t('Интерактивное знакомство с KicksApp','Interactive KicksApp product tour')}</small></div></div>
      <div className="demo-controls"><label className="demo-role"><span>{t('Выберите роль','Choose role')}</span><select aria-label={t('Выберите роль','Choose role')} className="ks-select" value={r} onChange={e=>pick(e.target.value as DemoRole)}>{roles.map(x=><option value={x} key={x}>{roleLabel(x)}</option>)}</select></label>
      <div className="demo-tools"><button className="ks-btn secondary sm" onClick={()=>{const next=theme==='light'?'dark':'light';try{sessionStorage.setItem('academy-demo-theme',next);}catch{};setTheme(next);}} aria-label={t('Сменить тему','Toggle theme')}>{theme==='light'?'☾':'☀'}</button><button className="ks-btn secondary sm" aria-label={t('Сменить язык','Change language')} onClick={()=>dirtyGuard.leave(()=>setLang(lang()==='ru'?'en':'ru'))}>{lang()==='ru'?'EN':'RU'}</button></div></div>
      <p className="demo-hint">{hint(r)}</p>
      <div className="demo-bottomline"><small>{t('Изменения только в этом браузере','Changes stay in this browser')}</small><button className="ks-link" type="button" onClick={reset}>{t('Сбросить демо','Reset demo')}</button></div>
    </header>
    <NavProvider key={epoch} initial={activeInitial(r)}><DemoCabinet r={r}/><DirtyGuardHost/></NavProvider>
  </>;
}
// A demo must not send the visitor away to real club/bot destinations.
document.addEventListener('click', e=>{
  const anchor=(e.target as Element | null)?.closest('a[href]');
  if(anchor instanceof HTMLAnchorElement && !anchor.href.startsWith('blob:') && new URL(anchor.href,location.href).origin!==location.origin) e.preventDefault();
},true);
createRoot(document.getElementById('root')!).render(<App/>);
