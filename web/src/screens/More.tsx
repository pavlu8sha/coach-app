import { useEffect, useState } from 'react';
import type { TodayMutationActor } from '../lib/todayMutationScope';
import type { CoachGroup } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { BackNav } from '../ui/nav';
import { SECTIONS, isSection, type SectionId } from '../lib/adminMenu';
import { ownsClub, useOwnerAccess } from '../lib/ownerAccess';
import { NavEntry, dirtyGuard, useNav, useNavStore } from '../nav';
import { ListRow } from '../ui/components';
import HomeScreenPrompt from '../ui/HomeScreenPrompt';
import NotifyToggle from '../ui/NotifyToggle';
import LangSwitch from '../ui/LangSwitch';
import ThemePreference from '../ui/ThemePreference';
import AdminSection from './AdminSection';
import Attention, { type SignalTarget } from './Attention';
import { tr } from '../i18n';

// «Еще» у администратора: разделы, которых нет на нижней панели. Открытый подраздел хранится в стеке раздела «Еще» (src/nav):
// «Назад» и системная кнопка возвращают в каталог на прежнее место, повторное нажатие «Еще» ничего не сбрасывает.
export default function More({ groups, mine = [], bar, onMenuChanged, onGroupsChanged, onPreview, canOpenGuardianCoverage = false, previewClubId = null, ownerClubId = previewClubId, clubEventActor }: { groups: CoachGroup[]; mine?: CoachGroup[]; bar: SectionId[]; onMenuChanged: () => void; onGroupsChanged?: () => void; onPreview?: (r: 'guest' | 'parent' | 'child') => void; canOpenGuardianCoverage?: boolean; previewClubId?: string | null; ownerClubId?: string | null; clubEventActor?: TodayMutationActor }) {
  const nav = useNav();
  const store = useNavStore();
  // Каталог может временно показаться вместо сохраненного закрытого подраздела.
  // Явный выбор другого раздела заменяет старый стек, иначе первая запись
  // вновь подменит новый экран. Доступный восстановленный раздел не трогаем.
  const openSection = (id: string) => {
    if (nav.depth > 1) nav.backToRoot();
    nav.push('section', { id });
  };
  // «Требует внимания» (#1004): раздел открывается в стеке «Еще», как из каталога, сразу на нужной вкладке
  const openTarget = (t: SignalTarget) => {
    t.ui.filter(u => u.entry === 'list').forEach(u => store.setUi(nav.root, 0, u.key, u.value));
    openSection(t.section);
    t.ui.filter(u => u.entry === 'section').forEach(u => store.setUi(nav.root, 1, u.key, u.value));
  };
  const access = useOwnerAccess();
  const owner = access.isOwner; // отчеты по собственному гранту (#269)
  const ownerHere = ownsClub(access, ownerClubId); // действия в текущем клубе (#1698)
  // «Прием наличных» только у назначенного получателя: тот же серверный признак, что выбирает вид экрана (cash_handover_role, #719)
  const [cashReceiver, setCashReceiver] = useState(false);
  useEffect(() => {
    let live = true;
    void supabase.rpc('cash_handover_role').then(r => { if (live) setCashReceiver(!r.error && r.data === 'owner'); }, () => undefined);
    return () => { live = false; };
  }, []);
  // раздел — вторая запись стека; вложенные экраны раздела (карточка, форма) лежат выше и каталогом не подменяются
  const base = nav.entries[1];
  const subId = base?.screen === 'section' ? base.params.id : null;
  const sub: SectionId | 'owner' | 'owner-access' | 'owner-export' | 'owner-expenses' | 'owner-salaries' | 'owner-pay-rates' | 'owner-report' | 'owner-directions' | 'owner-other-income' | 'cash-handover' | null = (subId === 'owner-access' || subId === 'owner-export') ? (ownerHere ? subId : null) : (subId === 'owner' || subId === 'owner-expenses' || subId === 'owner-salaries' || subId === 'owner-pay-rates' || subId === 'owner-report' || subId === 'owner-directions' || subId === 'owner-other-income') && owner ? subId : subId === 'cash-handover' ? subId : subId && isSection(subId) ? subId : null;
  if (sub) {
    const birthdaySection = sub === 'players' && base?.ui['pl.origin'] === 'birthdays';
    return (
      <NavEntry index={nav.depth - 1}>
        {nav.depth === 2 && !(sub === 'cmatches' && store.getUi<boolean>(nav.root, 1, 'cm.competitionInvites')) && (
          <div style={{ maxWidth: 560, margin: '0 auto', padding: '8px 16px 0' }}>
            {birthdaySection ? <BackNav managed onBack={() => nav.back()} /> :
              <button type="button" className="ks-back" onClick={() => dirtyGuard.leave(() => nav.back())}>
                <span className="ks-chev back" aria-hidden="true" />
                {tr('Еще')}
              </button>}
          </div>
        )}
        <AdminSection id={sub} groups={groups} mine={mine} onMenuChanged={onMenuChanged} onGroupsChanged={onGroupsChanged} canOpenGuardianCoverage={canOpenGuardianCoverage} previewClubId={previewClubId} clubEventActor={clubEventActor} />
      </NavEntry>
    );
  }
  const items = SECTIONS.filter(s => !bar.includes(s.id));
  const groupsOrder = [...new Set(items.map(s => s.group))];
  return (
    <main className="page ks-menu">
      <h1>{tr('Еще')}</h1>
      <Attention onOpen={openTarget} birthdayScope={clubEventActor ? { uid: clubEventActor.id, clubId: previewClubId, current: clubEventActor.current, signal: clubEventActor.signal } : undefined} />
      <section aria-label={tr('Тема')}>
        <ThemePreference />
      </section>
      {groupsOrder.map(g => (
        <div key={g}>
          <p className="ks-label">{g}</p>
          {items.filter(s => s.group === g).map(s => (
            <ListRow key={s.id} icon={s.icon} title={s.title} sub={[s.sub]} onClick={() => openSection(s.id)} />
          ))}
        </div>
      ))}
      <div>
        <p className="ks-label">{tr('Наличные')}</p>
        <ListRow icon="wallet-cards" title={cashReceiver ? tr('Прием наличных') : tr('Передача наличных')} sub={[cashReceiver ? tr('Подтвердить наличные, которые передали администраторы') : tr('Передать собранные наличные Диме и подтвердить получение')]} onClick={() => openSection('cash-handover')} />
      </div>
      {owner && (
        <div>
          <p className="ks-label">{tr('Владелец')}</p>
          {ownerHere && <ListRow icon="user-round-cog" title={tr('Доступ')} sub={[tr('Администраторы и касса филиалов')]} onClick={() => openSection('owner-access')} />}
          <ListRow icon="wallet-cards" title={tr('Поступления')} sub={[tr('Подтвержденные поступления клуба за период')]} onClick={() => openSection('owner')} />
          <ListRow icon="wallet-cards" title={tr('Расходы')} sub={[tr('Оплаченные расходы клуба за месяц')]} onClick={() => openSection('owner-expenses')} />
          <ListRow icon="wallet-cards" title={tr('Зарплаты')} sub={[tr('Начислено, выплачено и остаток по тренерам')]} onClick={() => openSection('owner-salaries')} />
          <ListRow icon="wallet-cards" title={tr('Ставки')} sub={[tr('Оплата тренировки и матча по тренерам, с датой действия')]} onClick={() => openSection('owner-pay-rates')} />
          <ListRow icon="wallet-cards" title={tr('Итоги за период')} sub={[tr('Получено, расходы, выплаты и остаток к выплате')]} onClick={() => openSection('owner-report')} />
          <ListRow icon="wallet-cards" title={tr('Прочие поступления')} sub={[tr('Спонсоры и другие деньги клубу, внесенные вручную')]} onClick={() => openSection('owner-other-income')} />
        <ListRow icon="wallet-cards" title={tr('Результат по направлениям')} sub={[tr('Деньги по направлениям, мероприятия и сборы, филиалы')]} onClick={() => openSection('owner-directions')} />
          {ownerHere && <ListRow icon="wallet-cards" title={tr('Выгрузка данных')} sub={[tr('Все данные клуба одним файлом Excel')]} onClick={() => openSection('owner-export')} />}
        </div>
      )}
      {onPreview && (
        <>
          <p className="ks-label">{tr('Посмотреть как')}</p>
          <ListRow title={tr('Гость')} sub={[tr('«О клубе», заявка на пробную, расписание')]} onClick={() => onPreview('guest')} />
          <ListRow title={tr('Родитель')} sub={[tr('Экраны родителя без привязанных детей')]} onClick={() => onPreview('parent')} />
          <ListRow title={tr('Ребенок')} sub={[tr('Ввод кода от родителя')]} onClick={() => onPreview('child')} />
        </>
      )}
      <HomeScreenPrompt />
      <NotifyToggle hint={tr('Бот пришлет сообщение о новых запросах на привязку и на удаление данных. Чтобы сообщения приходили, один раз нажмите «Старт» в чате с ботом клуба.')} />
      <LangSwitch />
    </main>
  );
}
