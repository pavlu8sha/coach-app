import { typingField } from './typingField';

/**
 * Б1 (docs/acceptance/ui-fixes-2026-12-23.md): на iPhone в WebView область, к которой привязан `position: fixed`,
 * иногда отстает от видимой: меню останавливается раньше конца страницы и висит посреди экрана.
 * Меню держит на месте сам браузер. Вмешиваемся, только когда страница стоит, палец убран, а меню все равно выше края:
 * сдвигаем его на разницу и один раз двигаем страницу на 1 px и обратно, чтобы WebKit пересчитал раскладку.
 * Во время «резинового» отскока за концом страницы такая же разница есть и на исправном экране, поэтому ее не считаем (Б11).
 */
export function keepNavAtBottom(nav: HTMLElement): () => void {
  const vv = window.visualViewport;
  if (!vv) return () => {};
  let shift = 0;
  let raf = 0;
  let timer = 0;
  let nudged = false;
  let touching = false;

  const bouncing = () => window.scrollY < 0 || window.scrollY > document.documentElement.scrollHeight - vv.height + 1;
  const gap = () => {
    if (Math.abs(vv.scale - 1) > 0.01) return 0; // увеличение щипком
    if (typingField(document.activeElement)) return 0; // открыта клавиатура
    if (document.body.style.position === 'fixed') return 0; // открыто окно (useBodyScrollLock)
    const d = Math.round(vv.offsetTop + vv.height - (nav.getBoundingClientRect().bottom - shift));
    return d > 1 ? d : 0;
  };
  const apply = () => {
    if (bouncing()) return;
    const next = gap();
    if (next === shift) return;
    shift = next;
    nav.style.transform = next ? `translateY(${next}px)` : '';
  };
  const follow = () => { if (shift) apply(); }; // при прокрутке ведем только уже отставшее меню
  const settled = () => {
    if (touching) return;
    apply();
    if (!shift) { nudged = false; return; }
    if (nudged) return;
    nudged = true;
    const y = window.scrollY;
    window.scrollTo(0, Math.max(0, y - 1));
    window.scrollTo(0, y);
  };
  const check = () => {
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(follow);
    window.clearTimeout(timer);
    timer = window.setTimeout(settled, 200);
  };
  const touchStart = () => { touching = true; };
  const touchEnd = (e: Event) => { touching = ((e as TouchEvent).touches?.length ?? 0) > 0; check(); };
  vv.addEventListener('scroll', check);
  vv.addEventListener('resize', check);
  window.addEventListener('scroll', check, { passive: true });
  document.addEventListener('focusout', check);
  document.addEventListener('touchstart', touchStart, { passive: true });
  document.addEventListener('touchend', touchEnd, { passive: true });
  document.addEventListener('touchcancel', touchEnd, { passive: true });
  return () => {
    cancelAnimationFrame(raf);
    window.clearTimeout(timer);
    vv.removeEventListener('scroll', check);
    vv.removeEventListener('resize', check);
    window.removeEventListener('scroll', check);
    document.removeEventListener('focusout', check);
    document.removeEventListener('touchstart', touchStart);
    document.removeEventListener('touchend', touchEnd);
    document.removeEventListener('touchcancel', touchEnd);
    nav.style.transform = '';
  };
}
