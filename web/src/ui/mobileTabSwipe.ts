import { dirtyGuard } from '../nav';

export const editableTarget = 'input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]';
export const interactiveTarget = `${editableTarget}, label, button, a[href], summary, [role="button"]`;
const swipeExcluded = `${interactiveTarget}, form, [role="slider"], [role="tablist"], [data-no-tab-swipe], .ks-seg, .ks-gallery`;

export function hasOpenDialog() {
  const dialogs = document.querySelectorAll('dialog[open], [aria-modal="true"], [role="dialog"]');
  return Array.from(dialogs).some(el => {
    if (el.closest('[hidden], [aria-hidden="true"], [inert], dialog:not([open])')) return false;
    const style = getComputedStyle(el);
    if (style.visibility === 'hidden' || style.visibility === 'collapse') return false;
    for (let ancestor: Element | null = el; ancestor; ancestor = ancestor.parentElement) {
      if (getComputedStyle(ancestor).display === 'none') return false;
    }
    return true;
  });
}

function nestedScroller(target: Element, content: HTMLElement) {
  for (let el: Element | null = target; el && el !== content; el = el.parentElement) {
    const style = getComputedStyle(el);
    if (el.scrollWidth > el.clientWidth + 1 && /auto|scroll|overlay/.test(style.overflowX)) return true;
  }
  return false;
}

export function observeMobileTabSwipe(content: HTMLElement, atRoot: () => boolean, adjacent: (offset: -1 | 1) => void) {
  const blocked = () => !atRoot() || dirtyGuard.isDirty() || hasOpenDialog()
    || Boolean(window.getSelection()?.toString()) || Boolean(document.activeElement?.matches(editableTarget));
  let touch: { id: number; x: number; y: number; horizontal: boolean; time: number } | null = null;
  const cancel = () => { touch = null; };
  const start = (event: TouchEvent) => {
    cancel();
    const target = event.target, width = window.innerWidth;
    if (width >= 768 || event.touches.length !== 1 || blocked() || !(target instanceof Element)
      || target.closest(swipeExcluded) || nestedScroller(target, content)) return;
    const t = event.touches[0];
    // Не трогаем области системного жеста «Назад» с обеих сторон.
    if (t.clientX < 28 || t.clientX > width - 28) return;
    touch = { id: t.identifier, x: t.clientX, y: t.clientY, horizontal: false, time: event.timeStamp };
  };
  const move = (event: TouchEvent) => {
    if (!touch || event.touches.length !== 1 || event.touches[0].identifier !== touch.id) return cancel();
    const t = event.touches[0], x = Math.abs(t.clientX - touch.x), y = Math.abs(t.clientY - touch.y);
    if (!touch.horizontal && y > 18 && x < y * 1.6) return cancel();
    touch.horizontal ||= x >= 24 && x >= y * 1.6;
  };
  const end = (event: TouchEvent) => {
    const from = touch;
    cancel();
    if (!from?.horizontal || event.touches.length || blocked() || event.timeStamp - from.time > 900) return;
    const t = Array.from(event.changedTouches).find(point => point.identifier === from.id);
    if (!t) return;
    const x = t.clientX - from.x, y = t.clientY - from.y;
    if (Math.abs(x) < 72 || Math.abs(x) < Math.abs(y) * 1.6) return;
    adjacent(x < 0 ? 1 : -1);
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
