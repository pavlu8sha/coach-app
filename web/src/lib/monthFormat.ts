// Calendar-month display helpers: device-local months; names follow the app language (#1495).
import { monthYear } from './monthYear';

export const monthIso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
// Месяц и год на языке приложения (#1495): «Декабрь 2026 г.», «December 2026», «დეკემბერი, 2026».
export const monthName = (iso: string) => monthYear(iso);
export const nextMonth = (iso: string) => {
  const [y, m] = iso.split('-').map(Number);
  return monthIso(new Date(y, m, 1));
};
