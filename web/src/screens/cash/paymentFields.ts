import { r2, type Due } from '../../lib/cashDues';

export const remainingAmount = (due: Due) => r2(due.due - due.paid);

export function paymentFields(due: Due, amount: string, left: number, recoverable: boolean) {
  const num = Number(amount.replace(',', '.'));
  const fixedAmount = due.kind === 'ind';
  const recovering = r2(num) >= left;
  const canDiscount = !fixedAmount && !!due.discount && Number.isFinite(num)
    && r2(num) > 0 && (!recovering || recoverable);
  return { num, fixedAmount, recovering, canDiscount, sum: fixedAmount ? left : num };
}
