import { createContext, useCallback, useContext } from 'react';
import { tr } from '../i18n';
import { supabase } from './supabase';

export type TodayMutationActor = { id: string | null; current: () => boolean; signal: AbortSignal; /** База отклонила запись: возможно, у пользователя уже другой клуб. */ rejected?: () => void };
export const TodayMutationScope = createContext<TodayMutationActor | undefined>(undefined);

const scopeDenied = () => ({
  data: null,
  error: { code: '42501', message: tr('Не удалось подтвердить вход. Закройте приложение и откройте его заново.') },
});

export function useTodayMutations() {
  const actor = useContext(TodayMutationScope);
  const isCurrent = useCallback(() => !actor || (!actor.signal.aborted && actor.current()), [actor]);
  const mutate = useCallback(async (name: string, args: Record<string, unknown>) => {
    // Existing standalone routes keep their existing transport; this fence is local to Today drill-downs.
    if (actor === undefined) return await supabase.rpc(name, args);
    if (!actor.id || !isCurrent()) return scopeDenied();
    let session;
    try {
      const auth = await supabase.auth.getSession();
      if (auth.error) return scopeDenied();
      session = auth.data.session;
    } catch {
      return scopeDenied();
    }
    if (!isCurrent() || session?.user?.id !== actor.id || !session.access_token) return scopeDenied();
    // Do not let a lazy PostgREST builder substitute the credentials of a later session.
    // The auth boundary also aborts any old queued or in-flight transport.
    const res = await supabase.rpc(name, args)
      .setHeader('Authorization', `Bearer ${session.access_token}`)
      .abortSignal(actor.signal);
    if (res.error) actor.rejected?.();
    return res;
  }, [actor, isCurrent]);
  return { isCurrent, mutate };
}
