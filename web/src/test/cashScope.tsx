import { useState, type PropsWithChildren } from 'react';
import { CashMutationScope } from '../lib/cashMutationScope';
import { fake } from './fakeSupabase';

export function CashTestScope({ children }: PropsWithChildren) {
  const [scope] = useState(() => {
    const id = fake.user?.id ?? null;
    return { id, current: () => (fake.user?.id ?? null) === id, signal: new AbortController().signal };
  });
  return <CashMutationScope.Provider value={scope}>{children}</CashMutationScope.Provider>;
}
