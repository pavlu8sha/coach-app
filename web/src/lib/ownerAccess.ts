import { createContext, useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import { supabase } from './supabase';

// Право владельца клуба — только ответ owner_me() (0240). Область принадлежит
// подтвержденному Shell: аккаунт, клуб, роль и поколение, а не всему модулю.
export interface OwnerAccessScope { current: () => boolean }
export const OwnerAccessContext = createContext<OwnerAccessScope | null>(null);

function createStore(scope: OwnerAccessScope) {
  let known = false;
  let pending = false;
  let revision = 0;
  const listeners = new Set<() => void>();
  const snapshot = () => scope.current() && known;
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
      const publish = (ok: boolean) => {
        if (attempt !== revision || !scope.current()) return;
        pending = false;
        known = ok;
        listeners.forEach(fn => fn());
      };
      void (async () => {
        try {
          const r = await supabase.rpc('owner_me');
          publish(!r.error && (r.data as { is_owner?: unknown } | null)?.is_owner === true);
        } catch { publish(false); }
      })();
    },
  };
}

let stores = new WeakMap<OwnerAccessScope, ReturnType<typeof createStore>>();
export const resetOwnerAccess = () => { stores = new WeakMap(); };

export function useIsOwner(): boolean {
  const provided = useContext(OwnerAccessContext);
  // Изолированный экран вне Shell не наследует результат другого экземпляра.
  const local = useMemo<OwnerAccessScope>(() => ({ current: () => true }), []);
  const scope = provided ?? local;
  let store = stores.get(scope);
  if (!store) { store = createStore(scope); stores.set(scope, store); }
  const owner = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot);
  useEffect(() => { store.refresh(); }, [store]);
  return owner;
}
