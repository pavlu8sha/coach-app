// Значения хранятся в БД. Переводим только подписи при отображении.
export const CASH = 'Наличные';
export const TRANSFER = 'Перевод';
export const PAYMENT_METHODS = Object.freeze([CASH, TRANSFER] as const);
export type PaymentMethod = typeof PAYMENT_METHODS[number];

export function isPaymentMethod(value: unknown): value is PaymentMethod {
  return PAYMENT_METHODS.some(method => method === value);
}

// Только ключ фильтра cash_report. Не является вариантом для новой оплаты.
export const UNSPECIFIED_METHOD = 'не указан';

// Служебная отметка встречной записи, не способ новой оплаты.
export const PAYMENT_CORRECTION = 'Исправление';
