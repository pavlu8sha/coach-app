import { createClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import { cashRequest, CashActorChanged, type CashAuthorization } from './cashMutationScope';

// Entirely synthetic tokens; no real accounts, API or network requests.
const jwt = (sub: string) => {
  const encode = (v: object) => btoa(JSON.stringify(v)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  return encode({ alg: 'HS256', typ: 'JWT' }) + '.' + encode({ sub, role: 'authenticated' }) + '.synthetic';
};

it('actual SDK preserves the captured bearer on RPC/table requests and aborts a held third request', async () => {
  const actor = 'synthetic-a';
  const token = jwt(actor);
  let ambient = jwt('synthetic-b');
  let active = true;
  const controller = new AbortController();
  const auth: CashAuthorization = { actor, token, current: () => active, signal: controller.signal };
  const calls: { authorization: string | null; signal: AbortSignal | null | undefined }[] = [];
  let started!: () => void;
  const thirdStarted = new Promise<void>(resolve => { started = resolve; });
  const mockFetch: typeof fetch = async (_input, init) => {
    calls.push({ authorization: new Headers(init?.headers).get('Authorization'), signal: init?.signal });
    if (calls.length === 3) {
      const signal = init?.signal;
      return new Promise<Response>((_resolve, reject) => {
        if (signal?.aborted) reject(new DOMException('aborted', 'AbortError'));
        else signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
        started();
      });
    }
    return new Response(JSON.stringify([{ id: 'synthetic-row' }]), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const sdk = createClient('https://example.invalid', 'synthetic-anon-key', {
    accessToken: async () => ambient,
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: mockFetch },
  });

  expect((await cashRequest(auth, () => sdk.rpc('synthetic_rpc'))).error).toBeNull();
  ambient = jwt('synthetic-c');
  expect((await cashRequest(auth, () => sdk.from('synthetic_table').select('id'))).error).toBeNull();
  const third = Promise.resolve(cashRequest(auth, () => sdk.rpc('synthetic_rpc')));
  await thirdStarted;
  expect(calls.map(c => c.authorization)).toEqual(Array(3).fill('Bearer ' + token));
  expect(calls.every(c => c.signal === controller.signal)).toBe(true);
  active = false;
  ambient = jwt('synthetic-d');
  controller.abort();
  expect((await third).error?.message).toMatch(/abort/i);
  expect(calls).toHaveLength(3);

  // Control: the real SDK would otherwise use the changed ambient bearer.
  expect((await sdk.rpc('synthetic_control')).error).toBeNull();
  expect(calls[3].authorization).toBe('Bearer ' + ambient);
});

it('rejects missing, stale and aborted authorization before constructing the request', () => {
  const controller = new AbortController();
  const auth: CashAuthorization = { actor: 'synthetic-a', token: jwt('synthetic-a'), current: () => false, signal: controller.signal };
  const sdk = createClient('https://example.invalid', 'synthetic-anon-key', {
    accessToken: async () => jwt('synthetic-b'),
    global: { fetch: vi.fn<typeof fetch>() },
  });
  const create = vi.fn(() => sdk.rpc('synthetic_rpc'));
  expect(() => cashRequest(undefined as unknown as CashAuthorization, create)).toThrow(CashActorChanged);
  expect(() => cashRequest(auth, create)).toThrow(CashActorChanged);
  controller.abort();
  expect(() => cashRequest({ ...auth, current: () => true }, create)).toThrow(CashActorChanged);
  expect(create).not.toHaveBeenCalled();
});
