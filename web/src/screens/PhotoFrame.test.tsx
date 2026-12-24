// Выбор кадра фото (Ф2.11; docs/PLAYER_PHOTO_ACCEPTANCE.md).
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import PhotoFrame from './PhotoFrame';

const canvas = (w: number, h: number) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
const onSave = vi.fn();
const open = (w = 1000, h = 2000, busy = false) => render(<PhotoFrame photo={canvas(w, h)} busy={busy} error={null} onSave={onSave} onBack={() => {}} />);
const frame = () => screen.getByRole('group', { name: 'Рамка карточки' });
const touch = (type: string, id: number, x: number, y: number) => {
  const e = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y });
  Object.defineProperty(e, 'pointerId', { value: id });
  fireEvent(frame(), e);
};
const saved = () => { fireEvent.click(screen.getByRole('button', { name: 'Сохранить фото' })); return onSave.mock.calls.at(-1)![0] as { x: number; y: number; w: number }; };

beforeEach(() => {
  onSave.mockClear();
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  // рамка на экране 250×350: одна точка экрана = 4 точки фото шириной 1000
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({ left: 0, top: 0, width: 250, height: 350, right: 250, bottom: 350, x: 0, y: 0, toJSON: () => ({}) });
});
afterEach(() => { delete (window as unknown as { Telegram?: unknown }).Telegram; });

describe('кадр фото', () => {
  it('е: в свежем Chromium scrollTo возвращает обещание; закрытие экрана после этого не падает', () => {
    vi.mocked(window.scrollTo).mockImplementation((() => Promise.resolve()) as never);
    const { unmount } = open();
    expect(window.scrollTo).toHaveBeenCalledWith(0, 0);
    expect(() => unmount()).not.toThrow();
  });

  it('б: высокое фото по умолчанию с верхнего края', () => {
    open();
    expect(saved()).toEqual({ x: 0, y: 0, w: 1000 });
  });

  it('в: фото идет за пальцем и не выходит за край', () => {
    open();
    touch('pointerdown', 1, 100, 200);
    touch('pointermove', 1, 100, 150);
    expect(saved()).toEqual({ x: 0, y: 200, w: 1000 });
    touch('pointermove', 1, 100, -900);
    expect(saved()).toEqual({ x: 0, y: 600, w: 1000 });
    touch('pointerup', 1, 100, -900);
    touch('pointermove', 1, 100, 200); // палец убран: движение ничего не меняет
    expect(saved().y).toBe(600);
  });

  it('в: разведение двух пальцев увеличивает фото вокруг середины', () => {
    open();
    touch('pointerdown', 1, 100, 175);
    touch('pointerdown', 2, 150, 175);
    touch('pointermove', 2, 200, 175);
    expect(saved().w).toBeCloseTo(500, 5);
  });

  it('в: ползунок и стрелки', () => {
    open();
    fireEvent.change(screen.getByRole('slider', { name: 'Масштаб' }), { target: { value: '2' } });
    const z = saved();
    expect(z.w).toBeCloseTo(500, 5);
    expect(z.x).toBeCloseTo(250, 5);
    fireEvent.keyDown(frame(), { key: 'ArrowRight' });
    expect(saved().x).toBeCloseTo(265, 5);
  });

  it('г: в рамке тот же холст, из которого берется файл', () => {
    const c = canvas(1000, 2000);
    render(<PhotoFrame photo={c} busy={false} error={null} onSave={onSave} onBack={() => {}} />);
    expect(frame().contains(c)).toBe(true);
  });

  it('ж: во время сохранения кадр не двигается, кнопка заблокирована', () => {
    open(1000, 2000, true);
    const layer = frame().firstElementChild as HTMLElement;
    const before = layer.style.top;
    touch('pointerdown', 1, 100, 200);
    touch('pointermove', 1, 100, 100);
    expect(layer.style.top).toBe(before);
    expect(screen.getByRole('button', { name: 'Сохраняю фото…' })).toBeDisabled();
  });

  it('и: свайп Telegram выключен, пока открыт кадр, и возвращается', () => {
    const app = { initData: 'x', isVerticalSwipesEnabled: true, disableVerticalSwipes: vi.fn(), enableVerticalSwipes: vi.fn() };
    (window as unknown as { Telegram: unknown }).Telegram = { WebApp: app };
    const { unmount } = open();
    expect(app.disableVerticalSwipes).toHaveBeenCalledTimes(1);
    expect(app.enableVerticalSwipes).not.toHaveBeenCalled();
    unmount();
    expect(app.enableVerticalSwipes).toHaveBeenCalledTimes(1);
  });
});
