// Подготовка фото игрока перед отправкой (К2, docs/PLAYER_PHOTO_ACCEPTANCE.md Ф2.3):
// родитель выбирает кадр 5:7 (Ф2.11), он уменьшается до 600×840 px и пересохраняется как JPEG. Метаданные исходного фото (Exif, GPS) при этом
// пропадают, но Safari на iPhone дописывает в новый JPEG свой блок Exif: его вырезает stripJpegMeta (Ф2.10).
import { tr } from '../i18n';

export const PHOTO_W = 600;
export const PHOTO_H = 840;
export const PHOTO_MAX_BYTES = 300 * 1024;
const QUALITIES = [0.85, 0.7, 0.55, 0.4];

export type PhotoFail = 'type' | 'open' | 'size';
export class PhotoError extends Error {
  constructor(public kind: PhotoFail) { super(kind); }
}
export const photoFailText: Record<PhotoFail, string> = {
  type: tr('Выберите изображение.'),
  open: tr('Не удалось открыть фото. Выберите другой файл.'),
  size: tr('Фото слишком большое. Выберите другое.'),
};

type Source = { width: number; height: number; draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; close: () => void };

async function open(file: File): Promise<Source> {
  try {
    if (typeof createImageBitmap === 'function') {
      const b = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { width: b.width, height: b.height, draw: (c, w, h) => c.drawImage(b, 0, 0, w, h), close: () => b.close() };
    }
  } catch { /* пробуем через <img> */ }
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const i = new Image();
      i.onload = () => resolve(i);
      i.onerror = () => reject(new Error('img'));
      i.src = url;
    });
    return { width: img.naturalWidth, height: img.naturalHeight, draw: (c, w, h) => c.drawImage(img, 0, 0, w, h), close: () => undefined };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** JPEG без служебных блоков (Exif, XMP, IPTC, комментарии); остаются JFIF, ICC и Adobe. Непонятный файл возвращается как есть. */
export function stripJpegMeta(b: Uint8Array): Uint8Array {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return b;
  const out = new Uint8Array(b.length);
  out.set(b.subarray(0, 2));
  let n = 2;
  let i = 2;
  while (i + 4 <= b.length && b[i] === 0xff) {
    const marker = b[i + 1];
    if (marker === 0xda) { // дальше само изображение: копируем до конца без разбора
      out.set(b.subarray(i), n);
      return out.slice(0, n + b.length - i);
    }
    const len = (b[i + 2] << 8) | b[i + 3];
    const end = i + 2 + len;
    if (len < 2 || end > b.length) return b;
    const app = marker >= 0xe0 && marker <= 0xef;
    const meta = marker === 0xfe || (app && marker !== 0xe0 && marker !== 0xe2 && marker !== 0xee);
    if (!meta) { out.set(b.subarray(i, end), n); n += end - i; }
    i = end;
  }
  return b;
}

const readBytes = (blob: Blob) => new Promise<Uint8Array>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(new Uint8Array(r.result as ArrayBuffer));
  r.onerror = () => reject(new Error('read'));
  r.readAsArrayBuffer(blob);
});

export const toBase64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
  r.onerror = () => reject(new Error('read'));
  r.readAsDataURL(blob);
});

/** Файл из canvas без служебных блоков: Safari на iPhone дописывает Exif (Ф2.10), сервер такой файл отклоняет. */
export const jpegWithoutMeta = async (blob: Blob) => new Blob([stripJpegMeta(await readBytes(blob)) as BlobPart], { type: 'image/jpeg' });

/** Кадр карточки в точках фото: левый верхний угол и ширина, высота всегда w × 7/5. */
export interface PhotoCrop { x: number; y: number; w: number }
export const PHOTO_ZOOM_MAX = 3;
const RATIO = PHOTO_H / PHOTO_W;
export const maxCropWidth = (w: number, h: number) => Math.min(w, h / RATIO);

/** Кадр внутри фото: масштаб 1–3, без пустых полос. */
export function clampCrop(c: PhotoCrop, w: number, h: number): PhotoCrop {
  const max = maxCropWidth(w, h);
  const cw = Math.min(max, Math.max(max / PHOTO_ZOOM_MAX, c.w));
  return { x: Math.max(0, Math.min(w - cw, c.x)), y: Math.max(0, Math.min(h - cw * RATIO, c.y)), w: cw };
}

/** Высокое фото прижато к верху, чтобы не срезать голову; широкое по центру. */
export const defaultCrop = (w: number, h: number): PhotoCrop => {
  const cw = maxCropWidth(w, h);
  return clampCrop({ x: (w - cw) / 2, y: 0, w: cw }, w, h);
};

/** Новая ширина кадра; точка (fx, fy) рамки (доли 0–1) остается на месте. */
export function zoomCrop(c: PhotoCrop, width: number, fx: number, fy: number, w: number, h: number): PhotoCrop {
  const cw = clampCrop({ ...c, w: width }, w, h).w;
  return clampCrop({ x: c.x + fx * (c.w - cw), y: c.y + fy * (c.w - cw) * RATIO, w: cw }, w, h);
}

// рабочий холст: хватает для масштаба 3 (600 px и больше), но не занимает память телефона полным снимком
const WORK_AREA = 5_000_000;

/** Фото целиком на холсте: его показывает экран кадра, и из него же берется файл. Бросает PhotoError type или open. */
export async function openPhoto(file: File): Promise<HTMLCanvasElement> {
  if (!file.type.startsWith('image/')) throw new PhotoError('type');
  let src: Source;
  try {
    src = await open(file);
  } catch {
    throw new PhotoError('open');
  }
  try {
    if (!src.width || !src.height) throw new PhotoError('open');
    const k = Math.min(1, Math.sqrt(WORK_AREA / (src.width * src.height)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(src.width * k));
    canvas.height = Math.max(1, Math.round(src.height * k));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new PhotoError('open');
    src.draw(ctx, canvas.width, canvas.height);
    return canvas;
  } finally {
    src.close();
  }
}

/** Выбранный кадр как base64 JPEG до 300 КБ. Бросает PhotoError: open (файл не создан), size (не удалось уложиться в размер). */
export async function encodePhoto(photo: HTMLCanvasElement, crop: PhotoCrop): Promise<string> {
  const canvas = document.createElement('canvas');
  canvas.width = PHOTO_W;
  canvas.height = PHOTO_H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new PhotoError('open');
  ctx.drawImage(photo, crop.x, crop.y, crop.w, crop.w * RATIO, 0, 0, PHOTO_W, PHOTO_H);
  for (const q of QUALITIES) {
    const blob = await new Promise<Blob | null>(r => canvas.toBlob(r, 'image/jpeg', q));
    if (!blob) throw new PhotoError('open');
    if (blob.size <= PHOTO_MAX_BYTES) return await toBase64(await jpegWithoutMeta(blob));
  }
  throw new PhotoError('size');
}
