import qrcode from 'qrcode-generator';
import { seasonStart } from './seasonStats';
import { playerTeam } from './coach';
import { clubPaint } from '../ui/clubTheme';

// Личная карточка игрока (К1, docs/PLAYER_CARD_IMAGE_ACCEPTANCE.md, редизайн 11.12 по макетам Павла A.1–A.3).
// Только лицевая сторона. Предпросмотр и PNG рисуются одним кодом renderCardPng.

export type CardTheme = 'classic' | 'dynamic' | 'premium';
export interface CardOpts { number: boolean; position: boolean; group: boolean; year: boolean; photo: boolean; theme: CardTheme }
export const defaultCardOpts: CardOpts = { number: true, position: true, group: true, year: true, photo: true, theme: 'classic' };
export const CARD_THEMES: { value: CardTheme; label: string }[] = [
  { value: 'classic', label: 'Классика' },
  { value: 'dynamic', label: 'Динамика' },
  { value: 'premium', label: 'Премиум' },
];

export interface CardInput {
  fullName: string;
  firstName: string | null;
  lastName: string | null;
  birthDate: string | null;
  groupName: string | null;
  position: string | null;
  jerseyNumber: number | null;
  jerseyTeam: string | null;
  jerseySeasonStart: string | null;
}
export interface CardModel { first: string; last: string | null; number: number | null; position: string | null; group: string | null; year: string | null; season: string; theme: CardTheme; /** цвет клуба; нет — стандартный синий */ color?: string | null }

const text = (s: string | null | undefined) => (s && s.trim() ? s.trim() : null);

/** Что попадает на карточку. Нет данных или поле выключено: значение null (строки на карточке нет). */
export function cardModel(i: CardInput, o: CardOpts, today: string): CardModel {
  const first = text(i.firstName);
  const last = text(i.lastName);
  const actualNumber = i.jerseyNumber !== null && i.jerseyTeam === playerTeam(i.groupName) && i.jerseySeasonStart === seasonStart(today) ? i.jerseyNumber : null;
  const year = i.birthDate && /^\d{4}-/.test(i.birthDate) ? i.birthDate.slice(0, 4) : null;
  return {
    first: first && last ? first : first ?? last ?? i.fullName,
    last: first && last ? last : null,
    number: o.number ? actualNumber : null,
    position: o.position ? text(i.position) : null,
    group: o.group ? text(i.groupName) : null,
    year: o.year ? year : null,
    season: seasonLabel(today),
    theme: o.theme,
  };
}

/** Сезон по правилу номера: с 1 сентября («2026/27»). */
export const seasonLabel = (today: string) => {
  const y = Number(seasonStart(today).slice(0, 4));
  return `${y}/${String(y + 1).slice(2)}`;
};

/** Строка под именем: непустые части через « · ». */
export const cardFacts = (m: CardModel) => [m.position, m.group, m.year].filter(Boolean).join(' · ');

/** Описание картинки для скринридера (К1.14). */
export const cardAlt = (m: CardModel, withPhoto: boolean) =>
  ['Карточка игрока: ' + [m.first, m.last].filter(Boolean).join(' '), m.number !== null ? `номер ${m.number}` : null, m.position, m.group, m.year ? `год рождения ${m.year}` : null, withPhoto ? 'с фото' : null].filter(Boolean).join(', ');

const key = (playerId: string) => `ks.card.opts.${playerId}`;

export function loadCardOpts(playerId: string): CardOpts {
  try {
    const v = JSON.parse(localStorage.getItem(key(playerId)) ?? 'null') as Partial<CardOpts> | null;
    const flag = (x: unknown): x is boolean => typeof x === 'boolean';
    // поле «фото» появилось в К2: выбор, сохраненный раньше, читается, фото по умолчанию включено
    if (v && flag(v.number) && flag(v.position) && flag(v.group) && flag(v.year) && (v.photo === undefined || flag(v.photo)) && CARD_THEMES.some(t => t.value === v.theme)) return { ...v, photo: v.photo ?? true } as CardOpts;
  } catch { /* поврежденное значение: берем поля по умолчанию */ }
  return defaultCardOpts;
}

export function saveCardOpts(playerId: string, o: CardOpts) {
  try { localStorage.setItem(key(playerId), JSON.stringify(o)); } catch { /* хранилище недоступно: выбор живет до закрытия экрана */ }
}

export function cardFileName(first: string, last: string | null): string {
  const safe = [first, last].filter(Boolean).join('-').replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '');
  return safe ? `karta-${safe}.png` : 'karta.png';
}

const W = 1080;
const H = 1512;
export const FONT = '-apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';

export function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export function roundPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Текст с разрядкой (letterSpacing есть не везде). */
export function spaced(ctx: CanvasRenderingContext2D, t: string, x: number, y: number, gap: number, align: 'left' | 'center') {
  const widths = [...t].map(ch => ctx.measureText(ch).width + gap);
  const total = widths.reduce((a, b) => a + b, 0) - gap;
  let cx = align === 'center' ? x - total / 2 : x;
  ctx.textAlign = 'left';
  [...t].forEach((ch, n) => { ctx.fillText(ch, cx, y); cx += widths[n]; });
}

export function fitFont(ctx: CanvasRenderingContext2D, t: string, size: number, min: number, max: number, weight = 800) {
  let px = size;
  ctx.font = `${weight} ${px}px ${FONT}`;
  while (px > min && ctx.measureText(t).width > max) { px -= 4; ctx.font = `${weight} ${px}px ${FONT}`; }
}

/** Блики по диагонали: на «Динамике» ярче и шире. */
export function stripes(ctx: CanvasRenderingContext2D, bright: number, paint: (c: string) => string, height = H) {
  const bands: [number, number, number][] = [[-100, 420, 0.07], [180, 330, 0.05], [560, 260, 0.06], [820, 520, 0.04]];
  for (const [x, w, a] of bands) {
    ctx.fillStyle = paint(`rgba(120,170,255,${a * bright})`);
    ctx.beginPath();
    ctx.moveTo(x + 420, 0);
    ctx.lineTo(x + 420 + w, 0);
    ctx.lineTo(x - 700 + w, height);
    ctx.lineTo(x - 700, height);
    ctx.closePath();
    ctx.fill();
  }
}

/** PNG лицевой стороны: то же, что в предпросмотре. Бросает ошибку, если браузер не смог создать файл или фото. */
/** Рисует карточку на canvas. Публичная страница показывает сам canvas (без blob и картинки: на iPhone в Safari картинка из blob оставалась пустой). */
/** Подпись клуба на карточке: Kickstart — знак и прежний текст, другой клуб — его название (#1236 Т4). */
export interface CardBrand { own: boolean; name: string; footer: string }
export const KICKSTART_BRAND: CardBrand = { own: true, name: 'KICKSTART', footer: 'FC KICKSTART' };
export const clubBrand = (title: string): CardBrand => ({ own: false, name: title.trim().toUpperCase(), footer: title.trim().toUpperCase() });
export function drawBrand(ctx: CanvasRenderingContext2D, brand: CardBrand, x: number) {
  // длинное название ужимается: справа стоит сезон
  let size = 60;
  if (!brand.own) while (size > 24 && ctx.measureText(brand.name).width > W - x - 340) { size -= 2; ctx.font = `italic 800 ${size}px ${FONT}`; }
  ctx.fillText(brand.name, x, 148);
}

export async function drawCard(m: CardModel, photoUrl: string | null = null, brand: CardBrand = KICKSTART_BRAND): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas');
  const photo = photoUrl ? await loadImage(photoUrl) : null;
  if (photoUrl && !photo) throw new Error('photo');
  const mark = brand.own ? await loadImage('/card-mark-white.png') : null; // знак Kickstart другим клубам не ставим (#1236 Т4)
  const premium = m.theme === 'premium';
  const dynamic = m.theme === 'dynamic';
  const paint = clubPaint(m.color);

  // карточка с закругленными углами (вне углов прозрачно)
  roundPath(ctx, 0, 0, W, H, 76);
  ctx.save();
  ctx.clip();
  const bg = ctx.createLinearGradient(0, 0, W * 0.4, H);
  bg.addColorStop(0, paint('#12306a'));
  bg.addColorStop(0.55, paint('#0a1d46'));
  bg.addColorStop(1, paint('#050f2a'));
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  // свет прожекторов
  const glow = ctx.createRadialGradient(W * 0.8, 160, 20, W * 0.8, 160, 620);
  glow.addColorStop(0, paint('rgba(120,175,255,0.55)'));
  glow.addColorStop(1, paint('rgba(120,175,255,0)'));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  const glow2 = ctx.createRadialGradient(W * 0.15, 420, 10, W * 0.15, 420, 420);
  glow2.addColorStop(0, paint('rgba(120,175,255,0.35)'));
  glow2.addColorStop(1, paint('rgba(120,175,255,0)'));
  ctx.fillStyle = glow2;
  ctx.fillRect(0, 0, W, H);

  if (photo) {
    // фото на всю карточку, обрезка по центру
    const k = Math.max(W / photo.width, H / photo.height);
    const pw = photo.width * k;
    const ph = photo.height * k;
    ctx.drawImage(photo, (W - pw) / 2, (H - ph) / 2, pw, ph);
  } else {
    // без фото: силуэт игрока, композиция остается законченной
    ctx.fillStyle = paint('rgba(8,22,58,0.85)');
    ctx.beginPath();
    ctx.arc(W / 2, 560, 190, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(W / 2, 1090, 400, 420, 0, Math.PI, 0);
    ctx.fill();
    ctx.fillStyle = paint('rgba(100,150,240,0.10)');
    ctx.beginPath();
    ctx.arc(W / 2, 560, 190, 0, Math.PI * 2);
    ctx.fill();
  }
  stripes(ctx, dynamic ? 2.2 : 1, paint);
  // затемнение снизу и сверху для читаемости текста
  const shade = ctx.createLinearGradient(0, H * 0.5, 0, H);
  shade.addColorStop(0, paint('rgba(4,12,34,0)'));
  shade.addColorStop(0.55, paint('rgba(4,12,34,0.82)'));
  shade.addColorStop(1, paint('rgba(4,12,34,0.97)'));
  ctx.fillStyle = shade;
  ctx.fillRect(0, H * 0.5, W, H * 0.5);
  const top = ctx.createLinearGradient(0, 0, 0, 300);
  top.addColorStop(0, paint('rgba(4,12,34,0.75)'));
  top.addColorStop(1, paint('rgba(4,12,34,0)'));
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, W, 300);
  ctx.restore();

  // рамка
  const frame = ctx.createLinearGradient(0, 0, W, H);
  if (premium) { frame.addColorStop(0, '#f0d9a0'); frame.addColorStop(0.5, '#b8924c'); frame.addColorStop(1, '#e6c887'); } else { frame.addColorStop(0, paint('#6aa0ff')); frame.addColorStop(0.5, paint('rgba(90,140,240,0.35)')); frame.addColorStop(1, paint('#4f86f0')); }
  ctx.strokeStyle = frame;
  ctx.lineWidth = premium ? 8 : 5;
  roundPath(ctx, 14, 14, W - 28, H - 28, 66);
  ctx.stroke();
  if (premium) {
    ctx.lineWidth = 2;
    roundPath(ctx, 36, 36, W - 72, H - 72, 48);
    ctx.stroke();
  }

  // верх: знак клуба и сезон
  ctx.fillStyle = '#ffffff';
  const mw = 110;
  if (mark) ctx.drawImage(mark, 84, 76, mw, (mark.height / mark.width) * mw);
  ctx.textAlign = 'left';
  ctx.font = `italic 800 60px ${FONT}`;
  drawBrand(ctx, brand, mark ? 84 + mw + 24 : 84);
  ctx.textAlign = 'right';
  ctx.font = `600 46px ${FONT}`;
  ctx.fillStyle = premium ? '#e9cf94' : 'rgba(255,255,255,0.88)';
  ctx.fillText(m.season, W - 84, 146);

  // низ: имя слева, номер справа
  const hasNumber = m.number !== null;
  const nameMax = hasNumber ? W - 84 - 84 - 330 : W - 168;
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'left';
  const baseY = 1130;
  const lastY = m.last ? baseY : null;
  if (m.last) {
    fitFont(ctx, m.first, 112, 52, nameMax);
    ctx.fillText(m.first, 84, baseY - 118);
    fitFont(ctx, m.last, 124, 56, nameMax);
    ctx.fillText(m.last, 84, baseY);
  } else {
    fitFont(ctx, m.first, 118, 52, nameMax);
    ctx.fillText(m.first, 84, baseY);
  }
  if (hasNumber) {
    ctx.textAlign = 'right';
    ctx.font = `800 ${String(m.number).length > 2 ? 190 : 250}px ${FONT}`;
    ctx.fillStyle = premium ? '#f1d9a1' : '#ffffff';
    ctx.fillText(String(m.number), W - 84, baseY + 6);
  }
  const facts = cardFacts(m);
  if (facts) {
    ctx.textAlign = 'left';
    ctx.fillStyle = paint('rgba(205,220,250,0.92)');
    ctx.font = `500 46px ${FONT}`;
    let f = facts;
    while (f.length > 8 && ctx.measureText(f).width > W - 168) f = f.slice(0, -2);
    ctx.fillText(f === facts ? f : `${f.trimEnd()}…`, 84, (lastY ?? baseY) + 78);
  }
  // линия и подпись клуба
  ctx.strokeStyle = paint('rgba(160,190,255,0.35)');
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(84, 1290);
  ctx.lineTo(W - 84, 1290);
  ctx.stroke();
  ctx.fillStyle = premium ? '#e9cf94' : paint('rgba(190,210,255,0.85)');
  ctx.font = `600 32px ${FONT}`;
  if (!brand.own) fitFont(ctx, brand.footer, 32, 14, W - 168 - 6 * brand.footer.length, 600);
  spaced(ctx, brand.footer, W / 2, 1385, brand.own ? 14 : 6, 'center');
  return canvas;
}

export async function renderCardPng(m: CardModel, photoUrl: string | null = null, brand: CardBrand = KICKSTART_BRAND): Promise<Blob> {
  const canvas = await drawCard(m, photoUrl, brand);
  return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('blob'))), 'image/png'));
}

/** Матрица QR (true = темный модуль) для адреса; уровень коррекции M, версия подбирается по длине. Считается в браузере. */
export function qrMatrix(text: string): boolean[][] {
  const q = qrcode(0, 'M');
  q.addData(text);
  q.make();
  const n = q.getModuleCount();
  return Array.from({ length: n }, (_r, r) => Array.from({ length: n }, (_c, c) => q.isDark(r, c)));
}

/** Оборот карточки: знак клуба, сезон, QR на адрес ссылки, подпись. Данных игрока на обороте нет (его отдают посторонним). */
export async function drawCardBack(url: string, theme: CardTheme, season: string, brand: CardBrand = KICKSTART_BRAND, color: string | null = null): Promise<HTMLCanvasElement> {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas');
  const mark = brand.own ? await loadImage('/card-mark-white.png') : null; // знак Kickstart другим клубам не ставим (#1236 Т4)
  const premium = theme === 'premium';
  const dynamic = theme === 'dynamic';
  const paint = clubPaint(color);

  roundPath(ctx, 0, 0, W, H, 76);
  ctx.save();
  ctx.clip();
  const bg = ctx.createLinearGradient(0, 0, W * 0.4, H);
  bg.addColorStop(0, paint('#12306a'));
  bg.addColorStop(0.55, paint('#0a1d46'));
  bg.addColorStop(1, paint('#050f2a'));
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W * 0.8, 160, 20, W * 0.8, 160, 620);
  glow.addColorStop(0, paint('rgba(120,175,255,0.45)'));
  glow.addColorStop(1, paint('rgba(120,175,255,0)'));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);
  stripes(ctx, dynamic ? 2.2 : 1, paint);
  ctx.restore();

  const frame = ctx.createLinearGradient(0, 0, W, H);
  if (premium) { frame.addColorStop(0, '#f0d9a0'); frame.addColorStop(0.5, '#b8924c'); frame.addColorStop(1, '#e6c887'); } else { frame.addColorStop(0, paint('#6aa0ff')); frame.addColorStop(0.5, paint('rgba(90,140,240,0.35)')); frame.addColorStop(1, paint('#4f86f0')); }
  ctx.strokeStyle = frame;
  ctx.lineWidth = premium ? 8 : 5;
  roundPath(ctx, 14, 14, W - 28, H - 28, 66);
  ctx.stroke();
  if (premium) {
    ctx.lineWidth = 2;
    roundPath(ctx, 36, 36, W - 72, H - 72, 48);
    ctx.stroke();
  }

  ctx.fillStyle = '#ffffff';
  const mw = 110;
  if (mark) ctx.drawImage(mark, 84, 76, mw, (mark.height / mark.width) * mw);
  ctx.textAlign = 'left';
  ctx.font = `italic 800 60px ${FONT}`;
  drawBrand(ctx, brand, mark ? 84 + mw + 24 : 84);
  ctx.textAlign = 'right';
  ctx.font = `600 46px ${FONT}`;
  ctx.fillStyle = premium ? '#e9cf94' : 'rgba(255,255,255,0.88)';
  ctx.fillText(season, W - 84, 146);

  // QR: белая подложка, поля не меньше 4 модулей, размер модуля целый (четкие края)
  const m = qrMatrix(url);
  const n = m.length;
  const quiet = 4;
  const cell = Math.floor(720 / (n + quiet * 2));
  const side = cell * (n + quiet * 2);
  const x0 = Math.round((W - side) / 2);
  const y0 = 330;
  ctx.fillStyle = '#ffffff';
  roundPath(ctx, x0, y0, side, side, 36);
  ctx.fill();
  ctx.fillStyle = paint('#0a1d46');
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (m[r][c]) ctx.fillRect(x0 + (c + quiet) * cell, y0 + (r + quiet) * cell, cell, cell);

  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = `700 54px ${FONT}`;
  ctx.fillText('Откройте карточку игрока', W / 2, y0 + side + 110);
  ctx.fillStyle = paint('rgba(205,220,250,0.85)');
  ctx.font = `500 38px ${FONT}`;
  ctx.fillText('Наведите камеру телефона на код', W / 2, y0 + side + 172);

  ctx.fillStyle = premium ? '#e9cf94' : paint('rgba(190,210,255,0.85)');
  ctx.font = `600 32px ${FONT}`;
  if (!brand.own) fitFont(ctx, brand.footer, 32, 14, W - 168 - 6 * brand.footer.length, 600);
  spaced(ctx, brand.footer, W / 2, 1385, brand.own ? 14 : 6, 'center');
  return canvas;
}

export async function renderCardBackPng(url: string, theme: CardTheme, season: string, brand: CardBrand = KICKSTART_BRAND, color: string | null = null): Promise<Blob> {
  const canvas = await drawCardBack(url, theme, season, brand, color);
  return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('blob'))), 'image/png'));
}
