// Игрок без фона (docs/PLAYER_PHOTO_ACCEPTANCE.md, Ф3): фото остается целым, рядом хранится контур (черно-белый JPEG, белое = игрок).
// Здесь контур накладывается на фото; строится он в cutoutMask.ts, читается в photoMask.ts.
import { loadImage } from './playerCard';

/** Среднее по квадрату (2r+1)² за линейное время; края повторяются. */
function boxBlur(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const pass = (from: Float32Array, n: number, lines: number, step: number, next: number) => {
    const to = new Float32Array(from.length);
    for (let l = 0; l < lines; l++) {
      const at = (i: number) => from[l * next + Math.min(n - 1, Math.max(0, i)) * step];
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += at(i);
      for (let i = 0; i < n; i++) {
        to[l * next + i * step] = sum / (2 * r + 1);
        sum += at(i + r + 1) - at(i - r);
      }
    }
    return to;
  };
  return pass(pass(src, w, h, 1, w), h, w, w, 1);
}

const EDGE = 3; // ширина каймы, куда попадает цвет старого фона
const SPREAD = 7; // откуда берется цвет для каймы

/** Прозрачность по контуру; цвет каймы берется изнутри игрока, чтобы не осталось зеленой полоски от травы. Меняет photo. */
export function cutPixels(photo: Uint8ClampedArray, mask: Uint8ClampedArray, w: number, h: number): void {
  const n = w * h;
  const a = new Float32Array(n);
  for (let i = 0; i < n; i++) a[i] = Math.min(1, Math.max(0, (mask[i * 4] - 8) / 239)); // шум JPEG у черного и белого отбрасываем
  const near = boxBlur(a, w, h, EDGE);
  const inside = new Float32Array(n);
  for (let i = 0; i < n; i++) inside[i] = near[i] > 0.99 ? 1 : 0;
  const weight = boxBlur(inside, w, h, SPREAD);
  const color = [0, 1, 2].map(c => {
    const v = new Float32Array(n);
    for (let i = 0; i < n; i++) v[i] = inside[i] ? photo[i * 4 + c] : 0;
    return boxBlur(v, w, h, SPREAD);
  });
  for (let i = 0; i < n; i++) {
    photo[i * 4 + 3] = a[i] * 255;
    if (!a[i] || inside[i] || weight[i] < 0.004) continue;
    const own = Math.min(1, Math.max(0, (near[i] - 0.7) / 0.3)); // чем ближе к краю, тем меньше исходного цвета
    for (let c = 0; c < 3; c++) photo[i * 4 + c] = own * photo[i * 4 + c] + (1 - own) * (color[c][i] / weight[i]);
  }
}

/** Фото с прозрачным фоном (адрес PNG) или null, если наложить не удалось: тогда показывается обычное фото. */
export async function cutPhoto(photo: string, mask: string | null): Promise<string | null> {
  if (!mask) return null;
  try {
    const [p, m] = await Promise.all([photo, mask].map(b => loadImage(`data:image/jpeg;base64,${b}`)));
    if (!p?.width || !m?.width) return null;
    const pixels = (img: HTMLImageElement) => {
      const canvas = document.createElement('canvas');
      canvas.width = p.width;
      canvas.height = p.height;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) throw new Error('canvas');
      ctx.drawImage(img, 0, 0, p.width, p.height);
      return { canvas, ctx, data: ctx.getImageData(0, 0, p.width, p.height) };
    };
    const out = pixels(p);
    cutPixels(out.data.data, pixels(m).data.data, p.width, p.height);
    out.ctx.putImageData(out.data, 0, 0);
    return out.canvas.toDataURL('image/png');
  } catch {
    return null;
  }
}
