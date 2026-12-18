// Запись операций кассы. Распределение платежей и журнал изменений остаются на сервере.
import { tr } from '../i18n';
import { supabase } from './supabase';
import { addPayment, hasDiscountPayment, recoverDiscountPayment } from './paymentAdd';
import { newFeeKey, payFee } from './feePay';
import { campPay } from './campPay';

export const r2 = (n: number) => Math.round(n * 100) / 100;

export interface CashOperations {
  pay: (amount: number, method: string, date: string, req?: string, applyDiscount?: boolean, branch?: string | null) => PromiseLike<{ error: { message: string } | null; duplicate?: boolean; settle?: () => boolean; warning?: string }>;
  hasDiscountPayment?: typeof hasDiscountPayment;
  recoverDiscountPayment?: (amount: number, method: string, date: string) => ReturnType<typeof recoverDiscountPayment>;
  discount?: () => PromiseLike<{ error: { message: string } | null }>;
  closeFree?: (due: number, why: string) => PromiseLike<{ error: { message: string } | null }>
}

export const operations = {
  subscription(player: string, month: string): CashOperations {
    return {
      pay: (amount, method, date, _req, discount, branch) => addPayment({ player_id: player, amount: r2(amount), paid_on: date, for_month: month, method }, { keep: Boolean(discount), discount, branch }),
      hasDiscountPayment,
      recoverDiscountPayment: (amount, method, date) => recoverDiscountPayment({ player_id: player, amount: r2(amount), paid_on: date, for_month: month, method }),
      discount: () => supabase.from('subscriptions').upsert({ player_id: player, month, discount: true, closed_kind: 'discount', closed_reason: tr('скидка при приеме оплаты в кассе') }, { onConflict: 'player_id,month' }),
    };
  },
  equipment(target: string): CashOperations {
    return {
      pay: (amount, method, date, req) => supabase.rpc('eq_add_payment', { o: target, amt: r2(amount), d: date, mth: method, req: req ?? null }),
    };
  },
  individual(target: string, player: string): CashOperations {
    return {
      pay: (_amount, method, date) => supabase.rpc('ind_set_paid', { s: target, p: player, is_paid: true, mth: method, d: date }),
    };
  },
  extra(target: string, player: string): CashOperations {
    return {
      pay: (amount, method, date) => supabase.rpc('extra_set_paid', { s: target, p: player, is_paid: true, mth: method, amt: r2(amount), d: date }),
    };
  },
  camp(target: string): CashOperations {
    return {
      pay: (amount, method, date) => campPay({ pid: target, amt: r2(amount), k: 'payment', d: date, mth: method, cmt: null }),
    };
  },
  match(target: string, player: string): CashOperations {
    return {
      pay: (amount, method, date, req) => payFee({ kind: 'match', target, ids: [player], amt: r2(amount), d: date, mth: method, cmt: null }, req ?? newFeeKey()),
    };
  },
  event(target: string, player: string): CashOperations {
    return {
      pay: (amount, method, date, req) => payFee({ kind: 'event', target, ids: [player], amt: r2(amount), d: date, mth: method, cmt: null }, req ?? newFeeKey()),
    };
  },
  guest(target: string, player: string): CashOperations {
    return {
      pay: (amount, method, date) => supabase.rpc('session_guest_set_paid', { s: target, p: player, is_paid: true, mth: method, amt: r2(amount), d: date }),
      closeFree: (newDue, why) => supabase.rpc('session_guest_discount', { s: target, p: player, due: r2(newDue), why }),
    };
  },
  ownVisit(target: string, player: string): CashOperations {
    return {
      pay: (amount, method, date) => supabase.rpc('own_visit_set_paid', { s: target, p: player, is_paid: true, mth: method, amt: r2(amount), d: date }),
    };
  },
  clubEvent(target: string, player: string): CashOperations {
    return {
      pay: (amount, method, date, req) => supabase.rpc('club_event_pay', { p_event: target, p_player: player, p_amount: r2(amount), p_method: method, p_paid_on: date, p_request: req ?? newFeeKey() })
          .then(r => ({ error: r.error, duplicate: !r.error && (r.data as { applied?: boolean } | null)?.applied === false })),
    };
  },
};

export function reversePayment(x: { id: string; player_id: string; amount: number; pay_month?: string | null; method?: string | null }, day: string) {
  return supabase.from('payments').insert({
    player_id: x.player_id,
    amount: -Number(x.amount),
    paid_on: day,
    cancels: x.id,
    ...(x.pay_month ? { for_month: x.pay_month } : {}),
    method: x.method ?? 'Исправление',
  });
}

type Method = 'Наличные' | 'Перевод';

export function changePaymentMethod(id: string, from: Method, to: Method) {
  return supabase.rpc('payment_set_method', { pid: id, new_method: to, old_method: from });
}

// Платёж уже подтверждён. До подтверждения скидки сохраняем ключ для восстановления.
export async function finishDiscount(discount: NonNullable<CashOperations['discount']>, settle?: () => boolean) {
  try {
    const { error } = await discount();
    if (error) return { status: 'failed', error } as const;
  } catch {
    return { status: 'unknown' } as const;
  }
  return { status: 'confirmed', settled: settle?.() !== false } as const;
}
