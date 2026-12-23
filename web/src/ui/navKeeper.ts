import { typingField } from './typingField';

/**
 * Б1 (docs/acceptance/ui-fixes-2026-12-23.md): на iPhone в WebView область, к которой привязан `position: fixed`,
 * иногда отстает от видимой: меню останавливается раньше конца страницы и висит посреди экрана.
 * Меряем разницу между низом видимой области и низом меню и сдвигаем меню на нее; после остановки прокрутки
 * один раз двигаем страницу на 1 px и обратно, чтобы WebKit пересчитал раскладку. Без расхождения ничего не меняем.
 */
export function keepNavAtBottom(nav: HTMLElement): () => void {
  const vv = window.visualViewport;
  if (!vv) return () => {};
  let shift = 0;
  let raf = 0;
  let timer = 0;
  let nudged = false;

  const gap = () => {
    if (Math.abs(vv.scale - 1) > 0.01) return 0; // увеличение щипком
    if (typingField(document.activeElement)) return 0; // открыта клавиатура
    if (document.body.style.position === 'fixed') return 0; // открыто окно (useBodyScrollLock)
    const d = Math.round(vv.offsetTop + vv.height - (nav.getBoundingClientRect().bottom - shift));
    return d > 1 ? d : 0;
  };
  const apply = () => {
    const next = gap();
    if (next === shift) return;
    shift = next;
    nav.style.transform = next ? `translateY(${next}px)` : '';
  };
  const settled = () => {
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
    raf = requestAnimationFrame(apply);
    window.clearTimeout(timer);
    timer = window.setTimeout(settled, 200);
  };
  vv.addEventListener('scroll', check);
  vv.addEventListener('resize', check);
  window.addEventListener('scroll', check, { passive: true });
  document.addEventListener('focusout', check);
  return () => {
    cancelAnimationFrame(raf);
    window.clearTimeout(timer);
    vv.removeEventListener('scroll', check);
    vv.removeEventListener('resize', check);
    window.removeEventListener('scroll', check);
    document.removeEventListener('focusout', check);
    nav.style.transform = '';
  };
}
