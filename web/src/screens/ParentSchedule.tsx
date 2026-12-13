import { useNavState } from '../nav';
import { Segmented } from '../ui/components';
import Booking from './Booking';
import ParentCalendar from './ParentCalendar';
import Schedule from './Schedule';
import { tr } from '../i18n';

// «Расписание» родителя: календарь ребенка, расписание групп и запись на занятия.
// Заголовок совпадает с открытой вкладкой и на всех вкладках стоит над переключателем (#1044, пункт 5);
// вложенные экраны свой заголовок не рисуют.
export default function ParentSchedule() {
  const [tab, setTab] = useNavState<'calendar' | 'groups' | 'booking'>('ps.tab', 'calendar', { persist: { kind: 'enum', values: ['calendar', 'groups', 'booking'] } });
  const items = [
    { value: 'calendar' as const, label: tr('Календарь') },
    { value: 'groups' as const, label: tr('Группы') },
    { value: 'booking' as const, label: tr('Запись на занятия') },
  ];
  const title = items.find(i => i.value === tab)?.label ?? tr('Расписание');
  return (
    <>
      <header className="ks-ps-head">
        <h1>{title}</h1>
        <Segmented label={tr('Раздел расписания')} value={tab} onChange={setTab} items={items} />
      </header>
      {tab === 'calendar' ? <ParentCalendar heading={false} /> : tab === 'groups' ? <Schedule heading={false} /> : <main className="page"><Booking /></main>}
    </>
  );
}
