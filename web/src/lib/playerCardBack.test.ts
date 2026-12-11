import { beforeEach, describe, expect, it, vi } from 'vitest';
import { drawCardBack, qrMatrix } from './playerCard';

const URL_ = `https://coach.example/card#${'a'.repeat(64)}`;
const texts: string[] = [];

beforeEach(() => {
  texts.length = 0;
  const ctx = new Proxy({}, {
    get: (_t, k) => (k === 'measureText' ? () => ({ width: 100 }) : k === 'fillText' ? (t: string) => texts.push(t) : () => ({ addColorStop: () => undefined })),
    set: () => true,
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ctx) as never);
  vi.stubGlobal('Image', class { onload: () => void = () => {}; onerror: () => void = () => {}; set src(_v: string) { queueMicrotask(() => this.onerror()); } });
});

describe('QR оборота (О4)', () => {
  it('матрица квадратная, размер по версии QR, три поисковых узора в углах', () => {
    const m = qrMatrix(URL_);
    expect(m.length).toBeGreaterThanOrEqual(21);
    expect((m.length - 17) % 4).toBe(0);
    expect(m.every(r => r.length === m.length)).toBe(true);
    const n = m.length;
    // верхний левый, верхний правый и нижний левый узоры: тёмный угол 7×7 с тёмным центром
    for (const [r, c] of [[0, 0], [0, n - 7], [n - 7, 0]]) {
      expect(m[r][c]).toBe(true);
      expect(m[r + 3][c + 3]).toBe(true);
      expect(m[r + 1][c + 1]).toBe(false);
    }
  });

  it('разные адреса дают разные матрицы', () => {
    expect(qrMatrix(URL_)).not.toEqual(qrMatrix(URL_.replace('a', 'b')));
  });
});

describe('оборот карточки (О3)', () => {
  it('холст 1080×1512, на нём только знак клуба, подпись, сезон; никаких данных игрока', async () => {
    const c = await drawCardBack(URL_, 'classic', '2026/27');
    expect(c.width).toBe(1080);
    expect(c.height).toBe(1512);
    const all = texts.join(' | ');
    expect(all).toContain('KICKSTART');
    expect(all).toContain('2026/27');
    expect(all).toContain('Откройте карточку игрока');
    expect(all).not.toContain('aaaa'); // адрес и токен текстом не выводятся
  });

  it('все три стиля рисуются', async () => {
    for (const t of ['classic', 'dynamic', 'premium'] as const) await expect(drawCardBack(URL_, t, '2026/27')).resolves.toBeTruthy();
  });
});
