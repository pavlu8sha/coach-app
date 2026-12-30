// Server reconciliation only. Pending financial keys are managed in paymentRetry.ts.
import type { Receipt } from './eventRefundSources';
import { refundPayloadDigest, type EventRefundTicket } from './paymentRetry';
export { checkEventRefund, eventRefundTicket, settleEventRefund, pendingEventRefund } from './paymentRetry';

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export async function refundFinalization(data:unknown,ticket:EventRefundTicket,receipt:string):Promise<'recorded'|'cancelled'|null> {
  if (!data || typeof data!=='object' || Array.isArray(data)) return null;
  const r=data as Record<string,unknown>;
  if(r.state==='cancelled' && r.refund_id===null && typeof r.cancelled_at==='string' &&
     /^\d{4}-\d{2}-\d{2}T/.test(r.cancelled_at) && Number.isFinite(Date.parse(r.cancelled_at))) return 'cancelled';
  if(r.state!=='recorded' || typeof r.refund_id!=='string' || !uuid.test(r.refund_id) ||
     r.payment_id!==receipt || typeof r.amount!=='number' || !Number.isFinite(r.amount) || r.amount<=0 ||
     !['Перевод','Наличные'].includes(String(r.method)) || typeof r.paid_on!=='string' ||
     typeof r.reason!=='string') return null;
  return await refundPayloadDigest([r.amount,r.method,r.paid_on,r.reason,r.method==='Наличные'])===ticket.sig?'recorded':null;
}
/** Both authoritative responses must describe exactly the same recorded refund.
 * The terminal response was already bound to the stored immutable request hash.
 * A contradictory fresh journal is not evidence for clearing the ticket.
 */
export function recordedRefundMatchesJournal(data:unknown,receipt:Receipt):boolean {
  if(!data || typeof data!=='object' || Array.isArray(data)) return false;
  const r=data as Record<string,unknown>;
  if(r.state!=='recorded' || r.payment_id!==receipt.payment_id || typeof r.reason!=='string') return false;
  return receipt.refunds.some(x=>x.refund_id===r.refund_id && x.amount===r.amount &&
    x.method===r.method && x.paid_on===r.paid_on && x.reason.trim()===String(r.reason).trim());
}
