import { tgApp } from './telegram';

// Keep in sync with the short touch landscape media query in ui/responsive.css.
export const PAYMENT_TOUCH_LANDSCAPE = '(orientation: landscape) and (max-height: 500px) and (pointer: coarse)';

export function watchLandscapePaymentSwipes() {
  const app = tgApp();
  if (!app?.initData || typeof window.matchMedia !== 'function' ||
      !app.isVersionAtLeast?.('7.7') ||
      !app.disableVerticalSwipes || !app.enableVerticalSwipes) return;

  const media = window.matchMedia(PAYMENT_TOUCH_LANDSCAPE);
  let disabledHere = false;
  const swipesEnabled = () => app.isVerticalSwipesEnabled;
  const restore = () => {
    if (!disabledHere) return;
    disabledHere = false;
    if (swipesEnabled() === false) app.enableVerticalSwipes?.();
  };
  const sync = () => {
    if (!media.matches) { restore(); return; }
    // If already disabled, we don't own the setting and must not enable it on exit.
    if (!disabledHere && swipesEnabled() === true) {
      app.disableVerticalSwipes?.();
      disabledHere = swipesEnabled() === false;
    }
  };
  const modern = typeof media.addEventListener === 'function';
  if (modern) media.addEventListener('change', sync);
  else media.addListener?.(sync);
  sync();
  return () => {
    if (modern) media.removeEventListener('change', sync);
    else media.removeListener?.(sync);
    restore();
  };
}
