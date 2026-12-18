import { coachError } from '../../lib/coach';
import { feePayError } from '../../lib/feePay';
import { tr } from '../../i18n';

export const errText = (m: string) => (m.includes('paid above total') ? tr('Оплата больше суммы заказа.') : m.includes('bad amount') ? tr('Сумма указана неверно.') : feePayError(m, coachError));
