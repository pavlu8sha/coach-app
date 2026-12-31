import { lang, tr, trn } from '../i18n';
import { fmtDate, hm, isoDow } from './coach';

// Текст списка записавшихся на индивидуальные и вратарские занятия для чата (условия: docs/IND_SIGNUP_TEXT_ACCEPTANCE.md).
// Только собирает текст из уже загруженных данных: в базу ничего не пишет и ничего не отправляет.

export interface SignupSession {
  id: string;
  /** Местное время занятия: YYYY-MM-DDTHH:MM[:SS]. */
  starts_at: string;
  ends_at?: string | null;
  topic: string | null;
  goalkeepers: boolean;
  /** Записанные (ФИ). */
  names: string[];
  /** Очередь ожидания в порядке очереди (ФИ). */
  queue: string[];
  /** Свое число мест занятия; пусто — по настройкам клуба (условия: docs/acceptance/ind-session-capacity-2026-12-14.md, М10). */
  capacity?: number | null;
}

/** Мест на занятии из настроек клуба; NaN или не число — строка о свободных местах не выводится. */
export interface SignupCaps { individual: number; goalkeepers: number }

export type SignupMode = 'list' | 'reminder';

const WEEKDAYS = ['', 'Понедельник', 'Вторник', 'Среда', 'Четверг', 'Пятница', 'Суббота', 'Воскресенье'];

export const signupDay = (s: { starts_at: string }) => s.starts_at.slice(0, 10);

/** «12.12.2026 (суббота)»; по-английски «12.12.2026 (Saturday)». */
export function signupDayTitle(day: string): string {
  const w = tr(WEEKDAYS[isoDow(day)]);
  return `${fmtDate(day)} (${lang() === 'en' ? w : w.toLowerCase()})`;
}

const byName = (a: string, b: string) => a.localeCompare(b, 'ru');
const numbered = (names: string[]) => names.map((n, i) => `${i + 1} — ${n}`);

function sessionBlock(s: SignupSession, caps: SignupCaps): string {
  const topic = (s.topic ?? '').trim();
  const head = s.goalkeepers
    ? `🧤 ${topic ? tr('Вратарская тренировка по теме «{topic}»', { topic }) : tr('Вратари')}`
    : `⚽ ${topic ? tr('Индивидуальная тренировка по теме «{topic}»', { topic }) : tr('Индивидуальная тренировка')}`;
  const start = hm(s.starts_at.slice(11, 16));
  const end = s.ends_at ? hm(s.ends_at.slice(11, 16)) : '';
  const lines = [head, '', `⏰ ${start}${end ? `–${end}` : ''}`];
  const names = [...s.names].sort(byName);
  lines.push(...numbered(names));
  const cap = s.capacity ?? (s.goalkeepers ? caps.goalkeepers : caps.individual);
  const free = Number.isFinite(cap) ? Math.floor(cap) - names.length : 0;
  if (free > 0) lines.push(tr('Есть {n} {word}!', { n: free, word: trn(free, ['свободное место', 'свободных места', 'свободных мест'], ['free spot', 'free spots'], 'თავისუფალი ადგილი') }));
  if (s.queue.length > 0) lines.push(tr('В очереди, если освободятся места:'), ...numbered(s.queue));
  return lines.join('\n');
}

/**
 * Готовый текст для чата. list — все переданные занятия по дням; reminder — приветствие и занятия дня today.
 * Пустая строка, если подходящих занятий нет.
 */
export function signupText(sessions: SignupSession[], caps: SignupCaps, mode: SignupMode, today: string): string {
  const pick = [...sessions]
    .filter(s => mode === 'list' || signupDay(s) === today)
    .sort((a, b) => a.starts_at.localeCompare(b.starts_at) || Number(a.goalkeepers) - Number(b.goalkeepers));
  if (pick.length === 0) return '';
  const days = new Map<string, SignupSession[]>();
  pick.forEach(s => days.set(signupDay(s), [...(days.get(signupDay(s)) ?? []), s]));
  const body = [...days.entries()].map(([day, items]) => [`📅 ${signupDayTitle(day)}`, ...items.map(s => sessionBlock(s, caps))].join('\n\n'));
  const header = mode === 'list'
    ? tr('Списки записавшихся на индивидуальные и вратарские тренировки.')
    : `${tr('Добрый день!')}\n\n${tr('Ждем сегодня всех записавшихся к указанному времени.')}`;
  return [header, ...body].join('\n\n');
}
