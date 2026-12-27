import { tr } from '../i18n';
import type { NavIcon } from '../ui/components';

export type CoachTab = 'sessions' | 'attendance' | 'ledger' | 'cmatches' | 'group' | 'home';
export interface CoachNavItem { value: CoachTab; label: string; icon: NavIcon }

// Нижняя панель тренера: «Отметки» — список для отметки и «Сегодня», «Посещаемость» — статистика по группам, «Учет» — кто и сколько проводил.
export const COACH_BAR: CoachNavItem[] = [
  { value: 'sessions', label: tr('Отметки'), icon: 'clipboard-check' },
  { value: 'cmatches', label: tr('Матчи'), icon: 'trophy' },
  { value: 'attendance', label: tr('Посещаемость'), icon: 'chart' },
  { value: 'ledger', label: tr('Учет'), icon: 'clock' },
  { value: 'group', label: tr('Группа'), icon: 'users' },
];

// Тренер, который еще и родитель, получает «Ребенка» вместо «Посещаемости».
export function coachBar(hasKids: boolean): CoachNavItem[] {
  return hasKids ? COACH_BAR.map(it => (it.value === 'attendance' ? { value: 'home', label: tr('Ребенок'), icon: 'child' } : it)) : COACH_BAR;
}
