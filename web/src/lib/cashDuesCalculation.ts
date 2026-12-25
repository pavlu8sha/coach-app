import { clubDay } from './clubTime';
import { r2 } from './cashOperations';
import { fmtDate } from './coach';
import { afterLeftMonthTest, pausedMonthTest, type StatusLogPoint } from './playerStatus';
import { DEBT_START } from './debtSeason';
import { perVisitMonth, type PayMode } from './payMode';
import { monthIso, monthName, nextMonth } from './monthFormat';
import { tariffFor } from '../screens/MonthPayments';
import { tr } from '../i18n';

export interface Pl { id: string; full_name: string; group_id: string | null; groups: { name: string; has_subscription?: boolean | null } | null; external_id?: string | null; birth_date?: string | null; status?: string }
export interface CalculatedDue { target: string; key: string; kind: 'sub' | 'eq' | 'ind' | 'extra' | 'visit' | 'own_visit' | 'camp' | 'match' | 'event' | 'club_event'; section: string; title: string; sub?: string; due: number; paid: number; month?: string; advance?: boolean; }

export { r2 } from './cashOperations';
export const SECTIONS = ['Абонемент', 'Экипировка', 'Индивидуальные и вратари', 'Дополнительные тренировки', 'Сборы', 'Взносы матчей', 'Взносы событий', 'Доп. посещения', 'Оплата за визит', 'Мероприятия'];
export const EVENT_KIND: Record<string, string> = { championship: tr('Чемпионат'), festival: tr('Фестиваль'), cup: tr('Кубок') };
export const dayOf = (iso: string) => clubDay(iso); // YYYY-MM-DD по часам клуба

export type PriceRow = { group_id: string | null; amount: number; valid_from: string; valid_to: string | null };
export type PayRow = { amount: number; paid_on: string; pay_month?: string | null };
export type SubRow = { month: string; group_id: string | null; discount: boolean; written_off: boolean };
export interface SubMonthInput {
  prices: PriceRow[]; pays: PayRow[]; subs: SubRow[];
  groupId: string | null; status?: string | null; payMode: PayMode | null;
  isPausedMonth: (m: string) => boolean; afterLeft: (m: string) => boolean;
  cur: string; // текущий месяц YYYY-MM-01
}

/** Месяцы абонемента с остатком к оплате: с DEBT_START по следующий месяц. Чистая функция (#1012), без чтения базы. */
export function subscriptionDueMonths(i: SubMonthInput): { month: string; sub: SubRow | undefined; tariff: number; paid: number }[] {
  const res: { month: string; sub: SubRow | undefined; tariff: number; paid: number }[] = [];
  const pr = i.prices.map(x => ({ ...x, amount: Number(x.amount) }));
  const paidBy = new Map<string, number>();
  i.pays.forEach(x => { const m = x.pay_month ?? monthIso(new Date(x.paid_on + 'T12:00:00')); paidBy.set(m, (paidBy.get(m) ?? 0) + Number(x.amount)); });
  const sb = new Map(i.subs.map(s => [s.month, s]));
  const cur = i.cur;
  for (let m = DEBT_START; m <= nextMonth(cur); m = nextMonth(m)) {
    const s = sb.get(m);
    if (perVisitMonth(i.payMode, m)) continue;
    if ((i.isPausedMonth(m) || i.afterLeft(m)) && (paidBy.get(m) ?? 0) <= 0) continue;
    // ушедшему игроку текущий и будущий месяцы долгом не считаются, пока нет строки абонемента или платежа
    if ((m < cur || (i.status ?? 'active') !== 'active') && !s && (paidBy.get(m) ?? 0) <= 0) continue; // прошлый месяц без строки абонемента и без внесенных денег (платеж и его отмена дают 0) долгом не считается
    const gid = s?.group_id ?? i.groupId;
    const tariff = gid ? tariffFor(pr, gid, m) : null;
    if (tariff === null || s?.written_off) continue;
    const got = paidBy.get(m) ?? 0;
    if (s?.discount) continue; // скидка закрывает месяц и без платежа (0093)
    if (got >= tariff) continue;
    res.push({ month: m, sub: s, tariff, paid: got });
  }
  return res;
}

/** Суммы платежей по взносу (матч или событие): сумма и число платежей по id. */
export const sumBy = (rows: unknown, key: string) => { const m = new Map<string, { sum: number; n: number }>(); ((rows ?? []) as Record<string, unknown>[]).forEach(x => { const k = String(x[key]); const c = m.get(k) ?? { sum: 0, n: 0 }; m.set(k, { sum: c.sum + Number(x.amount), n: c.n + 1 }); }); return m; };
/** Внесено по взносу: флаг paid без платежей — оплата из импорта, считается полной (как в match_pay и event_pay). */
export const paidOf = (pays: Map<string, { sum: number; n: number }>, id: string, fee: number, flag: boolean) => { const c = pays.get(id); return !c && flag ? fee : r2(c?.sum ?? 0); };

// null означает недоступный источник, [] — успешный ответ без записей.
export interface DuesData {
  logRows: StatusLogPoint[];
  endsOn: string | null;
  payMode: PayMode | null;
  uncalc: boolean;
  noSub: boolean;
  prices: PriceRow[];
  pays: PayRow[];
  subs: SubRow[];
  mPays: { match_id: string; amount: number }[] | null;
  tPays: { tournament_id: string; amount: number }[] | null;
  orders: { id: string; ordered_on: string | null; total: number; paid: number; equipment_order_lines: { kit: string }[] }[];
  ind: { session_id: string; amount: number; individual_sessions: { starts_at: string; goalkeepers: boolean } | null }[];
  extra: { session_id: string; extra_sessions: { starts_on: string; amount: number } | null }[];
  camps: { id: string; amount: number; camps: { name: string } | null; camp_payments: { amount: number }[] }[];
  mFees: { match_id: string; amount: number; paid: boolean; matches: { played_on: string; team: string; opponent: string | null; kind: string | null; lifecycle_status: string } | null }[] | null;
  tFees: { tournament_id: string; amount: number; paid: boolean; tournaments: { name: string | null; kind: string; team: string; status?: string } | null }[] | null;
  vis: { session_id: string; amount: number; sessions: { starts_at: string; groups: { name: string } | null } | null }[] | null;
  own: { session_id: string; amount: number; sessions: { starts_at: string; groups: { name: string } | null } | null }[] | null;
  cevPays: { ref_id: string; amount: number }[] | null;
  cev: { event_id: string; status: string; individual_price: number | null; club_events: { name: string; starts_on: string; place: string | null; base_price: number; status: string } | null }[] | null;
}

export function calculateDues(p: Pl, data: DuesData, nowLocal: string, nextDue = false) {
  const day = nowLocal.slice(0, 10);
  const { logRows, endsOn, payMode, uncalc } = data;
  const { prices, subs, mPays, tPays, orders, ind, extra, camps, mFees, tFees, vis, own, cevPays, cev } = data;
  const out: CalculatedDue[] = [];
  const noSub = data.noSub;
  const isPausedMonth = pausedMonthTest(logRows);
  const afterLeft = afterLeftMonthTest(p.status, logRows, endsOn);
  if (!noSub && !uncalc) {
    const cur = day.slice(0, 7) + '-01';
    const months = subscriptionDueMonths({
      prices, pays: data.pays, subs,
      groupId: p.group_id, status: p.status, payMode, isPausedMonth, afterLeft, cur,
    });
    for (const { month: m, sub: s, tariff, paid: got } of months) {
      out.push({
        key: 'sub' + m, kind: 'sub', section: SECTIONS[0], title: m > cur && !nextDue ? tr('{x} (вперед)', { x: monthName(m) }) : monthName(m), sub: s?.discount ? tr('скидка по договоренности: оплатите любую сумму') : m > cur && !nextDue ? tr('оплата вперед: дата — день, когда внесли деньги') : undefined, due: tariff, paid: got, month: m, advance: m > cur && !nextDue, // с N-го числа (0230) следующий месяц — обычный долг
        target: m,
      });
    }
  }
  orders.forEach(o => {
    if (Number(o.paid) >= Number(o.total)) return;
    out.push({ key: 'eq' + o.id, kind: 'eq', section: SECTIONS[1], title: [...new Set(o.equipment_order_lines.map(l => l.kit))].join(' + ') || tr('Заказ'), sub: o.ordered_on ? fmtDate(o.ordered_on) : undefined, due: Number(o.total), paid: Number(o.paid), target: o.id });
  });
  ind.forEach(b => {
    if (!b.individual_sessions || b.individual_sessions.starts_at > nowLocal) return;
    out.push({ key: 'ind' + b.session_id, kind: 'ind', section: SECTIONS[2], title: tr('{x} {x2}', { x: b.individual_sessions.goalkeepers ? tr('Вратари') : tr('Индивидуальное'), x2: fmtDate(b.individual_sessions.starts_at.slice(0, 10)) }), due: Number(b.amount), paid: 0, target: b.session_id });
  });
  extra.forEach(b => {
    if (!b.extra_sessions || b.extra_sessions.starts_on > day || Number(b.extra_sessions.amount) <= 0) return;
    out.push({ key: 'ex' + b.session_id, kind: 'extra', section: SECTIONS[3], title: tr('Доп. тренировка {x}', { x: fmtDate(b.extra_sessions.starts_on) }), due: Number(b.extra_sessions.amount), paid: 0, target: b.session_id });
  });
  camps.forEach(c => {
    const got = c.camp_payments.reduce((s, x) => s + Number(x.amount), 0);
    if (got >= Number(c.amount)) return;
    out.push({ key: 'camp' + c.id, kind: 'camp', section: SECTIONS[4], title: c.camps?.name ?? tr('Сбор'), due: Number(c.amount), paid: got, target: c.id });
  });
  // взносы матчей и событий (match_fees, tournament_fees): остаток = взнос минус платежи; флаг paid без платежей — оплата из импорта (как в match_pay и event_pay).
  // Сбой чтения не ломает остальные разделы, но и не выдается за «долга нет»: раздел попадает в missing, экран показывает предупреждение (#692).
  const missing: string[] = [];
  if (mFees === null || mPays === null) missing.push(tr('взносы матчей'));
  else {
    const pays = sumBy(mPays, 'match_id');
    mFees.forEach(f => {
      if (!f.matches || !['legacy','published'].includes(f.matches.lifecycle_status)) return;
      const fee = Number(f.amount);
      const got = paidOf(pays, f.match_id, fee, f.paid);
      if (fee <= 0 || got >= fee) return;
      const m = f.matches;
      out.push({ key: 'mf' + f.match_id, kind: 'match', section: SECTIONS[5], title: m ? `${fmtDate(m.played_on)} · ${m.team}${m.opponent ? ` — ${m.opponent}` : ''}` : tr('Матч'), sub: m?.kind === 'friendly' ? tr('товарищеская игра') : undefined, due: fee, paid: got, target: f.match_id });
    });
  }
  if (tFees === null || tPays === null) missing.push(tr('взносы событий'));
  else {
    const pays = sumBy(tPays, 'tournament_id');
    tFees.forEach(f => {
      if (f.tournaments?.status === 'cancelled') return; // отмененный турнир: долга нет (0270)
      const fee = Number(f.amount);
      const got = paidOf(pays, f.tournament_id, fee, f.paid);
      if (fee <= 0 || got >= fee) return;
      const t = f.tournaments;
      out.push({ key: 'tf' + f.tournament_id, kind: 'event', section: SECTIONS[6], title: t ? (t.name?.trim() || `${EVENT_KIND[t.kind] ?? tr('Событие')} ${t.team}`) : tr('Событие'), sub: t?.name && t.kind ? `${EVENT_KIND[t.kind] ?? ''} ${t.team}`.trim() : undefined, due: fee, paid: got, target: f.tournament_id });
    });
  }
  // доп. посещения тренировок других групп (0178): остаток = сумма посещения; сбой чтения не ломает остальные разделы
  if (vis !== null) {
    vis.forEach(g => {
      if (Number(g.amount) <= 0) return;
      const day = g.sessions ? dayOf(g.sessions.starts_at) : null;
      out.push({ key: 'vis' + g.session_id, kind: 'visit', section: SECTIONS[7], title: `${tr('Доп. посещение')}${day ? ` ${fmtDate(day)}` : ''}${g.sessions?.groups ? ` · ${g.sessions.groups.name}` : ''}`, due: Number(g.amount), paid: 0, target: g.session_id });
    });
  } else missing.push(tr('Доп. посещения'));
  // оплата за визит (0200): визиты игрока без абонемента, долг копится до оплаты; сбой чтения не ломает остальные разделы
  if (own !== null) {
    own.forEach(g => {
      if (Number(g.amount) <= 0) return;
      const day = g.sessions ? dayOf(g.sessions.starts_at) : null;
      out.push({ key: 'ov' + g.session_id, kind: 'own_visit', section: SECTIONS[8], title: `${tr('Оплата за визит')}${day ? ` ${fmtDate(day)}` : ''}${g.sessions?.groups ? ` · ${g.sessions.groups.name}` : ''}`, due: Number(g.amount), paid: 0, target: g.session_id });
    });
  } else missing.push(tr('Оплата за визит'));
  // мероприятия клуба (0204, 0210): цена участника (индивидуальная или базовая) минус его платежи; платеж идет через club_event_pay, как в карточке мероприятия.
  // Только активная запись в активном или завершенном мероприятии (те же условия, что у club_event_pay и club_dues). Сбой чтения не выдается за «долга нет» (#692).
  if (cev === null || cevPays === null) missing.push(tr('мероприятия'));
  else {
    const got = new Map<string, number>();
    cevPays.forEach(x => got.set(x.ref_id, r2((got.get(x.ref_id) ?? 0) + Number(x.amount))));
    cev.forEach(pt => {
      const e = pt.club_events;
      if (!e || pt.status !== 'active' || (e.status !== 'active' && e.status !== 'finished')) return;
      const price = Number(pt.individual_price ?? e.base_price);
      const paid = got.get(pt.event_id) ?? 0;
      if (price <= 0 || paid >= price) return; // освобожден от оплаты (цена 0) или уже оплачено
      out.push({
        key: 'ce' + pt.event_id, kind: 'club_event', section: SECTIONS[9], title: e.name, sub: [fmtDate(e.starts_on), e.place].filter(Boolean).join(' · '), due: price, paid,
        target: pt.event_id,
      });
    });
  }
  return { dues: out, missing, uncalc: uncalc && !noSub };
}

// При неполных данных можно показать известную часть суммы, но нельзя подтвердить нулевой долг.
export function dueSubtotal(rows: Pick<CalculatedDue, 'due' | 'paid' | 'advance'>[], uncalc: boolean, missing: string[]) {
  if (uncalc || missing.length) return null;
  const sum = rows.filter(d => !d.advance).reduce((s, d) => s + (d.due - d.paid), 0);
  return sum;
}
