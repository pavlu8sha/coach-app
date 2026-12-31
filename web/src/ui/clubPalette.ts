import { tr } from '../i18n';

export const MYFCAPP_GREEN = '#00632f';
const CLUB_COLOR_NAMES: { name: string; color: string | null }[] = [
  { name: 'Стандартный', color: null },
  { name: 'Красный', color: '#c8102e' },
  { name: 'Бордовый', color: '#7a1f2b' },
  { name: 'Оранжевый', color: '#f36c21' },
  { name: 'Желтый', color: '#ffd100' },
  { name: 'Зеленый', color: '#00843d' },
  { name: 'Бирюзовый', color: '#00857c' },
  { name: 'Голубой', color: '#6cace4' },
  { name: 'Синий', color: '#0a4fd0' },
  { name: 'Фиолетовый', color: '#6f2c91' },
  { name: 'Черный', color: '#1a1a1a' },
];

/** Translate at render time. Existing consumers keep their original exported palette. */
export const clubColors = () => CLUB_COLOR_NAMES.map(c => ({ ...c, name: tr(c.name) }));
export const CLUB_COLORS = clubColors();
