import { useEffect, useRef, useState } from 'react';
import { addDays, coachError, fmtDate, hasSubscription, today, errMsg } from '../lib/coach';
import { supabase } from '../lib/supabase';
import { settledStorageWarning } from '../lib/paymentRetry';
import { usePaymentIntakeBranch } from '../ui/PaymentIntakeBranch';
import { addPayment, paymentError, hasDiscountPayment, recoverDiscountPayment, DUPLICATE_PAYMENT_NOTE } from '../lib/paymentAdd';
import { duplicateFeePayNote, feePayError, newFeeKey, payFee } from '../lib/feePay';
import { clubEventErr } from '../lib/clubEvents';
import { EmptyState, ListRow, Pill, SearchInput } from '../ui/components';
import { useConfirm } from '../ui/ConfirmSheet';
import { useClosure } from '../ui/ClosureSheet';
import { MoreMenu } from '../ui/MoreMenu';
import { BackNav } from '../ui/nav';
import { Failure, Loading } from './Message';
import { afterLeftMonthTest, pausedMonthTest, type StatusLogPoint } from '../lib/playerStatus';
import { DEBT_START } from '../lib/debtSeason';
import { loadPayMode, perVisitMonth, type PayMode } from '../lib/payMode';
import { campPay, campPaymentDuplicateNote, campPaymentError } from '../lib/campPay';
import { useClubSettings } from '../lib/clubSettings';
import { nextMonthDueFor } from '../lib/nextMonth';
import { gel, monthIso, monthName, nextMonth, tariffFor } from './MonthPayments';
import { useNavState } from '../nav';
import { tr } from '../i18n';

interface Pl { id: string; full_name: string; group_id: string | null; groups: { name: string } | null; external_id?: string | null; birth_date?: string | null; status?: string }
interface Due { key: string; kind: 'sub' | 'eq' | 'ind' | 'extra' | 'visit' | 'own_visit' | 'camp' | 'match' | 'event' | 'club_event'; section: string; title: string; sub?: string; due: number; paid: number; month?: string; advance?: boolean; pay: (amount: number, method: string, date: string, req?: string, applyDiscount?: boolean, branch?: string | null) => PromiseLike<{ error: { message: string } | null; duplicate?: boolean; settle?: () => boolean; warning?: string }>; hasDiscountPayment?: typeof hasDiscountPayment; recoverDiscountPayment?: (amount: number, method: string, date: string) => ReturnType<typeof recoverDiscountPayment>; discount?: () => PromiseLike<{ error: { message: string } | null }>; closeFree?: (due: number, why: string) => PromiseLike<{ error: { message: string } | null }> }

const METHODS = ['Наличные', 'Перевод'];
const PAY_METHODS = ['Наличные', 'Перевод'];
const JUMPS = [
  { label: 'Абонемент', section: 'Абонемент' }, { label: 'Экипировка', section: 'Экипировка' },
  { label: 'Индивидуальные', section: 'Индивидуальные и вратари' }, { label: 'Дополнительные', section: 'Дополнительные тренировки' },
  { label: 'Сборы', section: 'Сборы' }, { label: 'Матчи', section: 'Взносы матчей' }, { label: 'События', section: 'Взносы событий' }, { label: 'Мероприятия', section: 'Мероприятия' },
  { label: 'Доп. посещения', section: 'Доп. посещения' }, { label: 'За визит', section: 'Оплата за визит' },
];
const r2 = (n: number) => Math.round(n * 100) / 100;
const SECTIONS = ['Абонемент', 'Экипировка', 'Индивидуальные и вратари', 'Дополнительные тренировки', 'Сборы', 'Взносы матчей', 'Взносы событий', 'Доп. посещения', 'Оплата за визит', 'Мероприятия'];
const EVENT_KIND: Record<string, string> = { championship: tr('Чемпионат'), festival: tr('Фестиваль'), cup: tr('Кубок') };
const errText = (m: string) => (m.includes('paid above total') ? tr('Оплата больше суммы заказа.') : m.includes('bad amount') ? tr('Сумма указана неверно.') : feePayError(m, coachError));

/** Все, что игрок должен: абонемент по месяцам, заказы экипировки, занятия, сборы, взносы матчей и событий. Платеж по строке идет в нужный раздел. */
async function loadDues(p: Pl, nextDue = false): Promise<{ dues: Due[]; missing: string[]; uncalc: boolean }> {
  const out: Due[] = [];
  const noSub = !hasSubscription(p.groups?.name);
  const [prices, pays, subs, orders, ind, extra, camps] = await Promise.all([
    supabase.from('prices').select('group_id, amount, valid_from, valid_to').eq('kind', 'subscription'),
    supabase.from('payments').select('amount, paid_on, pay_month').eq('player_id', p.id).limit(1000),
    supabase.from('subscriptions').select('month, group_id, discount, written_off').eq('player_id', p.id),
    supabase.from('equipment_orders').select('id, ordered_on, total, paid, equipment_order_lines(kit)').eq('player_id', p.id).neq('status', 'cancelled'), // отмененный заказ к оплате не предлагается (0185)
    supabase.from('individual_bookings').select('session_id, amount, paid, individual_sessions(starts_at, goalkeepers)').eq('player_id', p.id).eq('paid', false),
    supabase.from('extra_bookings').select('session_id, paid, extra_sessions(starts_on, amount)').eq('player_id', p.id).eq('paid', false),
    supabase.from('camp_participants').select('id, amount, status, camps(name), camp_payments(amount)').eq('player_id', p.id).eq('status', 'registered'),
  ]);
  const bad = [prices, pays, subs, orders, ind, extra, camps].find(r => r.error);
  if (bad?.error) throw new Error(bad.error.message);

  // месяцы, прожитые целиком на паузе, долгом не считаются (плату за паузу не берем), даже если игрок уже вернулся
  const lg = await supabase.from('player_status_log').select('status, on_date, created_at').eq('player_id', p.id).limit(200);
  // сбой чтения журнала или даты ухода не равен «пауз и ухода нет»: абонементный долг тогда не рассчитывается (#701)
  let uncalc = !!lg.error;
  const logRows = lg.error ? [] : ((lg.data ?? []) as StatusLogPoint[]);
  const isPausedMonth = pausedMonthTest(logRows);
  // ушедшему месяцы после месяца ухода долгом не считаются (дата ухода: журнал, а без него players.ends_on)
  let endsOn: string | null = null;
  if (p.status === 'inactive') {
    const en = await supabase.from('players').select('ends_on').eq('id', p.id).maybeSingle();
    if (en.error) uncalc = true;
    endsOn = en.error ? null : ((en.data as { ends_on?: string | null } | null)?.ends_on ?? null);
  }
  const afterLeft = afterLeftMonthTest(p.status, logRows, endsOn);
  // игрок «Платит за визит» (0200): абонемент с месяца начала не предлагается, его визиты ниже (раздел «Оплата за визит»); сбой чтения колонок (нет миграции) = обычный абонемент
  // сбой чтения режима оплаты не равен «обычный абонемент»: игроку «за визит» показался бы ложный долг, поэтому абонемент не рассчитывается (#701)
  let payMode: PayMode | null = null;
  try { payMode = await loadPayMode(p.id); } catch { uncalc = true; }
  if (!noSub && !uncalc) {
    const pr = ((prices.data ?? []) as { group_id: string | null; amount: number; valid_from: string; valid_to: string | null }[]).map(x => ({ ...x, amount: Number(x.amount) }));
    const paidBy = new Map<string, number>();
    ((pays.data ?? []) as { amount: number; paid_on: string; pay_month?: string | null }[]).forEach(x => { const m = x.pay_month ?? monthIso(new Date(x.paid_on + 'T12:00:00')); paidBy.set(m, (paidBy.get(m) ?? 0) + Number(x.amount)); });
    const sb = new Map(((subs.data ?? []) as { month: string; group_id: string | null; discount: boolean; written_off: boolean }[]).map(s => [s.month, s]));
    const cur = monthIso(new Date());
    for (let m = DEBT_START; m <= nextMonth(cur); m = nextMonth(m)) {
      const s = sb.get(m);
      if (perVisitMonth(payMode, m)) continue;
      if ((isPausedMonth(m) || afterLeft(m)) && (paidBy.get(m) ?? 0) <= 0) continue;
      // ушедшему игроку текущий и будущий месяцы долгом не считаются, пока нет строки абонемента или платежа
      if ((m < cur || (p.status ?? 'active') !== 'active') && !s && (paidBy.get(m) ?? 0) <= 0) continue; // прошлый месяц без строки абонемента и без внесенных денег (платеж и его отмена дают 0) долгом не считается
      const gid = s?.group_id ?? p.group_id;
      const tariff = gid ? tariffFor(pr, gid, m) : null;
      if (tariff === null || s?.written_off) continue;
      const got = paidBy.get(m) ?? 0;
      if (s?.discount) continue; // скидка закрывает месяц и без платежа (0093)
      if (got >= tariff) continue;
      out.push({
        key: 'sub' + m, kind: 'sub', section: SECTIONS[0], title: m > cur && !nextDue ? tr('{x} (вперед)', { x: monthName(m) }) : monthName(m), sub: s?.discount ? tr('скидка по договоренности: оплатите любую сумму') : m > cur && !nextDue ? tr('оплата вперед: дата — день, когда внесли деньги') : undefined, due: tariff, paid: got, month: m, advance: m > cur && !nextDue, // с N-го числа (0230) следующий месяц — обычный долг
        pay: (amount, method, date, _req, discount, branch) => addPayment({ player_id: p.id, amount: r2(amount), paid_on: date, for_month: m, method }, { keep: Boolean(discount), discount, branch }),
        hasDiscountPayment,
        recoverDiscountPayment: (amount, method, date) => recoverDiscountPayment({ player_id: p.id, amount: r2(amount), paid_on: date, for_month: m, method }),
        discount: () => supabase.from('subscriptions').upsert({ player_id: p.id, month: m, discount: true, closed_kind: 'discount', closed_reason: tr('скидка при приеме оплаты в кассе') }, { onConflict: 'player_id,month' }),
      });
    }
  }
  ((orders.data ?? []) as unknown as { id: string; ordered_on: string | null; total: number; paid: number; equipment_order_lines: { kit: string }[] }[]).forEach(o => {
    if (Number(o.paid) >= Number(o.total)) return;
    out.push({ key: 'eq' + o.id, kind: 'eq', section: SECTIONS[1], title: [...new Set(o.equipment_order_lines.map(l => l.kit))].join(' + ') || tr('Заказ'), sub: o.ordered_on ? fmtDate(o.ordered_on) : undefined, due: Number(o.total), paid: Number(o.paid), pay: (amount, method, date, req) => supabase.rpc('eq_add_payment', { o: o.id, amt: r2(amount), d: date, mth: method, req: req ?? null }) });
  });
  const nowLocal = `${today()}T${new Date().toTimeString().slice(0, 5)}`;
  ((ind.data ?? []) as unknown as { session_id: string; amount: number; individual_sessions: { starts_at: string; goalkeepers: boolean } | null }[]).forEach(b => {
    if (!b.individual_sessions || b.individual_sessions.starts_at > nowLocal) return;
    out.push({ key: 'ind' + b.session_id, kind: 'ind', section: SECTIONS[2], title: tr('{x} {x2}', { x: b.individual_sessions.goalkeepers ? tr('Вратари') : tr('Индивидуальное'), x2: fmtDate(b.individual_sessions.starts_at.slice(0, 10)) }), due: Number(b.amount), paid: 0, pay: (_amount, method, date) => supabase.rpc('ind_set_paid', { s: b.session_id, p: p.id, is_paid: true, mth: method, d: date }) });
  });
  ((extra.data ?? []) as unknown as { session_id: string; extra_sessions: { starts_on: string; amount: number } | null }[]).forEach(b => {
    if (!b.extra_sessions || b.extra_sessions.starts_on > today() || Number(b.extra_sessions.amount) <= 0) return;
    out.push({ key: 'ex' + b.session_id, kind: 'extra', section: SECTIONS[3], title: tr('Доп. тренировка {x}', { x: fmtDate(b.extra_sessions.starts_on) }), due: Number(b.extra_sessions.amount), paid: 0, pay: (amount, method, date) => supabase.rpc('extra_set_paid', { s: b.session_id, p: p.id, is_paid: true, mth: method, amt: r2(amount), d: date }) });
  });
  ((camps.data ?? []) as unknown as { id: string; amount: number; camps: { name: string } | null; camp_payments: { amount: number }[] }[]).forEach(c => {
    const got = c.camp_payments.reduce((s, x) => s + Number(x.amount), 0);
    if (got >= Number(c.amount)) return;
    out.push({ key: 'camp' + c.id, kind: 'camp', section: SECTIONS[4], title: c.camps?.name ?? tr('Сбор'), due: Number(c.amount), paid: got, pay: (amount, method, date) => campPay({ pid: c.id, amt: r2(amount), k: 'payment', d: date, mth: method, cmt: null }) });
  });
  // взносы матчей и событий (match_fees, tournament_fees): остаток = взнос минус платежи; флаг paid без платежей — оплата из импорта (как в match_pay и event_pay).
  // Сбой чтения не ломает остальные разделы, но и не выдается за «долга нет»: раздел попадает в missing, экран показывает предупреждение (#692).
  const [mFees, mPays, tFees, tPays] = await Promise.all([
    supabase.from('match_fees').select('match_id, amount, paid, matches(played_on, team, opponent, kind)').eq('player_id', p.id),
    supabase.from('match_payments').select('match_id, amount').eq('player_id', p.id),
    supabase.from('tournament_fees').select('tournament_id, amount, paid, tournaments(name, kind, team, status)').eq('player_id', p.id),
    supabase.from('tournament_payments').select('tournament_id, amount').eq('player_id', p.id),
  ]);
  const sumBy = (rows: unknown, key: string) => { const m = new Map<string, { sum: number; n: number }>(); ((rows ?? []) as Record<string, unknown>[]).forEach(x => { const k = String(x[key]); const c = m.get(k) ?? { sum: 0, n: 0 }; m.set(k, { sum: c.sum + Number(x.amount), n: c.n + 1 }); }); return m; };
  const paidOf = (pays: Map<string, { sum: number; n: number }>, id: string, fee: number, flag: boolean) => { const c = pays.get(id); return !c && flag ? fee : r2(c?.sum ?? 0); };
  const missing: string[] = [];
  if (mFees.error || mPays.error) missing.push(tr('взносы матчей'));
  else {
    const pays = sumBy(mPays.data, 'match_id');
    ((mFees.data ?? []) as unknown as { match_id: string; amount: number; paid: boolean; matches: { played_on: string; team: string; opponent: string | null; kind: string | null } | null }[]).forEach(f => {
      const fee = Number(f.amount);
      const got = paidOf(pays, f.match_id, fee, f.paid);
      if (fee <= 0 || got >= fee) return;
      const m = f.matches;
      out.push({ key: 'mf' + f.match_id, kind: 'match', section: SECTIONS[5], title: m ? `${fmtDate(m.played_on)} · ${m.team}${m.opponent ? ` — ${m.opponent}` : ''}` : tr('Матч'), sub: m?.kind === 'friendly' ? tr('товарищеская игра') : undefined, due: fee, paid: got, pay: (amount, method, date, req) => payFee({ kind: 'match', target: f.match_id, ids: [p.id], amt: r2(amount), d: date, mth: method, cmt: null }, req ?? newFeeKey()) });
    });
  }
  if (tFees.error || tPays.error) missing.push(tr('взносы событий'));
  else {
    const pays = sumBy(tPays.data, 'tournament_id');
    ((tFees.data ?? []) as unknown as { tournament_id: string; amount: number; paid: boolean; tournaments: { name: string | null; kind: string; team: string; status?: string } | null }[]).forEach(f => {
      if (f.tournaments?.status === 'cancelled') return; // отмененный турнир: долга нет (0270)
      const fee = Number(f.amount);
      const got = paidOf(pays, f.tournament_id, fee, f.paid);
      if (fee <= 0 || got >= fee) return;
      const t = f.tournaments;
      out.push({ key: 'tf' + f.tournament_id, kind: 'event', section: SECTIONS[6], title: t ? (t.name?.trim() || `${EVENT_KIND[t.kind] ?? tr('Событие')} ${t.team}`) : tr('Событие'), sub: t?.name && t.kind ? `${EVENT_KIND[t.kind] ?? ''} ${t.team}`.trim() : undefined, due: fee, paid: got, pay: (amount, method, date, req) => payFee({ kind: 'event', target: f.tournament_id, ids: [p.id], amt: r2(amount), d: date, mth: method, cmt: null }, req ?? newFeeKey()) });
    });
  }
  // доп. посещения тренировок других групп (0178): остаток = сумма посещения; сбой чтения не ломает остальные разделы
  const vis = await supabase.from('session_guests').select('session_id, amount, sessions(starts_at, groups(name))').eq('player_id', p.id).eq('paid', false);
  if (!vis.error) {
    ((vis.data ?? []) as unknown as { session_id: string; amount: number; sessions: { starts_at: string; groups: { name: string } | null } | null }[]).forEach(g => {
      if (Number(g.amount) <= 0) return;
      const day = g.sessions ? dayOf(g.sessions.starts_at) : null;
      out.push({ key: 'vis' + g.session_id, kind: 'visit', section: SECTIONS[7], title: `${tr('Доп. посещение')}${day ? ` ${fmtDate(day)}` : ''}${g.sessions?.groups ? ` · ${g.sessions.groups.name}` : ''}`, due: Number(g.amount), paid: 0, pay: (amount, method, date) => supabase.rpc('session_guest_set_paid', { s: g.session_id, p: p.id, is_paid: true, mth: method, amt: r2(amount), d: date }), closeFree: (newDue, why) => supabase.rpc('session_guest_discount', { s: g.session_id, p: p.id, due: r2(newDue), why }) });
    });
  }
  // оплата за визит (0200): визиты игрока без абонемента, долг копится до оплаты; сбой чтения не ломает остальные разделы
  const own = await supabase.from('own_visits').select('session_id, amount, sessions(starts_at, groups(name))').eq('player_id', p.id).eq('paid', false);
  if (!own.error) {
    ((own.data ?? []) as unknown as { session_id: string; amount: number; sessions: { starts_at: string; groups: { name: string } | null } | null }[]).forEach(g => {
      if (Number(g.amount) <= 0) return;
      const day = g.sessions ? dayOf(g.sessions.starts_at) : null;
      out.push({ key: 'ov' + g.session_id, kind: 'own_visit', section: SECTIONS[8], title: `${tr('Оплата за визит')}${day ? ` ${fmtDate(day)}` : ''}${g.sessions?.groups ? ` · ${g.sessions.groups.name}` : ''}`, due: Number(g.amount), paid: 0, pay: (amount, method, date) => supabase.rpc('own_visit_set_paid', { s: g.session_id, p: p.id, is_paid: true, mth: method, amt: r2(amount), d: date }) });
    });
  }
  // мероприятия клуба (0204, 0210): цена участника (индивидуальная или базовая) минус его платежи; платеж идет через club_event_pay, как в карточке мероприятия.
  // Только активная запись в активном или завершенном мероприятии (те же условия, что у club_event_pay и club_dues). Сбой чтения не выдается за «долга нет» (#692).
  const [cev, cevPays] = await Promise.all([
    supabase.from('club_event_participants').select('event_id, status, individual_price, club_events(name, starts_on, place, base_price, status)').eq('player_id', p.id).eq('status', 'active'),
    supabase.from('service_payments').select('ref_id, amount').eq('player_id', p.id).eq('kind', 'event').in('op', ['payment', 'refund']),
  ]);
  if (cev.error || cevPays.error) missing.push(tr('мероприятия'));
  else {
    const got = new Map<string, number>();
    ((cevPays.data ?? []) as { ref_id: string; amount: number }[]).forEach(x => got.set(x.ref_id, r2((got.get(x.ref_id) ?? 0) + Number(x.amount))));
    ((cev.data ?? []) as unknown as { event_id: string; status: string; individual_price: number | null; club_events: { name: string; starts_on: string; place: string | null; base_price: number; status: string } | null }[]).forEach(pt => {
      const e = pt.club_events;
      if (!e || pt.status !== 'active' || (e.status !== 'active' && e.status !== 'finished')) return;
      const price = Number(pt.individual_price ?? e.base_price);
      const paid = got.get(pt.event_id) ?? 0;
      if (price <= 0 || paid >= price) return; // освобожден от оплаты (цена 0) или уже оплачено
      out.push({
        key: 'ce' + pt.event_id, kind: 'club_event', section: SECTIONS[9], title: e.name, sub: [fmtDate(e.starts_on), e.place].filter(Boolean).join(' · '), due: price, paid,
        pay: (amount, method, date, req) => supabase.rpc('club_event_pay', { p_event: pt.event_id, p_player: p.id, p_amount: r2(amount), p_method: method, p_paid_on: date, p_request: req ?? newFeeKey() })
          .then(r => ({ error: r.error, duplicate: !r.error && (r.data as { applied?: boolean } | null)?.applied === false })),
      });
    });
  }
  return { dues: out, missing, uncalc: uncalc && !noSub };
}

// время записи платежа по Тбилиси, ЧЧ:ММ
const timeOf = (iso: string) => new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tbilisi' }).format(new Date(iso));
const dayOf = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tbilisi' }).format(new Date(iso)); // YYYY-MM-DD по Тбилиси
// время записи: если внесено в тот же день, что и оплата, только время; иначе «внесено 02.11 08:41», чтобы вчерашняя оплата не выглядела сегодняшней
const whenOf = (iso: string, payDay: string) => dayOf(iso) === payDay ? timeOf(iso) : tr('внесено {x} {x2}', { x: fmtDate(dayOf(iso)), x2: timeOf(iso) });
type TodayRow = { id: string; amount: number; method: string | null; recorded_at?: string | null; what: string; kind?: string; player_id?: string; pay_month?: string | null; cancels?: string | null; cancelled?: boolean; detail?: string; sub?: string; staff?: string; players: { full_name: string } | null };
const monthShort = (iso: string) => `${iso.slice(5, 7)}.${iso.slice(2, 4)}`; // 2026-10-01 → 10.26
const CAMP_KIND: Record<string, string> = { booking: tr('Бронь'), payment: tr('Оплата'), refund: tr('Возврат') };
// «Абонемент 10.26, U7-A, Оплата, Перевод» · «Экипировка: Форма + Куртка, Наличные» · «Индивидуальное, U9-A, Оплата, Перевод»
function payLine(x: TodayRow, group: string | undefined, detail: string | undefined): string {
  const neg = Number(x.amount) < 0;
  const kind = neg ? tr('Исправление') : x.what === 'Сбор' ? CAMP_KIND[x.kind ?? ''] ?? tr('Оплата') : tr('Оплата');
  const method = x.method && x.method !== 'Исправление' ? tr(x.method) : null;
  if (x.what === 'Экипировка') return [detail ? tr('Экипировка: {detail}', { detail }) : tr('Экипировка'), neg ? kind : null, method].filter(Boolean).join(', ');
  const head = x.what === 'Абонемент' ? (detail ? tr('Абонемент {detail}', { detail }) : tr('Абонемент')) : x.what === 'Сбор' && detail ? tr('Сбор: {detail}', { detail }) : (x.what === 'Взнос матча' || x.what === 'Взнос события' || x.what === 'Мероприятие') && detail ? `${tr(x.what)}: ${detail}` : tr(x.what);
  return [head, group, kind, method].filter(Boolean).join(', ');
}

// «Прием оплат»: найти игрока, увидеть все, что к оплате, и принять платеж одним шагом (миграции 0023, 0034–0037).
export default function CashDesk() {
  // Выбранный игрок, поиск, день и способ оплаты возвращаются при смене вкладок. Введенные суммы (черновики) не сохраняются.
  const [q, setQ] = useNavState('cd.q', '');
  const [found, setFound] = useState<Pl[]>([]);
  const [player, setPlayer] = useNavState<Pl | null>('cd.player', null);
  const [day, setDay] = useNavState('cd.day', today());
  const [payMethod, setPayMethod] = useNavState('cd.method', '');
  const [todayRows, setTodayRows] = useState<TodayRow[] | null>(null);
  const [todayFailed, setTodayFailed] = useState<string[]>([]); // источники дневного списка, которые не загрузились (#691)
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [cancelErr, setCancelErr] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const dayLoading = useRef(false); // загрузка дня идет: «Повторить» не запускает вторую (#691)
  const { ask, dialog } = useConfirm();

  useEffect(() => {
    if (q.trim().length < 2) return setFound([]);
    const t = setTimeout(() => {
      // поиск через cash_find_players (0154): только игроки, у которых пользователь может принимать оплаты
      void supabase.rpc('cash_find_players', { q: q.trim() }).then(r => {
        if (r.error) return;
        const rows = (r.data ?? []) as { id: string; full_name: string; group_id: string | null; external_id: string | null; birth_date: string | null; status: string; group_name: string | null }[];
        setFound(rows.map(x => ({ id: x.id, full_name: x.full_name, group_id: x.group_id, external_id: x.external_id, birth_date: x.birth_date, status: x.status, groups: x.group_name ? { name: x.group_name } : null })));
      });
    }, 250);
    return () => clearTimeout(t);
  }, [q]);

  // Платежи за выбранный день: абонемент (payments), сборы (camp_payments) и журнал экипировки и занятий (cash_day_service, 0086).
  // Подпись как в старом приложении: что именно, месяц абонемента, группа, вид оплаты, способ. Только чтение, без миграций.
  useEffect(() => {
    setTodayRows(null);
    setTodayFailed([]);
    // ответ устаревшей загрузки (дату сменили или нажали «Повторить») не применяется
    let alive = true;
    dayLoading.current = true;
    void (async () => {
      const failed: string[] = [];
      const a = await supabase.from('payments').select('id, amount, method, player_id, pay_month, cancels, recorded_at, players(full_name)').eq('paid_on', day).limit(500);
      const c = await supabase.from('camp_payments').select('id, amount, method, kind, player_id, recorded_at, players(full_name), camps(name), camp_participants(guest_name)').eq('paid_on', day).limit(500);
      // отказ источника не подменяется пустым списком: он попадает в failed, экран показывает предупреждение и не показывает итог (#691)
      if (a.error) failed.push(tr('оплаты абонементов'));
      if (c.error) failed.push(tr('оплаты сборов'));
      const rows = ((a.data ?? []) as unknown as { id: string; amount: number; method: string | null; player_id: string; pay_month?: string | null; cancels?: string | null; players: { full_name: string } | null }[]).map(x => ({ ...x, what: 'Абонемент' }));
      // какие платежи уже отменены записью со ссылкой cancels (отмена может быть записана в другой день)
      const cancelledIds = new Set<string>();
      const payIds = rows.filter(x => Number(x.amount) > 0).map(x => x.id);
      if (payIds.length) {
        const cx = await supabase.from('payments').select('cancels').in('cancels', payIds).limit(1000);
        if (cx.error) failed.push(tr('отметки об отменах оплат'));
        for (const y of ((cx.data ?? []) as unknown as { cancels: string | null }[])) if (y.cancels) cancelledIds.add(y.cancels);
      }
      const camp = c.error ? [] : ((c.data ?? []) as unknown as { id: string; amount: number; method: string | null; kind: string; player_id?: string; players: { full_name: string } | null; camps?: { name: string } | null; camp_participants?: { guest_name: string | null } | null }[]).map(x => ({ ...x, players: x.players ?? (x.camp_participants?.guest_name ? { full_name: tr('{guest_name} (гость)', { guest_name: x.camp_participants.guest_name }) } : null), what: 'Сбор', detail: x.camps?.name }));
      const svc = await supabase.rpc('cash_day_service', { p_day: day });
      if (svc.error) failed.push(tr('оплаты экипировки и занятий'));
      const service = svc.error ? [] : ((svc.data ?? []) as unknown as { id: string; amount: number; method: string | null; what: string; player_id: string; full_name: string; recorded_at?: string | null; detail?: string | null }[]).map(x => ({ id: x.id, amount: x.amount, method: x.method, what: x.what, recorded_at: x.recorded_at ?? null, player_id: x.player_id, players: { full_name: x.full_name }, ...(x.detail ? { detail: x.detail } : {}) }));
      // все виды платежей одним списком: новые сверху по времени записи; платежи без времени (импорт) в конце
      const byTime = (x: TodayRow, y: TodayRow) => (y.recorded_at ?? '').localeCompare(x.recorded_at ?? '') || String(x.id ?? '').localeCompare(String(y.id ?? ''));
      const all: TodayRow[] = ([...rows, ...camp, ...service] as TodayRow[]).sort(byTime);
      // группа: по абонементу месяца платежа, иначе текущая группа игрока
      const ids = [...new Set(all.map(x => x.player_id).filter((v): v is string => !!v))];
      const gById = new Map<string, string>();
      const gBySub = new Map<string, string>();
      const kits = new Map<string, string[]>();
      if (ids.length) {
        const pl = await supabase.from('players').select('id, groups(name)').in('id', ids).limit(1000);
        for (const p of ((pl.data ?? []) as unknown as { id: string; groups: { name: string } | null }[])) if (p.groups?.name) gById.set(p.id, p.groups.name);
        const sb = await supabase.from('subscriptions').select('player_id, month, groups(name)').in('player_id', ids).limit(5000);
        for (const x of ((sb.data ?? []) as unknown as { player_id: string; month: string; groups: { name: string } | null }[])) if (x.groups?.name) gBySub.set(`${x.player_id}|${x.month}`, x.groups.name);
        if (all.some(x => x.what === 'Экипировка')) {
          const eq = await supabase.from('equipment_orders').select('player_id, equipment_order_lines(kit)').in('player_id', ids).limit(2000);
          const per = new Map<string, string[][]>();
          for (const o of ((eq.data ?? []) as unknown as { player_id: string; equipment_order_lines: { kit: string }[] | null }[])) per.set(o.player_id, [...(per.get(o.player_id) ?? []), (o.equipment_order_lines ?? []).map(l => l.kit)]);
          // состав показываем только когда заказ у игрока один: иначе не угадать, за какой именно платеж
          for (const [pid, list] of per) if (list.length === 1 && list[0].length) kits.set(pid, list[0]);
        }
      }
      // кто внес оплату (сверка своих оплат): имя сотрудника берем из кассового отчета за этот же день (cash_report, 0078/0276), он уже знает автора записи по всем видам оплат.
      // Это только подпись: сбой отчета не делает список неполным, строки остаются без имени.
      const staffById = new Map<string, string>();
      try {
        const rep = await supabase.rpc('cash_report', { p_from: day, p_to: day, p_location: null, p_staff: null, p_method: null });
        for (const x of (((rep.data as { rows?: { id: string; staff: string | null }[] } | null)?.rows) ?? [])) if (x.staff && x.staff !== 'не указан') staffById.set(String(x.id), x.staff);
      } catch { /* без подписи автора */ }
      if (!alive) return;
      dayLoading.current = false;
      setTodayFailed(failed);
      setTodayRows(all.map(x => {
        const pid = x.player_id;
        const group = pid ? (x.what === 'Абонемент' && x.pay_month ? gBySub.get(`${pid}|${x.pay_month}`) : undefined) ?? gById.get(pid) : undefined;
        const detail = x.what === 'Абонемент' ? (x.pay_month ? monthShort(x.pay_month) : undefined) : x.what === 'Экипировка' && pid && kits.has(pid) ? (kits.get(pid) as string[]).join(' + ') : x.detail;
        const line = payLine(x, group, detail);
        const staff = staffById.get(String(x.id));
        return { ...x, staff, cancelled: x.what === 'Абонемент' && cancelledIds.has(x.id), sub: [x.recorded_at ? whenOf(x.recorded_at, day) : null, line, staff ? tr('внес {name}', { name: staff }) : null].filter(Boolean).join(' · ') };
      }));
    })().catch(e => {
      // непредвиденный сбой (например, обрыв связи): список не показываем как полный
      if (!alive) return;
      dayLoading.current = false;
      console.error('касса за день', errMsg(e));
      setTodayFailed([tr('данные дня')]);
      setTodayRows([]);
    });
    return () => { alive = false; };
  }, [reload, player, day]);

  // Отмена оплаты абонемента — записью с минусом (журнал платежей только добавляется)
  // запись с минусом берет способ отменяемого платежа, чтобы итоги «Наличные» и «Перевод» за день сходились
  const cancelPay = async (x: { id: string; amount: number; player_id?: string; pay_month?: string | null; method?: string | null; players?: { full_name: string } | null }) => {
    if (!x.player_id || cancelling) return;
    const ok = await ask({
      title: tr('Отменить оплату?'),
      lines: [[tr('Игрок'), x.players?.full_name], [tr('Сумма'), gel(Number(x.amount))], [tr('Способ'), tr(x.method ?? 'Исправление')], [tr('Дата'), fmtDate(day)]],
      note: tr('Будет записана запись с минусом на ту же сумму. Саму оплату удалить нельзя.'),
      confirmLabel: tr('Отменить оплату'),
      danger: true,
    });
    if (!ok) return;
    setCancelling(x.id);
    setCancelErr(null);
    try {
      const { error } = await supabase.from('payments').insert({ player_id: x.player_id, amount: -Number(x.amount), paid_on: day, cancels: x.id, ...(x.pay_month ? { for_month: x.pay_month } : {}), method: x.method ?? 'Исправление' });
      if (error) {
        // запись не сохранилась: не показываем отмену, которой нет в базе. Если платеж уже отменен (повтор или параллельный клик), обновляем список
        const already = (error as { code?: string }).code === '23505' || /cancels/.test(error.message);
        setCancelErr(already ? tr('Этот платеж уже отменен.') : tr('Отмена не записана: {x}', { x: errText(error.message) }));
      }
    } catch (e) {
      // сбой связи: запись могла дойти до сервера, а ответ потеряться, поэтому список перечитываем для сверки
      setCancelErr(tr('Отмена не записана: {x} Проверьте список: отмена могла примениться.', { x: errText(errMsg(e)) }));
    } finally {
      setCancelling(null);
      setReload(n => n + 1);
    }
  };
  // Исправление способа оплаты абонемента через payment_set_method (0216): у authenticated нет права UPDATE на payments (0004), запись идет функцией и попадает в audit_log
  const methodError = (m: string) =>
    /payment changed|payment cancelled|not a payment|payment not found/.test(m) ? tr('оплата уже изменена или отменена. Список обновлен.')
      : /forbidden/.test(m) ? tr('нет прав на это действие.')
      : /audit not installed|PGRST202|Could not find the function|does not exist/.test(m) ? tr('правка способа еще не установлена в базе (нужны миграции 0179 и 0216).')
      : errText(m);
  const changeMethod = async (x: { id: string; amount: number; method?: string | null; players?: { full_name: string } | null }) => {
    if (cancelling) return;
    if (x.method !== 'Наличные' && x.method !== 'Перевод') return; // неизвестный способ не подменяем
    const from = x.method;
    const to = from === 'Перевод' ? 'Наличные' : 'Перевод';
    const ok = await ask({
      title: tr('Изменить способ оплаты?'),
      lines: [[tr('Игрок'), x.players?.full_name], [tr('Сумма'), gel(Number(x.amount))], [tr('Был способ'), from], [tr('Станет'), to]],
      note: tr('Сумма и дата не меняются. Правка запишется в журнал.'),
      confirmLabel: tr('Изменить способ'),
    });
    if (!ok) return;
    setCancelling(x.id);
    setCancelErr(null);
    try {
      const { error } = await supabase.rpc('payment_set_method', { pid: x.id, new_method: to, old_method: from });
      if (error) setCancelErr(tr('Способ не изменен: {x}', { x: methodError(error.message) }));
    } catch (e) {
      // сбой связи: запрос мог дойти до сервера, а ответ потеряться, поэтому список перечитываем для сверки
      setCancelErr(tr('Способ не изменен: {x} Проверьте список: правка могла примениться.', { x: errText(errMsg(e)) }));
    } finally {
      setCancelling(null);
      setReload(n => n + 1);
    }
  };
  const total = (todayRows ?? []).reduce((s, x) => s + Number(x.amount), 0);
  // платеж отменен, если на него есть запись cancels (0097). Старые отмены без ссылки ищем по игроку и сумме за этот день (повторная отмена удвоила бы минус)
  const isCancelled = (x: { id: string; amount: number; player_id?: string; what: string; cancelled?: boolean }) => {
    if (x.cancelled) return true;
    const neg = (todayRows ?? []).filter(y => y.what === x.what && y.player_id === x.player_id && !y.cancels && Number(y.amount) === -Number(x.amount)).length;
    const same = (todayRows ?? []).filter(y => y.what === x.what && y.player_id === x.player_id && !y.cancelled && Number(y.amount) === Number(x.amount)).map(y => y.id);
    return neg > 0 && same.indexOf(x.id) < neg;
  };
  return (
    <main className="page">
      <h1>{tr('Прием оплат')}</h1>
      {cancelErr && <p className="error" role="alert">{cancelErr}</p>}
      {player ? (
        <>
          <div className="ks-card">
            <div className="ks-line">
              <span style={{ minWidth: 0 }}><b style={{ overflowWrap: 'anywhere' }}>{player.full_name}</b><br /><span className="muted">{[player.external_id, player.groups?.name ?? tr('без группы'), player.birth_date ? tr('{x} г.', { x: player.birth_date.slice(0, 4) }) : null].filter(Boolean).join(' · ')}</span></span>
              <button type="button" className="ks-btn secondary sm" onClick={() => { setPlayer(null); setReload(n => n + 1); }}>{tr('Сменить')}</button>
            </div>
          </div>
          <p className="ks-label">{tr('Способ оплаты')}</p>
          <div className="two" role="group" aria-label={tr('Способ оплаты')}>
            {PAY_METHODS.map(m => (
              <button type="button" key={m} className={payMethod === m ? 'ks-btn' : 'ks-btn secondary'} aria-pressed={payMethod === m} onClick={() => setPayMethod(m)}>{tr(m)}</button>
            ))}
          </div>
          <PlayerDues embedded jumps player={player} sharedMethod={payMethod} />
        </>
      ) : (
        <>
          <SearchInput label={tr('Игрок (введите ФИ и выберите из списка)')} placeholder={tr('Фамилия или имя (от 2 букв)')} value={q} onChange={setQ} suggestions={found.map(f => f.full_name)} />
          {q.trim().length >= 2 && found.length === 0 ? (
            <EmptyState icon="search" title={tr('Никого не найдено')} text={tr('Проверьте написание.')} />
          ) : (
            found.map(p => <ListRow key={p.id} avatar={p.full_name} title={p.full_name} sub={[p.groups?.name ?? tr('без группы')]} onClick={() => setPlayer(p)} />)
          )}
        </>
      )}
      <h2 className="ks-list-head"><span>{day === today() ? tr('Внесено сегодня') : tr('Внесено {x}', { x: fmtDate(day) })}</span><span>{todayRows && todayFailed.length === 0 ? gel(total) : ''}</span></h2>
      <div className="ks-quickdates" role="group" aria-label={tr('Быстрый выбор даты')}>
        <button type="button" className={day === today() ? 'ks-btn sm' : 'ks-btn sm secondary'} aria-pressed={day === today()} onClick={() => setDay(today())}>{tr('Сегодня')}</button>
        <button type="button" className={day === addDays(today(), -1) ? 'ks-btn sm' : 'ks-btn sm secondary'} aria-pressed={day === addDays(today(), -1)} onClick={() => setDay(addDays(today(), -1))}>{tr('Вчера')}</button>
      </div>
      <label className="field" style={{ marginBottom: 8 }}>{tr('Дата')}<input type="date" aria-label={tr('Дата платежей')} value={day} max={today()} onChange={e => e.target.value && setDay(e.target.value)} /></label>
      {todayRows && todayFailed.length > 0 && (
        <div className="ks-card" role="alert" style={{ marginBottom: 12 }}>
          <b>{tr('Касса за день загружена не полностью')}</b>
          <p className="muted" style={{ margin: '4px 0' }}>{tr('Не удалось загрузить: {list}.', { list: todayFailed.join(', ') })}</p>
          <p className="muted" style={{ margin: '4px 0 8px' }}>{tr('Список ниже неполный, итог за день не показан, пока данные не загрузятся.')}</p>
          <button type="button" className="ks-btn secondary" onClick={() => { if (dayLoading.current) return; dayLoading.current = true; setReload(n => n + 1); }}>{tr('Повторить')}</button>
        </div>
      )}
      {todayRows && todayFailed.length === 0 && todayRows.length > 0 && (
        <div className="ks-tiles" style={{ marginBottom: 12, gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
          <div className="ks-tile"><b>{tr('Наличные')}</b>{gel(todayRows.filter(x => x.method === 'Наличные').reduce((s, x) => s + Number(x.amount), 0))}</div>
          <div className="ks-tile"><b>{tr('Перевод')}</b>{gel(todayRows.filter(x => x.method === 'Перевод').reduce((s, x) => s + Number(x.amount), 0))}</div>
          <div className="ks-tile"><b>{tr('Всего')}</b>{gel(total)}</div>
        </div>
      )}
      {!todayRows ? <Loading /> : todayRows.length === 0 ? (todayFailed.length === 0 ? <p className="muted">{tr('В этот день платежей нет.')}</p> : null) : todayRows.map(x => {
        const name = x.players?.full_name ?? tr('Игрок');
        const can = x.what === 'Абонемент' && Number(x.amount) > 0 && !isCancelled(x);
        const pill = <Pill tone={Number(x.amount) < 0 ? 'danger' : 'success'}>{gel(Number(x.amount))}</Pill>;
        // отмена оплаты абонемента — пункт меню «⋯» строки; окно подтверждения прежнее (cancelPay)
        const end = can ? (
          <>
            {pill}
            <MoreMenu label={tr('Действия: {name}', { name })} items={[...(x.method === 'Наличные' || x.method === 'Перевод' ? [{ label: tr('Изменить способ оплаты'), onSelect: () => void changeMethod(x) }] : []), { label: tr('Отменить оплату'), onSelect: () => void cancelPay(x) }]} />
          </>
        ) : pill;
        return <div key={x.what + x.id}><ListRow title={name} sub={[x.sub ?? [x.what, x.method].filter(Boolean).join(' · ')]} end={end} /></div>;
      })}
      {dialog}
      <p className="ks-muted" style={{ fontSize: 13 }}>{tr('В списке оплаты за день: абонементы, сборы, экипировка и занятия. У оплаты абонемента через «⋯» можно изменить способ или отменить ее; остальные оплаты отменяются в своих разделах.')}</p>
    </main>
  );
}

export function PlayerDues({ player, onBack, embedded = false, sharedMethod, jumps = false }: { player: Pl; onBack?: () => void; embedded?: boolean; sharedMethod?: string; jumps?: boolean }) {
  const nextDue = nextMonthDueFor(useClubSettings().values); // с N-го числа (по умолчанию 22) следующий месяц — долг, не «вперед» (0230)
  const [dues, setDues] = useState<Due[] | null>(null);
  const [uncalc, setUncalc] = useState(false); // данные для расчета абонементного долга не загрузились: сумма не показывается (#701)
  const [missing, setMissing] = useState<string[]>([]); // разделы, чьи данные не загрузились: список долгов неполный (#692)
  const [error, setError] = useState<string | null>(null);
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [msg, setMsg] = useState<string | null>(null);
  // после записи платежа список обновляется на месте: старый список остается на экране, чтобы страница не сжималась и не прыгала к началу
  const [refreshing, setRefreshing] = useState(false);

  // ответ устаревшей загрузки (сменили игрока, нажали «Повторить», записали платеж) не применяется
  useEffect(() => {
    let alive = true;
    void loadDues(player, nextDue).then(d => { if (!alive) return; setDues(d.dues); setMissing(d.missing); setUncalc(d.uncalc); setRefreshing(false); }).catch(e => { if (!alive) return; setError(errMsg(e)); setRefreshing(false); });
    return () => { alive = false; };
  }, [player, reload, nextDue]);

  if (error) return <Failure title={tr('Не удалось загрузить долги игрока')} text={coachError(error)} embedded={embedded} onRetry={() => { setError(null); setDues(null); setReload(n => n + 1); }} />;
  const sum = (dues ?? []).filter(d => !d.advance).reduce((s, d) => s + (d.due - d.paid), 0);
  const Wrap = embedded ? 'div' : 'main';
  return (
    <Wrap className={embedded ? undefined : 'page'}>
      {!embedded && onBack && <BackNav onBack={onBack} />}
      {!embedded && <h1 style={{ overflowWrap: 'anywhere' }}>{player.full_name}</h1>}
      {jumps && dues && (
        <>
          <p className="ks-label">{tr('Перейти к оплате')}</p>
          <div className="two">
            {JUMPS.filter(j => j.section === SECTIONS[0] || dues.some(d => d.section === j.section)).map(j => ( // «Абонемент» всегда, остальные только при наличии раздела
              <button type="button" key={j.label} className="ks-btn secondary" onClick={() => document.querySelector(`[data-sec="${j.section}"]`)?.scrollIntoView?.({ behavior: 'smooth', block: 'start' })}>{tr(j.label)}</button>
            ))}
          </div>
        </>
      )}
      <p className="muted">{embedded ? '' : `${player.groups?.name ?? tr('без группы')}`}{dues ? `${embedded ? '' : ' · '}${tr('к оплате: {sum}', { sum: uncalc ? tr('не рассчитано') : gel(sum) })}${missing.length ? tr(' (неполно)') : ''}` : ''}</p>
      {dues && uncalc && (
        <div className="ks-card" role="alert" style={{ marginBottom: 12 }}>
          <b>{tr('Абонемент: не рассчитано')}</b>
          <p className="muted" style={{ margin: '4px 0 8px' }}>{tr('Не удалось загрузить данные, необходимые для расчета задолженности. Сумма долга временно недоступна.')}</p>
          <button type="button" className="ks-btn secondary" disabled={refreshing} onClick={() => { setRefreshing(true); setReload(n => n + 1); }}>{refreshing ? tr('Загружаю…') : tr('Повторить загрузку')}</button>
        </div>
      )}
      {dues && missing.length > 0 && (
        <div className="ks-card" role="alert" style={{ marginBottom: 12 }}>
          <b>{tr('Список долгов неполный')}</b>
          <p className="muted" style={{ margin: '4px 0' }}>{tr('Не удалось загрузить: {list}.', { list: missing.join(', ') })}</p>
          <p className="muted" style={{ margin: '4px 0 8px' }}>{tr('Отсутствие раздела не значит, что долга нет.')}</p>
          <button type="button" className="ks-btn secondary" disabled={refreshing} onClick={() => { setRefreshing(true); setReload(n => n + 1); }}>{refreshing ? tr('Загружаю…') : tr('Повторить')}</button>
        </div>
      )}
      {msg && <p className="ks-ok">{msg}</p>}
      {dues && missing.length === 0 && !uncalc && dues.length > 0 && !dues.some(d => !d.advance) && <p className="muted">{tr('Долгов нет. Ниже можно принять оплату вперед.')}</p>}
      {!dues ? <Loading /> : dues.length === 0 ? (missing.length > 0 || uncalc ? null : (
        <EmptyState icon="users" title={tr('Долгов нет')} text={tr('По абонементу, экипировке, занятиям, сборам, взносам матчей и событий и мероприятиям все оплачено.')} />
      )) : (
        SECTIONS.filter(s => dues.some(d => d.section === s)).map(s => (
          <section key={s} data-sec={s}>
            <h2 className="ks-sub">{tr(s)}</h2>
            {dues.filter(d => d.section === s).map(d => (
              <DueCard key={d.key} due={d} who={player.full_name} playerId={player.id} sharedMethod={sharedMethod} open={openKey === d.key} onOpen={() => setOpenKey(openKey === d.key ? null : d.key)} locked={refreshing} onPaid={dup => { setOpenKey(null); setMsg(dup ? (d.kind === 'camp' ? campPaymentDuplicateNote() : d.kind === 'match' || d.kind === 'event' || d.kind === 'club_event' ? duplicateFeePayNote() : DUPLICATE_PAYMENT_NOTE) : tr('Платеж записан.')); setRefreshing(true); setReload(n => n + 1); }} onClosed={text => { setOpenKey(null); setMsg(text); setRefreshing(true); setReload(n => n + 1); }} />
            ))}
          </section>
        ))
      )}
    </Wrap>
  );
}

function DueCard({ due, open, onOpen, onPaid, onClosed, sharedMethod, who, playerId, locked = false }: { due: Due; open: boolean; onOpen: () => void; onPaid: (duplicate?: boolean) => void; onClosed?: (text: string) => void; sharedMethod?: string; who: string; playerId: string; locked?: boolean }) {
  const left = r2(due.due - due.paid);
  const intake = usePaymentIntakeBranch(open && due.kind === 'sub' ? playerId : null);
  const [amount, setAmount] = useState(String(left));
  const [ownMethod, setMethod] = useState('');
  const method = sharedMethod !== undefined ? sharedMethod : ownMethod;
  const [date, setDate] = useState(today());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const { ask, dialog } = useConfirm();
  const { askClosure, closureDialog } = useClosure();
  const [discOpen, setDiscOpen] = useState(false);
  const [discAmount, setDiscAmount] = useState('0');
  const fixedAmount = due.kind === 'ind'; // индивидуальное занятие отмечается оплаченным целиком
  const num = Number(amount.replace(',', '.'));
  const [recoverableDiscount, setRecoverableDiscount] = useState(false);
  useEffect(() => {
    setRecoverableDiscount(false);
    if (!open || !due.hasDiscountPayment || !method || !date || date > today() || !Number.isFinite(num) || r2(num) < left || r2(num) > r2(due.paid)) return;
    let active = true;
    void due.hasDiscountPayment({ player_id: playerId, amount: num, paid_on: date, for_month: due.month, method })
      .then(found => { if (active) setRecoverableDiscount(found); });
    return () => { active = false; };
  }, [open, due.hasDiscountPayment, method, date, num, left, due.paid, due.month, playerId]);
  // Ключ запроса (#471, 0188): одно действие кассира = один ключ. Повтор после обрыва связи с теми же данными не создает вторую оплату;
  // другие данные получают новый ключ. После успешной записи ключ сбрасывается.
  const reqRef = useRef<{ sig: string; key: string } | null>(null);
  const reqFor = (sig: string) => {
    if (!reqRef.current || reqRef.current.sig !== sig) reqRef.current = { sig, key: newFeeKey() };
    return reqRef.current.key;
  };
  // Скидка на доп. посещение: новая сумма к оплате, 0 закрывает посещение без оплаты; причина обязательна, автор и прежняя сумма пишутся в журнал (0221)
  const applyDiscount = async () => {
    if (!due.closeFree) return;
    const d = Number(discAmount.replace(',', '.'));
    if (discAmount.trim() === '' || !Number.isFinite(d) || d < 0 || d >= left) return setErr(tr('Введите сумму к оплате от 0 и меньше текущей.'));
    const free = d === 0;
    const a = await askClosure({
      title: free ? tr('Закрыть без оплаты') : tr('Скидка на посещение'),
      lines: [[tr('Игрок'), who], [tr('За что'), due.title], [tr('Было'), gel(left)], [tr('Станет'), free ? tr('без оплаты') : gel(d)]],
      reasonOnly: true,
      confirmLabel: free ? tr('Закрыть без оплаты') : tr('Применить скидку'),
    });
    if (!a) return;
    setBusy(true);
    setErr(null);
    const r = await due.closeFree(d, a.reason);
    setBusy(false);
    if (r.error) return setErr(errText(r.error.message));
    onClosed?.(free ? tr('Посещение закрыто без оплаты.') : tr('Скидка применена.'));
  };
  const save = async () => {
    if (!method) return setErr(sharedMethod !== undefined ? tr('Выберите способ оплаты вверху экрана: «Наличные» или «Перевод».') : tr('Выберите способ оплаты.'));
    if (!fixedAmount && (!Number.isFinite(num) || num <= 0 || num > 100000)) return setErr(tr('Введите сумму больше нуля.'));
    if (date > today()) return setErr(tr('Дата платежа не может быть в будущем.'));
    const selected = due.kind === 'sub' ? await intake.resolve() : null;
    if (due.kind === 'sub' && !selected) return setErr(intake.problem);
    const sum = fixedAmount ? left : num;
    const ok = await ask({
      title: fixedAmount ? tr('Отметить занятие оплаченным?') : tr('Записать платеж?'),
      lines: [[tr('Игрок'), who], [tr('За что'), due.title], [tr('Сумма'), gel(sum)], [tr('Способ'), method], [tr('Дата'), fmtDate(date)], ...(selected ? [selected.detail] : [])],
      note: tr('Запись нельзя изменить или удалить, ошибку исправляют записью с минусом.'),
      confirmLabel: tr('Записать'),
    });
    if (!ok) return;
    setBusy(true);
    setErr(null);
    const r = await due.pay(fixedAmount ? left : num, method, date, reqFor(`${fixedAmount ? left : num}|${method}|${date}`), undefined, selected?.branch);
    setBusy(false);
    if (r.error) return setErr(due.kind === 'sub' ? paymentError(r.error) : due.kind === 'camp' ? campPaymentError(r.error.message, errText) : due.kind === 'club_event' ? tr(clubEventErr(r.error.message)) : errText(r.error.message));
    reqRef.current = null;
    if (r.warning && onClosed) return onClosed(r.warning);
    onPaid(r.duplicate);
  };
  // «Оплатить со скидкой»: то же, что внести меньшую сумму и затем применить скидку месяца, одним действием
  const payWithDiscount = async () => {
    if (!method) return setErr(sharedMethod !== undefined ? tr('Выберите способ оплаты вверху экрана: «Наличные» или «Перевод».') : tr('Выберите способ оплаты.'));
    const recovering = r2(num) >= left;
    if (!due.discount || !Number.isFinite(num) || r2(num) <= 0 || (recovering && !due.recoverDiscountPayment)) return setErr(tr('Введите сумму больше нуля и меньше остатка.'));
    if (date > today()) return setErr(tr('Дата платежа не может быть в будущем.'));
    const selected = recovering ? null : await intake.resolve();
    if (!recovering && !selected) return setErr(intake.problem);
    const ok = await ask({
      title: recovering ? tr('Завершить скидку без нового платежа?') : tr('Оплатить со скидкой?'),
      lines: [[tr('Игрок'), who], [tr('За что'), due.title], [recovering ? tr('Предыдущий платеж') : tr('Внесем'), gel(num)], [tr('Скидка'), tr('месяц закрывается, остаток не считается долгом')], [tr('Способ'), method], [tr('Дата'), fmtDate(date)], ...(selected ? [selected.detail] : [])],
      note: tr('Запись нельзя изменить или удалить, ошибку исправляют записью с минусом.'),
      confirmLabel: recovering ? tr('Завершить скидку') : tr('Оплатить'),
    });
    if (!ok) return;
    setBusy(true);
    setErr(null);
    const p = recovering ? await due.recoverDiscountPayment!(num, method, date)
      : await due.pay(num, method, date, undefined, true, selected?.branch);
    if (p.error) { setBusy(false); return setErr(due.kind === 'sub' ? paymentError(p.error) : errText(p.error.message)); }
    const d = await due.discount!();
    setBusy(false);
    // платеж уже записан: повторно его не отправляем, только сообщаем об ошибке скидки
    if (d.error) return setErr(tr('{x}, но скидку не применили ({x2}). Примените скидку в «Оплатах за месяц», платеж повторять не нужно.', { x: p.duplicate ? tr('Платеж уже был записан ранее, второй не создан') : tr('Платеж записан'), x2: errMsg(d.error) }));
    reqRef.current = null;
    if (p.settle?.() === false && onClosed) return onClosed(settledStorageWarning);
    onPaid(p.duplicate);
  };
  return (
    <div className="ks-card ks-due">
      <div className="ks-line"><b style={{ overflowWrap: 'anywhere' }}>{due.title}</b><span role="img" aria-label={tr('Осталось оплатить {x}', { x: gel(left) })}><Pill tone={due.advance ? 'neutral' : 'danger'} dot>{gel(left)}</Pill></span></div>
      <div className="ks-muted" style={{ fontSize: 13 }}>{due.paid > 0 ? tr('Внесено {paid} из {due}', { paid: gel(due.paid), due: gel(due.due) }) : tr('К оплате {due}', { due: gel(due.due) })}{due.sub ? ` · ${due.sub}` : ''}</div>
      <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={locked} onClick={onOpen}>{open ? tr('Свернуть') : tr('Принять оплату')}</button>
      {open && (
        <div style={{ marginTop: 8 }}>
          {!fixedAmount && <label className="field">{tr('Сумма, ₾ (меньше остатка — частичный платеж, останется долг)')}<input inputMode="decimal" value={amount} onChange={e => setAmount(e.target.value)} /></label>}
          {(() => {
            const dateField = due.kind === 'sub' || due.kind === 'eq' || due.kind === 'camp' || due.kind === 'ind' || due.kind === 'extra' || due.kind === 'visit' || due.kind === 'own_visit' || due.kind === 'match' || due.kind === 'event' || due.kind === 'club_event' ? <label className="field">{tr('Дата')}<input type="date" value={date} max={today()} onChange={e => setDate(e.target.value)} /></label> : null;
            const methodField = sharedMethod !== undefined ? null : <label className="field">{tr('Способ')}<select value={method} onChange={e => setMethod(e.target.value)}><option value="">{tr('Выберите способ')}</option>{METHODS.map(m => <option key={m} value={m}>{tr(m)}</option>)}</select></label>;
            return dateField && methodField ? <div className="two pay-fields">{dateField}{methodField}</div> : dateField ?? methodField;
          })()}
          {intake.field}
          {err && <p className="error">{err}</p>}
          <button type="button" className="ks-btn" disabled={busy} onClick={() => void save()}>{fixedAmount ? tr('Отметить оплаченным ({x})', { x: gel(left) }) : tr('Записать платеж')}</button>
          {!fixedAmount && due.discount && Number.isFinite(num) && r2(num) > 0 && (r2(num) < left || recoverableDiscount) && <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={busy} onClick={() => void payWithDiscount()}>{r2(num) < left ? tr('Оплатить со скидкой') : tr('Завершить скидку')}</button>}
          {due.closeFree && (
            <>
              <button type="button" className="ks-btn secondary" style={{ marginTop: 8 }} disabled={busy} aria-expanded={discOpen} onClick={() => { setDiscOpen(v => !v); setErr(null); }}>{tr('Скидка или закрыть без оплаты')}</button>
              {discOpen && (
                <div style={{ marginTop: 8 }}>
                  <label className="field">{tr('Сумма к оплате после скидки, ₾ (0 — закрыть без оплаты)')}<input inputMode="decimal" value={discAmount} onChange={e => setDiscAmount(e.target.value.replace(/[^\d.,]/g, '').slice(0, 7))} /></label>
                  <button type="button" className="ks-btn" disabled={busy} onClick={() => void applyDiscount()}>{tr('Применить')}</button>
                </div>
              )}
            </>
          )}
        </div>
      )}
      {dialog}
      {closureDialog}
    </div>
  );
}
