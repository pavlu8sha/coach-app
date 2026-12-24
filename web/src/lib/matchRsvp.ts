import { clubLocal, fromClubLocal } from './clubTime';
import { currencySign } from './currency';
import { fallbackError } from './userError';
import { tr } from '../i18n';
// Подтверждение участия в матчах (миграции 0134, 0136): типы ответов функций базы и общие подписи.
export type RsvpResponse = 'yes' | 'no';
export type Lifecycle = 'legacy' | 'draft' | 'published' | 'cancelled';

/** Строка match_rsvp_my_matches(): один ребенок одного матча (родитель видит только своих детей). */
export interface MyRsvp {
  match_id: string; lifecycle_status: 'published' | 'cancelled'; kind: string | null; team: string; opponent: string | null;
  starts_at: string; venue: string | null; address: string | null; notes: string | null; rescheduled: boolean;
  player_id: string; player_name: string; response: RsvpResponse | null; responded_by_name: string | null;
  responded_at: string | null; answer_until: string | null; can_answer: boolean;
  /** Взнос за матч на игрока (миграция 0226); до ее применения поля нет */
  fee?: number | null;
}

export const RESPONSE_LABEL: Record<RsvpResponse, string> = { yes: tr('Будет'), no: tr('Не будет') };
/** Нет ответа — это не вариант ответа родителя, а отдельное состояние «Не ответил». */
export const responseText = (r: RsvpResponse | null) => (r ? RESPONSE_LABEL[r] : tr('Не ответил'));
export const LIFECYCLE_LABEL: Record<Lifecycle, string> = { legacy: tr('Без подтверждения'), draft: tr('Черновик'), published: tr('Опубликован'), cancelled: tr('Отменен') };

/** «05.11.2026 17:30» по времени клуба, а не телефона. */
export function fmtWhen(iso: string): string {
  const t = clubLocal(iso);
  return `${t.slice(8, 10)}.${t.slice(5, 7)}.${t.slice(0, 4)} ${t.slice(11, 16)}`;
}
/** Значение для поля datetime-local из момента времени, по часам клуба (0429; имя прежнее). */
export function toTbilisiLocal(iso: string): string {
  return clubLocal(iso).slice(0, 16);
}
/** Из поля datetime-local (время клуба) в момент времени для базы, с учетом летнего времени. */
export const fromTbilisiLocal = fromClubLocal;

/** Сумма взноса: «30», «30,5», «30.50»; пусто = без взноса. Отрицательное и нечисло не принимаются. */
export function parseFee(input: string): { value: number | null } | { error: string } {
  const t = input.trim().replace(',', '.');
  if (!t) return { value: null };
  const value = Number(t);
  if (!/^\d+(\.\d{1,2})?$/.test(t) || !Number.isFinite(value) || value >= 100_000_000) {
    return { error: tr('Взнос за матч: укажите сумму числом, например 30 или 30,5.') };
  }
  return { value };
}
/**
 * Сумма при наборе (#887): цифровая клавиатура на русском языке дает запятую, она становится точкой, а не пропадает («12,5» не 125).
 * Остаются цифры, одна точка и две цифры после нее; «1,250.50» из буфера читается как 1250.50.
 */
export function moneyTyping(raw: string): string {
  const s = /^\s*\d{1,3}(,\d{3})+\.\d*\s*$/.test(raw) ? raw.replaceAll(',', '') : raw.replaceAll(',', '.');
  const [whole, ...rest] = s.replace(/[^\d.]/g, '').split('.');
  return whole.slice(0, 7) + (rest.length ? `.${rest.join('').slice(0, 2)}` : '');
}
/** «30 ₾» с неразрывным пробелом (кошелек не переносится на следующую строку) */
export const feeText = (n: number) => `${Number.isInteger(n) ? n : n.toFixed(2)}\u00a0${currencySign()}`;
/** Взнос допустим у товарищеского матча, игры без события и игры кубка; у чемпионата и фестиваля он на событие */
export const feeAllowed = (kind: 'friendly' | 'game', eventKind: string | undefined) => kind === 'friendly' || !eventKind || eventKind === 'cup';

const ERRORS: [string, string][] = [
  ['invalid guest fee', tr('Укажите взнос с игрока больше нуля.')],
  ['guest fee unavailable', tr('Гостевой взнос недоступен для этого матча.')],
  ['fee not allowed', tr('У матча чемпионата или фестиваля взноса нет: он на событие')],
  ['answers are closed', tr('Прием ответов закрыт')],
  ['only admin can cancel or reschedule', tr('Отменять и переносить матч может только администратор')],
  ['match is cancelled', tr('Матч отменен')],
  ['match already started', tr('Матч уже начался')],
  ['no invited players', tr('Добавьте в состав хотя бы одного игрока')],
  ['start in the past', tr('Время начала должно быть в будущем')],
  ['date change requires reschedule', tr('Дату меняет только перенос матча')],
  ['field is fixed after publish', tr('Это поле после публикации не меняется')],
  ['event is finished', tr('Событие завершено')],
  ['player is not of this club', tr('Игрок из другого клуба')],
  ['start time required', tr('Укажите дату и время начала')],
  ['team required', tr('Укажите команду')],
  ['match is not published', tr('Матч не опубликован')],
  ['only draft can be deleted', tr('Удалить можно только черновик')],
  ['draft has related data', tr('У черновика уже есть связанные данные: удалить его нельзя.')],
  ['published match cannot be deleted', tr('Опубликованный или отмененный матч удалить нельзя.')],
  ['only draft can be published', tr('Опубликовать можно только черновик')],
  ['match already has marks', tr('На матче уже есть новые отметки')],
  ['snapshot already restored', tr('Отметки уже возвращены')],
  ['series size', tr('В серии должно быть от 2 до 5 матчей')],
  ['event roster is empty', tr('В заявке турнира нет игроков: сначала добавьте состав в событии')],
  ['series must be one event', tr('Матчи серии должны быть одного события')],
  ['forbidden', tr('Нет доступа')],
];
export function rsvpError(message: string): string {
  if (message.includes('bad fee amount')) return tr('Укажите корректную сумму взноса.');
  if (message.includes('bad fee')) return tr('Сумма взноса не может быть отрицательной');
  const hit = ERRORS.find(([k]) => message.includes(k));
  return hit ? hit[1] : fallbackError(message);
}

export interface TextPart { text: string; href?: string }

/** Разбивает текст на обычные куски и ссылки (http/https). Знаки препинания в конце ссылки в нее не входят. */
export function splitLinks(text: string): TextPart[] {
  const out: TextPart[] = [];
  let last = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<>"]+/g)) {
    const raw = m[0].replace(/[.,;:!?)»]+$/, '');
    const at = m.index ?? 0;
    if (at > last) out.push({ text: text.slice(last, at) });
    out.push({ text: raw, href: raw });
    last = at + raw.length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}

/** Подпись ссылки: карты — «Открыть на карте», остальное — адрес сайта без https:// */
export function linkLabel(href: string): string {
  try {
    const u = new URL(href);
    if (/(^|\.)(maps\.app\.goo\.gl|goo\.gl|google\.[a-z.]+|yandex\.[a-z.]+|2gis\.[a-z.]+|apple\.com|waze\.com)$/.test(u.hostname) && /map|goo\.gl|2gis|waze/.test(href)) return tr('Открыть на карте');
    return u.hostname.replace(/^www\./, '');
  } catch {
    return href;
  }
}

export type SummaryFilter = 'all' | 'yes' | 'no' | 'none';
export const FILTER_LABEL: Record<SummaryFilter, string> = { all: tr('Все'), yes: tr('Будут'), no: tr('Не будут'), none: tr('Не ответили') };
/** Фильтр списка приглашенных: none — еще нет ответа. */
export const matchesFilter = (response: RsvpResponse | null, f: SummaryFilter) => f === 'all' || (f === 'none' ? response === null : response === f);

const ACTION_LABEL: Record<string, string> = {
  created: tr('Черновик создан'), published: tr('Матч опубликован'), details_changed: tr('Изменены данные матча'), rescheduled: tr('Матч перенесен'),
  cancelled: tr('Матч отменен'), players_invited: tr('Игроки приглашены'), players_removed: tr('Игроки убраны из состава'),
  coach_response: tr('Тренер отметил ответ'), manual_reminder: tr('Напоминание родителям'), marks_restored: tr('Отметки возвращены из снимка'),
};
/** Строка журнала действий по матчу: «06.11.2026 12:00 · Матч перенесен · Иван Т.». */
export function activityLine(a: { action: string; created_at: string; actor_name?: string | null }): string {
  return [fmtWhen(a.created_at), ACTION_LABEL[a.action] ?? a.action, a.actor_name ?? ''].filter(Boolean).join(' · ');
}
