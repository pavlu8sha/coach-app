import { createContext, useCallback, useContext, useLayoutEffect, useRef } from 'react';
import { tr } from '../i18n';
import { supabase } from './supabase';

export type TodayMutationActor = { id: string | null; current: () => boolean; signal: AbortSignal };
export const TodayMutationScope = createContext<TodayMutationActor | undefined>(undefined);

const scopeDenied = () => ({
  data: null,
  error: { code: '42501', message: tr('Не удалось подтвердить вход. Закройте приложение и откройте его заново.') },
});

export function useTodayMutations() {
  const actor = useContext(TodayMutationScope);
  const lifetime = useRef<{ actor: TodayMutationActor | undefined; controller: AbortController } | null>(null);
  useLayoutEffect(() => {
    const controller = new AbortController();
    const instance = { actor, controller };
    lifetime.current = instance;
    const abort = () => controller.abort();
    if (actor?.signal.aborted) abort();
    else actor?.signal.addEventListener('abort', abort, { once: true });
    return () => {
      actor?.signal.removeEventListener('abort', abort);
      abort();
      if (lifetime.current === instance) lifetime.current = null;
    };
  }, [actor]);
  const isCurrent = useCallback(() => Boolean(lifetime.current?.actor === actor &&
    lifetime.current && !lifetime.current.controller.signal.aborted &&
    (!actor || (!actor.signal.aborted && actor.current()))), [actor]);
  const mutate = useCallback(async (name: string, args: Record<string, unknown>, guard: () => boolean = () => true) => {
    // Existing standalone routes keep their existing transport; this fence is local to Today drill-downs.
    const instance = lifetime.current;
    const current = () => isCurrent() && instance === lifetime.current && guard();
    if (!current()) return scopeDenied();
    if (actor === undefined) return await supabase.rpc(name, args);
    if (!actor.id || !instance) return scopeDenied();
    let session;
    try {
      const auth = await supabase.auth.getSession();
      if (auth.error) return scopeDenied();
      session = auth.data.session;
    } catch {
      return scopeDenied();
    }
    if (!current() || session?.user?.id !== actor.id || !session.access_token) return scopeDenied();
    // Do not let a lazy PostgREST builder substitute the credentials of a later session.
    // The auth boundary also aborts any old queued or in-flight transport.
    return await supabase.rpc(name, args)
      .setHeader('Authorization', `Bearer ${session.access_token}`)
      .abortSignal(instance.controller.signal);
  }, [actor, isCurrent]);
  return { isCurrent, mutate };
}
