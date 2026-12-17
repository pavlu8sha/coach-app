import { afterEach, describe, expect, it, vi } from 'vitest';
import { refundKey, refundCamp, refundAmountError } from './campRefund';
import { fake } from '../test/fakeSupabase';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const r = { pid: 'p1', amt: 100, d: '2026-11-27', cmt: null, mth: 'Наличные' };

afterEach(() => { vi.unstubAllGlobals(); });

describe('ключ возврата (#721)', () => {
  it('отбрасывает сумму с лишним знаком до создания ключа и вызова RPC', async () => {
    const randomUUID = vi.fn();
    vi.stubGlobal('crypto', { ...globalThis.crypto, randomUUID });
    const rpc = vi.fn(() => ({ id: 'x', duplicate: false }));
    fake.rpc.camp_refund = rpc;
    const invalid = { ...r, amt: 10.001 };
    const length = localStorage.length;
    await expect(refundKey(invalid)).rejects.toThrow(refundAmountError());
    await expect(refundCamp(invalid)).resolves.toEqual({ error: { message: refundAmountError() }, duplicate: false });
    expect(randomUUID).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(length);
  });
  it('числовые варианты суммы с запятой и точкой повторяют один запрос', async () => {
    const start = { ...r, amt: Number('10,50'.replace(',', '.')) };
    const req = await refundKey(start);
    const rpc = vi.fn(() => ({ id: 'x', duplicate: true }));
    fake.rpc.camp_refund = rpc;
    await expect(refundCamp({ ...r, amt: Number('10.500') })).resolves.toMatchObject({ error: null, duplicate: true });
    expect(rpc).toHaveBeenCalledWith(expect.objectContaining({ amt: 10.5, req }));
  });

  it('тот же ключ для тех же данных, новый для других', async () => {
    const a = await refundKey(r);
    expect(await refundKey(r)).toBe(a);
    expect(await refundKey({ ...r, amt: 101 })).not.toBe(a);
  });
  it('A → B → A: возврат к исходным данным использует исходный ключ (операция A могла быть записана)', async () => {
    const a = await refundKey(r), b = await refundKey({ ...r, amt: 101 });
    expect(b).not.toBe(a);
    expect(await refundKey(r)).toBe(a);
    expect(await refundKey({ ...r, amt: 101 })).toBe(b);
  });
  it('способ входит в ключ: другой способ при тех же данных = другая операция (#719)', async () => {
    const a = await refundKey(r);
    expect(await refundKey({ ...r, mth: 'Перевод' })).not.toBe(a);
    expect(await refundKey(r)).toBe(a);
  });
  it('способ уходит в camp_refund как mth', async () => {
    fake.rpc.camp_refund = () => ({ id: 'x', duplicate: false });
    await refundCamp({ ...r, mth: 'Перевод' });
    expect(fake.rpcCalls('camp_refund')[0]).toMatchObject({ pid: 'p1', amt: 100, mth: 'Перевод' });
  });
  it('успех снимает только ключ своей операции, неподтвержденные другие остаются', async () => {
    fake.rpc.camp_refund = () => ({ id: 'x', duplicate: false });
    const a = await refundKey(r), b = await refundKey({ ...r, amt: 101 });
    await refundCamp({ ...r, amt: 101 });
    expect(await refundKey(r)).toBe(a);
    expect(await refundKey({ ...r, amt: 101 })).not.toBe(b);
  });
  it('неподтвержденный ключ сохраняется после 30 минут', async () => {
    vi.useFakeTimers();
    const a = await refundKey(r);
    vi.setSystemTime(Date.now() + 31 * 60 * 1000);
    expect(await refundKey(r)).toBe(a);
    vi.useRealTimers();
  });
  it('без randomUUID ключ строится из getRandomValues и является корректным v4 UUID, разные у разных операций', async () => {
    vi.stubGlobal('crypto', { subtle: crypto.subtle, getRandomValues: (a: Uint8Array) => { for (let i = 0; i < a.length; i++) a[i] = Math.floor(Math.random() * 256); return a; } });
    const a = await refundKey(r), b = await refundKey({ ...r, pid: 'p2' });
    expect(a).toMatch(UUID);
    expect(b).toMatch(UUID);
    expect(a).not.toBe(b);
  });
  it('без криптографического генератора возврат не отправляется, а не уходит с ключом из времени', async () => {
    vi.stubGlobal('crypto', undefined);
    
    fake.rpc.camp_refund = () => ({ id: 'r1', duplicate: false });
    const res = await refundCamp(r);
    expect(res.error).not.toBeNull();
    expect(fake.rpcCalls('camp_refund')).toHaveLength(0);
  });
});
