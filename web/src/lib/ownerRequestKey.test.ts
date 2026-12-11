import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearOwnerRequestKey, ownerRequestKey, ownerRequestKeysAuthEvent, resetOwnerRequestKeys } from './ownerRequestKey';

// Условия приемки: docs/acceptance/owner-finance-1023-idempotency-2026-12-11.md (Р7)
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
beforeEach(() => resetOwnerRequestKeys());
afterEach(() => vi.useRealTimers());

describe('Ключ операции Owner (#1023)', () => {
  it('те же данные: тот же ключ; другие данные и другая область: новый', () => {
    const a = ownerRequestKey('expense', { x: 1 });
    expect(a).toMatch(UUID);
    expect(ownerRequestKey('expense', { x: 1 })).toBe(a);
    expect(ownerRequestKey('expense', { x: 2 })).not.toBe(a);
    const b = ownerRequestKey('salary_payment', { x: 1 });
    expect(b).not.toBe(a);
  });
  it('после подтвержденного успеха ключ сбрасывается: следующая одинаковая операция самостоятельная', () => {
    const a = ownerRequestKey('expense', { x: 1 });
    clearOwnerRequestKey('expense');
    expect(ownerRequestKey('expense', { x: 1 })).not.toBe(a);
  });
  it('ключ живет 30 минут', () => {
    vi.useFakeTimers();
    const a = ownerRequestKey('expense', { x: 1 });
    vi.advanceTimersByTime(29 * 60 * 1000);
    expect(ownerRequestKey('expense', { x: 1 })).toBe(a);
    vi.advanceTimersByTime(2 * 60 * 1000);
    expect(ownerRequestKey('expense', { x: 1 })).not.toBe(a);
  });
  it('выход и смена пользователя сбрасывают ключи; вход того же пользователя нет', () => {
    ownerRequestKeysAuthEvent('SIGNED_IN', { user: { id: 'u1' } });
    const a = ownerRequestKey('expense', { x: 1 });
    ownerRequestKeysAuthEvent('TOKEN_REFRESHED', { user: { id: 'u1' } });
    expect(ownerRequestKey('expense', { x: 1 })).toBe(a);
    ownerRequestKeysAuthEvent('SIGNED_IN', { user: { id: 'u2' } });
    const b = ownerRequestKey('expense', { x: 1 });
    expect(b).not.toBe(a);
    ownerRequestKeysAuthEvent('SIGNED_OUT', null);
    expect(ownerRequestKey('expense', { x: 1 })).not.toBe(b);
  });
  it('без randomUUID ключ строится из getRandomValues и является корректным v4 UUID', () => {
    const real = globalThis.crypto;
    vi.stubGlobal('crypto', { getRandomValues: (b: Uint8Array) => real.getRandomValues(b) });
    expect(ownerRequestKey('expense', { x: 5 })).toMatch(UUID);
    vi.unstubAllGlobals();
  });
});
