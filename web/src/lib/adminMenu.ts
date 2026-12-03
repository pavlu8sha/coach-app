import type { NavIcon } from '../ui/components';

export type SectionId =
  | 'sessions' | 'players' | 'money' | 'cmatches' | 'clubevents' | 'requests' | 'ind' | 'extra' | 'schedule'
  | 'equip' | 'camps' | 'photos' | 'content' | 'leads' | 'stats' | 'tlog' | 'points' | 'coaches'
  | 'prices' | 'payinfo' | 'club' | 'pstart' | 'pcheck' | 'menu';

/** shortLabel — подпись только для нижней панели (#718, N1); в «Ещё», настройках меню и заголовках остаётся полный title. */
export interface Section { id: SectionId; title: string; shortLabel?: string; sub: string; icon: NavIcon; group: string }

// Все разделы администратора. Порядок здесь — порядок в «Ещё»; на нижнюю панель администратор выносит их в «Ещё → Меню».
export const SECTIONS: Section[] = [
  { id: 'sessions', title: 'Отметки', sub: 'Посещаемость по группам и занятиям', icon: 'clipboard-check', group: 'Основное' },
  { id: 'players', title: 'Игроки', sub: 'Список, карточки, статус оплаты', icon: 'users', group: 'Основное' },
  { id: 'money', title: 'Оплаты', sub: 'Приём оплат, за месяц, платежи, должники', icon: 'wallet', group: 'Основное' },
  { id: 'cmatches', title: 'Матчи', sub: 'События, матчи, составы и взносы', icon: 'trophy', group: 'Основное' },
  { id: 'clubevents', title: 'Мероприятия', shortLabel: 'События', sub: 'Платные мероприятия клуба: участники, цены, оплаты', icon: 'ticket', group: 'Основное' },
  { id: 'requests', title: 'Запросы', sub: 'Связи родителей с детьми, согласия, родители по группам', icon: 'inbox', group: 'Основное' },
  { id: 'ind', title: 'Индивидуальные', shortLabel: 'Индивид.', sub: 'Вратари и индивидуальные: запись, оплата, долги', icon: 'user', group: 'Занятия' },
  { id: 'extra', title: 'Дополнительные', shortLabel: 'Доп. занятия', sub: 'Доп. тренировки: запись, оплата, долги', icon: 'dumbbell', group: 'Занятия' },
  { id: 'schedule', title: 'Расписание', sub: 'Тренировки всех групп, правка слотов', icon: 'calendar', group: 'Занятия' },
  { id: 'equip', title: 'Экипировка', sub: 'Заказы, оплата, выдача, каталог', icon: 'package', group: 'Клуб' },
  { id: 'camps', title: 'Сборы', sub: 'Лагеря и сборы: участники, тарифы, платежи', icon: 'tent', group: 'Клуб' },
  { id: 'photos', title: 'Фото клуба', sub: 'Заменить фото в «О клубе» и экипировке', icon: 'image', group: 'Клуб' },
  { id: 'content', title: 'Статьи клуба', shortLabel: 'Статьи', sub: 'Цели, правила и полезная информация', icon: 'book-open', group: 'Клуб' },
  { id: 'leads', title: 'Заявки', sub: 'Новые родители из бота «Хочу в KickStart»', icon: 'user-plus', group: 'Клуб' },
  { id: 'stats', title: 'Статистика', sub: 'Посещаемость и матчи за период', icon: 'chart', group: 'Тренеры и игроки' },
  { id: 'tlog', title: 'Учёт тренеров', shortLabel: 'Учёт трен.', sub: 'Проведённые тренировки и часы по месяцам', icon: 'clock', group: 'Тренеры и игроки' },
  { id: 'points', title: 'Баллы игроков', shortLabel: 'Баллы', sub: 'Ручные баллы, история, контакты родителей', icon: 'star', group: 'Тренеры и игроки' },
  { id: 'coaches', title: 'Тренеры', sub: 'Назначение групп тренерам', icon: 'user-round-cog', group: 'Тренеры и игроки' },
  { id: 'prices', title: 'Цены', sub: 'Абонемент и индивидуальные занятия по месяцам', icon: 'tag', group: 'Настройки' },
  { id: 'payinfo', title: 'Реквизиты и правила оплаты', shortLabel: 'Реквизиты', sub: 'Что видит родитель на экране «Оплата»', icon: 'wallet-cards', group: 'Настройки' },
  { id: 'club', title: 'Настройки клуба', shortLabel: 'Настройки', sub: 'Порог посещаемости, день оплат, скидка на комплект', icon: 'settings', group: 'Настройки' },
  { id: 'pstart', title: 'Старт подсчёта баллов', shortLabel: 'Старт баллов', sub: 'С какой даты баллы видны родителям и тренерам', icon: 'calendar-clock', group: 'Настройки' },
  { id: 'pcheck', title: 'Сверка баллов', shortLabel: 'Сверка', sub: 'Расхождения журнала с занятиями и матчами, исключения', icon: 'list-check', group: 'Настройки' },
  { id: 'menu', title: 'Меню', sub: 'Что на нижней панели, а что в «Ещё»', icon: 'sliders-horizontal', group: 'Настройки' },
];

export const MENU_KEY = 'admin_menu';
export const MAX_BAR = 4; // плюс «Ещё» — пять пунктов, как помещается в телефон
export const DEFAULT_BAR: SectionId[] = ['sessions', 'players', 'money', 'cmatches'];

/** Подпись пункта нижней панели: короткая, если задана, иначе полное название. */
export const barLabel = (s: Section | undefined, fallback: string) => s?.shortLabel ?? s?.title ?? fallback;

/** Пункты нижней панели администратора: выбранные разделы и «Ещё». */
export const adminBarItems = (bar: SectionId[]) => [
  // ariaLabel: при короткой видимой подписи скринридер получает полное название раздела
  ...bar.map(id => ({ value: id as SectionId | 'more', label: barLabel(sectionById(id), id), icon: (sectionById(id)?.icon ?? 'more') as NavIcon, ariaLabel: sectionById(id)?.shortLabel ? sectionById(id)?.title : undefined })),
  { value: 'more' as SectionId | 'more', label: 'Ещё', icon: 'more' as NavIcon, ariaLabel: undefined as string | undefined },
];

export const sectionById = (id: string): Section | undefined => SECTIONS.find(s => s.id === id);
export const isSection = (id: string): id is SectionId => SECTIONS.some(s => s.id === id);

// Нижняя панель из сохранённой настройки; при любой неполадке — панель по умолчанию
export function parseBar(value: string | null | undefined): SectionId[] {
  if (!value) return DEFAULT_BAR;
  try {
    const raw = (JSON.parse(value) as { bar?: unknown }).bar;
    if (!Array.isArray(raw)) return DEFAULT_BAR;
    const bar = [...new Set(raw.filter((x): x is SectionId => typeof x === 'string' && isSection(x) && x !== 'menu'))].slice(0, MAX_BAR);
    return bar.length ? bar : DEFAULT_BAR;
  } catch {
    return DEFAULT_BAR;
  }
}
