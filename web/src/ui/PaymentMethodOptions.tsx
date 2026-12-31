import { tr } from '../i18n';
import { PAYMENT_METHODS } from '../lib/paymentMethods';

export function PaymentMethodOptions() {
  return PAYMENT_METHODS.map(method => <option key={method} value={method}>{tr(method)}</option>);
}
