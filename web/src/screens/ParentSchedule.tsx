import { SectionTabs } from '../ui/SectionTabs';
import { useNav, useNavState } from '../nav';
import Booking from './Booking';
import ParentCalendar from './ParentCalendar';
import ParentCamps from './ParentCamps';
import Schedule from './Schedule';
import { tr } from '../i18n';

// «Расписание» родителя: календарь ребенка, расписание групп и запись на занятия.
// Заголовок совпадает с открытой вкладкой и на всех вкладках стоит над переключателем (#1044, пункт 5);
// вложенные экраны свой заголовок не рисуют.
export default function ParentSchedule({ competitionInvitesEnabled = false }: { competitionInvitesEnabled?: boolean }) {
  const [tab, setTab] = useNavState<'calendar' | 'groups' | 'booking'>('ps.tab', 'calendar', { entry: 0, persist: { kind: 'enum', values: ['calendar', 'groups', 'booking'] } });
  const nav = useNav();
  const campEntry = nav.top.screen === 'ps.calendar-camp' ? nav.top : nav.top.screen === 'diary.family' && nav.entries.at(-2)?.screen === 'ps.calendar-camp' && nav.entries.at(-2)?.params.id === nav.top.params.id ? nav.entries.at(-2) : undefined;
  const camp = campEntry?.params;
  if (campEntry && camp?.id && camp.player && camp.day) return <ParentCamps key={campEntry.id}
    calendarTarget={{ camp: camp.id, player: camp.player, day: camp.day }} onBack={() => nav.back()} />;
  const items = [
    { value: 'calendar' as const, label: tr('Календарь') },
    { value: 'groups' as const, label: tr('Группы') },
    { value: 'booking' as const, label: tr('Запись на занятия') },
  ];
  const title = items.find(i => i.value === tab)?.label ?? tr('Расписание');
  return (
    <>
      <SectionTabs label={tr('Раздел расписания')} value={tab} onChange={setTab} items={items}
        header={tabs => (
          <header className="ks-ps-head">
            <h1>{title}</h1>
            {tabs}
          </header>
        )}
      >
      {tab === 'calendar' ? <ParentCalendar heading={false} competitionInvites={competitionInvitesEnabled} onOpenCamp={(id, player, day) => nav.push('ps.calendar-camp', { id, player, day })} /> : tab === 'groups' ? <Schedule heading={false} /> : <main className="page"><Booking /></main>}
      </SectionTabs>
    </>
  );
}
