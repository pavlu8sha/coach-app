import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { RequestKey, feePaySig, payFee, feePayError, type FeePayInput } from './feePay';

const base: FeePayInput = { kind: 'match', target: 'm1', ids: ['p2', 'p1'], amt: 30, d: '2026-12-01', mth: 'Наличные', cmt: null };

describe('feePay (#877)', () => {
  it('те же данные дают тот же ключ, другие данные — новый, после clear — новый', () => {
    const k = new RequestKey();
    const a = k.for(feePaySig(base));
    expect(k.for(feePaySig({ ...base, ids: ['p1', 'p2', 'p1'], mth: ' Наличные ', cmt: '' }))).toBe(a);
    const b = k.for(feePaySig({ ...base, amt: 31 }));
    expect(b).not.toBe(a);
    expect(k.for(feePaySig({ ...base, amt: 31 }))).toBe(b);
    k.clear();
    expect(k.for(feePaySig({ ...base, amt: 31 }))).not.toBe(b);
  });

  it('вызывает match_pay_req и event_pay_req с ключом и разбирает duplicate', async () => {
    fake.rpc.match_pay_req = () => ({ paid: 2, duplicate: true });
    fake.rpc.event_pay_req = () => ({ paid: 1, duplicate: false });
    const r = await payFee(base, 'k1');
    expect(r).toEqual({ error: null, duplicate: true, paid: 2 });
    expect(fake.rpcCalls('match_pay_req')[0]).toMatchObject({ req: 'k1', m: 'm1', ids: ['p2', 'p1'], amt: 30, d: '2026-12-01', mth: 'Наличные', cmt: null });
    const e = await payFee({ ...base, kind: 'event', target: 't1' }, 'k2');
    expect(e.duplicate).toBe(false);
    expect(fake.rpcCalls('event_pay_req')[0]).toMatchObject({ req: 'k2', t: 't1' });
  });

  it('тексты ошибок ключа и непримененной миграции', () => {
    expect(feePayError('request id reused', m => m)).toMatch(/другими данными/);
    expect(feePayError('Could not find the function public.match_pay_req in the schema cache', m => m)).toBe('Миграция 0281 еще не применена.');
    expect(feePayError('forbidden', m => `x:${m}`)).toBe('x:forbidden');
  });
});
