import { afterEach,beforeEach,expect,it } from 'vitest';
import { fake, SUPABASE_URL } from '../test/fakeSupabase';
import { checkEventRefund,eventRefundTicket,pendingEventRefund,settleEventRefund } from './eventRefundAttempt';
import { refundPayloadDigest } from './paymentRetry';
const scope=['event-club-a','player-a','receipt-a'] as const;
const fields=[25,'Перевод','2026-12-01','Synthetic reason',false];
const otherEvent=['event-club-b','player-a','receipt-a'] as const;
let descriptor:PropertyDescriptor|undefined;
beforeEach(()=>{
  descriptor=Object.getOwnPropertyDescriptor(navigator,'locks');
  Object.defineProperty(navigator,'locks',{configurable:true,value:{request:async(_key:string,fn:()=>unknown)=>fn()}});
});
afterEach(()=>{
  if(descriptor)Object.defineProperty(navigator,'locks',descriptor);else Reflect.deleteProperty(navigator,'locks');
});
it('existing persisted v1 key survives reload, mismatching payload and account/club change',async()=>{
  const slot='ks:event-refund:v1:'+await refundPayloadDigest([SUPABASE_URL,'u',...scope]);
  const key='16161616-1616-4161-8161-161616161616';
  const sig=await refundPayloadDigest(fields);
  localStorage.setItem(slot,key+':'+sig);
  expect(await checkEventRefund(scope)).toBe('retry');
  expect(await eventRefundTicket(scope,fields,false)).toBeNull();
  expect(await eventRefundTicket(scope,[15,...fields.slice(1)],true)).toBeNull();
  expect((await eventRefundTicket(scope,fields,true))?.key).toBe(key);
  expect(await checkEventRefund(otherEvent)).toBe('ready');
  fake.user={id:'other'};
  expect(await checkEventRefund(scope)).toBe('ready');
  fake.user={id:'u'};
  expect((await pendingEventRefund(scope))?.key).toBe(key);
  expect(localStorage.getItem(slot)).toBe(key+':'+sig);
  const raw=JSON.stringify(Object.entries(localStorage));expect(raw).not.toContain('Synthetic reason');
  expect(raw).not.toContain('event-club-a');
});
it('stale completion never clears a replacement key, and no lock fails closed',async()=>{
 const first=(await eventRefundTicket(scope,fields,false))!;
 expect(await settleEventRefund(first)).toBe(true);
 const newer=(await eventRefundTicket(scope,fields,false))!;
 expect(newer.key).not.toBe(first.key);
 await settleEventRefund(first);
 expect((await pendingEventRefund(scope))?.key).toBe(newer.key);
 Reflect.deleteProperty(navigator,'locks');
 await expect(eventRefundTicket(scope,fields,true)).rejects.toThrow('cross-tab lock unavailable');
 expect(localStorage.getItem(newer.slot)).toBe(newer.key+':'+newer.sig);
});
