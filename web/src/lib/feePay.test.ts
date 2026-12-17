import { afterEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { RequestKey, feePaySig, payFee, feePayError, newFeeKey, duplicateFeePayNote, type FeePayInput } from './feePay';
import { setLangForTests } from '../i18n';

const base: FeePayInput = { kind: 'match', target: 'm1', ids: ['p2', 'p1'], amt: 30, d: '2026-12-01', mth: 'Наличные', cmt: null };

describe('feePay (#877)', () => {
  afterEach(() => { vi.unstubAllGlobals(); setLangForTests(null); });

  it('без randomUUID ключ берется из getRandomValues: два ключа в одну миллисекунду разные, формат UUID v4', () => {
    let n = 0;
    const getRandomValues = vi.fn((b: Uint8Array) => { for (let i = 0; i < b.length; i++) b[i] = (n * 37 + i * 11) & 0xff; n++; return b; });
    vi.stubGlobal('crypto', { getRandomValues });
    vi.spyOn(Date, 'now').mockReturnValue(1_765_000_000_000);
    const a = newFeeKey();
    const b = newFeeKey();
    vi.mocked(Date.now).mockRestore();
    expect(getRandomValues).toHaveBeenCalledTimes(2);
    expect(a).not.toBe(b);
    for (const k of [a, b]) expect(k).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  it('с randomUUID ключ берется из него', () => {
    vi.stubGlobal('crypto', { randomUUID: () => '11111111-2222-4333-8444-555555555555' });
    expect(newFeeKey()).toBe('11111111-2222-4333-8444-555555555555');
  });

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

  it('тексты на английском: повтор, ключ с другими данными, непримененная миграция', () => {
    setLangForTests('en');
    expect(duplicateFeePayNote()).toBe('This payment was already recorded earlier; a second one was not created.');
    expect(feePayError('request id reused', m => m)).toBe('A payment for this action was already recorded with different details. Check the list of payments.');
    expect(feePayError('Could not find the function public.event_pay_req in the schema cache', m => m)).toBe('Migration 0282 hasn\'t been applied yet.');
    expect(feePayError('forbidden', m => `x:${m}`)).toBe('x:forbidden');
  });

  it('тексты ошибок ключа и непримененной миграции', () => {
    setLangForTests('ru');
    expect(duplicateFeePayNote()).toBe('Эта оплата уже была записана ранее, вторая не создана.');
    expect(feePayError('request id reused', m => m)).toMatch(/другими данными/);
    expect(feePayError('Could not find the function public.match_pay_req in the schema cache', m => m)).toBe('Миграция 0282 еще не применена.');
    expect(feePayError('forbidden', m => `x:${m}`)).toBe('x:forbidden');
  });
});
