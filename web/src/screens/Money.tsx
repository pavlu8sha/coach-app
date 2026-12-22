import { SectionTabs } from '../ui/SectionTabs';
import { useNavState } from '../nav';
import CashDesk from './CashDesk';
import CashReport from './CashReport';
import Debtors from './Debtors';
import MonthPayments from './MonthPayments';

type Sub = 'cash' | 'month' | 'debtors' | 'report';

// Вкладка «Оплаты» администратора, как в старом приложении: «Прием оплат» (платежи дня, отмена), «По месяцам и группам», «Должники»
export default function Money() {
  // подраздел возвращается при переключении вкладок и «Назад»
  const [sub, setSub] = useNavState<Sub>('sub', 'cash', { entry: 0, persist: { kind: 'enum', values: ['cash', 'month', 'debtors', 'report'] } });
  return (
    <>
      <SectionTabs label="Раздел оплат" value={sub} onChange={setSub} items={[{ value: 'cash', label: 'Прием оплат' }, { value: 'month', label: 'По месяцам' }, { value: 'debtors', label: 'Должники' }, { value: 'report', label: 'Отчет' }]}
        header={tabs => (
          <header style={{ maxWidth: 560, margin: '0 auto', padding: '12px 16px 0' }}>
            {tabs}
          </header>
        )}
      >
        {sub === 'cash' ? <CashDesk /> : sub === 'month' ? <MonthPayments /> : sub === 'report' ? <CashReport /> : <Debtors />}
      </SectionTabs>
    </>
  );
}
