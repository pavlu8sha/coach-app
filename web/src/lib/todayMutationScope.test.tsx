import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { type ReactNode } from 'react';
import { fake, supabase } from '../test/fakeSupabase';
import { TodayMutationScope, useTodayMutations, type TodayMutationActor } from './todayMutationScope';

function mounted(actor: TodayMutationActor) {
  return renderHook(useTodayMutations, {
    wrapper: ({ children }: { children: ReactNode }) => <TodayMutationScope.Provider value={actor}>{children}</TodayMutationScope.Provider>,
  }).result.current;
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
    const rpc = mounted({ id: 'a', current: () => true, signal: controller.signal });
    expect((await rpc.mutate('synthetic', { key: 'sample' })).data).toBe('ok');
    expect(requests).toHaveBeenCalledWith('synthetic', { key: 'sample' });
    expect(header).toHaveBeenCalledWith('Authorization', 'Bearer test-token');
    expect(signal).toHaveBeenCalledWith(controller.signal);
  });

  it('does not start a write if the scope is invalidated while reading the session', async () => {
    const controller = new AbortController();
    let release!: (v: unknown) => void;
    vi.spyOn(supabase.auth, 'getSession').mockReturnValue(new Promise(resolve => { release = resolve; }));
    const requests = vi.spyOn(supabase, 'rpc');
    const rpc = mounted({ id: 'a', current: () => true, signal: controller.signal });
    const result = rpc.mutate('synthetic', {});
    controller.abort();
    release({ data: { session: { user: { id: 'a' }, access_token: 'synthetic-token' } } });
    expect((await result).error?.code).toBe('42501');
    expect(requests).not.toHaveBeenCalled();
  });

  it('К7: отказ базы на запись запускает сверку клуба, успешная запись нет', async () => {
    fake.user = { id: 'a' };
    const rejected = vi.fn();
    const query = (result: unknown) => { const q = { setHeader: () => q, abortSignal: () => Promise.resolve(result) }; return q; };
    const requests = vi.spyOn(supabase, 'rpc').mockReturnValue(query({ data: 'ok', error: null }));
    const rpc = mounted({ id: 'a', current: () => true, signal: new AbortController().signal, rejected });
    await rpc.mutate('synthetic', {});
    expect(rejected).not.toHaveBeenCalled();
    requests.mockReturnValue(query({ data: null, error: { code: '42501', message: 'forbidden' } }));
    expect((await rpc.mutate('synthetic', {})).error?.code).toBe('42501');
    expect(rejected).toHaveBeenCalledTimes(1);
  });
});

it('scoped Today mutation requires positive current-club context before it dispatches', async () => {
  fake.user = { id: 'a' };
  fake.db.users = [{ id: 'a', club_id: 'club-a' }];
  fake.rpc.coach_today_club = () => ({ error: { message: 'offline' } });
  const rpc = mounted({ id: 'a', clubId: 'club-a', current: () => true, signal: new AbortController().signal });
  expect((await rpc.mutate('synthetic', {})).error?.code).toBe('42501');
  expect(fake.rpcCalls('synthetic')).toEqual([]);
  expect(fake.rpcCalls('coach_today_club')).toEqual([{ p_club: 'club-a', p_block: 'context' }]);
});
