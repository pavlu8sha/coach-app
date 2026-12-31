import { today } from '../../lib/coach';
import type { Due } from '../../lib/cashDues';
import { PaymentMethodOptions } from '../../ui/PaymentMethodOptions';
import { tr } from '../../i18n';

export function PaymentFields({ due, date, setDate, method, setMethod, sharedMethod }: {
  due: Due; date: string; setDate: (value: string) => void; method: string; setMethod: (value: string) => void; sharedMethod?: string;
}) {
  const dateField = due.kind === 'sub' || due.kind === 'eq' || due.kind === 'camp' || due.kind === 'ind' || due.kind === 'extra' || due.kind === 'visit' || due.kind === 'own_visit' || due.kind === 'match' || due.kind === 'event' || due.kind === 'club_event' || due.kind === 'remote' ? <label className="field">{tr('Дата')}<input type="date" value={date} max={today()} onChange={e => setDate(e.target.value)} /></label> : null;
  const methodField = sharedMethod !== undefined ? null : <label className="field">{tr('Способ')}<select value={method} onChange={e => setMethod(e.target.value)}><option value="">{tr('Выберите способ')}</option><PaymentMethodOptions /></select></label>;
  return dateField && methodField ? <div className="two pay-fields">{dateField}{methodField}</div> : dateField ?? methodField;
}
