import { seasonStart } from './seasonStats';

// Личная карточка игрока (К1, docs/PLAYER_CARD_IMAGE_ACCEPTANCE.md). Только лицевая сторона, без фото и публикации.

export type CardTheme = 'navy' | 'green' | 'red';
export interface CardOpts { number: boolean; position: boolean; group: boolean; year: boolean; theme: CardTheme }
export const defaultCardOpts: CardOpts = { number: true, position: true, group: true, year: true, theme: 'navy' };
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
    if (v && flag(v.number) && flag(v.position) && flag(v.group) && flag(v.year) && CARD_THEMES.some(t => t.value === v.theme)) return v as CardOpts;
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

function loadLogo(): Promise<HTMLImageElement | null> {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = '/logo-dark.png';
  });
}

/** PNG лицевой стороны: те же поля, что в предпросмотре. Бросает ошибку, если браузер не смог создать файл. */
export async function renderCardPng(m: CardModel): Promise<Blob> {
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
  const logo = await loadLogo();
  if (logo) ctx.drawImage(logo, W / 2 - 80, 90, 160, 160);
  ctx.font = `700 44px ${font}`;
  ctx.fillText('FC KICKSTART', W / 2, logo ? 310 : 190);
  if (m.number !== null) {
    ctx.font = `800 360px ${font}`;
    ctx.fillStyle = 'rgba(255,255,255,0.95)';
    ctx.fillText(String(m.number), W / 2, 760);
  }
  ctx.fillStyle = '#ffffff';
  const fit = (s: string, size: number, max: number) => {
    let px = size;
    ctx.font = `800 ${px}px ${font}`;
    while (px > 36 && ctx.measureText(s).width > max) { px -= 4; ctx.font = `800 ${px}px ${font}`; }
  };
  fit(m.first, 84, W - 160);
  ctx.fillText(m.first, W / 2, 920);
  if (m.last) { fit(m.last, 96, W - 160); ctx.fillText(m.last, W / 2, 1030); }
  ctx.font = `600 44px ${font}`;
  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  const lines = [m.position, m.group, m.year ? `Год рождения: ${m.year}` : null].filter((x): x is string => !!x);
  lines.forEach((s, n) => ctx.fillText(s, W / 2, 1150 + n * 70));
  return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('blob'))), 'image/png'));
}
