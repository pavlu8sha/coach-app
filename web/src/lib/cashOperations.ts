// Cash operations: authorization and request contracts are unchanged by extraction (#1012).
import { tr } from '../i18n';
import { supabase } from './supabase';
import { cashRequest, requireCashAuthorization, assertCashCurrent, type CashAuthorization } from './cashMutationScope';
import { addPayment, hasDiscountPayment, recoverDiscountPayment } from './paymentAdd';
import { newFeeKey, payFee } from './feePay';
import { campPay } from './campPay';
import type { PaymentSource } from './cashDay';
import type { PaymentMethod } from './paymentMethods';

export const r2 = (n: number) => Math.round(n * 100) / 100;

export interface CashOperations { pay: (auth: CashAuthorization, amount: number, method: string, date: string, req?: string, applyDiscount?: boolean, branch?: string | null) => PromiseLike<{ error: { message: string } | null; duplicate?: boolean; settle?: () => boolean; warning?: string; note?: string }>; hasDiscountPayment?: (auth: CashAuthorization, p: Parameters<typeof hasDiscountPayment>[0]) => ReturnType<typeof hasDiscountPayment>; recoverDiscountPayment?: (auth: CashAuthorization, amount: number, method: string, date: string) => ReturnType<typeof recoverDiscountPayment>; discount?: (auth: CashAuthorization) => PromiseLike<{ error: { message: string } | null }>; closeFree?: (auth: CashAuthorization, due: number, why: string) => PromiseLike<{ error: { message: string } | null }> }

export const operations = {
  subscription(player: string, month: string): CashOperations {
    return {
        pay: (auth, amount, method, date, _req, discount, branch) => addPayment({ player_id: player, amount: r2(amount), paid_on: date, for_month: month, method }, { keep: Boolean(discount), discount, branch, auth: requireCashAuthorization(auth) }),
        hasDiscountPayment: (auth, input) => hasDiscountPayment(input, requireCashAuthorization(auth)),
        recoverDiscountPayment: (auth, amount, method, date) => recoverDiscountPayment({ player_id: player, amount: r2(amount), paid_on: date, for_month: month, method }, requireCashAuthorization(auth)),
        discount: auth => cashRequest(auth, () => supabase.from('subscriptions').upsert({ player_id: player, month, discount: true, closed_kind: 'discount', closed_reason: tr('скидка при приеме оплаты в кассе') }, { onConflict: 'player_id,month' })),
    };
  },
  equipment(target: string): CashOperations {
    return { pay: (auth, amount, method, date, req, _discount, _branch) => cashRequest(auth, () => supabase.rpc('eq_add_payment', { o: target, amt: r2(amount), d: date, mth: method, req: req ?? null })) };
  },
  individual(target: string, player: string): CashOperations {
    return { pay: (auth, _amount, method, date, _req, _discount, _branch) => cashRequest(auth, () => supabase.rpc('ind_set_paid', { s: target, p: player, is_paid: true, mth: method, d: date })) };
  },
  extra(target: string, player: string): CashOperations {
    return { pay: (auth, amount, method, date, _req, _discount, _branch) => cashRequest(auth, () => supabase.rpc('extra_set_paid', { s: target, p: player, is_paid: true, mth: method, amt: r2(amount), d: date })) };
  },
  camp(target: string): CashOperations {
    return { pay: (auth, amount, method, date, _req, _discount, _branch) => campPay({ pid: target, amt: r2(amount), k: 'payment', d: date, mth: method, cmt: null }, requireCashAuthorization(auth)) };
  },
  match(target: string, player: string): CashOperations {
    return { pay: (auth, amount, method, date, req, _discount, _branch) => payFee({ kind: 'match', target: target, ids: [player], amt: r2(amount), d: date, mth: method, cmt: null }, req ?? newFeeKey(), (name, args) => cashRequest(auth, () => supabase.rpc(name, args))) };
  },
  event(target: string, player: string): CashOperations {
    return { pay: (auth, amount, method, date, req, _discount, _branch) => payFee({ kind: 'event', target: target, ids: [player], amt: r2(amount), d: date, mth: method, cmt: null }, req ?? newFeeKey(), (name, args) => cashRequest(auth, () => supabase.rpc(name, args))) };
  },
  guest(target: string, player: string): CashOperations {
    return { pay: (auth, amount, method, date, _req, _discount, _branch) => cashRequest(auth, () => supabase.rpc('session_guest_set_paid', { s: target, p: player, is_paid: true, mth: method, amt: r2(amount), d: date })), closeFree: (auth, newDue, why) => cashRequest(auth, () => supabase.rpc('session_guest_discount', { s: target, p: player, due: r2(newDue), why })) };
  },
  ownVisit(target: string, player: string): CashOperations {
    return { pay: (auth, amount, method, date, _req, _discount, _branch) => cashRequest(auth, () => supabase.rpc('own_visit_set_paid', { s: target, p: player, is_paid: true, mth: method, amt: r2(amount), d: date })) };
  },
  clubEvent(target: string, player: string): CashOperations {
    return {
        pay: (auth, amount, method, date, req, _discount, _branch) => cashRequest(auth, () => supabase.rpc('club_event_pay', { p_event: target, p_player: player, p_amount: r2(amount), p_method: method, p_paid_on: date, p_request: req ?? newFeeKey() }))
          .then(r => ({ error: r.error, duplicate: !r.error && (r.data as { applied?: boolean } | null)?.applied === false })),
    };
  },
};

export function reversePayment(auth: CashAuthorization, x: { id: string; player_id: string; amount: number; pay_month?: string | null; method?: string | null }, day: string) {
  return cashRequest(auth, () => supabase.from('payments').insert({ player_id: x.player_id, amount: -Number(x.amount), paid_on: day, cancels: x.id, ...(x.pay_month ? { for_month: x.pay_month } : {}), method: x.method ?? 'Исправление' }));
}

// Абонемент — прежней функцией (0216, 0410), остальные виды — payment_method_change (0442)
export function changePaymentMethod(auth: CashAuthorization, id: string, from: PaymentMethod, to: PaymentMethod, source: PaymentSource = 'payments') {
  return cashRequest(auth, () => source === 'payments'
    ? supabase.rpc('payment_set_method', { pid: id, new_method: to, old_method: from })
    : supabase.rpc('payment_method_change', { p_source: source, p_id: id, p_new: to, p_old: from }));
}

// A confirmed payment is not sent again even when the second response is lost.
// Never settle the recovery ticket here; the current UI generation owns settlement.
export async function finishDiscount(auth: CashAuthorization, discount: NonNullable<CashOperations['discount']>) {
  requireCashAuthorization(auth);
  try {
    const result = await discount(auth);
    assertCashCurrent(auth);
    return result.error ? { status: 'failed', error: result.error } as const : { status: 'confirmed' } as const;
  } catch {
    assertCashCurrent(auth);
    return { status: 'unknown' } as const;
  }
}
