import { locale, tr } from '../i18n';
import { monthLabel, shiftMonth } from './pointsLedger';

// Итоги за 3 месяца (0397): период задается первым месяцем (YYYY-MM). Условия: docs/CHILD_QUARTER_ACCEPTANCE.md.

/** Первый период, за который подводим итоги (решение Павла 22.12.2026). То же ограничение на сервере. */
export const FIRST_QUARTER = '2027-01';

export const todayTbilisi = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tbilisi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

/** Период, в который входит день. */
export const quarterOf = (day: string) => shiftMonth(day.slice(0, 7), -((Number(day.slice(5, 7)) - 1) % 3));

/** До четырех последних закончившихся периодов, новые первыми; до 1 апреля 2027 пусто. */
export const endedQuarters = (day: string): string[] => [1, 2, 3, 4].map(n => shiftMonth(quarterOf(day), -3 * n)).filter(q => q >= FIRST_QUARTER);

/** Периоды, за которые тренер может писать: прошлый и текущий; до 2027 года пусто. */
export const noteQuarters = (day: string): string[] => [shiftMonth(quarterOf(day), -3), quarterOf(day)].filter(q => q >= FIRST_QUARTER);

/** В первый месяц периода по умолчанию открыт прошлый период, потом текущий. */
export const defaultNoteQuarter = (day: string): string => {
  const list = noteQuarters(day);
  return (day.slice(0, 7) === quarterOf(day) ? list[0] : list[list.length - 1]) ?? FIRST_QUARTER;
};

const name = (ym: string) => { const n = monthLabel(ym).split(' ')[0]; return locale() === 'ru-RU' ? n.toLowerCase() : n; };

/** «январь–март» */
export const quarterName = (q: string) => `${name(q)}–${name(shiftMonth(q, 2))}`;
/** «январь–март 2027» */
export const quarterLabel = (q: string) => `${quarterName(q)} ${q.slice(0, 4)}`;
/** «янв–мар», для переключателя из четырех периодов */
export const quarterShort = (q: string) => `${name(q).slice(0, 3)}–${name(shiftMonth(q, 2)).slice(0, 3)}`;
