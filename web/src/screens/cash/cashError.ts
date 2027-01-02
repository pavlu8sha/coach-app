import { coachError } from '../../lib/coach';
import { feePayError } from '../../lib/feePay';
import { tr } from '../../i18n';

export const errText = (m: string) => (m.includes('paid above total') ? tr('Оплата больше суммы заказа.') : m.includes('bad amount') ? tr('Сумма указана неверно.') : feePayError(m, coachError));

export const methodError = (m: string) =>
  /payment changed|payment cancelled|not a payment|payment not found/.test(m) ? tr('оплата уже изменена или отменена. Список обновлен.')
    : /payment refunded/.test(m) ? tr('по этой оплате был возврат. Способ оплаты менять нельзя.')
    : /guest payment unconfirmed/.test(m) ? tr('неизвестно, кто принял эту оплату гостя. Способ оплаты менять нельзя.')
    : /guest payment/.test(m) ? tr('способ оплаты гостя пока не меняется.')
    : /payment cash handover|payment cash refund allocation|payment cash holder assigned/.test(m) ? tr('эта оплата связана с кассовыми операциями. Способ оплаты менять нельзя.')
    : /forbidden/.test(m) ? tr('нет прав на это действие.')
    : /payment_method_change/.test(m) ? tr('правка способа для этого вида оплаты еще не установлена в базе (нужна миграция 0442).')
    : /audit not installed|PGRST202|Could not find the function|does not exist/.test(m) ? tr('правка способа еще не установлена в базе (нужны миграции 0179 и 0216).')
    : errText(m);
