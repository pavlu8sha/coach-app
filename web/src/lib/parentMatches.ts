import { tr } from '../i18n';
// Общие правила показа матчей родителю и ребенку (docs/PARENT_MATCHES_VISUAL_ACCEPTANCE.md, О1-О5).
export type ResultKind = 'w' | 'd' | 'l' | 'n';
export type Participation = 'played' | 'not' | null;
export interface Part { played: boolean; goals: number; best?: boolean; rating?: number | null }

/** Результат матча для светофора; без счета — нейтральный. */
export const resultKind = (gf: number | null, ga: number | null): ResultKind => (gf === null || ga === null ? 'n' : gf > ga ? 'w' : gf < ga ? 'l' : 'd');
export const RESULT_LETTER: Record<'w' | 'd' | 'l', string> = { w: tr('В'), d: tr('Н'), l: tr('П') };
export const RESULT_NAME: Record<'w' | 'd' | 'l', string> = { w: tr('Победа'), d: tr('Ничья'), l: tr('Поражение') };

/** Баллы за матч: оценка (1-5) и +1 лучшему, не больше 6 (0223). */
export const matchPoints = (rating: number, best: boolean) => Math.min(rating + (best ? 1 : 0), 6);

/** «Играл» / «Не играл» для своего ребенка: только по строке заявки (match_players). Нет строки — пометки нет (#940). */
export const participation = (part: Part | undefined): Participation => (part ? (part.played ? 'played' : 'not') : null);
