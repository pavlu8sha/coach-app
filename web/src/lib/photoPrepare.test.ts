// Подготовка фото игрока (К2, Ф2.3; docs/PLAYER_PHOTO_ACCEPTANCE.md).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PHOTO_H, PHOTO_MAX_BYTES, PHOTO_W, PhotoError, preparePhoto } from './photoPrepare';

const file = (type = 'image/png') => new File(['x'], 'a.png', { type });
let sizes: number[];
const draws: number[][] = [];
const qualities: number[] = [];

beforeEach(() => {
  sizes = [1000];
  draws.length = 0;
  qualities.length = 0;
  const ctx = { drawImage: (...a: unknown[]) => draws.push(a.slice(1) as number[]) };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ctx) as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(((cb: (b: Blob | null) => void, _t: string, q: number) => {
    qualities.push(q);
    const n = sizes.length > 1 ? sizes.shift()! : sizes[0];
    cb(new Blob([new Uint8Array(n)], { type: 'image/jpeg' }));
  }) as never);
  vi.stubGlobal('createImageBitmap', async () => ({ width: 1200, height: 1200, close: () => undefined }));
});

describe('подготовка фото', () => {
  it('Ф2.3: не изображение отклоняется до чтения файла', async () => {
    const e = await preparePhoto(file('application/pdf')).catch(x => x);
    expect(e).toBeInstanceOf(PhotoError);
    expect(e.kind).toBe('type');
    expect(draws).toHaveLength(0);
  });

  it('Ф2.3: файл, который не открылся, дает ошибку open', async () => {
    vi.stubGlobal('createImageBitmap', async () => { throw new Error('bad'); });
    vi.stubGlobal('Image', class { onerror: () => void = () => {}; set src(_v: string) { queueMicrotask(() => this.onerror()); } });
    URL.createObjectURL = vi.fn(() => 'blob:x');
    URL.revokeObjectURL = vi.fn();
    const e = await preparePhoto(file()).catch(x => x);
    expect(e.kind).toBe('open');
  });

  it('Ф2.3: обрезка по центру до 5:7 и JPEG качества 0,85 при нормальном размере', async () => {
    const b64 = await preparePhoto(file());
    expect(qualities).toEqual([0.85]);
    expect(atob(b64).length).toBe(1000);
    // квадрат 1200×1200 → окно 5:7: высота 1200, ширина 857,14, отступ по горизонтали 171,43
    expect(PHOTO_H).toBe(840);
    expect(draws[0][0]).toBeCloseTo(171.43, 1);
    expect(draws[0][1]).toBe(0);
    expect(draws[0][2]).toBeCloseTo(857.14, 1);
    expect(draws[0][3]).toBe(1200);
    expect(draws[0].slice(4)).toEqual([0, 0, PHOTO_W, PHOTO_H]);
  });

  it('Ф2.3: слишком большой файл пересохраняется с меньшим качеством', async () => {
    sizes = [PHOTO_MAX_BYTES + 1, PHOTO_MAX_BYTES + 1, 5000];
    await preparePhoto(file());
    expect(qualities).toEqual([0.85, 0.7, 0.55]);
  });

  it('Ф2.3: не уложились ни при каком качестве: ошибка size', async () => {
    sizes = [PHOTO_MAX_BYTES + 1];
    const e = await preparePhoto(file()).catch(x => x);
    expect(e.kind).toBe('size');
    expect(qualities).toEqual([0.85, 0.7, 0.55, 0.4]);
  });
});
