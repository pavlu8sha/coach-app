import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createGroupOrder, defaultGroupOrder } from './coach';
import { supabase } from './supabase';

type Source = {
  order: typeof defaultGroupOrder;
  apply: (clubId: string, value: string) => void;
};

export const GroupOrderContext = createContext<Source>({ order: defaultGroupOrder, apply: () => {} });
export const useGroupOrder = () => useContext(GroupOrderContext).order;
export const useApplyGroupOrder = () => useContext(GroupOrderContext).apply;

// Один экземпляр на оболочку приложения. При смене профиля прежний порядок
// не участвует даже в первом рендере до завершения нового запроса.
export function useGroupOrderSource(uid: string | null, clubId: string | null): Source {
  const scope = useMemo(() => ({ uid, clubId }), [uid, clubId]);
  const [saved, setSaved] = useState<{ scope: typeof scope; value: string } | null>(null);
  const revision = useRef(0);
  const current = useRef(scope);
  // Не принимаем завершение записи от редактора предыдущего профиля.
  useLayoutEffect(() => { current.current = scope; }, [scope]);
  const apply = useCallback((id: string, value: string) => {
    if (current.current !== scope || !scope.uid || (scope.clubId && id !== scope.clubId)) return;
    revision.current++;
    setSaved({ scope, value });
  }, [scope]);

  useEffect(() => {
    if (!scope.uid) return;
    let live = true;
    const start = revision.current;
    void (async () => {
      try {
        let id = scope.clubId;
        if (!id) {
          const clubs = await supabase.from('clubs').select('id').limit(2);
          if (!live || clubs.error || clubs.data?.length !== 1) return;
          id = clubs.data[0].id;
        }
        const r = await supabase.from('club_settings').select('value')
          .eq('club_id', id).eq('key', 'groups.order').eq('scope', '').maybeSingle();
        // Подтвержденная настройка из редактора новее начального чтения.
        if (live && !r.error && revision.current === start) setSaved({ scope, value: r.data?.value ?? '' });
      } catch {
        // Порядок отображения необязателен. Оставляем стандартную сортировку.
      }
    })();
    return () => { live = false; };
  }, [scope]);

  const value = saved?.scope === scope ? saved.value : '';
  const order = useMemo(() => value ? createGroupOrder(value) : defaultGroupOrder, [value]);
  return useMemo(() => ({ order, apply }), [order, apply]);
}
