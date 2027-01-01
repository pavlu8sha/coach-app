/** Месяц, с которого клуб считает долги, если администратор его не менял. Совпадает с запасным значением debt_start() в базе. */
export const DEBT_START_DEFAULT = '2026-09-01';
/** Месяц начала долгов клуба (0486, #1107). Читать только при показе и расчете: значение приходит с сервера после входа. */
export let DEBT_START = DEBT_START_DEFAULT;
export const isMonthStart = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-(0[1-9]|1[0-2])-01$/.test(v);
export function setDebtStart(month: string): void { DEBT_START = month; }
/** С какого месяца показывать деньги: платежи до начала долгов остаются на месте, даже если месяц сдвинули вперед. */
export const ledgerStart = () => (DEBT_START < DEBT_START_DEFAULT ? DEBT_START : DEBT_START_DEFAULT);
