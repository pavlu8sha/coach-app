import { Pill } from '../../ui/components';
import { type Due } from '../../lib/cashDues';
import { gel } from '../MonthPayments';
import { tr } from '../../i18n';
import { remainingAmount } from './paymentFields';
import type { PaymentProps } from './useCashPayment';
import { CashPaymentForm } from './CashPaymentForm';

type Props = Omit<PaymentProps, 'left'> & { onOpen: () => void; locked?: boolean };

export function DueCard(props: Props) {
  const { due, open, locked, onOpen } = props;
  const left = remainingAmount(due);
  return (
    <div className="ks-card ks-due">
      <div className="ks-line"><b style={{ overflowWrap: 'anywhere' }}>{due.title}</b><span role="img" aria-label={tr('Осталось оплатить {x}', { x: gel(left) })}><Pill tone={due.advance ? 'neutral' : 'danger'} dot>{gel(left)}</Pill></span></div>
      <div className="ks-muted" style={{ fontSize: 13 }}>{due.paid > 0 ? tr('Внесено {paid} из {due}', { paid: gel(due.paid), due: gel(due.due) }) : tr('К оплате {due}', { due: gel(due.due) })}{due.sub ? ` · ${due.sub}` : ''}</div>
      <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={locked} onClick={onOpen}>{open ? tr('Свернуть') : tr('Принять оплату')}</button>
      <CashPaymentForm {...props} left={left} />
    </div>
  );
}
