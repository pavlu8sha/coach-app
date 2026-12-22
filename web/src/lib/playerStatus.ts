import { tr } from '../i18n';
// Статусы игрока (#707, docs/PLAYER_LIFECYCLE_ACCEPTANCE.md): «Активный», «Пауза» (вернется) и «Бывший» (в базе inactive).
// «Пробный» — открытая заявка на пробную (trials), а не статус игрока (решение Павла 17.12.2026).
export type PlayerStatus = 'active' | 'paused' | 'inactive';

export const isGuest = (externalId?: string | null) => Boolean(externalId && externalId.startsWith('GUEST-'));

// Импортные GUEST-… (доп. тренировки, 29.10) — ушедшие из клуба дети: для них тоже «Бывший», а не «Гость» (#707).
export function statusLabel(s: string | undefined): string {
  if (s === 'paused') return tr('Пауза');
  if (s === 'inactive') return tr('Бывший');
  return tr('Активный');
}

export const statusTone = (s: string | undefined): 'success' | 'warning' | 'neutral' => (s === 'paused' ? 'warning' : s === 'inactive' ? 'neutral' : 'success');

export interface StatusLogPoint { status: string; on_date: string; created_at?: string }

/**
 * Месяц «на паузе», если он целиком внутри периода паузы: пауза началась не позже 1-го числа,
 * а возвращение (следующая запись журнала) не раньше 1-го числа следующего месяца. Платить за такой месяц не нужно.
 * Месяц, в который игрок вернулся посреди месяца или ушел на паузу посреди месяца, остается платным.
 */
export function pausedMonthTest(log: StatusLogPoint[]): (month: string) => boolean {
  const rows = [...log].sort((a, b) => a.on_date.localeCompare(b.on_date) || (a.created_at ?? '').localeCompare(b.created_at ?? ''));
  const spans: { from: string; to: string | null }[] = [];
  rows.forEach((r, i) => {
    if (r.status === 'paused') spans.push({ from: r.on_date, to: rows[i + 1]?.on_date ?? null });
  });
  return (month: string) => {
    const d = new Date(`${month}T12:00:00`);
    const next = `${new Date(d.getFullYear(), d.getMonth() + 1, 1, 12).toISOString().slice(0, 7)}-01`;
    return spans.some(s => s.from <= month && (s.to === null || s.to >= next));
  };
}

/**
 * Ушедший игрок: месяцы после месяца ухода не оплачиваются. Дата ухода: последняя запись «ушел» в журнале,
 * а если журнала нет, players.ends_on из старой таблицы. Месяц самого ухода остается платным.
 * Для игрока, который не ушел (занимается, пауза), всегда false.
 */
export function afterLeftMonthTest(status: string | undefined, log: StatusLogPoint[], endsOn: string | null | undefined): (month: string) => boolean {
  if (status !== 'inactive') return () => false;
  const fromLog = [...log].filter(r => r.status === 'inactive').sort((a, b) => b.on_date.localeCompare(a.on_date))[0]?.on_date;
  const left = fromLog ?? endsOn ?? null;
  if (!left) return () => false;
  const leftMonth = `${left.slice(0, 7)}-01`;
  return (month: string) => month > leftMonth;
}

/**
 * Был ли игрок «Активный» в указанный день (для списка отметок за прошедшую тренировку).
 * Берем последнюю запись журнала с on_date не позже дня. Если такой записи нет:
 * первая запись журнала «Активный» значит, что до нее игрок не занимался (вернулся позже этого дня);
 * первая запись «Пауза»/«Ушел» значит, что до нее он занимался; игрок без журнала: по текущему статусу.
 */
export function wasActiveOn(currentStatus: string | undefined, log: StatusLogPoint[], day: string): boolean {
  const rows = [...log].sort((a, b) => a.on_date.localeCompare(b.on_date) || (a.created_at ?? '').localeCompare(b.created_at ?? ''));
  if (rows.length === 0) return (currentStatus ?? 'active') === 'active';
  let at: StatusLogPoint | undefined;
  for (const r of rows) if (r.on_date <= day) at = r;
  if (at) return at.status === 'active';
  return rows[0].status !== 'active';
}

/**
 * Дата добавления игрока (день по Тбилиси, ГГГГ-ММ-ДД) для игрока, созданного в приложении. У игроков из импорта реестра
 * (есть external_id) created_at — дата импорта, а не начало занятий, поэтому без `joinedOn` для них null (ограничения нет, 0255). Как player_added_day в базе (0248, 0251: joined_on приоритетнее created_at).
 */
export function playerAddedDay(createdAt: string | null | undefined, externalId: string | null | undefined, joinedOn?: string | null): string | null {
  if (joinedOn) return joinedOn; // дата вступления, выбранная в форме (0251, у гостей и импортных 0255), приоритетнее created_at
  if (externalId) return null; // гость или импорт без даты вступления: ограничения нет, даты не придумываем
  if (!createdAt) return null;
  const d = new Date(createdAt);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tbilisi', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/**
 * Начало занятий из старого приложения (players.starts_on), если ему можно верить. 01.09.2026 стоит у большинства по умолчанию,
 * а начало позже ухода противоречиво: такую дату не показываем и ничего по ней не считаем.
 */
export function importedStartDay(startsOn: string | null | undefined, endsOn?: string | null): string | null {
  return startsOn && startsOn !== '2026-09-01' && !(endsOn && endsOn < startsOn) ? startsOn : null;
}

/** Может ли игрок быть в списке новых отметок за день: не раньше даты добавления, затем по журналу статусов. */
export function onRosterOn(currentStatus: string | undefined, log: StatusLogPoint[], day: string, createdAt?: string | null, externalId?: string | null, joinedOn?: string | null): boolean {
  const added = playerAddedDay(createdAt, externalId, joinedOn);
  if (added && day < added) return false;
  return wasActiveOn(currentStatus, log, day);
}
