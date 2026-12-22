// Обязательства игрока для «Прием оплат» (#1012): типы, разделы и загрузка долгов по всем видам.
// Вынесено из CashDesk.tsx без изменения поведения.
import { fmtDate, groupHasSubscription, today } from './coach';
import { supabase } from './supabase';
import { cashRequest, requireCashAuthorization, type CashAuthorization } from './cashMutationScope';
import { addPayment, hasDiscountPayment, recoverDiscountPayment } from './paymentAdd';
import { newFeeKey, payFee } from './feePay';
import { afterLeftMonthTest, pausedMonthTest, type StatusLogPoint } from './playerStatus';
import { DEBT_START } from './debtSeason';
import { loadPayMode, perVisitMonth, type PayMode } from './payMode';
import { campPay } from './campPay';
import { monthIso, monthName, nextMonth, tariffFor } from '../screens/MonthPayments';
import { tr } from '../i18n';

export interface Pl { id: string; full_name: string; group_id: string | null; groups: { name: string; has_subscription?: boolean | null } | null; external_id?: string | null; birth_date?: string | null; status?: string }
export interface Due { key: string; kind: 'sub' | 'eq' | 'ind' | 'extra' | 'visit' | 'own_visit' | 'camp' | 'match' | 'event' | 'club_event'; section: string; title: string; sub?: string; due: number; paid: number; month?: string; advance?: boolean; pay: (auth: CashAuthorization, amount: number, method: string, date: string, req?: string, applyDiscount?: boolean, branch?: string | null) => PromiseLike<{ error: { message: string } | null; duplicate?: boolean; settle?: () => boolean; warning?: string }>; hasDiscountPayment?: (auth: CashAuthorization, p: Parameters<typeof hasDiscountPayment>[0]) => ReturnType<typeof hasDiscountPayment>; recoverDiscountPayment?: (auth: CashAuthorization, amount: number, method: string, date: string) => ReturnType<typeof recoverDiscountPayment>; discount?: (auth: CashAuthorization) => PromiseLike<{ error: { message: string } | null }>; closeFree?: (auth: CashAuthorization, due: number, why: string) => PromiseLike<{ error: { message: string } | null }> }

export const r2 = (n: number) => Math.round(n * 100) / 100;
export const SECTIONS = ['Абонемент', 'Экипировка', 'Индивидуальные и вратари', 'Дополнительные тренировки', 'Сборы', 'Взносы матчей', 'Взносы событий', 'Доп. посещения', 'Оплата за визит', 'Мероприятия'];
export const EVENT_KIND: Record<string, string> = { championship: tr('Чемпионат'), festival: tr('Фестиваль'), cup: tr('Кубок') };
export const dayOf = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tbilisi' }).format(new Date(iso)); // YYYY-MM-DD по Тбилиси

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

/** Все, что игрок должен: абонемент по месяцам, заказы экипировки, занятия, сборы, взносы матчей и событий. Платеж по строке идет в нужный раздел. */
export async function loadDues(p: Pl, nextDue = false): Promise<{ dues: Due[]; missing: string[]; uncalc: boolean }> {
  const out: Due[] = [];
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

  // есть ли у группы абонемент: признак has_subscription (#1008, 0349), пока он пустой — правило по названию.
  // Поиск «Приема оплат» (cash_find_players) отдает только название группы, поэтому признак читаем по group_id.
  // Сбой чтения признака не равен «правило по названию»: абонемент тогда не рассчитывается и помечается так (#701).
  let flagFailed = false;
  let group = p.groups;
  if (p.group_id && group?.has_subscription === undefined) {
    const gr = await supabase.from('groups').select('has_subscription').eq('id', p.group_id).maybeSingle();
    if (gr.error) flagFailed = true;
    else group = { name: group?.name ?? '', has_subscription: (gr.data as { has_subscription?: boolean | null } | null)?.has_subscription ?? null };
  }
  const noSub = flagFailed ? false : !groupHasSubscription(group);

  // месяцы, прожитые целиком на паузе, долгом не считаются (плату за паузу не берем), даже если игрок уже вернулся
  const lg = await supabase.from('player_status_log').select('status, on_date, created_at').eq('player_id', p.id).limit(200);
  // сбой чтения журнала или даты ухода не равен «пауз и ухода нет»: абонементный долг тогда не рассчитывается (#701)
  let uncalc = !!lg.error || flagFailed;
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
    const cur = monthIso(new Date());
    const months = subscriptionDueMonths({
      prices: (prices.data ?? []) as PriceRow[], pays: (pays.data ?? []) as PayRow[], subs: (subs.data ?? []) as SubRow[],
      groupId: p.group_id, status: p.status, payMode, isPausedMonth, afterLeft, cur,
    });
    for (const { month: m, sub: s, tariff, paid: got } of months) {
      out.push({
        key: 'sub' + m, kind: 'sub', section: SECTIONS[0], title: m > cur && !nextDue ? tr('{x} (вперед)', { x: monthName(m) }) : monthName(m), sub: s?.discount ? tr('скидка по договоренности: оплатите любую сумму') : m > cur && !nextDue ? tr('оплата вперед: дата — день, когда внесли деньги') : undefined, due: tariff, paid: got, month: m, advance: m > cur && !nextDue, // с N-го числа (0230) следующий месяц — обычный долг
        pay: (auth, amount, method, date, _req, discount, branch) => addPayment({ player_id: p.id, amount: r2(amount), paid_on: date, for_month: m, method }, { keep: Boolean(discount), discount, branch, auth: requireCashAuthorization(auth) }),
        hasDiscountPayment: (auth, input) => hasDiscountPayment(input, requireCashAuthorization(auth)),
        recoverDiscountPayment: (auth, amount, method, date) => recoverDiscountPayment({ player_id: p.id, amount: r2(amount), paid_on: date, for_month: m, method }, requireCashAuthorization(auth)),
        discount: auth => cashRequest(auth, () => supabase.from('subscriptions').upsert({ player_id: p.id, month: m, discount: true, closed_kind: 'discount', closed_reason: tr('скидка при приеме оплаты в кассе') }, { onConflict: 'player_id,month' })),
      });
    }
  }
  ((orders.data ?? []) as unknown as { id: string; ordered_on: string | null; total: number; paid: number; equipment_order_lines: { kit: string }[] }[]).forEach(o => {
    if (Number(o.paid) >= Number(o.total)) return;
    out.push({ key: 'eq' + o.id, kind: 'eq', section: SECTIONS[1], title: [...new Set(o.equipment_order_lines.map(l => l.kit))].join(' + ') || tr('Заказ'), sub: o.ordered_on ? fmtDate(o.ordered_on) : undefined, due: Number(o.total), paid: Number(o.paid), pay: (auth, amount, method, date, req, _discount, _branch) => cashRequest(auth, () => supabase.rpc('eq_add_payment', { o: o.id, amt: r2(amount), d: date, mth: method, req: req ?? null })) });
  });
  const nowLocal = `${today()}T${new Date().toTimeString().slice(0, 5)}`;
  ((ind.data ?? []) as unknown as { session_id: string; amount: number; individual_sessions: { starts_at: string; goalkeepers: boolean } | null }[]).forEach(b => {
    if (!b.individual_sessions || b.individual_sessions.starts_at > nowLocal) return;
    out.push({ key: 'ind' + b.session_id, kind: 'ind', section: SECTIONS[2], title: tr('{x} {x2}', { x: b.individual_sessions.goalkeepers ? tr('Вратари') : tr('Индивидуальное'), x2: fmtDate(b.individual_sessions.starts_at.slice(0, 10)) }), due: Number(b.amount), paid: 0, pay: (auth, _amount, method, date, _req, _discount, _branch) => cashRequest(auth, () => supabase.rpc('ind_set_paid', { s: b.session_id, p: p.id, is_paid: true, mth: method, d: date })) });
  });
  ((extra.data ?? []) as unknown as { session_id: string; extra_sessions: { starts_on: string; amount: number } | null }[]).forEach(b => {
    if (!b.extra_sessions || b.extra_sessions.starts_on > today() || Number(b.extra_sessions.amount) <= 0) return;
    out.push({ key: 'ex' + b.session_id, kind: 'extra', section: SECTIONS[3], title: tr('Доп. тренировка {x}', { x: fmtDate(b.extra_sessions.starts_on) }), due: Number(b.extra_sessions.amount), paid: 0, pay: (auth, amount, method, date, _req, _discount, _branch) => cashRequest(auth, () => supabase.rpc('extra_set_paid', { s: b.session_id, p: p.id, is_paid: true, mth: method, amt: r2(amount), d: date })) });
  });
  ((camps.data ?? []) as unknown as { id: string; amount: number; camps: { name: string } | null; camp_payments: { amount: number }[] }[]).forEach(c => {
    const got = c.camp_payments.reduce((s, x) => s + Number(x.amount), 0);
    if (got >= Number(c.amount)) return;
    out.push({ key: 'camp' + c.id, kind: 'camp', section: SECTIONS[4], title: c.camps?.name ?? tr('Сбор'), due: Number(c.amount), paid: got, pay: (auth, amount, method, date, _req, _discount, _branch) => campPay({ pid: c.id, amt: r2(amount), k: 'payment', d: date, mth: method, cmt: null }, requireCashAuthorization(auth)) });
  });
  // взносы матчей и событий (match_fees, tournament_fees): остаток = взнос минус платежи; флаг paid без платежей — оплата из импорта (как в match_pay и event_pay).
  // Сбой чтения не ломает остальные разделы, но и не выдается за «долга нет»: раздел попадает в missing, экран показывает предупреждение (#692).
  const [mFees, mPays, tFees, tPays] = await Promise.all([
    supabase.from('match_fees').select('match_id, amount, paid, matches(played_on, team, opponent, kind)').eq('player_id', p.id),
    supabase.from('match_payments').select('match_id, amount').eq('player_id', p.id),
    supabase.from('tournament_fees').select('tournament_id, amount, paid, tournaments(name, kind, team, status)').eq('player_id', p.id),
    supabase.from('tournament_payments').select('tournament_id, amount').eq('player_id', p.id),
  ]);
  const missing: string[] = [];
  if (mFees.error || mPays.error) missing.push(tr('взносы матчей'));
  else {
    const pays = sumBy(mPays.data, 'match_id');
    ((mFees.data ?? []) as unknown as { match_id: string; amount: number; paid: boolean; matches: { played_on: string; team: string; opponent: string | null; kind: string | null } | null }[]).forEach(f => {
      const fee = Number(f.amount);
      const got = paidOf(pays, f.match_id, fee, f.paid);
      if (fee <= 0 || got >= fee) return;
      const m = f.matches;
      out.push({ key: 'mf' + f.match_id, kind: 'match', section: SECTIONS[5], title: m ? `${fmtDate(m.played_on)} · ${m.team}${m.opponent ? ` — ${m.opponent}` : ''}` : tr('Матч'), sub: m?.kind === 'friendly' ? tr('товарищеская игра') : undefined, due: fee, paid: got, pay: (auth, amount, method, date, req, _discount, _branch) => payFee({ kind: 'match', target: f.match_id, ids: [p.id], amt: r2(amount), d: date, mth: method, cmt: null }, req ?? newFeeKey(), (name, args) => cashRequest(auth, () => supabase.rpc(name, args))) });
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
      out.push({ key: 'tf' + f.tournament_id, kind: 'event', section: SECTIONS[6], title: t ? (t.name?.trim() || `${EVENT_KIND[t.kind] ?? tr('Событие')} ${t.team}`) : tr('Событие'), sub: t?.name && t.kind ? `${EVENT_KIND[t.kind] ?? ''} ${t.team}`.trim() : undefined, due: fee, paid: got, pay: (auth, amount, method, date, req, _discount, _branch) => payFee({ kind: 'event', target: f.tournament_id, ids: [p.id], amt: r2(amount), d: date, mth: method, cmt: null }, req ?? newFeeKey(), (name, args) => cashRequest(auth, () => supabase.rpc(name, args))) });
    });
  }
  // доп. посещения тренировок других групп (0178): остаток = сумма посещения; сбой чтения не ломает остальные разделы
  const vis = await supabase.from('session_guests').select('session_id, amount, sessions(starts_at, groups(name))').eq('player_id', p.id).eq('paid', false);
  if (!vis.error) {
    ((vis.data ?? []) as unknown as { session_id: string; amount: number; sessions: { starts_at: string; groups: { name: string } | null } | null }[]).forEach(g => {
      if (Number(g.amount) <= 0) return;
      const day = g.sessions ? dayOf(g.sessions.starts_at) : null;
      out.push({ key: 'vis' + g.session_id, kind: 'visit', section: SECTIONS[7], title: `${tr('Доп. посещение')}${day ? ` ${fmtDate(day)}` : ''}${g.sessions?.groups ? ` · ${g.sessions.groups.name}` : ''}`, due: Number(g.amount), paid: 0, pay: (auth, amount, method, date, _req, _discount, _branch) => cashRequest(auth, () => supabase.rpc('session_guest_set_paid', { s: g.session_id, p: p.id, is_paid: true, mth: method, amt: r2(amount), d: date })), closeFree: (auth, newDue, why) => cashRequest(auth, () => supabase.rpc('session_guest_discount', { s: g.session_id, p: p.id, due: r2(newDue), why })) });
    });
  }
  // оплата за визит (0200): визиты игрока без абонемента, долг копится до оплаты; сбой чтения не ломает остальные разделы
  const own = await supabase.from('own_visits').select('session_id, amount, sessions(starts_at, groups(name))').eq('player_id', p.id).eq('paid', false);
  if (!own.error) {
    ((own.data ?? []) as unknown as { session_id: string; amount: number; sessions: { starts_at: string; groups: { name: string } | null } | null }[]).forEach(g => {
      if (Number(g.amount) <= 0) return;
      const day = g.sessions ? dayOf(g.sessions.starts_at) : null;
      out.push({ key: 'ov' + g.session_id, kind: 'own_visit', section: SECTIONS[8], title: `${tr('Оплата за визит')}${day ? ` ${fmtDate(day)}` : ''}${g.sessions?.groups ? ` · ${g.sessions.groups.name}` : ''}`, due: Number(g.amount), paid: 0, pay: (auth, amount, method, date, _req, _discount, _branch) => cashRequest(auth, () => supabase.rpc('own_visit_set_paid', { s: g.session_id, p: p.id, is_paid: true, mth: method, amt: r2(amount), d: date })) });
    });
  }
  // мероприятия клуба (0204, 0210): цена участника (индивидуальная или базовая) минус его платежи; платеж идет через club_event_pay, как в карточке мероприятия.
  // Только активная запись в активном или завершенном мероприятии (те же условия, что у club_event_pay и club_dues). Сбой чтения не выдается за «долга нет» (#692).
  const [cev, cevPays] = await Promise.all([
    supabase.from('club_event_participants').select('event_id, status, individual_price, club_events(name, starts_on, place, base_price, status)').eq('player_id', p.id).eq('status', 'active'),
    supabase.from('service_payments').select('ref_id, amount').eq('player_id', p.id).eq('kind', 'event').eq('op', 'payment'),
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
        pay: (auth, amount, method, date, req, _discount, _branch) => cashRequest(auth, () => supabase.rpc('club_event_pay', { p_event: pt.event_id, p_player: p.id, p_amount: r2(amount), p_method: method, p_paid_on: date, p_request: req ?? newFeeKey() }))
          .then(r => ({ error: r.error, duplicate: !r.error && (r.data as { applied?: boolean } | null)?.applied === false })),
      });
    });
  }
  return { dues: out, missing, uncalc: uncalc && !noSub };
}
