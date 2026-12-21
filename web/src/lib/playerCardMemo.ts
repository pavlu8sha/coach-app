import { useCallback, useLayoutEffect, useRef } from 'react';

type Slot<T> = { token: symbol; value?: T };
export const playerMemoSlot = <T>(): Slot<T> => ({ token: Symbol() });
let epoch = 0;

/** One verified staff route. Its snapshots never outlive that route or its identity. */
export function createPlayerCardMemoScope(uid: string, clubId: string | null) {
  const values = new Map<symbol, Map<string, unknown>>();
  let valid = true;
  return {
    uid, clubId, epoch: ++epoch,
    active: () => valid,
    allows: (playerClub?: string | null) => valid && !!clubId && clubId === playerClub,
    read<T>(slot: Slot<T>, id: string): T | undefined {
      return valid ? values.get(slot.token)?.get(id) as T | undefined : undefined;
    },
    write<T>(slot: Slot<T>, id: string, value: T) {
      if (!valid) return;
      let rows = values.get(slot.token);
      if (!rows) { rows = new Map(); values.set(slot.token, rows); }
      rows.set(id, value);
    },
    forget(id: string) { for (const rows of values.values()) rows.delete(id); },
    revoke() { valid = false; values.clear(); },
  };
}

export type PlayerCardMemoScope = ReturnType<typeof createPlayerCardMemoScope>;

export function usePlayerMemoViewActive(scope?: PlayerCardMemoScope) {
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, [scope]);
  return useCallback(() => mounted.current && (!scope || scope.active()), [scope]);
}
