import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { telegramHaptic } from '../lib/telegram';
import { backStack, dirtyGuard, NavRoot, prefersReducedMotion, scrollActiveTop, useNavStore } from '../nav';
import { BottomNav } from './components';
import { editableTarget, hasOpenDialog, interactiveTarget, observeMobileTabSwipe } from './mobileTabSwipe';

function selectedText() {
  if (window.getSelection()?.toString()) return true;
  const focused = document.activeElement;
  return (focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement)
    && focused.selectionStart !== null && focused.selectionEnd !== null && focused.selectionEnd > focused.selectionStart;
}
const pageScroll = () => document.scrollingElement ?? document.documentElement;
// Поля, у которых на телефоне открывается клавиатура (флажки, кнопки и списки ее не открывают; дата и время открывают барабан).
const NO_KEYBOARD = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'image', 'file', 'range', 'color', 'hidden', 'date', 'time', 'datetime-local', 'month', 'week']);
export function typingField(el: Element | null): el is HTMLElement {
  if (el instanceof HTMLInputElement) return !NO_KEYBOARD.has(el.type) && !el.readOnly && !el.disabled;
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
  return el instanceof HTMLElement && el.isContentEditable;
}
/** Ручки выделения и лупа iOS выходят за края поля: касание рядом с полем не считаем жестом «вне поля» (#1328). */
const NEAR_FIELD = 32;
function nearField(field: HTMLElement, x: number, y: number) {
  const r = field.getBoundingClientRect();
  if (!r.width && !r.height) return false;
  return x >= r.left - NEAR_FIELD && x <= r.right + NEAR_FIELD && y >= r.top - NEAR_FIELD && y <= r.bottom + NEAR_FIELD;
}

interface ScrollTouch { id: number; x: number; y: number; scroll: number; field: HTMLElement; vertical: boolean }

/** Никакого preventDefault: решение принимает браузер/Telegram, мы только наблюдаем фактическую прокрутку документа. */
function observeKeyboardScroll(content: HTMLElement) {
  let state: ScrollTouch | null = null;
  const cancel = () => { state = null; };
  const start = (e: TouchEvent) => {
    cancel();
    const target = e.target;
    const field = document.activeElement;
    if (e.touches.length !== 1 || !(target instanceof Element) || target.closest(interactiveTarget)
      || !(field instanceof HTMLElement) || !content.contains(field) || !field.matches(editableTarget)
      || selectedText() || hasOpenDialog()) return;
    const t = e.touches[0];
    if (nearField(field, t.clientX, t.clientY)) return;
    state = { id: t.identifier, x: t.clientX, y: t.clientY, scroll: pageScroll().scrollTop, field, vertical: false };
  };
  const move = (e: TouchEvent) => {
    if (!state || e.touches.length !== 1 || e.touches[0].identifier !== state.id) return cancel();
    const t = e.touches[0];
    const dx = Math.abs(t.clientX - state.x), dy = Math.abs(t.clientY - state.y);
    if (dx >= 12 && dx >= dy) return cancel();
    state.vertical ||= dy >= 24 && dy >= dx * 1.5;
  };
  const end = (e: TouchEvent) => {
    const from = state;
    cancel();
    if (!from?.vertical || e.touches.length || document.activeElement !== from.field
      || hasOpenDialog() || selectedText()) return;
    const t = Array.from(e.changedTouches).find(touch => touch.identifier === from.id);
    if (!t) return;
    const dx = Math.abs(t.clientX - from.x), dy = from.y - t.clientY;
    if (Math.abs(dy) < 24 || Math.abs(dy) < dx * 1.5) return;
    if ((pageScroll().scrollTop - from.scroll) * Math.sign(dy) >= 8) from.field.blur();
  };
  content.addEventListener('touchstart', start, { passive: true });
  content.addEventListener('touchmove', move, { passive: true });
  content.addEventListener('touchend', end, { passive: true });
  content.addEventListener('touchcancel', cancel, { passive: true });
  return () => {
    content.removeEventListener('touchstart', start);
    content.removeEventListener('touchmove', move);
    content.removeEventListener('touchend', end);
    content.removeEventListener('touchcancel', cancel);
  };
}

/** Становится оболочкой только у экранов с нижними вкладками. Стек/фильтры остаются в NavStore. */
export function MobileTabs<T extends string>({ children, ...nav }: ComponentProps<typeof BottomNav<T>> & { children: ReactNode }) {
  const content = useRef<HTMLDivElement>(null);
  const store = useNavStore();
  // #1328: пока фокус в текстовом поле этого экрана, меню снизу не перекрывает поле и не ловит касания.
  const [typing, setTyping] = useState(false);
  useEffect(() => {
    const sync = () => {
      const el = document.activeElement;
      setTyping(Boolean(content.current && el && content.current.contains(el) && typingField(el)));
    };
    // focusout приходит до смены activeElement: проверяем после того, как фокус переедет.
    const later = () => { queueMicrotask(sync); };
    sync();
    document.addEventListener('focusin', sync);
    document.addEventListener('focusout', later);
    return () => { document.removeEventListener('focusin', sync); document.removeEventListener('focusout', later); };
  }, []);
  const top = store.entries(nav.value).at(-1)?.id;
  useEffect(() => content.current ? observeKeyboardScroll(content.current) : undefined, [nav.value, top]);
  const latest = useRef(nav);
  latest.current = nav;
  const pending = useRef<T | null>(null);
  const select = useCallback((next: T) => {
    const live = latest.current;
    if (next === live.value || !live.items.some(item => item.value === next)) return;
    const previous = store.getActive();
    live.onChange(next);
    if (previous !== store.getActive()) {
      pending.current = next;
      telegramHaptic('selection');
    }
  }, [store]);
  useEffect(() => {
    if (!content.current) return;
    // Стек раздела и обычный BackNav (карточки/формы) защищают жест «Назад».
    const atRoot = () => store.entries(latest.current.value).length === 1 && backStack().size() === 0;
    return observeMobileTabSwipe(content.current, atRoot, direction => {
      const live = latest.current;
      const index = live.items.findIndex(item => item.value === live.value);
      if (index < 0) return;
      const next = live.items[index + direction]?.value;
      if (next !== undefined) dirtyGuard.leave(() => select(next));
    });
  }, [nav.value, top, select, store]);
  useLayoutEffect(() => {
    const next = pending.current;
    pending.current = null;
    if (next !== nav.value || prefersReducedMotion() || typeof content.current?.animate !== 'function') return;
    // Не трансформируем контейнер: fixed-элементы и размеры экрана не сдвигаются.
    const animation = content.current.animate([{ opacity: .86 }, { opacity: 1 }], { duration: 120, easing: 'ease-out' });
    return () => animation.cancel();
  }, [nav.value]);
  return <>
    <div ref={content}><NavRoot root={nav.value}>{children}</NavRoot></div>
    <BottomNav {...nav} typing={typing} onChange={select} onReselect={scrollActiveTop} />
  </>;
}
