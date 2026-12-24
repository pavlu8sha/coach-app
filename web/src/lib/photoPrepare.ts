// Подготовка фото игрока перед отправкой (К2, docs/PLAYER_PHOTO_ACCEPTANCE.md Ф2.3):
// уменьшение до 600×840 px с обрезкой по центру и пересохранение как JPEG. Метаданные исходного фото (Exif, GPS) при этом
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

type Source = { width: number; height: number; draw: (ctx: CanvasRenderingContext2D, sx: number, sy: number, sw: number, sh: number) => void; close: () => void };

async function open(file: File): Promise<Source> {
  try {
    if (typeof createImageBitmap === 'function') {
      const b = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return { width: b.width, height: b.height, draw: (c, sx, sy, sw, sh) => c.drawImage(b, sx, sy, sw, sh, 0, 0, PHOTO_W, PHOTO_H), close: () => b.close() };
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
    return { width: img.naturalWidth, height: img.naturalHeight, draw: (c, sx, sy, sw, sh) => c.drawImage(img, sx, sy, sw, sh, 0, 0, PHOTO_W, PHOTO_H), close: () => undefined };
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

const toBase64 = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const r = new FileReader();
  r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
  r.onerror = () => reject(new Error('read'));
  r.readAsDataURL(blob);
});

/** base64 JPEG до 300 КБ. Бросает PhotoError: type (не изображение), open (файл не открылся), size (не удалось уложиться в размер). */
export async function preparePhoto(file: File): Promise<string> {
  if (!file.type.startsWith('image/')) throw new PhotoError('type');
  let src: Source;
  try {
    src = await open(file);
  } catch {
    throw new PhotoError('open');
  }
  try {
    if (!src.width || !src.height) throw new PhotoError('open');
    const canvas = document.createElement('canvas');
    canvas.width = PHOTO_W;
    canvas.height = PHOTO_H;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new PhotoError('open');
    // обрезка по центру до пропорции 5:7
    const k = Math.min(src.width / PHOTO_W, src.height / PHOTO_H);
    const sw = PHOTO_W * k;
    const sh = PHOTO_H * k;
    src.draw(ctx, (src.width - sw) / 2, (src.height - sh) / 2, sw, sh);
    for (const q of QUALITIES) {
      const blob = await new Promise<Blob | null>(r => canvas.toBlob(r, 'image/jpeg', q));
      if (!blob) throw new PhotoError('open');
      if (blob.size <= PHOTO_MAX_BYTES) return await toBase64(new Blob([stripJpegMeta(await readBytes(blob)) as BlobPart], { type: 'image/jpeg' }));
    }
    throw new PhotoError('size');
  } finally {
    src.close();
  }
}
