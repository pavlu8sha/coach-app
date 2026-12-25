// Контур игрока по фото (docs/PLAYER_PHOTO_ACCEPTANCE.md, Ф3.8–Ф3.10). Считается на устройстве, фото никуда не отправляется.
import { tr } from '../i18n';
import { MODEL_SIDE, type CutReply } from './cutoutModel';
import { loadImage } from './playerCard';
import { jpegWithoutMeta, toBase64 } from './photoPrepare';

export type CutFail = 'net' | 'run' | 'empty';
export class CutError extends Error {
  constructor(public kind: CutFail) { super(kind); }
}
/** Родитель отменил или ушел с экрана: это не сбой, сообщение не нужно. */
export class CutCancelled extends Error {}
export const cutFailText: Record<CutFail, string> = {
  net: tr('Не удалось загрузить файлы для вырезания фона. Проверьте связь и попробуйте еще раз.'),
  run: tr('На этом устройстве не получилось убрать фон. Фото осталось прежним.'),
  empty: tr('Не удалось отделить игрока от фона. Попробуйте другое фото.'),
};

const WAIT_MS = 120_000; // первая загрузка около 8 МБ по мобильной сети
const MEAN = [0.485, 0.456, 0.406];
const STD = [0.229, 0.224, 0.225];

/** Пиксели фото в порядке, который ждет модель: три слоя подряд. */
export function modelInput(rgba: Uint8ClampedArray): Float32Array {
  const n = rgba.length / 4;
  const out = new Float32Array(n * 3);
  for (let c = 0; c < 3; c++) for (let i = 0; i < n; i++) out[c * n + i] = (rgba[i * 4 + c] / 255 - MEAN[c]) / STD[c];
  return out;
}

/** Ответ модели → черно-белый контур (RGBA). Бросает CutError empty, если игрок не найден или «игрок» занял весь кадр. */
export function maskPixels(raw: Float32Array): Uint8ClampedArray {
  let lo = Infinity;
  let hi = -Infinity;
  for (const v of raw) { if (v < lo) lo = v; if (v > hi) hi = v; }
  if (!(hi - lo > 0.2)) throw new CutError('empty'); // нет уверенного отличия игрока от фона
  const out = new Uint8ClampedArray(raw.length * 4);
  let sum = 0;
  for (let i = 0; i < raw.length; i++) {
    const v = Math.min(1, Math.max(0, ((raw[i] - lo) / (hi - lo) - 0.45) / 0.45)); // бледный ореол вокруг игрока отсекаем
    sum += v;
    out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = v * 255;
    out[i * 4 + 3] = 255;
  }
  const part = sum / raw.length;
  if (part < 0.03 || part > 0.97) throw new CutError('empty');
  return out;
}

const run = (input: Float32Array, signal?: AbortSignal) => new Promise<Float32Array>((resolve, reject) => {
  const worker = new Worker(new URL('./cutout.worker.ts', import.meta.url), { type: 'module' });
  const cancel = () => end(() => reject(new CutCancelled()));
  const end = (f: () => void) => { clearTimeout(timer); signal?.removeEventListener('abort', cancel); worker.terminate(); f(); };
  const timer = setTimeout(() => end(() => reject(new CutError('net'))), WAIT_MS);
  worker.onmessage = (e: MessageEvent<CutReply>) => end(() => ('mask' in e.data ? resolve(e.data.mask) : reject(new CutError(e.data.fail))));
  worker.onerror = () => end(() => reject(new CutError('run')));
  signal?.addEventListener('abort', cancel);
  worker.postMessage(input);
});

/** Контур для сохраненного фото (base64 JPEG) → base64 JPEG без служебных блоков. Бросает CutError, после отмены (signal) — CutCancelled. */
export async function buildMask(photo: string, signal?: AbortSignal): Promise<string> {
  const img = await loadImage(`data:image/jpeg;base64,${photo}`);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = MODEL_SIDE;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (signal?.aborted) throw new CutCancelled();
  if (!img || !ctx) throw new CutError('run');
  ctx.drawImage(img, 0, 0, MODEL_SIDE, MODEL_SIDE);
  let raw: Float32Array;
  try {
    raw = await run(modelInput(ctx.getImageData(0, 0, MODEL_SIDE, MODEL_SIDE).data), signal);
  } catch (e) {
    throw e instanceof CutError || e instanceof CutCancelled ? e : new CutError('run');
  }
  const mask = ctx.createImageData(MODEL_SIDE, MODEL_SIDE);
  mask.data.set(maskPixels(raw));
  ctx.putImageData(mask, 0, 0);
  const blob = await new Promise<Blob | null>(r => canvas.toBlob(r, 'image/jpeg', 0.9));
  if (!blob) throw new CutError('run');
  return toBase64(await jpegWithoutMeta(blob));
}
