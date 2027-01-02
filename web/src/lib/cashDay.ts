import { intlZone } from './clubTime';
import { tr } from '../i18n';
import { fmtDate } from './coach';
import { dayOf } from './cashDues';
import { CASH, TRANSFER } from './paymentMethods';

// время записи платежа по часам клуба, ЧЧ:ММ
const timeOf = (iso: string) => new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: intlZone() }).format(new Date(iso));
// время записи: если внесено в тот же день, что и оплата, только время; иначе «внесено 02.11 08:41», чтобы вчерашняя оплата не выглядела сегодняшней
const whenOf = (iso: string, payDay: string) => dayOf(iso) === payDay ? timeOf(iso) : tr('внесено {x} {x2}', { x: fmtDate(dayOf(iso)), x2: timeOf(iso) });
interface TodayRow {
  id: string;
  amount: number;
  method: string | null;
  recorded_at?: string | null;
  what: string;
  kind?: string;
  player_id?: string;
  pay_month?: string | null;
  cancels?: string | null;
  cancelled?: boolean;
  detail?: string;
  players: { full_name: string } | null;
}

const monthShort = (iso: string) => `${iso.slice(5, 7)}.${iso.slice(2, 4)}`; // 2026-10-01 → 10.26
const CAMP_KIND: Record<string, string> = { booking: 'Бронь', payment: 'Оплата', refund: 'Возврат' };
// «Абонемент 10.26, U7-A, Оплата, Перевод» · «Экипировка: Форма + Куртка, Наличные» · «Индивидуальное, U9-A, Оплата, Перевод»
function payLine(x: TodayRow, group: string | undefined, detail: string | undefined): string {
  const neg = Number(x.amount) < 0;
  const kind = neg ? (x.what === 'Мероприятие' ? tr('Возврат') : tr('Исправление')) : x.what === 'Сбор' ? tr(CAMP_KIND[x.kind ?? ''] ?? 'Оплата') : tr('Оплата');
  const method = x.method && x.method !== 'Исправление' ? tr(x.method) : null;
  if (x.what === 'Экипировка') return [detail ? tr('Экипировка: {detail}', { detail }) : tr('Экипировка'), neg ? kind : null, method].filter(Boolean).join(', ');
  let head = tr(x.what);
  if (detail) {
    if (x.what === 'Абонемент') head = tr('Абонемент {detail}', { detail });
    else if (x.what === 'Сбор') head = tr('Сбор: {detail}', { detail });
    else if (['Взнос матча', 'Взнос события', 'Мероприятие'].includes(x.what)) head += `: ${detail}`;
  }
  return [head, group, kind, method].filter(Boolean).join(', ');
}

type Payment = Pick<TodayRow, 'id' | 'method' | 'recorded_at' | 'player_id'> & { amount: number | string };
type Group = { groups: { name: string } | null };
export interface CashDayData {
  payments: (Payment & Pick<TodayRow, 'pay_month' | 'cancels' | 'players'>)[];
  camps: (Payment & Pick<TodayRow, 'kind' | 'players'> & {
    camps?: { name: string } | null;
    camp_participants?: { guest_name: string | null } | null;
  })[];
  services: (Payment & { what: string; full_name: string; detail?: string | null; kind?: string | null })[];
  cancellations: { cancels: string | null }[];
  players: (Group & { id: string })[];
  subscriptions: (Group & { player_id: string; month: string })[];
  orders: { player_id: string; equipment_order_lines: { kit: string }[] | null }[];
  staff: { id: string; kind?: string | null; staff: string | null }[];
  paymentActionsReady: boolean;
  missingHistoricalPlayers: string[];
}

// Журнал, в котором лежит строка дня (docs/PAYMENT_METHOD_ALL_ACCEPTANCE.md). Неизвестный вид не угадываем.
export type PaymentSource = 'payments' | 'camp_payments' | 'match_payments' | 'tournament_payments' | 'service_payments';
const SOURCE: Record<string, PaymentSource> = {
  'Абонемент': 'payments', 'Сбор': 'camp_payments', 'Взнос матча': 'match_payments', 'Взнос события': 'tournament_payments',
  'Экипировка': 'service_payments', 'Индивидуальное': 'service_payments', 'Доп. посещение': 'service_payments',
  'Оплата за визит': 'service_payments', 'Мероприятие': 'service_payments', 'Доп. занятие': 'service_payments', 'Дистанционный тренер': 'service_payments',
};

type Totals = { total: number; cash: number; transfer: number };
export interface CashDay {
  rows: (TodayRow & { canCorrect: boolean; source: PaymentSource | null; sub: string; staff?: string })[]; // source: чью проводку можно исправить по способу; null — нельзя
  failed: string[];
  totals: Totals | null;
}

// До 0097 исправления могли не иметь ссылки на исходный платеж.
// Сопоставляем их по одному, в порядке строк, исключая уже отмененные по ссылке.
function legacyCancellations(rows: TodayRow[]) {
  const remaining = new Map<string, number>();
  const key = (row: TodayRow) => JSON.stringify([row.player_id, Math.abs(Number(row.amount))]);
  for (const row of rows) {
    if (row.what !== 'Абонемент' || row.cancels || Number(row.amount) >= 0) continue;
    const k = key(row);
    remaining.set(k, (remaining.get(k) ?? 0) + 1);
  }
  return (row: TodayRow) => {
    const k = key(row);
    const count = remaining.get(k) ?? 0;
    if (!count) return false;
    remaining.set(k, count - 1);
    return true;
  };
}

export function buildCashDay(day: string, data: CashDayData, failed: string[]): CashDay {
  const groups = new Map<string, string>();
  const historical = new Map<string, string>();
  for (const p of data.players) if (p.groups?.name) groups.set(p.id, p.groups.name);
  for (const s of data.subscriptions) if (s.groups?.name) historical.set(`${s.player_id}|${s.month}`, s.groups.name);
  const kits = new Map<string, string | undefined>();
  for (const order of data.orders) {
    // Без ссылки на заказ можно подписать только единственный заказ игрока.
    const id = order.player_id;
    kits.set(id, kits.has(id) ? undefined : order.equipment_order_lines?.map(l => l.kit).join(' + '));
  }
  // cash_report has a different scope for location admins; before 0491 it also omits guests from its rows.
  // It is optional author metadata only, never the monetary source. Typed keys prevent collisions.
  const staff = new Map<string, string | null>();
  const legacyStaff = new Map<string, string | null>();
  const put = (m: Map<string, string | null>, key: string, value: string) => m.set(key, m.has(key) ? null : value);
  const sourceKey = (kind: string, id: string) => JSON.stringify([kind, id]);
  for (const r of data.staff) if (r.staff && r.staff !== 'не указан') {
    if (r.kind) put(staff, sourceKey(r.kind, String(r.id)), r.staff);
    else put(legacyStaff, String(r.id), r.staff);
  }
  const cancelled = new Set(data.cancellations.map(x => x.cancels).filter(Boolean));
  const all: TodayRow[] = [
    ...data.payments.map(x => ({ ...x, amount: Number(x.amount), what: 'Абонемент', cancelled: cancelled.has(x.id) })),
    ...data.camps.map(x => ({
      ...x, amount: Number(x.amount), what: 'Сбор', detail: x.camps?.name,
      players: x.players ?? (x.camp_participants?.guest_name
        ? { full_name: tr('{guest_name} (гость)', { guest_name: x.camp_participants.guest_name }) } : null),
    })),
    ...data.services.map(x => ({
      id: x.id, amount: Number(x.amount), method: x.method, what: x.what, kind: x.kind ?? undefined, recorded_at: x.recorded_at ?? null,
      player_id: x.player_id, players: { full_name: x.full_name }, detail: x.detail || undefined,
    })),
  ];
  all.sort((a, b) => (b.recorded_at ?? '').localeCompare(a.recorded_at ?? '') || String(a.id ?? '').localeCompare(String(b.id ?? '')));
  const consumeCancellation = legacyCancellations(all);
  const missingHistorical = new Set(data.missingHistoricalPlayers);
  const idCounts = new Map<string, number>();
  for (const x of all) idCounts.set(x.id, (idCounts.get(x.id) ?? 0) + 1);
  const totals = failed.length ? null : { total: 0, cash: 0, transfer: 0 };
  const rows = all.map(x => {
    const amount = Number(x.amount);
    if (totals) {
      totals.total += amount;
      if (x.method === CASH) totals.cash += amount;
      if (x.method === TRANSFER) totals.transfer += amount;
    }
    const pid = x.player_id;
    const sub = x.what === 'Абонемент' && x.pay_month;
    const group = pid && !(sub && missingHistorical.has(pid)) ? (sub ? historical.get(`${pid}|${sub}`) : undefined) ?? groups.get(pid) : undefined;
    const detail = sub ? monthShort(sub) : x.what === 'Экипировка' && pid ? kits.get(pid) || x.detail : x.detail;
    const sk = sourceKey(x.what, String(x.id));
    const author = (staff.has(sk) ? staff.get(sk) : idCounts.get(x.id) === 1 ? legacyStaff.get(String(x.id)) : undefined) ?? undefined;
    const canCorrect = data.paymentActionsReady && x.what === 'Абонемент' && amount > 0 && !x.cancelled && !consumeCancellation(x);
    // у гостя сбора игрока нет, но оплата правится (#1325, 0491): право, держателя денег, отмену и возврат проверяет база
    const source = x.what === 'Абонемент' ? (canCorrect ? 'payments' : null) : data.paymentActionsReady && amount > 0 && (pid || x.what === 'Сбор') ? SOURCE[x.what] ?? null : null;
    return { ...x, canCorrect, source, staff: author, sub: [
      x.recorded_at ? whenOf(x.recorded_at, day) : null, payLine(x, group, detail),
      author ? tr('внес {name}', { name: author }) : null,
    ].filter(Boolean).join(' · ') };
  });
  return { rows, totals, failed };
}
