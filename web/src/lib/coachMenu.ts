import { tr } from '../i18n';
import type { NavIcon } from '../ui/components';

export type CoachTab = 'sessions' | 'attendance' | 'cmatches' | 'group' | 'more';
export interface CoachNavItem { value: CoachTab; label: string; icon: NavIcon }

// Нижняя панель тренера: «Отметки» — список для отметки и «Сегодня», «Посещаемость» — статистика по группам,
// «Группа» — дети, «Еще» — профиль, учет, дневник сборов и заработок (#911).
export const COACH_BAR: CoachNavItem[] = [
  { value: 'sessions', label: tr('Отметки'), icon: 'clipboard-check' },
  { value: 'cmatches', label: tr('Матчи'), icon: 'trophy' },
  { value: 'attendance', label: tr('Посещаемость'), icon: 'chart' },
  { value: 'group', label: tr('Группа'), icon: 'users' },
  { value: 'more', label: tr('Еще'), icon: 'more' },
];
