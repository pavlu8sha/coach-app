// Контур игрока по ответу модели (docs/PLAYER_PHOTO_ACCEPTANCE.md, Ф3.8–Ф3.9).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CutCancelled, CutError, buildMask, maskPixels, modelInput } from './cutoutMask';
import { MODEL_SIDE, type CutReply } from './cutoutModel';

const N = MODEL_SIDE * MODEL_SIDE;
const half = () => Float32Array.from({ length: N }, (_, i) => (i < N / 2 ? 0.98 : 0.01));

describe('контур из ответа модели', () => {
  it('игрок белый, фон черный, бледный ореол отсечен', () => {
    const raw = half();
    raw[N - 1] = 0.4;
    const m = maskPixels(raw);
    expect([m[0], m[3], m[(N - 2) * 4], m[(N - 1) * 4]]).toEqual([255, 255, 0, 0]);
  });

  it('Ф3.9: игрока нет, он занял весь кадр или модель не уверена: ошибка, а не пустая карточка', () => {
    const point = new Float32Array(N); point[0] = 1;
    const all = new Float32Array(N).fill(1); all[0] = 0;
    for (const raw of [new Float32Array(N), point, all, Float32Array.from({ length: N }, (_, i) => (i % 2) * 0.1)]) expect(() => maskPixels(raw)).toThrow(CutError);
  });

  it('пиксели уходят в модель тремя слоями с ее нормировкой', () => {
    const f = modelInput(new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255]));
    expect(f).toHaveLength(6);
    expect(f[0]).toBeCloseTo((1 - 0.485) / 0.229);
    expect(f[1]).toBeCloseTo(-0.485 / 0.229);
    expect(f[3]).toBeCloseTo((1 - 0.456) / 0.224);
  });
});

describe('вырезание в отдельном потоке', () => {
  let reply: CutReply | 'crash' | 'silent';
  const ended = vi.fn();
  // JPEG с блоком Exif, как его отдает Safari на iPhone
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 8, 0x45, 0x78, 0x69, 0x66, 0, 0, 0xff, 0xda, 0, 2, 1, 0xff, 0xd9]);
  beforeEach(() => {
    ended.mockClear();
    vi.stubGlobal('Image', class { onload = () => {}; set src(_v: string) { queueMicrotask(() => this.onload()); } });
    const data = () => ({ data: new Uint8ClampedArray(N * 4) });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: () => {}, getImageData: data, createImageData: data, putImageData: () => {} } as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(cb => cb(new Blob([jpeg], { type: 'image/jpeg' })));
    vi.stubGlobal('Worker', class {
      onmessage: (e: { data: CutReply }) => void = () => {};
      onerror: () => void = () => {};
      terminate = ended;
      postMessage() { queueMicrotask(() => { if (reply === 'crash') this.onerror(); else if (reply !== 'silent') this.onmessage({ data: reply }); }); }
    });
  });
  afterEach(() => { vi.useRealTimers(); });

  it('Ф3.4: контур без служебных блоков Exif, поток закрыт', async () => {
    reply = { mask: half() };
    const bytes = atob(await buildMask('AAAA'));
    expect(bytes.startsWith('\xff\xd8')).toBe(true);
    expect(bytes).not.toContain('Exif');
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('Ф3.9: сбой загрузки, сбой модели и падение потока дают свою ошибку, поток закрыт', async () => {
    for (const [r, kind] of [[{ fail: 'net' }, 'net'], [{ fail: 'run' }, 'run'], ['crash', 'run']] as const) {
      reply = r;
      await expect(buildMask('AAAA')).rejects.toMatchObject({ kind });
    }
    expect(ended).toHaveBeenCalledTimes(3);
  });

  it('Ф3.9: поток не ответил: через две минуты ошибка, а не вечное ожидание', async () => {
    reply = 'silent';
    vi.useFakeTimers();
    const wait = expect(buildMask('AAAA')).rejects.toMatchObject({ kind: 'net' });
    await vi.advanceTimersByTimeAsync(120_000);
    await wait;
    expect(ended).toHaveBeenCalledTimes(1);
  });

  it('#1509: отмена закрывает поток сразу; отмена до начала поток не открывает', async () => {
    reply = 'silent';
    const stop = new AbortController();
    const wait = expect(buildMask('AAAA', stop.signal)).rejects.toBeInstanceOf(CutCancelled);
    await new Promise(r => setTimeout(r, 0));
    stop.abort();
    await wait;
    expect(ended).toHaveBeenCalledTimes(1);
    await expect(buildMask('AAAA', stop.signal)).rejects.toBeInstanceOf(CutCancelled);
    expect(ended).toHaveBeenCalledTimes(1);
  });
});
