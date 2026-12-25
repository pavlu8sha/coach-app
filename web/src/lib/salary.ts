import { lang, tr } from '../i18n';
import { monthName } from './monthFormat';

/** Виды начислений: одни и те же подписи у владельца («Зарплаты») и у тренера («Мой заработок»). */
export const SALARY_KINDS: [string, string][] = [
  ['fixed', tr('Фиксированная оплата')], ['training', tr('За тренировки')], ['match', tr('За матчи')], ['initiative', tr('Инициатива')],
  ['bonus', tr('Премия')], ['compensation', tr('Компенсация за отмененное занятие')], ['correction', tr('Корректировка')],
];
export const salaryKindName = (k: string) => SALARY_KINDS.find(([v]) => v === k)?.[1] ?? k;

/** Месяц внутри фразы: по-русски со строчной, по-английски как есть («Close December»). */
export const monthInText = (m: string) => (lang() === 'en' ? monthName(m) : monthName(m).toLowerCase());
