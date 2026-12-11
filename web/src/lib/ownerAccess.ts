import { useEffect, useState } from 'react';
import { supabase } from './supabase';

// Право владельца клуба (#269): ответ owner_me() (0240). Решает сервер; экран только решает, показывать ли пункт «Поступления».
// Запомненный ответ дает пункту верное состояние с первого кадра (без прыжка списка), свежий ответ его тихо обновляет.
let known: boolean | null = null;
export const resetOwnerAccess = () => { known = null; };

export function useIsOwner(): boolean {
  const [owner, setOwner] = useState<boolean>(known ?? false);
  useEffect(() => {
    let live = true;
    void supabase.rpc('owner_me').then(r => {
      const ok = !r.error && (r.data as { is_owner?: unknown } | null)?.is_owner === true;
      known = ok;
      if (live) setOwner(ok);
    }, () => { if (live) setOwner(known ?? false); });
    return () => { live = false; };
  }, []);
  return owner;
}
