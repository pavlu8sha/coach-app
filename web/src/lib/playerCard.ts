import { seasonStart } from './seasonStats';

// Личная карточка игрока (К1, docs/PLAYER_CARD_IMAGE_ACCEPTANCE.md). Только лицевая сторона, без фото и публикации.

export type CardTheme = 'navy' | 'green' | 'red';
export interface CardOpts { number: boolean; position: boolean; group: boolean; year: boolean; photo: boolean; theme: CardTheme }
export const defaultCardOpts: CardOpts = { number: true, position: true, group: true, year: true, photo: true, theme: 'navy' };
export const CARD_THEMES: { value: CardTheme; label: string; from: string; to: string }[] = [
  { value: 'navy', label: 'Синий', from: '#14305f', to: '#0a1a38' },
  { value: 'green', label: 'Зелёный', from: '#14664a', to: '#0a3a2a' },
  { value: 'red', label: 'Красный', from: '#8a1f2b', to: '#4a0f17' },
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
export interface CardModel { first: string; last: string | null; number: number | null; position: string | null; group: string | null; year: string | null; theme: CardTheme }

import { playerTeam } from './coach';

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
    theme: o.theme,
  };
}

const key = (playerId: string) => `ks.card.opts.${playerId}`;

export function loadCardOpts(playerId: string): CardOpts {
  try {
    const v = JSON.parse(localStorage.getItem(key(playerId)) ?? 'null') as Partial<CardOpts> | null;
    const flag = (x: unknown): x is boolean => typeof x === 'boolean';
    // поле «фото» появилось в К2: выбор, сохранённый раньше, читается, фото по умолчанию включено
    if (v && flag(v.number) && flag(v.position) && flag(v.group) && flag(v.year) && (v.photo === undefined || flag(v.photo)) && CARD_THEMES.some(t => t.value === v.theme)) return { ...v, photo: v.photo ?? true } as CardOpts;
  } catch { /* повреждённое значение: берём поля по умолчанию */ }
  return defaultCardOpts;
}

export function saveCardOpts(playerId: string, o: CardOpts) {
  try { localStorage.setItem(key(playerId), JSON.stringify(o)); } catch { /* хранилище недоступно: выбор живёт до закрытия экрана */ }
}

export function cardFileName(first: string, last: string | null): string {
  const safe = [first, last].filter(Boolean).join('-').replace(/[\\/:*?"<>|\s]+/g, '-').replace(/^-+|-+$/g, '');
  return safe ? `karta-${safe}.png` : 'karta.png';
}

const W = 1080;
const H = 1512;

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

/** PNG лицевой стороны: те же поля, что в предпросмотре. Бросает ошибку, если браузер не смог создать файл. */
export async function renderCardPng(m: CardModel, photoUrl: string | null = null): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('canvas');
  const t = CARD_THEMES.find(x => x.value === m.theme) ?? CARD_THEMES[0];
  const g = ctx.createLinearGradient(0, 0, W, H);
  g.addColorStop(0, t.from);
  g.addColorStop(1, t.to);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(255,255,255,0.35)';
  ctx.lineWidth = 6;
  ctx.strokeRect(36, 36, W - 72, H - 72);
  const font = '-apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  const photo = photoUrl ? await loadImage(photoUrl) : null;
  if (photoUrl && !photo) throw new Error('photo');
  const logo = await loadImage('/logo-dark.png');
  if (photo) {
    // фото 4:5 по центру; номер значком в правом нижнем углу фото
    if (logo) ctx.drawImage(logo, 90, 80, 110, 110);
    ctx.font = `700 40px ${font}`;
    ctx.fillText('FC KICKSTART', W / 2, 150);
    ctx.drawImage(photo, 240, 230, 600, 750);
    if (m.number !== null) {
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(700, 850, 140, 130);
      ctx.fillStyle = '#ffffff';
      ctx.font = `800 96px ${font}`;
      ctx.fillText(String(m.number), 770, 950);
    }
  } else {
    if (logo) ctx.drawImage(logo, W / 2 - 80, 90, 160, 160);
    ctx.font = `700 44px ${font}`;
    ctx.fillText('FC KICKSTART', W / 2, logo ? 310 : 190);
    if (m.number !== null) {
      ctx.font = `800 360px ${font}`;
      ctx.fillStyle = 'rgba(255,255,255,0.95)';
      ctx.fillText(String(m.number), W / 2, 760);
    }
  }
  ctx.fillStyle = '#ffffff';
  const fit = (s: string, size: number, max: number) => {
    let px = size;
    ctx.font = `800 ${px}px ${font}`;
    while (px > 36 && ctx.measureText(s).width > max) { px -= 4; ctx.font = `800 ${px}px ${font}`; }
  };
  const top = photo ? 1070 : 920;
  fit(m.first, photo ? 72 : 84, W - 160);
  ctx.fillText(m.first, W / 2, top);
  if (m.last) { fit(m.last, photo ? 80 : 96, W - 160); ctx.fillText(m.last, W / 2, top + (photo ? 90 : 110)); }
  ctx.font = `600 ${photo ? 40 : 44}px ${font}`;
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  const lines = [m.position, m.group, m.year ? `Год рождения: ${m.year}` : null].filter((x): x is string => !!x);
  lines.forEach((t2, n) => ctx.fillText(t2, W / 2, (photo ? 1230 : 1150) + n * (photo ? 62 : 70)));
  return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('blob'))), 'image/png'));
}
