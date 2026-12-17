// A receipt has at most one unresolved intention per authenticated operator/device.
// Store only a random key + one-way field fingerprint; never persist names, amounts or notes.
import { supabase, SUPABASE_URL } from './supabase';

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
export async function checkEventRefund(scope: Scope): Promise<'ready' | 'retry' | 'found'> {
  const {actor,slot} = await scopeKey(scope);
  const t = await locked(slot, () => read(actor,slot));
  if (!t) return 'ready';
  const [event, player, receipt] = scope;
  // Query by identity, not by visual similarity or a limited page of operations.
  const {data, error} = await supabase.from('service_payments').select('id,request_id,recorded_by')
    .eq('kind','event').eq('op','refund').eq('ref_id',event).eq('player_id',player).eq('cancels',receipt)
    .eq('request_id',t.key).eq('recorded_by',actor).maybeSingle();
  if (error) throw Error('journal unavailable');
  if (!data) return 'retry'; // a write in flight can still commit — never release the key on an empty read
  if (!data.id || data.request_id !== t.key || data.recorded_by !== actor || !(await settleEventRefund(t))) throw Error('confirmation unavailable');
  return 'found';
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
