import { lang, tr } from '../src/i18n';
export function PaymentInfoNotice(_props?: unknown) {
  return <section className="ks-card"><h2>{tr('Реквизиты для оплаты')}</h2><p className="muted" role="status">{lang()==='en'?'Unavailable in demo. No bank details or real payments.':'Недоступно в демо. Здесь нет реквизитов и реальных платежей.'}</p></section>;
}
export default PaymentInfoNotice;
