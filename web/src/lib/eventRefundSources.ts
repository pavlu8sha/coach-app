// Wire shape of 0479 only; no financial totals or eligibility are inferred locally.
export type Refund = { refund_id:string; amount:number; paid_on:string; method:string; reason:string; recorded_by_name:string|null };
export type Receipt = { payment_id:string; amount:number; paid_on:string; method:string|null; refunded:number; remaining:number; available:number; blocked:string|null; refunds:Refund[] };
export type Snapshot = { price:number; gross:number; refunded:number; counted:number; debt:number; participant_status:string; payments:Receipt[] };
const money = (x:unknown) => typeof x === 'number' && Number.isFinite(x) && x >= 0;
const record = (x:unknown): x is Record<string,unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const text = (x:unknown) => typeof x === 'string' && x.length > 0;
const date = (x:unknown) => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) && new Date(x + 'T00:00:00Z').toJSON()?.slice(0,10) === x;
export const blockedLabels:Record<string,string> = {
  refunded:'Возвращено полностью', method_unknown:'Способ исходной оплаты неизвестен',
  cash_not_yours:'Наличные числятся за другим сотрудником', cash_disputed:'Есть неразобранный возврат наличных', cash_no_balance:'Свободных наличных нет',
};
const unique = (rows:Record<string,unknown>[],key:string) => new Set(rows.map(x=>x[key])).size === rows.length;
export function refundSnapshot(x:unknown): Snapshot|null {
  if (!record(x) || !['active','cancelled'].includes(String(x.participant_status)) || !['price','gross','refunded','counted','debt'].every(k=>money(x[k])) || !Array.isArray(x.payments)) return null;
  if (!x.payments.every(p=>record(p) && text(p.payment_id) && date(p.paid_on) && (p.method===null || text(p.method)) &&
    ['amount','refunded','remaining','available'].every(k=>money(p[k])) && (p.blocked === null || typeof p.blocked==='string' && Object.hasOwn(blockedLabels,p.blocked)) &&
    Number(p.available)<=Number(p.remaining) && Number(p.remaining)<=Number(p.amount) &&
    (p.available===0 ? typeof p.blocked==='string' : p.blocked===null && (p.method==='Наличные' || p.method==='Перевод')) &&
    Array.isArray(p.refunds) && p.refunds.every(r=>record(r) && text(r.refund_id) && date(r.paid_on) && money(r.amount) && text(r.method) && text(r.reason) && (r.recorded_by_name===null || text(r.recorded_by_name))) && unique(p.refunds,'refund_id')) || !unique(x.payments,'payment_id')) return null;
  return x as unknown as Snapshot;
}
