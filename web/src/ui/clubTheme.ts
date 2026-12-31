// Оттенки приложения из одного цвета клуба (docs/CLUB_THEME_ACCEPTANCE.md). Без цвета клуба не вызывается: действуют значения tokens.css.
// Светлота и насыщенность фонов, рамок и текста берутся из tokens.css, меняется только тон. Расчет в OKLCH: там равная светлота видна как равная.

export type ThemeMode = 'light' | 'dark';
const BASE = {
  light: { bg: '#f3f5fa', surface: '#ffffff', text: '#141c33', 'text-muted': '#5a6584', border: '#dadfec', 'border-strong': '#7a86a6', 'primary-subtle': '#dde4f6', 'neutral-fill': '#d2d8e6', 'neutral-strong': '#4a5575' },
  dark: { bg: '#0d1324', surface: '#161f38', text: '#e8ecf7', 'text-muted': '#97a3c2', border: '#27325a', 'border-strong': '#6474a6', 'primary-subtle': '#1f2d54', 'neutral-fill': '#2f3b63', 'neutral-strong': '#a8b3d0' },
};
/** Основной цвет стандартной темы (Kickstart). */
export const STANDARD_COLOR = '#25335a';
type BaseToken = keyof typeof BASE.light;
export type ClubToken = BaseToken | 'primary' | 'on-primary' | 'fill' | 'on-fill' | 'fill-2' | 'knob';
export type ClubTokens = Record<ClubToken, string>;
export const CLUB_TOKENS: ClubToken[] = [...(Object.keys(BASE.light) as BaseToken[]), 'primary', 'on-primary', 'fill', 'on-fill', 'fill-2', 'knob'];

/** Обычные фоны Telegram: внутри него фон и карточки не наши, ссылки должны читаться и там. */
const TELEGRAM_GROUNDS = { light: ['#ffffff', '#efeff4', '#f1f1f1'], dark: ['#000000', '#17212b', '#212121', '#1c1c1d', '#18222d', '#232e3c'] };
const TEXT_MIN = 4.5;
const FILL_MIN_DARK = 3;
const WHITE_MIN = 1.25;

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c: number) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
const linear = (hex: string) => [1, 3, 5].map(i => toLinear(parseInt(hex.slice(i, i + 2), 16) / 255));
const luminance = (hex: string) => {
  const [r, g, b] = linear(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** Контраст WCAG двух цветов #rrggbb: от 1 до 21. */
export function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** Почему цвет нельзя взять: неверный код, почти белый; null — можно. */
export function clubColorError(v: string): 'format' | 'light' | null {
  if (!/^#[0-9a-f]{6}$/i.test(v)) return 'format';
  return contrast(v, '#ffffff') < WHITE_MIN ? 'light' : null;
}

function toLch(hex: string): { l: number; c: number; h: number } {
  const [r, g, b] = linear(hex);
  const x = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const y = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const z = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const a = 1.9779984951 * x - 2.428592205 * y + 0.4505937099 * z;
  const bb = 0.0259040371 * x + 0.7827717662 * y - 0.808675766 * z;
  return { l: 0.2104542553 * x + 0.793617785 * y - 0.0040720468 * z, c: Math.hypot(a, bb), h: Math.atan2(bb, a) };
}

function lchToLinear(l: number, c: number, h: number): number[] {
  const a = c * Math.cos(h);
  const b = c * Math.sin(h);
  const x = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const y = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const z = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * x - 3.3077115913 * y + 0.2309699292 * z,
    -1.2684380046 * x + 2.6097574011 * y - 0.3413193965 * z,
    -0.0041960863 * x - 0.7034186147 * y + 1.707614701 * z,
  ];
}

/** Цвет #rrggbb; если экран такого не показывает, насыщенность снижается, тон и светлота остаются. */
function fromLch(l: number, c: number, h: number): string {
  let chroma = c;
  for (let i = 0; i < 60 && lchToLinear(l, chroma, h).some(v => v < -0.0005 || v > 1.0005); i += 1) chroma *= 0.95;
  return `#${lchToLinear(l, chroma, h).map(v => Math.round(toSrgb(Math.min(1, Math.max(0, v))) * 255).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * Синие краски, заданные в коде (карточка игрока, обложка «О клубе»): тот же цвет с тоном клуба, светлота и прозрачность прежние,
 * поэтому белый текст поверх читается одинаково у всех клубов. Без цвета клуба краска возвращается как есть.
 */
export function clubPaint(color: string | null | undefined): (paint: string) => string {
  if (!color || clubColorError(color)) return paint => paint;
  const seed = toLch(color.toLowerCase());
  const tint = Math.min(1, seed.c / 0.08); // серый и черный клуб: краски серые
  const turn = (hex: string) => {
    const b = toLch(hex);
    return fromLch(b.l, b.c * tint, seed.h);
  };
  return paint => {
    const rgba = /^rgba\((\d+),(\d+),(\d+),([\d.]+)\)$/.exec(paint);
    if (!rgba) return turn(paint.slice(0, 7)) + paint.slice(7); // #rrggbb или #rrggbbaa
    const hex = turn(`#${rgba.slice(1, 4).map(v => Number(v).toString(16).padStart(2, '0')).join('')}`);
    return `rgba(${[1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(',')},${rgba[4]})`;
  };
}

/** Стандартная тема теми же переменными: для предпросмотра, когда приложение уже в цвете клуба. Значения сверяет с tokens.css тест. */
export function standardTheme(mode: ThemeMode): ClubTokens {
  const [primary, onPrimary] = mode === 'dark' ? ['#7f9deb', '#0b1020'] : [STANDARD_COLOR, '#ffffff'];
  return { ...BASE[mode], primary, 'on-primary': onPrimary, fill: primary, 'on-fill': onPrimary, 'fill-2': `color-mix(in srgb, ${primary} 62%, #000)`, knob: '#fff' };
}

/** Все переменные темы для цвета клуба. Цвет заранее проверен clubColorError. */
export function clubTheme(color: string, mode: ThemeMode): ClubTokens {
  const seedHex = color.toLowerCase();
  const seed = toLch(seedHex);
  const dark = mode === 'dark';
  const step = dark ? 0.005 : -0.005;

  // Оттенок фонов: у серого и черного клуба его нет, в темной теме он слабее, иначе красный клуб дает бурый экран
  const tint = Math.min(1, seed.c / 0.05) * (dark ? 0.45 : 1);
  const base = Object.fromEntries((Object.entries(BASE[mode]) as [BaseToken, string][]).map(([name, hex]) => {
    const b = toLch(hex);
    return [name, hex === '#ffffff' ? hex : fromLch(b.l, b.c * tint, seed.h)];
  })) as Record<BaseToken, string>;

  // Текст, ссылки, значки. Красный клуб отодвигается по светлоте от цвета долга (Ц8)
  const deg = ((seed.h * 180) / Math.PI + 360) % 360;
  const red = seed.c > 0.08 && (deg < 45 || deg > 350);
  const grounds = [base.bg, base.surface, base['primary-subtle'], ...TELEGRAM_GROUNDS[mode]];
  const c = dark ? Math.min(seed.c, 0.13) : seed.c;
  let l = dark ? Math.max(seed.l, red ? 0.82 : 0.7) : Math.min(seed.l, red ? 0.38 : 0.6);
  while (l > 0 && l < 1 && !grounds.every(g => contrast(fromLch(l, c, seed.h), g) >= TEXT_MIN)) l += step;
  const primary = fromLch(l, c, seed.h);
  const onPrimary = dark ? base.bg : '#ffffff';

  // Заливка кнопок и вкладок: сам цвет клуба; в темной теме светлее, пока не отделится от карточки
  let fill = seedHex;
  for (let fl = seed.l; dark && fl < 1 && contrast(fill, base.surface) < FILL_MIN_DARK;) {
    fl += step;
    fill = fromLch(fl, seed.c, seed.h);
  }
  const ink = dark ? base.bg : base.text;
  const onFill = contrast(fill, '#ffffff') >= TEXT_MIN ? '#ffffff' : contrast(fill, ink) >= TEXT_MIN ? ink : '#000000';
  // Второй цвет градиента уходит от цвета надписи, чтобы она читалась по всей ширине
  const f = toLch(fill);
  const fill2 = onFill === '#ffffff' ? fromLch(f.l * 0.72, f.c, f.h) : fromLch(Math.min(0.97, f.l + 0.06), f.c * 0.8, f.h);

  return { ...base, primary, 'on-primary': onPrimary, fill, 'on-fill': onFill, 'fill-2': fill2, knob: onPrimary };
}
