import { Pill } from '../../ui/components';
import { formatGroupedClubAmount as gel } from '../../lib/currency';
import { tr } from '../../i18n';
import { useCashPayment, type DueCardProps } from './useCashPayment';
import { CashPaymentForm } from './CashPaymentForm';

export function DueCard(props: DueCardProps) {
  const { due, open, onOpen, sharedMethod, locked = false } = props;
  const payment = useCashPayment(props);
  const { left, dialog, closureDialog } = payment;
  return (
    <div className="ks-card ks-due">
      <div className="ks-line"><b style={{ overflowWrap: 'anywhere' }}>{due.title}</b><span role="img" aria-label={tr('Осталось оплатить {x}', { x: gel(left) })}><Pill tone={due.advance ? 'neutral' : 'danger'} dot>{gel(left)}</Pill></span></div>
      <div className="ks-muted" style={{ fontSize: 13 }}>{due.paid > 0 ? tr('Внесено {paid} из {due}', { paid: gel(due.paid), due: gel(due.due) }) : tr('К оплате {due}', { due: gel(due.due) })}{due.sub ? ` · ${due.sub}` : ''}</div>
      <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={locked} onClick={onOpen}>{open ? tr('Свернуть') : tr('Принять оплату')}</button>
      {open && !locked && (
        <CashPaymentForm playerId={props.playerId} due={due} discounts={props.discounts} sharedMethod={sharedMethod} payment={payment} />
      )}
      {dialog}
      {closureDialog}
    </div>
  );
}
