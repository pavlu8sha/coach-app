import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createGroupOrder, defaultGroupOrder } from './coach';
import { supabase } from './supabase';
import { settingsClub } from './settingWrite';

type Source = {
  order: typeof defaultGroupOrder;
  apply: (clubId: string, value: string) => void;
  refresh: () => void;
};

const alwaysCurrent = () => true;
const noop = () => {};
export const GroupOrderContext = createContext<Source>({ order: defaultGroupOrder, apply: noop, refresh: noop });
export const useGroupOrder = () => useContext(GroupOrderContext).order;
export const useApplyGroupOrder = () => useContext(GroupOrderContext).apply;
export const useRefreshGroupOrder = () => useContext(GroupOrderContext).refresh;

// Один экземпляр на оболочку. Снимки редактора не копируются в контекст:
// только подтвержденная запись и свежий запрос этого источника.
export function useGroupOrderSource(uid: string | null, clubId: string | null, isActorCurrent = alwaysCurrent, resolveClub = settingsClub): Source {
  const scope = useMemo(() => ({ uid, clubId }), [uid, clubId]);
  const [saved, setSaved] = useState<{ scope: typeof scope; value: string } | null>(null);
  const revision = useRef(0);
  const current = useRef<typeof scope | null>(scope);
  useLayoutEffect(() => {
    current.current = scope;
    return () => { current.current = null; revision.current++; };
  }, [scope]);
  const isCurrent = useCallback(() => current.current === scope && !!scope.uid && isActorCurrent(), [scope, isActorCurrent]);
  const refresh = useCallback(() => {
    if (!isCurrent()) return;
    const start = ++revision.current;
    const valid = () => isCurrent() && revision.current === start;
    void (async () => {
      try {
        const club = await resolveClub();
        if (!valid()) return;
        if (club.error || !club.id || (scope.clubId && scope.clubId !== club.id)) return setSaved(null);
        const id = club.id;
        const r = await supabase.from('club_settings').select('value')
          .eq('club_id', id).eq('key', 'groups.order').eq('scope', '').maybeSingle();
        if (!valid()) return;
        // Та же серверная идентификация после ответа: изменение клуба того же
        // аккаунта не обязательно создает новый actor epoch.
        const after = await resolveClub();
        if (!valid()) return;
        if (r.error || after.error || after.id !== id) return setSaved(null);
        setSaved({ scope, value: r.data?.value ?? '' });
      } catch {
        if (valid()) setSaved(null);
      }
    })();
  }, [scope, isCurrent, resolveClub]);
  const apply = useCallback((id: string, value: string) => {
    if (!isCurrent() || (scope.clubId && scope.clubId !== id)) return;
    const start = ++revision.current;
    const valid = () => isCurrent() && revision.current === start;
    void (async () => {
      try {
        const club = await resolveClub();
        if (!valid()) return;
        if (club.error || club.id !== id) return setSaved(null);
        setSaved({ scope, value });
      } catch {
        if (valid()) setSaved(null);
      }
    })();
  }, [scope, isCurrent, resolveClub]);
  useEffect(() => { refresh(); }, [refresh]);
  const value = saved?.scope === scope ? saved.value : '';
  const order = useMemo(() => value ? createGroupOrder(value) : defaultGroupOrder, [value]);
  return useMemo(() => ({ order, apply, refresh }), [order, apply, refresh]);
}
