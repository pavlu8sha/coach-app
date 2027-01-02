import { currencySign } from './currency';
import { fallbackError } from './userError';
// «Мероприятия» (Issue #677, этап 4): общие подписи, цвета статусов, тексты ошибок базы. Деньги и правила считает база; здесь только показ.
import type { Tone } from '../ui/components';
import { tr } from '../i18n';

export type EventStatus = 'draft' | 'active' | 'finished' | 'cancelled';

export interface ClubEvent {
  id: string; club_id?: string; name: string; description?: string | null; starts_on: string; starts_time: string | null; place: string | null; base_price: number | string;
  signup_deadline: string | null; capacity: number | null; status: EventStatus; active_count?: number; free_places?: number | null; over_limit?: boolean;
  club_wide?: boolean; group_ids?: string[]; group_names?: string[];
  finance?: { counted: number | string; debt: number | string; overpay: number | string };
}

export interface Participant {
  id: string; player_id: string; full_name: string; group_id: string | null; group_name: string | null; player_status: string; status: 'active' | 'cancelled';
  base_price: number | string; individual_price: number | string | null; price: number | string; counted: number | string; debt: number | string; overpay: number | string;
  pay_state: 'debt' | 'overpaid' | 'paid'; not_in_group: boolean; obligation_cancelled?: boolean;
}

// Статусы мероприятия по макету v3 (UI9, UI18): цвет всегда сопровождается текстом
export const STATUS_LABEL: Record<EventStatus, string> = { draft: tr('Черновик'), active: tr('Активное'), finished: tr('Завершенное'), cancelled: tr('Отмененное') };
export const STATUS_TONE: Record<EventStatus, Tone> = { draft: 'primary', active: 'success', finished: 'neutral', cancelled: 'danger' };
/** Отмена закрывает только действующее обязательство; старый RPC еще может вернуть исторический долг. */
export const obligationCancelled = (event: Pick<ClubEvent, 'status'>, p: Pick<Participant, 'status' | 'obligation_cancelled'>) =>
  event.status === 'cancelled' || p.status === 'cancelled' || p.obligation_cancelled === true;

/** Подпись записи по аналогии с экипировкой и сборами: «Оплачен» или «внесено из цены»; отмененная запись — «Отмена». */
export function recordPill(p: Pick<Participant, 'status' | 'pay_state' | 'counted' | 'price'> & Partial<Pick<Participant, 'individual_price' | 'base_price'>>, cancelledEvent = false): { label: string; tone: Tone } {
  if (p.status === 'cancelled') return { label: tr('Отмена'), tone: 'neutral' };
  if (cancelledEvent) return { label: tr('Без долга'), tone: 'neutral' };
  if (isExempt(p)) return { label: tr('Освобожден'), tone: 'primary' };
  if (p.pay_state === 'debt') return { label: tr('{x} из {x2}', { x: gel(p.counted), x2: gel(p.price) }), tone: 'danger' };
  return { label: tr('Оплачен'), tone: 'success' };
}

/**
 * Освобождение от оплаты (docs/CLUB_EVENTS_MISSING_EXEMPT_ACCEPTANCE.md, О2, О8): индивидуальная цена 0 при платном мероприятии.
 * Отдельного поля в базе нет: это обычная индивидуальная цена с причиной в истории цен, поэтому долг 0 везде, где считается долг.
 */
export const isExempt = (p: Partial<Pick<Participant, 'individual_price' | 'base_price'>>) =>
  p.individual_price != null && p.individual_price !== '' && Number(p.individual_price) === 0 && Number(p.base_price ?? 0) > 0;
export const EXEMPT_REASON = 'Освобождение от оплаты';
export const UNEXEMPT_REASON = 'Отмена освобождения от оплаты';

/** Текст списка по группам (как во вкладке «Список» и в «Сборах»): U9-A и U9-B вместе, «1 — Фамилия Имя», без сумм. */
export function namesByGroupText(rows: { full_name: string; group_name: string | null }[]): string {
  const groups = new Map<string, string[]>();
  rows.forEach(p => {
    const g = (p.group_name ?? tr('Без группы')).replace(/-[A-Za-zА-Яа-я]$/, '');
    groups.set(g, [...(groups.get(g) ?? []), p.full_name]);
  });
  return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0], 'ru'))
    .map(([g, names]) => `${g}\n${[...names].sort((a, b) => a.localeCompare(b, 'ru')).map((n, i) => `${i + 1} — ${n}`).join('\n')}`).join('\n\n');
}

export interface RosterPlayer { id: string; full_name: string; group_id: string | null }
export interface MissingResult { clubWide: boolean; groupIds: string[]; inScope: RosterPlayer[]; missing: RosterPlayer[] }
/**
 * Кто не записался (Н3–Н5): охват — весь клуб, если хоть одно выбранное мероприятие на весь клуб, иначе объединение групп выбранных;
 * «не записан» — нет активной записи ни в одном выбранном мероприятии. players — игроки «Активный»; registered — игроки с активной записью.
 */
export function missingPlayers(events: Pick<ClubEvent, 'club_wide' | 'group_ids'>[], players: RosterPlayer[], registered: Set<string>): MissingResult {
  const clubWide = events.some(e => e.club_wide ?? (e.group_ids ?? []).length === 0);
  const groupIds = clubWide ? [] : [...new Set(events.flatMap(e => e.group_ids ?? []))];
  const inScope = clubWide ? players : players.filter(p => p.group_id != null && groupIds.includes(p.group_id));
  return { clubWide, groupIds, inScope, missing: inScope.filter(p => !registered.has(p.id)) };
}

export const num = (v: number | string | null | undefined) => Number(v ?? 0);
export const gel = (v: number | string) => { const n = num(v); return `${Number.isInteger(n) ? n : n.toFixed(2)} ${currencySign()}`; };
export const parseMoney = (s: string) => Number(s.trim().replace(',', '.'));
export const moneyOk = (n: number) => Number.isFinite(n) && n >= 0 && Math.abs(n * 100 - Math.round(n * 100)) < 1e-6 && n < 100000000;

const ruDate = (iso: string) => iso.slice(0, 10).split('-').reverse().join('.');

/** Дата обязательна, время нет (UI13): без времени показывается только дата, иначе «дата · время». */
export const whenText = (date: string, time: string | null | undefined) => (time ? `${ruDate(date)} · ${time.slice(0, 5)}` : ruDate(date));
export const deadlineText = (v: string) => `${ruDate(v)} ${v.slice(11, 16)}`.trim();

/** Свободные места по данным списка: «Лимит: N», «Свободно: M» или «Без лимита». */
export const seatsText = (e: Pick<ClubEvent, 'capacity' | 'free_places'>) => (e.capacity == null ? tr('Без лимита') : tr('Лимит: {x} · Свободно: {x2}', { x: e.capacity, x2: e.free_places ?? 0 }));

export function clubEventErr(m: string): string {
  if (m.includes('event full')) return tr('Нет свободных мест.');
  if (m.includes('already participating')) return tr('Игрок уже участвует (возможно, запись отменена: восстановите ее).');
  if (m.includes('player not active')) return tr('Игрок не в статусе «Активный».');
  if (m.includes('event not active')) return tr('Запись возможна только в активном мероприятии.');
  if (m.includes('deadline passed')) return tr('Срок записи уже прошел.');
  if (m.includes('event not open for payments')) return tr('Оплаты принимаются только в активном или завершенном мероприятии.');
  if (m.includes('participant cancelled')) return tr('Запись отменена: платеж не принимается.');
  if (m.includes('price below counted')) return tr('Цена отмененной записи не может быть ниже уже оплаченного.');
  if (m.includes('price change needs reason')) return tr('Укажите причину изменения цены (не короче 3 символов).');
  if (m.includes('only draft can be deleted')) return tr('Удалить можно только черновик.');
  if (m.includes('event has participants')) return tr('У черновика есть участники: удалить его нельзя.');
  if (m.includes('event deleted')) return tr('Мероприятие уже удалено.');
  if (m.includes('transition not allowed')) return tr('Такой переход статуса недоступен.');
  if (m.includes('request id reused')) return tr('Этот запрос уже использован с другими данными. Откройте форму заново.');
  if (m.includes('bad date')) return tr('Дата платежа не может быть в будущем.');
  if (m.includes('bad amount')) return tr('Сумма указана неверно.');
  if (m.includes('bad price')) return tr('Цена указана неверно.');
  if (m.includes('bad capacity')) return tr('Лимит: целое число от 1 или пусто.');
  if (m.includes('bad name')) return tr('Введите название (до 200 символов).');
  if (m.includes('date required')) return tr('Укажите дату.');
  if (m.includes('forbidden')) return tr('Нет доступа.');
  if (m.includes('Could not find the function') || m.includes('club_event')) return tr('Раздел еще не установлен в базе (миграции 0202, 0204, 0210).');
  return fallbackError(m);
}
