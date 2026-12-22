import { afterEach, describe, expect, it, vi } from 'vitest';
import { PAYMENT_TOUCH_LANDSCAPE, watchLandscapePaymentSwipes } from './paymentLandscape';

function setup({ supported = true, enabled = true, initData = 'synthetic', landscape = false } = {}) {
  const events = new EventTarget();
  const media = {
    matches: landscape,
    addEventListener: events.addEventListener.bind(events),
    removeEventListener: events.removeEventListener.bind(events),
  };
  const rotate = (to: boolean) => { media.matches = to; events.dispatchEvent(new Event('change')); };
  const app = {
    initData,
    ready: vi.fn(), expand: vi.fn(), themeParams: {},
    isVersionAtLeast: vi.fn(() => supported),
    isVerticalSwipesEnabled: enabled,
    disableVerticalSwipes: vi.fn(() => { app.isVerticalSwipesEnabled = false; }),
    enableVerticalSwipes: vi.fn(() => { app.isVerticalSwipesEnabled = true; }),
  };
  vi.stubGlobal('Telegram', { WebApp: app });
  vi.stubGlobal('matchMedia', vi.fn((query: string) => {
    expect(query).toBe(PAYMENT_TOUCH_LANDSCAPE);
    return media;
  }));
  return { app, rotate };
}

afterEach(() => vi.unstubAllGlobals());
describe('Оплата: вертикальная прокрутка в Telegram', () => {
  it('работает только в коротком ландшафте и возвращает прежнее поведение при повороте и выходе', () => {
    const { app, rotate } = setup();
    const cleanup = watchLandscapePaymentSwipes();
    expect(app.isVersionAtLeast).toHaveBeenCalledWith('7.7');
    expect(app.disableVerticalSwipes).not.toHaveBeenCalled();
    rotate(true);
    rotate(true);
    expect(app.disableVerticalSwipes).toHaveBeenCalledTimes(1);
    rotate(false);
    expect(app.enableVerticalSwipes).toHaveBeenCalledTimes(1);
    rotate(true);
    cleanup?.();
    expect(app.enableVerticalSwipes).toHaveBeenCalledTimes(2);
    rotate(true);
    expect(app.disableVerticalSwipes).toHaveBeenCalledTimes(2);
  });
  it.each([{ enabled: false }, { supported: false }, { initData: '' }])('не меняет чужое состояние или неподдерживаемый клиент (%o)', options => {
    const { app } = setup({ landscape: true, ...options });
    watchLandscapePaymentSwipes()?.();
    expect(app.disableVerticalSwipes).not.toHaveBeenCalled();
    expect(app.enableVerticalSwipes).not.toHaveBeenCalled();
  });
});
