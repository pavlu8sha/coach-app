// Валюта клуба (миграция 0423, docs/CLUB_CURRENCY_ACCEPTANCE.md). Здесь только список и текущее значение: без сервера и хранения,
// чтобы модуль могли использовать i18n и публичная страница сбора. Загружает валюту lib/clubCurrency.ts.
export type CurrencyCode = 'GEL' | 'AMD' | 'AZN' | 'KZT' | 'UZS' | 'KGS' | 'BYN' | 'UAH' | 'MDL' | 'RUB' | 'USD' | 'EUR' | 'GBP' | 'TRY' | 'PLN' | 'RSD' | 'ILS' | 'AED';
interface Currency { sign: string; name: string; max: number }
const TYPO = 100_000; // защита от опечатки в форме
const SMALL = 10_000_000; // валюты, где обычные суммы в десятки и тысячи раз больше; граница базы такая же

/** Знаки совпадают с club_currency_sign (0423). Названия переводятся при показе. */
export const CURRENCIES: Record<CurrencyCode, Currency> = {
  GEL: { sign: '₾', name: 'Грузинский лари', max: TYPO },
  AMD: { sign: '֏', name: 'Армянский драм', max: SMALL },
  AZN: { sign: '₼', name: 'Азербайджанский манат', max: TYPO },
  KZT: { sign: '₸', name: 'Казахстанский тенге', max: SMALL },
  UZS: { sign: 'сум', name: 'Узбекский сум', max: SMALL },
  KGS: { sign: 'сом', name: 'Киргизский сом', max: SMALL },
  BYN: { sign: 'Br', name: 'Белорусский рубль', max: TYPO },
  UAH: { sign: '₴', name: 'Украинская гривна', max: TYPO },
  MDL: { sign: 'MDL', name: 'Молдавский лей', max: TYPO },
  RUB: { sign: '₽', name: 'Российский рубль', max: SMALL },
  USD: { sign: '$', name: 'Доллар США', max: TYPO },
  EUR: { sign: '€', name: 'Евро', max: TYPO },
  GBP: { sign: '£', name: 'Фунт стерлингов', max: TYPO },
  TRY: { sign: '₺', name: 'Турецкая лира', max: TYPO },
  PLN: { sign: 'zł', name: 'Польский злотый', max: TYPO },
  RSD: { sign: 'RSD', name: 'Сербский динар', max: SMALL },
  ILS: { sign: '₪', name: 'Израильский шекель', max: TYPO },
  AED: { sign: 'AED', name: 'Дирхам ОАЭ', max: TYPO },
};
export const isCurrency = (v: unknown): v is CurrencyCode => typeof v === 'string' && Object.hasOwn(CURRENCIES, v);

let current: CurrencyCode = 'GEL';
const listeners = new Set<() => void>();
export const currency = (): CurrencyCode => current;
/** Знак валюты клуба для сумм: `${n} ${currencySign()}`. В текстах tr() знак ₾ заменяется сам. */
export const currencySign = (): string => CURRENCIES[current].sign;
/** Наибольшая сумма в формах оплаты и цен. */
export const maxAmount = (): number => CURRENCIES[current].max;
export function setCurrency(code: CurrencyCode): void {
  if (code === current) return;
  current = code;
  listeners.forEach(l => l());
}
export const onCurrency = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

// Сумма с пробелом между тысячами: «23 038 ₾».
export const formatGroupedClubAmount = (n: number) => {
  const [whole, frac] = (Number.isInteger(n) ? String(n) : n.toFixed(2)).split('.');
  return `${whole.replace(/\B(?=(\d{3})+(?!\d))/g, '\u00a0')}${frac ? `.${frac}` : ''} ${currencySign()}`;
};
