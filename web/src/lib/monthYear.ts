import { lang, locale } from '../i18n';

/** Первая буква заглавная. У грузинского письма заглавных в начале слова нет: toUpperCase дал бы букву из другого набора. */
export const upFirst = (s: string): string => (/^[\u10d0-\u10ff]/.test(s) ? s : s.charAt(0).toUpperCase() + s.slice(1));

/** Месяц и год на языке приложения: «Декабрь 2026 г.», «December 2026», «დეკემბერი, 2026» (#1495). iso: ГГГГ-ММ или ГГГГ-ММ-ДД. */
export const monthYear = (iso: string, loc: string = locale()): string => {
  const [y, m] = iso.split('-').map(Number);
  return upFirst(new Date(y, m - 1, 1).toLocaleDateString(loc, { month: 'long', year: 'numeric' }));
};

/** То же внутри фразы: по-русски со строчной, по-английски название месяца всегда с заглавной. */
export const monthYearInText = (iso: string): string => (lang() === 'ru' ? monthYear(iso).toLowerCase() : monthYear(iso));

/** Месяц для текста родителям: он всегда русский (шаблон долга, напоминания), язык администратора на него не влияет. */
export const monthForParents = (iso: string): string => monthYear(iso, 'ru-RU').split(' ')[0].toLowerCase();
