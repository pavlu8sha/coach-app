// Заявки на сборы вошедшего человека (camp_my_applications, 0480). Кэша нет: при смене пользователя показывать нечего чужого.
import { useCallback, useEffect, useState } from 'react';
import { supabase } from './supabase';

export interface CampApplication {
  id: string; camp_id: string; camp_name: string; starts_on: string | null; ends_on: string | null;
  child_name: string; tariff_name: string | null; state: string; decision_note: string | null; created_at: string;
}
export type CampApplicationsState = CampApplication[] | 'loading' | 'error';

/** active: загружать только когда экран виден; повторная загрузка при возврате на него. */
export function useCampApplications(active = true): { apps: CampApplicationsState; reload: () => void } {
  const [apps, setApps] = useState<CampApplicationsState>('loading');
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!active) return;
    let live = true;
    void (async () => {
      let next: CampApplicationsState = 'error';
      try {
        const r = await supabase.rpc('camp_my_applications');
        if (r.error) next = r.error.code === 'PGRST202' ? [] : 'error'; // функции еще нет: раздела нет
        else next = (r.data ?? []) as CampApplication[];
      } catch { /* сбой сети: 'error' */ }
      if (live) setApps(next);
    })();
    return () => { live = false; };
  }, [active, n]);
  const reload = useCallback(() => { setApps('loading'); setN(x => x + 1); }, []);
  return { apps, reload };
}
