// Условия: docs/acceptance/ui-fixes-2026-12-23.md, Б1. Расхождение областей на iPhone подменяется: jsdom раскладку не считает.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepNavAtBottom } from './navKeeper';

class FakeViewport extends EventTarget { scale = 1; offsetTop = 0; height = 800; }
let vv: FakeViewport;
let nav: HTMLElement;
let stop: () => void;
let scrollTo: ReturnType<typeof vi.fn>;
let scrollY = 0; // конец страницы на 1000: высота документа 1800, окно 800
const settle = () => vi.advanceTimersByTime(300);
const move = (offsetTop: number) => { vv.offsetTop = offsetTop; vv.dispatchEvent(new Event('scroll')); vi.advanceTimersByTime(20); };

beforeEach(() => {
  vi.useFakeTimers();
  vv = new FakeViewport();
  vi.stubGlobal('visualViewport', vv);
  scrollY = 0;
  vi.spyOn(window, 'scrollY', 'get').mockImplementation(() => scrollY);
  vi.spyOn(document.documentElement, 'scrollHeight', 'get').mockReturnValue(1800);
  scrollTo = vi.fn();
  vi.stubGlobal('scrollTo', scrollTo);
  nav = document.createElement('nav');
  document.body.append(nav);
  // низ меню в координатах layout viewport плюс уже примененный сдвиг
  nav.getBoundingClientRect = () => ({ bottom: 800 + Number(/translateY\((.+)px\)/.exec(nav.style.transform)?.[1] ?? 0) }) as DOMRect;
  stop = keepNavAtBottom(nav);
});
afterEach(() => { stop(); document.body.innerHTML = ''; document.body.style.position = ''; vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

describe('Б1: нижнее меню у нижнего края', () => {
  it('без расхождения стиль меню не меняется и страница не двигается', () => {
    move(0);
    vi.advanceTimersByTime(1000);
    expect(nav.style.transform).toBe('');
    expect(scrollTo).not.toHaveBeenCalled();
  });
  // Видео 23.12, 16:14: на исправном экране меню улетало вниз, пока страница пружинила за концом
  it('отскок за концом страницы и за началом меню не двигает', () => {
    for (const over of [20, 90, 140, 60, 5]) { scrollY = 1000 + over; move(over); expect(nav.style.transform).toBe(''); }
    scrollY = 1040; move(40); settle(); // палец держит страницу за концом
    expect(nav.style.transform).toBe('');
    scrollY = -30; move(0); settle();
    expect(nav.style.transform).toBe('');
    scrollY = 1000; move(0); settle();
    expect(nav.style.transform).toBe('');
    expect(scrollTo).not.toHaveBeenCalled();
  });
  it('во время прокрутки меню не трогаем, даже если замер показал разницу', () => {
    move(60); move(120);
    expect(nav.style.transform).toBe('');
    move(0); settle();
    expect(nav.style.transform).toBe('');
  });
  it('пока палец на экране, меню не трогаем', () => {
    document.dispatchEvent(new Event('touchstart'));
    move(120); settle();
    expect(nav.style.transform).toBe('');
    document.dispatchEvent(new Event('touchend'));
    settle();
    expect(nav.style.transform).toBe('translateY(120px)');
  });
  it('меню отстало и страница стоит: возвращаем вниз, дальше ведем за прокруткой и отпускаем, когда прошло', () => {
    move(182); settle();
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
  it('отставшее меню при отскоке за концом страницы дальше не уходит', () => {
    scrollY = 1000; move(209); settle();
    scrollY = 1080; move(289);
    expect(nav.style.transform).toBe('translateY(209px)');
  });
  it('клавиатура, увеличение и открытое окно не трогаются', () => {
    const input = document.createElement('input');
    document.body.append(input);
    input.focus();
    move(182); settle();
    expect(nav.style.transform).toBe('');
    input.blur();
    vv.scale = 2;
    move(182); settle();
    expect(nav.style.transform).toBe('');
    vv.scale = 1;
    document.body.style.position = 'fixed';
    move(182); settle();
    expect(nav.style.transform).toBe('');
    vi.advanceTimersByTime(1000);
    expect(scrollTo).not.toHaveBeenCalled();
  });
  it('после размонтирования слушателей нет', () => {
    stop();
    move(182); settle();
    expect(nav.style.transform).toBe('');
  });
});
