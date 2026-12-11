import type { NavIcon } from '../ui/components';

export type CoachTab = 'sessions' | 'attendance' | 'ledger' | 'cmatches' | 'group' | 'home';
export interface CoachNavItem { value: CoachTab; label: string; icon: NavIcon }

// Нижняя панель тренера: «Отметки» — посещаемость занятий, «Посещаемость» — статистика по группам, «Учет» — кто и сколько проводил.
export const COACH_BAR: CoachNavItem[] = [
  { value: 'sessions', label: 'Отметки', icon: 'clipboard-check' },
  { value: 'cmatches', label: 'Матчи', icon: 'trophy' },
  { value: 'attendance', label: 'Посещаемость', icon: 'chart' },
  { value: 'ledger', label: 'Учет', icon: 'clock' },
  { value: 'group', label: 'Группа', icon: 'users' },
];

// Тренер, который еще и родитель, получает «Ребенка» вместо «Посещаемости».
export function coachBar(hasKids: boolean): CoachNavItem[] {
  return hasKids ? COACH_BAR.map(it => (it.value === 'attendance' ? { value: 'home', label: 'Ребенок', icon: 'child' } : it)) : COACH_BAR;
}
