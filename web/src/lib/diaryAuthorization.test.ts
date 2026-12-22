import { createClient } from '@supabase/supabase-js';
import { expect, it, vi } from 'vitest';
import { DiaryActorChanged, diaryRequest, type DiaryAuthorization } from './diaryAuthorization';

// Real SDK, synthetic JWT-shaped tokens, injected local mock fetch only.
const jwt = (sub: string) => {
  const enc = (v: object) => btoa(JSON.stringify(v)).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  return enc({ alg: 'HS256', typ: 'JWT' }) + '.' + enc({ sub, role: 'authenticated' }) + '.synthetic';
};

it('real SDK keeps captured actor on delayed read/publish and aborts an in-flight consent', async () => {
  const actor = 'owner-or-parent-a';
  const token = jwt(actor);
  let ambient = token;
  let current = true;
  const controller = new AbortController();
  const auth: DiaryAuthorization = { actor, token, current: () => current, signal: controller.signal };
  const calls: { bearer: string | null; signal?: AbortSignal | null }[] = [];
  let startThird!: () => void;
  const thirdStarted = new Promise<void>(resolve => { startThird = resolve; });
  const fetch: typeof globalThis.fetch = async (_input, init) => {
    calls.push({ bearer: new Headers(init?.headers).get('Authorization'), signal: init?.signal });
    if (calls.length === 3) return new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (signal?.aborted) reject(new DOMException('aborted', 'AbortError'));
      else signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true });
      startThird();
    });
    return new Response(JSON.stringify({ synthetic: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  };
  const sdk = createClient('https://example.invalid', 'synthetic-anon-key', {
    accessToken: async () => ambient,
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch },
  });
  // Construct before ambient changes; SDK resolves its credential lazily.
  const read = diaryRequest(auth, () => sdk.rpc('camp_diary_read', { cid: 'synthetic-camp' }));
  ambient = jwt('same-role-b');
  expect((await read).error).toBeNull();
  const write = diaryRequest(auth, () => sdk.rpc('camp_diary_write', { cid: 'synthetic-camp', op: 'publish' }));
  ambient = jwt('same-role-c');
  expect((await write).error).toBeNull();
  const consent = Promise.resolve(diaryRequest(auth, () => sdk.rpc('camp_diary_consent', { pid: 'synthetic-guest', enabled: true })));
  await thirdStarted;
  expect(calls.map(x => x.bearer)).toEqual(Array(3).fill('Bearer ' + token));
  expect(calls.every(x => x.signal === controller.signal)).toBe(true);
  current = false;
  controller.abort();
  expect((await consent).error?.message).toMatch(/abort/i);
  expect(calls).toHaveLength(3);

  // A normal unbound RPC would have used the changed ambient credential.
  expect((await sdk.rpc('synthetic_control')).error).toBeNull();
  expect(calls[3].bearer).toBe('Bearer ' + ambient);
});

it('retired authorization never constructs a new builder and a synchronous retirement blocks binding', () => {
  const controller = new AbortController();
  let current = false;
  const auth: DiaryAuthorization = { actor: 'a', token: jwt('a'), current: () => current, signal: controller.signal };
  const sdk = createClient('https://example.invalid', 'synthetic-anon-key', {
    accessToken: async () => jwt('b'),
    global: { fetch: vi.fn<typeof fetch>() },
  });
  const create = vi.fn(() => sdk.rpc('synthetic_rpc'));
  expect(() => diaryRequest(auth, create)).toThrow(DiaryActorChanged);
  expect(create).not.toHaveBeenCalled();
  current = true;
  controller.abort();
  expect(() => diaryRequest(auth, create)).toThrow(DiaryActorChanged);
  expect(create).not.toHaveBeenCalled();
  const live = new AbortController();
  const retiredInside = vi.fn(() => { current = false; return sdk.rpc('synthetic_rpc'); });
  current = true;
  expect(() => diaryRequest({ ...auth, signal: live.signal }, retiredInside)).toThrow(DiaryActorChanged);
  expect(retiredInside).toHaveBeenCalledOnce();
});
