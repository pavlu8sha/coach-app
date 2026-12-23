import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { supabase } from './supabase';
import { diaryRequest, useDiaryAuthorization } from './diaryAuthorization';
import { useNav, useNavStore } from '../nav';
import { BackNav } from '../ui/nav';
import { lang, tr } from '../i18n';

export type Body = Record<string, unknown>;
export function shortDate(day: string) {
  return day
    ? new Date(day + 'T12:00:00Z').toLocaleDateString(lang(), { day: 'numeric', month: 'short', timeZone: 'Asia/Tbilisi' })
    : '';
}
/** Дни сбора подряд, оба края включены. */
export function campDays(start: string, end: string) {
  const days: string[] = [];
  for (let t = Date.parse(start + 'T12:00:00Z'); t <= Date.parse(end + 'T12:00:00Z') && days.length < 60; t += 86400000) {
    days.push(new Date(t).toISOString().slice(0, 10));
  }
  return days;
}
/** Выбор дня кнопками: день недели и число. */
export function DiaryDays({ days, value, today, onPick }: { days: string[]; value: string; today?: string; onPick: (day: string) => void }) {
  return (
    <div className="cd-days" role="group" aria-label={tr('Дата')}>
      {days.map(day => (
        <button key={day} type="button" aria-pressed={day === value} aria-label={shortDate(day)}
          className={today && day > today ? 'later' : undefined} onClick={() => onPick(day)}>
          <small>{new Date(day + 'T12:00:00Z').toLocaleDateString(lang(), { weekday: 'short', timeZone: 'Asia/Tbilisi' })}</small>
          {Number(day.slice(8))}
        </button>
      ))}
    </div>
  );
}
export function DiaryBack() {
  const nav = useNav();
  return <BackNav managed onBack={() => nav.back()} />;
}
export function useDiaryScope() {
  const store = useNavStore();
  useSyncExternalStore(store.subscribe, store.getVersion, store.getVersion);
  return store.getScope();
}

/**
 * Данные дневника. При смене аккаунта, области навигации, сбора или режима прежние данные исчезают сразу.
 * Повторное чтение того же дневника идет тихо: данные остаются на экране, пока сервер не откажет в доступе.
 */
export function useDiary<T>(rpc: string, cid?: string, enabled = true) {
  const store = useNavStore();
  const scope = useDiaryScope();
  const actor = scope.split(':')[0];
  const [tick, bump] = useState(0);
  const key = JSON.stringify([scope, rpc, cid, enabled]);
  const currentKey = useRef(key);
  currentKey.current = key;
  const generation = useMemo(() => ({}), [key]);
  const currentGeneration = useRef(generation);
  currentGeneration.current = generation;
  const mounted = useRef(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const [result, setResult] = useState<{ generation: object; tick: number; data?: T; failed?: boolean }>();
  const viewCurrent = () => mounted.current && enabled && !!actor && store.getScope() === scope &&
    currentKey.current === key && currentGeneration.current === generation;
  const authorization = useDiaryAuthorization(actor, generation, viewCurrent);
  const isCurrent = authorization.current;
  const request = async (name: string, args: Body) => {
    const pinned = await authorization.start();
    return await diaryRequest(pinned, () => supabase.rpc(name, args));
  };
  const reload = useCallback(() => bump(n => n + 1), []);
  useEffect(() => {
    const resume = () => { if (document.visibilityState === 'visible') reload(); };
    window.addEventListener('focus', reload);
    document.addEventListener('visibilitychange', resume);
    return () => { window.removeEventListener('focus', reload); document.removeEventListener('visibilitychange', resume); };
  }, [reload]);
  useEffect(() => {
    if (!enabled || !actor) return;
    let live = true;
    let denied = false;
    void (async () => {
      try {
        if (!live || !isCurrent()) throw Error();
        const r = await request(rpc, cid ? { cid } : {});
        if (!live || !isCurrent()) return;
        denied = r.error?.code === '42501';
        const after = await supabase.auth.getUser();
        if (!after.error && after.data.user?.id !== actor) denied = true;
        if (after.error || denied || r.error || r.data == null) throw Error();
        if (live && isCurrent()) setResult({ generation, tick, data: r.data as T });
      } catch {
        // Отказ в доступе убирает данные. Сбой связи оставляет прежние и показывает, что они не обновились.
        if (live && isCurrent()) setResult(prev => ({ generation, tick, failed: true, data: !denied && prev?.generation === generation ? prev.data : undefined }));
      }
    })();
    return () => { live = false; };
  }, [store, scope, actor, key, rpc, cid, enabled, tick]);
  const own = result?.generation === generation && isCurrent() ? result : undefined;
  const data = own?.data;
  const failed = !!own?.failed && own.tick === tick;
  const status = failed ? (
    <div role="alert">
      {data ? tr('Нет связи. Показаны прежние данные.') : tr('Не удалось загрузить дневник')}
      <button type="button" className="ks-btn secondary" onClick={reload}>{tr('Повторить')}</button>
    </div>
  ) : <p role="status">{tr('Загрузка…')}</p>;
  return { data, status, failed, reload, refreshing: own?.tick !== tick, isCurrent, actor, request };
}
