import { isOwnContentBot, useClub } from './clubProfile';

// Справочник филиалов клуба для фильтров (кассовый отчет): три филиала. Разовые площадки (школа, отель) и места сборов в него не входят.
// Написания в данных могут отличаться (русское, грузинское, слитное); branchOf приводит их к названию справочника.
// Тот же перечень написаний использует db/ops/normalize-locations-2026-11-21.sql.
export const BRANCHES = ['Red Garden', 'Isani', 'Ortachala'] as const;
export type Branch = (typeof BRANCHES)[number];

const ALIASES: Record<Branch, string[]> = {
  'Red Garden': ['red garden', 'redgarden', 'ред гарден', 'редгарден', 'красный парк', 'რედ გარდენ'],
  Isani: ['isani', 'исани', 'ისანი'],
  Ortachala: ['ortachala', 'ортачала', 'ორთაჭალა'],
};

const norm = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();

/** Название филиала справочника по написанию из данных; не филиал → null. */
export function branchOf(text: string | null | undefined): Branch | null {
  const t = norm(text ?? '');
  if (!t) return null;
  return BRANCHES.find(b => ALIASES[b].includes(t)) ?? null;
}

/** Сохраненное или выбранное значение фильтра: старое написание филиала («Исани») заменяется названием справочника, остальное остается как есть. */
export const canonicalLocation = (text: string): string => branchOf(text) ?? text.trim();

/** Филиалы клуба для списков: у Kickstart справочник выше, у другого клуба филиалы его паспорта (#1236). */
export function useBranchNames(): readonly string[] {
  const club = useClub();
  return !club ? [] : isOwnContentBot(club.botUsername) ? BRANCHES : club.branches.map(b => b.name);
}

/** Список для выпадающего «Локация»: филиалы клуба; сохраненное значение не из справочника остается отдельной строкой, чтобы фильтр не терялся молча. */
export function locationOptions(current: string, names: readonly string[] = BRANCHES): string[] {
  const c = canonicalLocation(current);
  return c && !names.includes(c) ? [c, ...names] : [...names];
}
