import { createContext, useCallback, useContext } from 'react';
import { tr } from '../i18n';
import { supabase } from './supabase';
import { authorizeToday, loadToday, verifyTodayClub } from './coachToday';

export type TodayMutationActor = { id: string | null; current: () => boolean; signal: AbortSignal; clubId?: string | null; /** База отклонила запись: возможно, у пользователя уже другой клуб. */ rejected?: () => void };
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
    // Today routes use a positive current-club attestation, not a negative mismatch heuristic.
    // Other existing contexts do not yet opt into this new endpoint.
    if (actor.clubId !== undefined) {
      try {
        const scope = { ...actor, clubId: actor.clubId };
        const pin = await authorizeToday(scope, isCurrent);
        if (!pin || !isCurrent()) return scopeDenied();
        const confirmed = await loadToday('context', actor.clubId, isCurrent, scope, pin);
        if (confirmed.error || !confirmed.data || !isCurrent()) { actor.rejected?.(); return scopeDenied(); }
        const res = await supabase.rpc(name, args)
          .setHeader('Authorization', `Bearer ${pin.token}`).abortSignal(actor.signal);
        if (res.error) { actor.rejected?.(); return res; }
        await verifyTodayClub(pin);
        if (!isCurrent()) return scopeDenied();
        return res;
      } catch { actor.rejected?.(); return scopeDenied(); }
    }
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
