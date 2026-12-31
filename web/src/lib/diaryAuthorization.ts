import { createContext, useContext, useLayoutEffect, useRef } from 'react';
import type { ShellActor } from './shellActor';
import { supabase } from './supabase';

// The account shell owns the real generation. This is not inferred from
// the role, a cached profile, nor a navigation label.
export type DiaryActor = { actor: ShellActor; epoch: number; enabled: boolean };
export const DiaryActorScope = createContext<DiaryActor | null>(null);
export type DiaryAuthorization = { actor: string; token: string; signal: AbortSignal; current: () => boolean };
export class DiaryActorChanged extends Error {
  constructor() { super('diary authorization retired'); }
}

type Bindable<B> = { setHeader(n: string, v: string): B; abortSignal(s: AbortSignal): B };
export function diaryRequest<B extends Bindable<B>>(auth: DiaryAuthorization, create: () => B): B {
  if (!auth.current() || auth.signal.aborted) throw new DiaryActorChanged();
  const builder = create();
  if (!auth.current() || auth.signal.aborted) throw new DiaryActorChanged();
  return builder.setHeader('Authorization', `Bearer ${auth.token}`).abortSignal(auth.signal);
}

// Each mounted view/generation has its own transport lifetime. Layout
// cleanup retires it synchronously; the account epoch aborts old requests
// even before React processes the auth event.
export function useDiaryAuthorization(actorId: string, generation: object, viewCurrent: () => boolean) {
  const scope = useContext(DiaryActorScope);
  const lifetime = useRef<AbortController | null>(null);
  useLayoutEffect(() => {
    const instance = new AbortController();
    lifetime.current = instance;
    const signal = scope?.actor.signal();
    const abort = () => instance.abort();
    if (!scope?.enabled || !scope.actor.isCurrent(scope.epoch) || signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
    return () => {
      signal?.removeEventListener('abort', abort);
      abort();
      if (lifetime.current === instance) lifetime.current = null;
    };
  }, [scope, generation]);
  const current = () => Boolean(scope?.enabled && actorId && lifetime.current &&
    !lifetime.current.signal.aborted && scope.actor.isCurrent(scope.epoch) &&
    scope.actor.expected() === actorId && viewCurrent());
  const start = async (): Promise<DiaryAuthorization> => {
    const instance = lifetime.current;
    const isCurrent = () => Boolean(instance && instance === lifetime.current && current());
    if (!instance || !isCurrent()) throw new DiaryActorChanged();
    const { data, error } = await supabase.auth.getSession();
    const session = data.session;
    if (!isCurrent() || error || session?.user?.id !== actorId ||
        typeof session.access_token !== 'string' || !session.access_token) throw new DiaryActorChanged();
    const token = session.access_token;
    // Verify the exact token that will reach PostgREST, not the ambient one
    // that the lazy builder could fetch later after an account change.
    const verified = await supabase.auth.getUser(token);
    if (!isCurrent() || verified.error || verified.data.user?.id !== actorId) throw new DiaryActorChanged();
    return { actor: actorId, token, signal: instance.signal, current: isCurrent };
  };
  return { current, start };
}
