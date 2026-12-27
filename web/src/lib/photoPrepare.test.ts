// Подготовка фото игрока (К2, Ф2.3; docs/PLAYER_PHOTO_ACCEPTANCE.md).
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PHOTO_H, PHOTO_MAX_BYTES, PHOTO_W, PhotoError, clampCrop, defaultCrop, encodePhoto, openPhoto, stripJpegMeta, zoomCrop } from './photoPrepare';

// как на экране: открыть файл и сохранить кадр по умолчанию
const preparePhoto = async (f: File) => { const c = await openPhoto(f); return encodePhoto(c, defaultCrop(c.width, c.height)); };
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
    expect(draws[0]).toEqual([0, 0, 1200, 1200]); // фото целиком на рабочий холст
    expect(draws[1][0]).toBeCloseTo(171.43, 1);
    expect(draws[1][1]).toBe(0);
    expect(draws[1][2]).toBeCloseTo(857.14, 1);
    expect(draws[1][3]).toBeCloseTo(1200, 5);
    expect(draws[1].slice(4)).toEqual([0, 0, PHOTO_W, PHOTO_H]);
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

// Блок JPEG: маркер, длина (2 байта, включая сами себя), данные
const seg = (marker: number, data: number[]) => [0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 255, ...data];
const ascii = (t: string) => [...t].map(c => c.charCodeAt(0));
const EXIF = [...ascii('Exif'), 0, 0, ...ascii('MM'), 0, 42, 0, 0, 0, 8];
const JFIF = seg(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 72, 0, 72, 0, 0]);
const ICC = seg(0xe2, [...ascii('ICC_PROFILE'), 0, 1, 1, 9, 9]);
const DQT = seg(0xdb, [0, 1, 2, 3]);
// в данных изображения есть байты, похожие на маркер (FF 00) и на блок APP1 (FF E1): их трогать нельзя
const SCAN = [...seg(0xda, [1, 1, 0, 0, 63, 0]), 10, 0xff, 0, 0xff, 0xe1, 0, 4, 20, 0xff, 0xd9];

describe('Ф2.10: служебные блоки JPEG (iPhone)', () => {
  it('JPEG как у Safari на iPhone уходит на сервер без Exif, изображение не меняется', async () => {
    const safari = [0xff, 0xd8, ...JFIF, ...seg(0xe1, EXIF), ...DQT, ...SCAN];
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(((cb: (b: Blob | null) => void) => cb(new Blob([new Uint8Array(safari)], { type: 'image/jpeg' }))) as never);
    const sent = [...atob(await preparePhoto(file('image/heic')))].map(c => c.charCodeAt(0));
    expect(sent).toEqual([0xff, 0xd8, ...JFIF, ...DQT, ...SCAN]);
  });

  it('XMP, IPTC и комментарий вырезаются, JFIF, ICC и Adobe остаются', () => {
    const adobe = seg(0xee, ascii('Adobe'));
    const src = [0xff, 0xd8, ...JFIF, ...seg(0xe1, ascii('http://ns.adobe.com/xap/1.0/')), ...ICC, ...seg(0xed, ascii('Photoshop')), ...adobe, ...seg(0xfe, ascii('note')), ...DQT, ...SCAN];
    expect([...stripJpegMeta(new Uint8Array(src))]).toEqual([0xff, 0xd8, ...JFIF, ...ICC, ...adobe, ...DQT, ...SCAN]);
  });

  it('не JPEG и оборванный файл возвращаются как есть: решение за сервером', () => {
    for (const src of [[1, 2, 3], [], [0xff, 0xd8, 0xff], [0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff, 1], [0xff, 0xd8, 0xff, 0xe1, 0, 0, 1, 1], [0xff, 0xd8, ...DQT]]) {
      expect([...stripJpegMeta(new Uint8Array(src))]).toEqual(src);
    }
  });
});

describe('Ф2.11: кадр', () => {
  it('б: высокое фото прижато к верху, широкое по центру, оба на весь размер', () => {
    expect(defaultCrop(1000, 2000)).toEqual({ x: 0, y: 0, w: 1000 });
    const wide = defaultCrop(2000, 1400);
    expect(wide.w).toBeCloseTo(1000, 5);
    expect(wide.x).toBeCloseTo(500, 5);
    expect(wide.y).toBe(0);
  });

  it('в: кадр не выходит за край фото и не мельче масштаба 3', () => {
    expect(clampCrop({ x: -50, y: 9999, w: 500 }, 1000, 2000)).toEqual({ x: 0, y: 1300, w: 500 });
    expect(clampCrop({ x: 900, y: -5, w: 5000 }, 1000, 2000)).toEqual({ x: 0, y: 0, w: 1000 });
    expect(clampCrop({ x: 0, y: 0, w: 1 }, 900, 2000).w).toBe(300);
  });

  it('в: масштаб сохраняет точку под пальцами', () => {
    const c = { x: 200, y: 400, w: 600 };
    const z = zoomCrop(c, 400, 0.25, 0.5, 1000, 2000);
    expect(z.w).toBe(400);
    expect(z.x + 0.25 * z.w).toBeCloseTo(c.x + 0.25 * c.w, 5);
    expect(z.y + 0.5 * z.w * 1.4).toBeCloseTo(c.y + 0.5 * c.w * 1.4, 5);
  });

  it('г: в файл попадает ровно выбранный кадр', async () => {
    const c = await openPhoto(file());
    draws.length = 0;
    await encodePhoto(c, { x: 100, y: 60, w: 500 });
    expect(draws).toEqual([[100, 60, 500, 700, 0, 0, PHOTO_W, PHOTO_H]]);
  });

  it('огромное фото уменьшается при открытии, пропорция сохраняется', async () => {
    vi.stubGlobal('createImageBitmap', async () => ({ width: 6000, height: 8000, close: () => undefined }));
    const c = await openPhoto(file());
    expect(c.width * c.height).toBeLessThan(6_000_000);
    expect(c.width / c.height).toBeCloseTo(0.75, 2);
  });
});
