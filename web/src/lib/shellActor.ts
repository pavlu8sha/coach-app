// Auth events invalidate UI identity synchronously; only getUser may confirm what to render.
export type ShellSession = { user?: { id?: string } } | null;

export function createShellActor() {
  let expected: string | null | undefined;
  let version = 0;
  let opened = false;
  let controller = new AbortController();
  const listeners = new Set<() => void>();
  return {
    version: () => version,
    signal: () => controller.signal,
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => { listeners.delete(fn); };
    },
    expected: () => expected,
    /** Профиль этого открытия хотя бы раз подтвержден: дальше приложение считается открытым. */
    opened: () => opened,
    isCurrent: (key: number) => version === key,
    /** Тот же аккаунт, другой клуб: экран и незавершенные запросы прежнего клуба больше не действуют. */
    renew(key: number) {
      if (key !== version || !expected) return false;
      version += 1;
      controller.abort();
      controller = new AbortController();
      listeners.forEach(fn => fn());
      return true;
    },
    confirm(id: string, key: number) {
      if (key !== version || (expected !== undefined && expected !== id)) return false;
      expected = id;
      opened = true;
      return true;
    },
    observe(event: string, session: ShellSession) {
      const id = session?.user?.id;
      // A token/metadata refresh with the same UID is not a fresh account or role.
      const next = event === 'SIGNED_OUT' ? null : id || (event === 'INITIAL_SESSION' ? null : undefined);
      if (next === undefined || next === expected) return false;
      const firstIdentity = expected === undefined && next !== null;
      expected = next;
      if (firstIdentity) return false;
      version += 1;
      controller.abort();
      controller = new AbortController();
      listeners.forEach(fn => fn());
      return true;
    },
  };
}

export type ShellActor = ReturnType<typeof createShellActor>;
