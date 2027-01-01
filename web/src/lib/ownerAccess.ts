import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import { supabase } from './supabase';

// Право владельца клуба — только ответ owner_me() (0240). Область принадлежит
// подтвержденному Shell: аккаунт, клуб, роль и поколение, а не всему модулю.
export interface OwnerAccessScope { current: () => boolean }
export const OwnerAccessContext = createContext<OwnerAccessScope | null>(null);

// is_owner answers whether there is any active grant. Club actions require
// membership in the server's club_ids list, not merely a grant elsewhere.
export interface OwnerAccess { isOwner: boolean; clubIds: readonly string[] }
const DENIED: OwnerAccess = { isOwner: false, clubIds: [] };
function parseAccess(data: unknown): OwnerAccess {
  const r = data as { is_owner?: unknown; club_ids?: unknown } | null;
  if (r?.is_owner !== true) return DENIED;
  const ids = r.club_ids;
  const valid = Array.isArray(ids) && ids.every(id => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id));
  return { isOwner: true, clubIds: valid ? [...ids] : [] };
}
export const ownsClub = (access: OwnerAccess, clubId: string | null | undefined): boolean =>
  access.isOwner && !!clubId && access.clubIds.includes(clubId);

function createStore(scope: OwnerAccessScope) {
  let known = DENIED;
  let pending = false;
  let revision = 0;
  const listeners = new Set<() => void>();
  const snapshot = () => scope.current() ? known : DENIED;
  return {
    snapshot,
    subscribe(fn: () => void) {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
        // Запрос покинутого экрана не может обновить даже запомненный ответ.
        if (!listeners.size) { revision++; pending = false; }
      };
    },
    refresh() {
      if (!scope.current() || pending) return;
      pending = true;
      const attempt = ++revision;
      const publish = (access: OwnerAccess) => {
        if (attempt !== revision || !scope.current()) return;
        pending = false;
        known = access;
        listeners.forEach(fn => fn());
      };
      void (async () => {
        try {
          const r = await supabase.rpc('owner_me');
          publish(r.error ? DENIED : parseAccess(r.data));
        } catch { publish(DENIED); }
      })();
    },
  };
}

let stores = new WeakMap<OwnerAccessScope, ReturnType<typeof createStore>>();
export const resetOwnerAccess = () => { stores = new WeakMap(); };

export function useOwnerAccess(): OwnerAccess {
  const provided = useContext(OwnerAccessContext);
  // Изолированный экран вне Shell не наследует результат другого экземпляра.
  const local = useMemo<OwnerAccessScope>(() => ({ current: () => true }), []);
  const scope = provided ?? local;
  let store = stores.get(scope);
  if (!store) { store = createStore(scope); stores.set(scope, store); }
  const access = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  useEffect(() => { store.refresh(); }, [store]);
  return access;
}

export const useIsOwner = (): boolean => useOwnerAccess().isOwner;
export const useOwnsClub = (clubId: string | null | undefined): boolean => ownsClub(useOwnerAccess(), clubId);
