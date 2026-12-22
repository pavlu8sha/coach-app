import { SectionTabs } from '../ui/SectionTabs';
import { useNavState } from '../nav';
import CashDesk from './CashDesk';
import CashReport from './CashReport';
import LocationEquipment from './LocationEquipment';
import { tr } from '../i18n';

type Sub = 'cash' | 'report' | 'issue';

// Касса локального администратора (#321): платежи своих локаций и выдача формы (0108). Остальные разделы для него закрыты.
// База проверяет права на каждый запрос; список локаций здесь — только для подписи.
export default function LocationCash({ locations }: { locations: string[] }) {
  const [sub, setSub] = useNavState<Sub>('sub', 'cash', { entry: 0, persist: { kind: 'enum', values: ['cash', 'report', 'issue'] } });
  return (
    <>
      <SectionTabs label={tr('Раздел кассы')} value={sub} onChange={setSub} items={[{ value: 'cash', label: tr('Прием оплат') }, { value: 'issue', label: tr('Выдача формы') }, { value: 'report', label: tr('Отчет') }]}
        header={tabs => (
          <header style={{ maxWidth: 560, margin: '0 auto', padding: '12px 16px 0' }}>
            <p className="ks-muted" style={{ margin: 0 }}>{tr('Касса: {list}', { list: locations.join(', ') })}</p>
            {tabs}
          </header>
        )}
      >
        {sub === 'cash' ? <CashDesk mainAdmin={false} /> : sub === 'issue' ? <LocationEquipment /> : <CashReport />}
      </SectionTabs>
    </>
  );
}
