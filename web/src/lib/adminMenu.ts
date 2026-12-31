import type { NavIcon } from '../ui/components';
import { tr } from '../i18n';

export type SectionId =
  | 'sessions' | 'players' | 'money' | 'cmatches' | 'clubevents' | 'requests' | 'ind' | 'extra' | 'schedule'
  | 'equip' | 'camps' | 'photos' | 'content' | 'leads' | 'stats' | 'tlog' | 'points' | 'missed' | 'homework' | 'coaches'
  | 'groups' | 'prices' | 'payinfo' | 'club' | 'pstart' | 'pcheck' | 'journal' | 'menu';

/** shortLabel — подпись только для нижней панели (#718, N1); в «Еще», настройках меню и заголовках остается полный title. */
export interface Section { id: SectionId; title: string; shortLabel?: string; sub: string; icon: NavIcon; group: string }

// Все разделы администратора. Порядок здесь — порядок в «Еще»; на нижнюю панель администратор выносит их в «Еще → Меню».
export const SECTIONS: Section[] = [
  { id: 'sessions', title: tr('Отметки'), sub: tr('Посещаемость по группам и занятиям'), icon: 'clipboard-check', group: tr('Основное') },
  { id: 'players', title: tr('Игроки'), sub: tr('Список, карточки, статус оплаты'), icon: 'users', group: tr('Основное') },
  { id: 'money', title: tr('Оплаты'), sub: tr('Прием оплат, за месяц, платежи, должники'), icon: 'wallet', group: tr('Основное') },
  { id: 'cmatches', title: tr('Матчи'), sub: tr('События, матчи, составы и взносы'), icon: 'trophy', group: tr('Основное') },
  { id: 'clubevents', title: tr('Мероприятия'), shortLabel: tr('События'), sub: tr('Платные мероприятия клуба: участники, цены, оплаты'), icon: 'ticket', group: tr('Основное') },
  { id: 'requests', title: tr('Запросы'), sub: tr('Связи родителей с детьми, согласия, родители по группам'), icon: 'inbox', group: tr('Основное') },
  { id: 'ind', title: tr('Индивидуальные'), shortLabel: tr('Индивид.'), sub: tr('Вратари и индивидуальные: запись, оплата, долги'), icon: 'user', group: tr('Занятия') },
  { id: 'extra', title: tr('Дополнительные'), shortLabel: tr('Доп. занятия'), sub: tr('Доп. тренировки: запись, оплата, долги'), icon: 'dumbbell', group: tr('Занятия') },
  { id: 'schedule', title: tr('Расписание'), sub: tr('Тренировки всех групп, правка слотов'), icon: 'calendar', group: tr('Занятия') },
  { id: 'equip', title: tr('Экипировка'), sub: tr('Заказы, оплата, выдача, каталог'), icon: 'package', group: tr('Клуб') },
  { id: 'camps', title: tr('Сборы'), sub: tr('Лагеря и сборы: участники, тарифы, платежи'), icon: 'tent', group: tr('Клуб') },
  { id: 'photos', title: tr('Фото клуба'), sub: tr('Заменить фото в «О клубе» и экипировке'), icon: 'image', group: tr('Клуб') },
  { id: 'content', title: tr('Статьи клуба'), shortLabel: tr('Статьи'), sub: tr('Цели, правила и полезная информация'), icon: 'book-open', group: tr('Клуб') },
  { id: 'leads', title: tr('Заявки'), sub: tr('Новые родители из заявок в боте клуба'), icon: 'user-plus', group: tr('Клуб') },
  { id: 'stats', title: tr('Статистика'), sub: tr('Посещаемость и матчи за период'), icon: 'chart', group: tr('Тренеры и игроки') },
  { id: 'tlog', title: tr('Учет тренеров'), shortLabel: tr('Учет трен.'), sub: tr('Проведенные тренировки и часы по месяцам'), icon: 'clock', group: tr('Тренеры и игроки') },
  { id: 'points', title: tr('Баллы игроков'), shortLabel: tr('Баллы'), sub: tr('Ручные баллы, история, контакты родителей'), icon: 'star', group: tr('Тренеры и игроки') },
  { id: 'missed', title: tr('Давно не были'), shortLabel: tr('Не были'), sub: tr('Три пропуска подряд и больше, контакт родителя'), icon: 'user-minus', group: tr('Тренеры и игроки') },
  { id: 'homework', title: tr('Домашние задания'), shortLabel: tr('Задания'), sub: tr('Видеозадания: библиотека, назначение, проверка'), icon: 'video', group: tr('Тренеры и игроки') },
  { id: 'coaches', title: tr('Тренеры'), sub: tr('Назначение групп тренерам'), icon: 'user-round-cog', group: tr('Тренеры и игроки') },
  { id: 'groups', title: tr('Группы'), sub: tr('Создать группу, площадка, есть ли абонемент'), icon: 'layers', group: tr('Настройки') },
  { id: 'prices', title: tr('Цены'), sub: tr('Абонемент и индивидуальные занятия по месяцам'), icon: 'tag', group: tr('Настройки') },
  { id: 'payinfo', title: tr('Реквизиты и правила оплаты'), shortLabel: tr('Реквизиты'), sub: tr('Что видит родитель на экране «Оплата»'), icon: 'wallet-cards', group: tr('Настройки') },
  { id: 'club', title: tr('Настройки клуба'), shortLabel: tr('Настройки'), sub: tr('Цвет клуба, порог посещаемости, день оплат, скидка на комплект'), icon: 'settings', group: tr('Настройки') },
  { id: 'pstart', title: tr('Старт подсчета баллов'), shortLabel: tr('Старт баллов'), sub: tr('С какой даты баллы видны родителям и тренерам'), icon: 'calendar-clock', group: tr('Настройки') },
  { id: 'pcheck', title: tr('Сверка баллов'), shortLabel: tr('Сверка'), sub: tr('Расхождения журнала с занятиями и матчами, исключения'), icon: 'list-check', group: tr('Настройки') },
  { id: 'journal', title: tr('Журнал уведомлений'), shortLabel: tr('Журнал'), sub: tr('Очередь Telegram и причины ошибок'), icon: 'bell', group: tr('Настройки') },
  { id: 'menu', title: tr('Меню'), sub: tr('Что на нижней панели, а что в «Еще»'), icon: 'sliders-horizontal', group: tr('Настройки') },
];

export const MENU_KEY = 'admin_menu';
export const MAX_BAR = 4; // плюс «Еще» — пять пунктов, как помещается в телефон
export const DEFAULT_BAR: SectionId[] = ['sessions', 'players', 'money', 'cmatches'];

/** Подпись пункта нижней панели: короткая, если задана, иначе полное название. */
export const barLabel = (s: Section | undefined, fallback: string) => s?.shortLabel ?? s?.title ?? fallback;

/** Пункты нижней панели администратора: выбранные разделы и «Еще». */
export const adminBarItems = (bar: SectionId[]) => [
  // ariaLabel: при короткой видимой подписи скринридер получает полное название раздела
  ...bar.map(id => ({ value: id as SectionId | 'more', label: barLabel(sectionById(id), id), icon: (sectionById(id)?.icon ?? 'more') as NavIcon, ariaLabel: sectionById(id)?.shortLabel ? sectionById(id)?.title : undefined })),
  { value: 'more' as SectionId | 'more', label: tr('Еще'), icon: 'more' as NavIcon, ariaLabel: undefined as string | undefined },
];

export const sectionById = (id: string): Section | undefined => SECTIONS.find(s => s.id === id);
export const isSection = (id: string): id is SectionId => SECTIONS.some(s => s.id === id);

// Нижняя панель из сохраненной настройки; при любой неполадке — панель по умолчанию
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
