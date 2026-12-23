import { tr } from '../i18n';
// Часовой пояс клуба (миграция 0428, docs/CLUB_TIME_ZONE_ACCEPTANCE.md). Единственное место, где приложение переводит время в часы клуба:
// другие модули берут день и время отсюда. Загружает пояс lib/clubCurrency.ts вместе с валютой.
export const DEFAULT_ZONE = 'Asia/Tbilisi';
/** Список совпадает с club_profile_time_zone_known (0428). Названия переводятся при показе. */
export const ZONES: Record<string, string> = {
  'Asia/Tbilisi': 'Тбилиси', 'Asia/Yerevan': 'Ереван', 'Asia/Baku': 'Баку', 'Asia/Dubai': 'Дубай',
  'Europe/Lisbon': 'Лиссабон', 'Europe/London': 'Лондон', 'Europe/Madrid': 'Мадрид', 'Europe/Paris': 'Париж', 'Europe/Berlin': 'Берлин', 'Europe/Rome': 'Рим',
  'Europe/Prague': 'Прага', 'Europe/Warsaw': 'Варшава', 'Europe/Belgrade': 'Белград', 'Europe/Athens': 'Афины', 'Europe/Bucharest': 'Бухарест', 'Europe/Chisinau': 'Кишинев',
  'Europe/Kyiv': 'Киев', 'Europe/Vilnius': 'Вильнюс', 'Europe/Riga': 'Рига', 'Europe/Tallinn': 'Таллин', 'Europe/Helsinki': 'Хельсинки',
  'Asia/Nicosia': 'Никосия', 'Asia/Jerusalem': 'Иерусалим', 'Europe/Istanbul': 'Стамбул', 'Europe/Minsk': 'Минск',
  'Europe/Kaliningrad': 'Калининград', 'Europe/Moscow': 'Москва', 'Europe/Samara': 'Самара', 'Asia/Yekaterinburg': 'Екатеринбург', 'Asia/Omsk': 'Омск',
  'Asia/Novosibirsk': 'Новосибирск', 'Asia/Krasnoyarsk': 'Красноярск', 'Asia/Irkutsk': 'Иркутск', 'Asia/Yakutsk': 'Якутск', 'Asia/Vladivostok': 'Владивосток', 'Asia/Kamchatka': 'Камчатка',
  'Asia/Tashkent': 'Ташкент', 'Asia/Almaty': 'Алматы', 'Asia/Bishkek': 'Бишкек',
  'America/New_York': 'Нью-Йорк', 'America/Chicago': 'Чикаго', 'America/Denver': 'Денвер', 'America/Los_Angeles': 'Лос-Анджелес',
};
const OLD_NAMES: Record<string, string> = { 'Europe/Kyiv': 'Europe/Kiev' }; // старые телефоны не знают новых имен

const known = new Map<string, string | null>();
/** Имя пояса, которое понимает это устройство; null — неизвестный пояс. */
export function deviceZone(zone: unknown): string | null {
  if (typeof zone !== 'string' || !zone) return null;
  const had = known.get(zone);
  if (had !== undefined) return had;
  const found = [zone, OLD_NAMES[zone]].find(z => {
    try {
      return !!z && !!new Intl.DateTimeFormat('en-CA', { timeZone: z });
    } catch {
      return false;
    }
  }) ?? null;
  known.set(zone, found);
  return found;
}

let current = DEFAULT_ZONE;
const listeners = new Set<() => void>();
export const clubZone = (): string => current;
/** Для timeZone в toLocale…String и Intl. */
export const intlZone = (): string => deviceZone(current) ?? DEFAULT_ZONE;
export const zoneCity = (zone: string): string => (zone in ZONES ? tr(ZONES[zone]) : zone);
/** Город пояса клуба для подписей: «Дата и время (Тбилиси)». */
export const clubCity = (): string => zoneCity(current);
export function setClubZone(zone: string): void {
  if (zone === current) return;
  current = zone;
  listeners.forEach(l => l());
}
export const onClubZone = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

const formats = new Map<string, Intl.DateTimeFormat>();
function wall(at: Date, zone: string): string {
  let f = formats.get(zone);
  if (!f) formats.set(zone, f = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }));
  const o: Record<string, string> = {};
  for (const x of f.formatToParts(at)) o[x.type] = x.value;
  return `${o.year}-${o.month}-${o.day}T${o.hour}:${o.minute}:${o.second}`;
}
/** Часы клуба в этот момент: «2026-12-23T18:00:00». */
export const clubLocal = (at: string | Date = new Date(), zone = intlZone()): string => wall(new Date(at), zone);
/** День клуба «2026-12-23»; без аргумента — сегодня. */
export const clubDay = (at: string | Date = new Date()): string => clubLocal(at).slice(0, 10);
/** «18:00» по часам клуба. */
export const clubClock = (at: string | Date = new Date()): string => clubLocal(at).slice(11, 16);

const offsetMin = (ms: number, zone: string) => Math.round((Date.parse(wall(new Date(ms), zone) + 'Z') - Math.floor(ms / 1000) * 1000) / 60000);
/**
 * Время клуба «2026-12-23T18:00» в момент для базы: «2026-12-23T18:00:00+04:00», с учетом летнего времени в этот день.
 * Несуществующий час при переводе вперед дает момент сразу после перевода, повторяющийся час при переводе назад — первый из двух.
 */
export function fromClubLocal(local: string): string {
  const text = local.length === 16 ? local + ':00' : local;
  const utc = Date.parse(text + 'Z');
  if (!Number.isFinite(utc)) return text;
  const zone = intlZone();
  const day = 86400000;
  const before = offsetMin(utc - day, zone);
  const after = offsetMin(utc + day, zone);
  const off = offsetMin(utc - before * 60000, zone) === before || offsetMin(utc - after * 60000, zone) !== after ? before : after;
  const abs = Math.abs(off);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${text}${off < 0 ? '-' : '+'}${two(Math.floor(abs / 60))}:${two(abs % 60)}`;
}
