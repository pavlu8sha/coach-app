// Условия: docs/acceptance/ui-fixes-2026-12-23.md, Б1. Расхождение областей на iPhone подменяется: jsdom раскладку не считает.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepNavAtBottom } from './navKeeper';

class FakeViewport extends EventTarget { scale = 1; offsetTop = 0; height = 800; }
let vv: FakeViewport;
let nav: HTMLElement;
let stop: () => void;
let scrollTo: ReturnType<typeof vi.fn>;
const move = (offsetTop: number) => { vv.offsetTop = offsetTop; vv.dispatchEvent(new Event('scroll')); vi.advanceTimersByTime(20); };

beforeEach(() => {
  vi.useFakeTimers();
  vv = new FakeViewport();
  vi.stubGlobal('visualViewport', vv);
  scrollTo = vi.fn();
  vi.stubGlobal('scrollTo', scrollTo);
  nav = document.createElement('nav');
  document.body.append(nav);
  // низ меню в координатах layout viewport плюс уже примененный сдвиг
  nav.getBoundingClientRect = () => ({ bottom: 800 + Number(/translateY\((.+)px\)/.exec(nav.style.transform)?.[1] ?? 0) }) as DOMRect;
  stop = keepNavAtBottom(nav);
});
afterEach(() => { stop(); document.body.innerHTML = ''; document.body.style.position = ''; vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('Б1: нижнее меню у нижнего края', () => {
  it('без расхождения стиль меню не меняется и страница не двигается', () => {
    move(0);
    vi.advanceTimersByTime(1000);
    expect(nav.style.transform).toBe('');
    expect(scrollTo).not.toHaveBeenCalled();
  });
  it('расхождение компенсируется при каждой прокрутке и снимается, когда прошло', () => {
    move(182);
    expect(nav.style.transform).toBe('translateY(182px)');
    move(209);
    expect(nav.style.transform).toBe('translateY(209px)');
    move(0);
    expect(nav.style.transform).toBe('');
  });
  it('после остановки страница подталкивается один раз и возвращается на место', () => {
    move(182);
    vi.advanceTimersByTime(1000);
    expect(scrollTo).toHaveBeenCalledTimes(2);
    expect(scrollTo.mock.lastCall).toEqual([0, window.scrollY]);
    move(182);
    vi.advanceTimersByTime(1000);
    expect(scrollTo).toHaveBeenCalledTimes(2);
  });
  it('клавиатура, увеличение и открытое окно не трогаются', () => {
    const input = document.createElement('input');
    document.body.append(input);
    input.focus();
    move(182);
    expect(nav.style.transform).toBe('');
    input.blur();
    vv.scale = 2;
    move(182);
    expect(nav.style.transform).toBe('');
    vv.scale = 1;
    document.body.style.position = 'fixed';
    move(182);
    expect(nav.style.transform).toBe('');
    vi.advanceTimersByTime(1000);
    expect(scrollTo).not.toHaveBeenCalled();
  });
  it('после размонтирования слушателей нет', () => {
    stop();
    move(182);
    expect(nav.style.transform).toBe('');
  });
});
