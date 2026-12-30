// A receipt has at most one unresolved intention per authenticated operator/device.
// Store only a random key + one-way field fingerprint; never persist names, amounts or notes.
import { supabase, SUPABASE_URL } from './supabase';
import type { Receipt } from './eventRefundSources';

const uuid4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const hash = async (v: unknown) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(v)))), x => x.toString(16).padStart(2, '0')).join('');
type Scope = readonly [event: string, player: string, receipt: string];
type Ticket = { key: string; sig: string; actor: string; slot: string };
async function scopeKey(scope: Scope) {
  const {data, error} = await supabase.auth.getSession();
  const actor = data.session?.user.id;
  if (error || !actor) throw Error('no session');
  return {actor, slot: 'ks:event-refund:v1:' + await hash([SUPABASE_URL, actor, ...scope])};
}
function read(actor: string, slot: string): Ticket | null {
  const raw = localStorage.getItem(slot);
  if (raw === null) return null;
  const [key, sig, extra] = raw.split(':');
  if (!uuid4.test(key) || !/^[a-f0-9]{64}$/.test(sig) || extra !== undefined) throw Error('invalid unfinished refund');
  return {key, sig, actor, slot};
}
function locked<T>(slot: string, fn: () => T): Promise<T> {
  // A localStorage check-then-set is not atomic across tabs. Fail closed in older hosts.
  if (!navigator.locks) return Promise.reject(Error('cross-tab lock unavailable'));
  return navigator.locks.request(slot, fn);
}
export async function settleEventRefund(t: Ticket) {
  return locked(t.slot, () => {
    if (localStorage.getItem(t.slot) === t.key + ':' + t.sig) localStorage.removeItem(t.slot);
    return localStorage.getItem(t.slot) !== t.key + ':' + t.sig;
  });
}
export async function pendingEventRefund(scope: Scope): Promise<Ticket|null> {
  const {actor,slot} = await scopeKey(scope);
  return locked(slot, () => read(actor,slot));
}
export async function checkEventRefund(scope: Scope): Promise<'ready' | 'retry'> {
  // Loading the journal cannot close a request. Only explicit recovery uses 0484.
  return await pendingEventRefund(scope) ? 'retry' : 'ready';
}
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
export async function refundFinalization(data:unknown,ticket:Ticket,receipt:string):Promise<'recorded'|'cancelled'|null> {
  if (!data || typeof data!=='object' || Array.isArray(data)) return null;
  const r=data as Record<string,unknown>;
  if(r.state==='cancelled' && r.refund_id===null && typeof r.cancelled_at==='string' &&
     /^\d{4}-\d{2}-\d{2}T/.test(r.cancelled_at) && Number.isFinite(Date.parse(r.cancelled_at))) return 'cancelled';
  if(r.state!=='recorded' || typeof r.refund_id!=='string' || !uuid.test(r.refund_id) ||
     r.payment_id!==receipt || typeof r.amount!=='number' || !Number.isFinite(r.amount) || r.amount<=0 ||
     !['Перевод','Наличные'].includes(String(r.method)) || typeof r.paid_on!=='string' ||
     typeof r.reason!=='string') return null;
  return await hash([r.amount,r.method,r.paid_on,r.reason,r.method==='Наличные'])===ticket.sig?'recorded':null;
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
export async function eventRefundTicket(scope: Scope, fields: readonly unknown[], retry: boolean): Promise<Ticket | null> {
  const {actor,slot} = await scopeKey(scope);
  const sig = await hash(fields);
  return locked(slot, () => {
    const old = read(actor,slot);
    if (retry) return old?.sig === sig ? old : null;
    if (old) return null; // new and retry are separate, explicit operator actions
    const key = crypto.randomUUID();
    localStorage.setItem(slot,key + ':' + sig);
    const saved = read(actor,slot);
    if (!saved || saved.key !== key || saved.sig !== sig) throw Error('storage unavailable');
    return saved;
  });
}
