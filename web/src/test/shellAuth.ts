import { act } from '@testing-library/react';
import { fake, supabase } from './fakeSupabase';

type Session = { user: { id: string } } | null;
type Listener = (event: string, session: Session) => void;

/** Synthetic Supabase auth events through the real application subscription. */
export function mockShellAuth() {
  const old = supabase.auth.onAuthStateChange;
  const listeners = new Set<Listener>();
  supabase.auth.onAuthStateChange = (fn: Listener) => {
    listeners.add(fn);
    queueMicrotask(() => {
      if (listeners.has(fn)) fn('INITIAL_SESSION', fake.user ? { user: fake.user } : null);
    });
    return { data: { subscription: { unsubscribe: () => listeners.delete(fn) } } };
  };
  return {
    async change(event: string, id: string | null) {
      await act(async () => {
        fake.user = id ? { id } : null;
        for (const fn of listeners) fn(event, fake.user ? { user: fake.user } : null);
      });
    },
    restore() {
      if (old) supabase.auth.onAuthStateChange = old;
      else delete supabase.auth.onAuthStateChange;
    },
  };
}
