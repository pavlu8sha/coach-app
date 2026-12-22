import { createContext, useCallback, useContext, useLayoutEffect, useRef } from 'react';
import { tr } from '../i18n';
import { supabase } from './supabase';

export type CashMutationActor = { id: string | null; current: () => boolean; signal: AbortSignal };
export const CashMutationScope = createContext<CashMutationActor | null>(null);
export const cashActorChangedText = () => tr('Не удалось подтвердить вход. Закройте приложение и откройте его заново.');
export class CashActorChanged extends Error {
  constructor() { super(cashActorChangedText()); }
}
export type CashAuthorization = { actor: string; token: string; signal: AbortSignal; current: () => boolean };

export function assertCashCurrent(auth?: CashAuthorization) {
  if (auth && (!auth.current() || auth.signal.aborted)) throw new CashActorChanged();
}
export function requireCashAuthorization(auth: CashAuthorization | undefined): CashAuthorization {
  if (!auth) throw new CashActorChanged();
  assertCashCurrent(auth);
  return auth;
}
type Bindable<B> = {setHeader(n: string, v: string): B; abortSignal(s: AbortSignal): B};
export function bindCash<B extends Bindable<B>>(auth: CashAuthorization | undefined, builder: B): B {
  if (!auth) return builder; // legacy non-CashDesk callers only
  assertCashCurrent(auth);
  return builder.setHeader('Authorization', `Bearer ${auth.token}`).abortSignal(auth.signal);
}
export function cashRequest<B extends Bindable<B>>(auth: CashAuthorization, create: () => B): B {
  const valid = requireCashAuthorization(auth);
  return bindCash(valid, create());
}
export function useCashAuthorization(lifetimeKey = '') {
  const scope = useContext(CashMutationScope);
  const lifetime = useRef<AbortController | null>(null);
  // Layout cleanup is synchronous on route/card departure, before passive effects
  // and any deferred continuation can dispatch a new mutation.
  useLayoutEffect(() => {
    const next = new AbortController();
    lifetime.current = next;
    const abort = () => next.abort();
    if (scope?.signal.aborted) abort();
    else scope?.signal.addEventListener('abort', abort, { once: true });
    return () => {
      scope?.signal.removeEventListener('abort', abort);
      abort();
      if (lifetime.current === next) lifetime.current = null;
    };
  }, [scope, lifetimeKey]);
  const current = useCallback(() => Boolean(scope?.id && lifetime.current && !lifetime.current.signal.aborted && !scope.signal.aborted && scope.current()), [scope, lifetimeKey]);
  const start = useCallback(async (): Promise<CashAuthorization> => {
    const instance = lifetime.current;
    const isCurrent = () => Boolean(instance && instance === lifetime.current && !instance.signal.aborted && current());
    if (!scope?.id || !instance || !isCurrent()) throw new CashActorChanged();
    const { data, error } = await supabase.auth.getSession();
    const session = data.session;
    if (!isCurrent() || error || session?.user?.id !== scope.id || !session.access_token) throw new CashActorChanged();
    return { actor: scope.id, token: session.access_token, signal: instance.signal, current: isCurrent };
  }, [scope, current]);
  // Capture generation at click, so changing player/card/date before a dialog's
  // continuation runs cannot authorize that old action under the new lifetime.
  const capture = useCallback(() => {
    const instance = lifetime.current;
    return () => Boolean(instance && instance === lifetime.current && !instance.signal.aborted && current());
  }, [current]);
  return { current, start, capture };
}
