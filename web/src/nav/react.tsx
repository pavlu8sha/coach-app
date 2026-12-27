import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { backStack } from './backStack';
import { dirtyGuard } from './dirtyGuard';
import { restorableEntry } from './restore';
import { buildSnapshot, loadSnapshot, localDay, saveSnapshot, specKey, validateValue, type PersistSpec } from './storage';
import { NavStore, type NavEntry } from './store';

interface Ctx {
  store: NavStore;
  specs: Map<string, PersistSpec>;
}
const NavCtx = createContext<Ctx | null>(null);
const EntryCtx = createContext<{ root: string; index: number } | null>(null);

/** Корень навигации приложения: один на сеанс, создается над оболочкой. `initial` — раздел, который открыт сразу. */
export function NavProvider({ initial, children }: { initial: string; children: ReactNode }) {
  const [ctx] = useState<Ctx>(() => {
    const store = new NavStore();
    store.selectRoot(initial);
    return { store, specs: new Map() };
  });
  useNavPersistence(ctx);
  return <NavCtx.Provider value={ctx}>{children}</NavCtx.Provider>;
}

/** Запись состояния на диск: после изменений (с задержкой) и при уходе страницы в фон. Пока область не задана, не пишем. */
function useNavPersistence({ store, specs }: Ctx) {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const write = () => {
      timer = null;
      const scope = store.getScope();
      const i = scope.indexOf(':');
      if (i <= 0) return;
      saveSnapshot(scope.slice(0, i), scope.slice(i + 1), buildSnapshot(store.exportState(), specs));
    };
    const unsub = store.subscribe(() => {
      if (timer === null) timer = setTimeout(write, 300);
    });
    const flush = () => {
      if (timer !== null) clearTimeout(timer);
      write();
    };
    const onHide = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', flush);
    return () => {
      unsub();
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', flush);
      if (timer !== null) clearTimeout(timer);
    };
  }, [store, specs]);
}

// Вне NavProvider (изолированные тесты экранов, предпросмотр компонентов) экраны работают на общем «отдельном» хранилище.
// В приложении App всегда оборачивает экраны в NavProvider и NavRoot, поэтому здесь оно не используется.
const DETACHED_ROOT = 'detached';
const detached: Ctx = { store: new NavStore(), specs: new Map() };
detached.store.selectRoot(DETACHED_ROOT);
/** Сбросить отдельное хранилище (между тестами). */
export function resetDetachedNav() {
  detached.store.reset();
  detached.store.selectRoot(DETACHED_ROOT);
  detached.specs.clear();
}

function useCtx(): Ctx {
  return useContext(NavCtx) ?? detached;
}
export const useNavStore = (): NavStore => useCtx().store;

function useVersion(store: NavStore) {
  return useSyncExternalStore(store.subscribe, store.getVersion, store.getVersion);
}

/** Активный раздел и переключение. Повторный выбор активного раздела ничего не меняет. */
export function useActiveRoot<T extends string>(fallback: T): [T, (r: T) => void] {
  const store = useNavStore();
  useVersion(store);
  const select = useCallback((r: T) => store.selectRoot(r), [store]);
  return [(store.getActive() as T | null) ?? fallback, select];
}

/** Область состояния (пользователь + режим). При смене стеки очищаются. */
export function useNavScope(scope: string | null, opts?: { allowRoot: (root: string) => boolean }): boolean {
  const store = useNavStore();
  const allow = useRef(opts?.allowRoot);
  allow.current = opts?.allowRoot;
  useVersion(store);
  useEffect(() => {
    if (scope === null) return;
    store.setScope(scope);
    // Восстановление после перезагрузки — один раз за запуск и до первого показа экранов (см. ready)
    if (!store.hasRestored()) {
      const i = scope.indexOf(':');
      const snap = i > 0 ? loadSnapshot(scope.slice(0, i), scope.slice(i + 1)) : null;
      store.hydrate(snap, { allowRoot: allow.current ?? (() => true), restorable: restorableEntry, today: localDay() });
    }
  }, [store, scope]);
  // true: область применена и состояние поднято; до этого оболочка показывает заставку, чтобы экраны не открылись с пустыми фильтрами
  return scope === null || (store.getScope() === scope && store.hasRestored());
}

/** Выход из аккаунта: сбросить состояние навигации. */
export function useResetNav(): () => void {
  const store = useNavStore();
  return useCallback(() => store.reset(), [store]);
}

/**
 * Экран-корень раздела. Показывается только для активного раздела. Делает три вещи:
 * вешает «Назад» на каждый вложенный экран стека, восстанавливает прокрутку верхнего экрана и задает контекст для useNavState.
 * manualScroll: экран сам вызывает useRestoreScroll(ready) после загрузки данных.
 */
export function NavRoot({ root, manualScroll, children }: { root: string; manualScroll?: boolean; children: ReactNode }) {
  const store = useNavStore();
  useVersion(store);
  const entries = store.entries(root);
  return (
    <EntryCtx.Provider value={{ root, index: entries.length - 1 }}>
      {entries.slice(1).map(e => (
        <EntryBack key={e.id} root={root} />
      ))}
      {!manualScroll && <AutoScroll />}
      {children}
    </EntryCtx.Provider>
  );
}

function AutoScroll() {
  useRestoreScroll(true);
  return null;
}

// Один вложенный экран = один обработчик «Назад» (и одна запись истории браузера).
function EntryBack({ root }: { root: string }) {
  const store = useNavStore();
  useEffect(() => backStack().register(() => dirtyGuard.leave(() => void store.back(root))), [store, root]);
  return null;
}

/** Явно указать, к какому экрану стека относится содержимое (когда родитель остается смонтированным при открытии вложенного). */
export function NavEntry({ index, children }: { index: number; children: ReactNode }) {
  const cur = useContext(EntryCtx);
  if (!cur) throw new Error('Навигация: NavEntry вне NavRoot');
  return <EntryCtx.Provider value={{ root: cur.root, index }}>{children}</EntryCtx.Provider>;
}

function useEntryCtx(store: NavStore) {
  const e = useContext(EntryCtx);
  return e ?? { root: DETACHED_ROOT, index: store.entries(DETACHED_ROOT).length - 1 };
}

/** Запись стека раздела по имени экрана (для экранов, которые остаются «под» вложенными: родитель находит свою запись выше по стеку). */
export function useSubEntry(screen: string) {
  const nav = useNav();
  return nav.entries.find(e => e.screen === screen) ?? null;
}

/** Стек текущего раздела и действия над ним. */
export function useNav() {
  const store = useNavStore();
  const { root } = useEntryCtx(store);
  useVersion(store);
  const entries: NavEntry[] = store.entries(root);
  const backToRoot = useCallback(() => store.backToRoot(root), [store, root]);
  const push = useCallback((screen: string, params?: Record<string, string>) => store.push(root, { screen, params }), [store, root]);
  const back = useCallback(() => store.back(root), [store, root]);
  return { root, entries, top: entries[entries.length - 1], depth: entries.length, push, back, backToRoot };
}

/**
 * Как useState, но значение живет в записи стека и возвращается при «Назад» и при повторном входе в раздел.
 * На диск попадает только поле с объявленным persist (белый список); без него значение хранится лишь в памяти.
 * Для строки поиска persist не задаем: в ней могут быть имена детей.
 */
export function useNavState<T>(key: string, initial: T, opts?: { persist?: PersistSpec; entry?: number }): [T, (v: T | ((prev: T) => T)) => void] {
  const { store, specs } = useCtx();
  const cur = useEntryCtx(store);
  const root = cur.root;
  // entry: 0 — состояние списка, когда сам экран остается смонтированным при открытии вложенного (карточка поверх списка)
  const index = opts?.entry ?? cur.index;
  useVersion(store);
  const raw = store.getUi<T>(root, index, key);
  // значение из хранилища проверяется еще раз по объявленному правилу: испорченное или устаревшее заменяется начальным
  const stored = raw !== undefined && opts?.persist && store.isFromDisk(root, index, key) && !validateValue(opts.persist, raw) ? undefined : raw;
  const value = stored === undefined ? initial : stored;
  const screen = store.entries(root)[index]?.screen;
  if (opts?.persist && screen) specs.set(specKey(root, screen, key), opts.persist);
  const set = useCallback(
    (v: T | ((prev: T) => T)) => {
      const prev = (store.getUi<T>(root, index, key) ?? initial) as T;
      store.setUi(root, index, key, typeof v === 'function' ? (v as (p: T) => T)(prev) : v);
    },
    // initial — только запасное значение первого чтения
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store, root, index, key],
  );
  return [value, set];
}

/** Реестр объявленных полей для сериализации. */
export const useNavSpecs = (): ReadonlyMap<string, PersistSpec> => useCtx().specs;

export const prefersReducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** Повторный выбор текущего раздела не меняет стек и отменяет отложенное восстановление позиции. */
export function scrollActiveTop(): void {
  window.dispatchEvent(new Event('ks:scroll-to-top'));
  window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'instant' : 'smooth' });
}

/** Экран-режим, открытый посреди прокрученной страницы, показывается с начала, без анимации. */
export const showScreenTop = () => { window.scrollTo(0, 0); }; // без возврата: в свежем Chromium scrollTo отдает Promise, и useEffect принял бы его за функцию очистки

/**
 * Вернуть прокрутку экрана, на которой пользователь ушел. Ждет ready (данные загружены), чтобы экран не открывался сверху.
 * Если пользователь начал прокручивать сам, восстановление прекращается. Новый экран (позиция 0) открывается сверху.
 */
export function useRestoreScroll(ready = true) {
  const store = useNavStore();
  const { root, index } = useEntryCtx(store);
  const id = store.entries(root)[index]?.id;
  useLayoutEffect(() => {
    if (!ready) return;
    const target = store.getScroll(root, index);
    let raf = 0;
    let tries = 0;
    let stopped = false;
    const events = ['wheel', 'touchstart', 'keydown', 'mousedown', 'ks:scroll-to-top'] as const;
    const stop = () => {
      stopped = true;
      cancelAnimationFrame(raf);
      events.forEach(ev => window.removeEventListener(ev, stop));
    };
    const attempt = () => {
      if (stopped) return;
      if (Math.abs(window.scrollY - target) > 1) window.scrollTo(0, target);
      // страница может быть еще короче нужной высоты (данные догружаются): повторяем до ~1,5 с
      if (Math.abs(window.scrollY - target) <= 1 || ++tries >= 90) return stop();
      raf = requestAnimationFrame(attempt);
    };
    events.forEach(ev => window.addEventListener(ev, stop, { passive: true, once: true }));
    attempt();
    return stop;
  }, [ready, root, id, index, store]);
}
