// Наложение контура на фото (docs/PLAYER_PHOTO_ACCEPTANCE.md, Ф3.10–Ф3.11).
import { describe, expect, it } from 'vitest';
import { cutPhoto, cutPixels } from './photoCut';

// 40×40: слева игрок (красный), справа трава (зеленая); контур по ошибке захватил две колонки травы
const W = 40;
const picture = () => {
  const photo = new Uint8ClampedArray(W * W * 4);
  const mask = new Uint8ClampedArray(W * W * 4);
  for (let i = 0; i < W * W; i++) {
    const x = i % W;
    photo.set(x < 20 ? [200, 20, 20, 255] : [20, 200, 20, 255], i * 4);
    const m = x < 21 ? 255 : x === 21 ? 128 : 3; // 3 — шум JPEG в черном
    mask.set([m, m, m, 255], i * 4);
  }
  return { photo, mask };
};
const at = (p: Uint8ClampedArray, x: number, y = 20) => [...p.slice((y * W + x) * 4, (y * W + x) * 4 + 4)];

describe('игрок без фона', () => {
  it('Ф3.10: внутри игрока цвет прежний, фон полностью прозрачный, шум контура отброшен', () => {
    const { photo, mask } = picture();
    cutPixels(photo, mask, W, W);
    expect(at(photo, 5)).toEqual([200, 20, 20, 255]);
    expect(at(photo, 30)[3]).toBe(0);
    expect(at(photo, 22)[3]).toBe(0);
  });

  it('Ф3.10: на краю нет зеленой полоски от травы', () => {
    const { photo, mask } = picture();
    cutPixels(photo, mask, W, W);
    for (const x of [20, 21]) {
      const [r, g, , a] = at(photo, x);
      expect(a).toBeGreaterThan(100);
      expect(r).toBeGreaterThan(g);
    }
  });

  it('Ф3.11: нет контура или он не открылся: null, показывается обычное фото', async () => {
    expect(await cutPhoto('AAAA', null)).toBeNull();
    const Img = window.Image;
    window.Image = class { onerror = () => {}; set src(_v: string) { queueMicrotask(() => this.onerror()); } } as never;
    expect(await cutPhoto('AAAA', 'BBBB')).toBeNull();
    window.Image = Img;
  });
});
