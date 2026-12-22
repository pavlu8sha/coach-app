import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { type ReactNode } from 'react';
import { fake, supabase } from '../test/fakeSupabase';
import { TodayMutationScope, useTodayMutations, type TodayMutationActor } from './todayMutationScope';

function mounted(actor: TodayMutationActor) {
  return renderHook(useTodayMutations, {
    wrapper: ({ children }: { children: ReactNode }) => <TodayMutationScope.Provider value={actor}>{children}</TodayMutationScope.Provider>,
  });
}
describe('Today mutation transport at the verified actor boundary', () => {
  it('pins the verified test session to this call and supplies its abort signal', async () => {
    const header = vi.fn();
    const signal = vi.fn();
    const query = { setHeader: header, abortSignal: signal };
    header.mockReturnValue(query);
    signal.mockResolvedValue({ data: 'ok', error: null });
    const requests = vi.spyOn(supabase, 'rpc').mockReturnValue(query);
    fake.user = { id: 'a' };
    const controller = new AbortController();
    const { result: { current: rpc }, unmount } = mounted({ id: 'a', current: () => true, signal: controller.signal });
    expect((await rpc.mutate('synthetic', { key: 'sample' })).data).toBe('ok');
    expect(requests).toHaveBeenCalledWith('synthetic', { key: 'sample' });
    expect(header).toHaveBeenCalledWith('Authorization', 'Bearer test-token');
    const local = signal.mock.calls[0][0] as AbortSignal;
    expect(local).not.toBe(controller.signal);
    expect(local.aborted).toBe(false);
    unmount();
    expect(local.aborted).toBe(true);
  });

  it('does not start a write if the scope is invalidated while reading the session', async () => {
    const controller = new AbortController();
    let release!: (v: unknown) => void;
    vi.spyOn(supabase.auth, 'getSession').mockReturnValue(new Promise(resolve => { release = resolve; }));
    const requests = vi.spyOn(supabase, 'rpc');
    const { result: { current: rpc }, unmount } = mounted({ id: 'a', current: () => true, signal: controller.signal });
    const result = rpc.mutate('synthetic', {});
    controller.abort();
    release({ data: { session: { user: { id: 'a' }, access_token: 'synthetic-token' } } });
    expect((await result).error?.code).toBe('42501');
    expect(requests).not.toHaveBeenCalled();
    unmount();
  });

  it('does not start a queued write after leaving the same-actor route while reading session', async () => {
    const controller = new AbortController();
    let release!: (v: unknown) => void;
    vi.spyOn(supabase.auth, 'getSession').mockReturnValue(new Promise(resolve => { release = resolve; }));
    const requests = vi.spyOn(supabase, 'rpc');
    const { result, unmount } = mounted({ id: 'a', current: () => true, signal: controller.signal });
    const pending = result.current.mutate('synthetic', {});
    unmount();
    release({ data: { session: { user: { id: 'a' }, access_token: 'token' } }, error: null });
    expect((await pending).error?.code).toBe('42501');
    expect(requests).not.toHaveBeenCalled();
  });

  it('does not start a queued write after the selected target changes while reading session', async () => {
    const controller = new AbortController();
    let release!: (v: unknown) => void;
    let selected = true;
    vi.spyOn(supabase.auth, 'getSession').mockReturnValue(new Promise(resolve => { release = resolve; }));
    const requests = vi.spyOn(supabase, 'rpc');
    const { result } = mounted({ id: 'a', current: () => true, signal: controller.signal });
    const pending = result.current.mutate('synthetic', {}, () => selected);
    selected = false;
    release({ data: { session: { user: { id: 'a' }, access_token: 'token' } }, error: null });
    expect((await pending).error?.code).toBe('42501');
    expect(requests).not.toHaveBeenCalled();
  });
});
