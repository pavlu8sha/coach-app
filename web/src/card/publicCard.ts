// Публичная страница карточки игрока /card/<токен> (К3, docs/PLAYER_CARD_PUBLIC_ACCEPTANCE.md П2.1–П2.2).
// Без входа, Telegram, сервис-воркера и хранения данных: анонимные вызовы public_player_card и public_card_color обычным fetch.
// Показываются только поля, которые родитель включил (имя, фамилия только если родитель включил, позиция, номер, группа, год, фото только если родитель включил, 0389).
// Сезон на карточке: оформление макета, считается в браузере по дате, сервер его не отдает.
// Любой текст из базы выводится через textContent. Неизвестная, отключенная и устаревшая ссылка выглядят одинаково.

import { CARD_THEMES, KICKSTART_BRAND, cardAlt, clubBrand, drawCard, seasonLabel, type CardModel, type CardTheme } from '../lib/playerCard';
import { cutPhoto } from '../lib/photoCut';
import { clubColorError } from '../ui/clubTheme';
import { tbilisiToday } from '../lib/campAttention';

interface PublicCard { first_name?: string; last_name?: string; theme?: string; position?: string; number?: number; group?: string; birth_year?: number; club?: string }

const TOKEN = /^[A-Za-z0-9_-]{24,200}$/;

/** Токен из пути /card/<токен>; null, если путь или токен неверные. */
export function cardTokenFromPath(pathname: string): string | null {
  const parts = pathname.split('/').filter(Boolean);
  if (parts.length !== 2 || parts[0] !== 'card') return null;
  return TOKEN.test(parts[1]) ? parts[1] : null;
}

/** Токен из адреса /card#<токен> (основной вид) или /card/<токен> (прежний): после # адрес не уходит на сервер и не теряется при переадресации. */
export function cardTokenFromLocation(pathname: string, hash: string): string | null {
  const fromPath = cardTokenFromPath(pathname);
  if (fromPath) return fromPath;
  const parts = pathname.split('/').filter(Boolean);
  if (parts.length !== 1 || parts[0] !== 'card') return null;
  const h = hash.startsWith('#') ? hash.slice(1) : hash;
  return TOKEN.test(h) ? h : null;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

const isStr = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 80;
/** Фото с сервера: base64 JPEG (до 300 КБ в player_photos). */
const isPhoto = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 420000 && /^[A-Za-z0-9+/]+={0,2}$/.test(v);
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 3000;

function isCard(v: unknown): v is PublicCard {
  const c = v as PublicCard | null;
  return Boolean(c && typeof c === 'object' && (c.first_name === undefined || isStr(c.first_name)) && (c.last_name === undefined || isStr(c.last_name)) && (c.theme === undefined || typeof c.theme === 'string') && (c.position === undefined || isStr(c.position))
    && (c.group === undefined || isStr(c.group)) && (c.club === undefined || isStr(c.club)) && (c.number === undefined || isInt(c.number)) && (c.birth_year === undefined || isInt(c.birth_year)));
}

/** Стиль с сервера; неизвестный или отсутствующий дает «Классику». */
const themeOf = (t: unknown): CardTheme => CARD_THEMES.find(x => x.value === t)?.value ?? 'classic';

const model = (c: PublicCard): CardModel => ({
  first: c.first_name ?? c.last_name ?? 'Игрок', last: c.first_name ? c.last_name ?? null : null, number: c.number ?? null, position: c.position ?? null,
  group: c.group ?? null, year: c.birth_year !== undefined ? String(c.birth_year) : null, season: seasonLabel(tbilisiToday()), theme: themeOf(c.theme),
});

async function fetchCard(tok: string, fn = 'public_player_card', signal?: AbortSignal): Promise<{ data: unknown } | 'config' | 'error'> {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
  if (!url || !key) return 'config';
  try {
    const res = await fetch(`${url}/rest/v1/rpc/${fn}`, {
      method: 'POST', headers: { apikey: key, 'Content-Type': 'application/json' }, body: JSON.stringify({ tok }),
      cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal,
    });
    if (!res.ok) return 'error';
    return { data: await res.json() };
  } catch {
    return 'error';
  }
}

/** Дополнение к карточке. Карточка важнее: при ошибке, долгом ответе или без миграции его просто нет. */
async function fetchExtra(tok: string, fn: string, ms: number): Promise<unknown> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ms);
  const r = await fetchCard(tok, fn, stop.signal);
  clearTimeout(timer);
  return typeof r === 'object' ? r.data : null;
}

/** Цвет клуба (0394); без него остается стандартный синий. */
async function fetchColor(tok: string): Promise<string | null> {
  const c = await fetchExtra(tok, 'public_card_color', 2500);
  return typeof c === 'string' && !clubColorError(c) ? c : null;
}

/** Фото ребенка (0389): сервер отдает его только если родитель включил фото. */
async function fetchPhoto(tok: string): Promise<string | null> {
  const p = await fetchExtra(tok, 'public_card_photo', 6000);
  if (!isPhoto(p)) return null;
  const mask = await fetchExtra(tok, 'public_card_photo_mask', 2500); // родитель убрал фон (0449); без контура обычное фото
  return (isPhoto(mask) ? await cutPhoto(p, mask) : null) ?? `data:image/jpeg;base64,${p}`;
}

function message(root: HTMLElement, title: string, text: string, retry?: () => void) {
  const m = el('main');
  m.append(el('h1', title), el('p', text, 'muted'));
  if (retry) {
    const b = el('button', 'Повторить', 'btn');
    b.type = 'button';
    b.addEventListener('click', retry);
    m.append(b);
  }
  root.replaceChildren(m);
}

async function render(root: HTMLElement, c: PublicCard, color: string | null, photoUrl: string | null) {
  const m = { ...model(c), color };
  if (c.club) document.title = `Карточка игрока · ${c.club}`;
  const main = el('main');
  const alt = cardAlt(m, false);
  try {
    const brand = c.club ? clubBrand(c.club) : KICKSTART_BRAND; // club сервер отдает только у других клубов (0387)
    // Фото не открылось: та же карточка без фото, а не текстовая замена
    const canvas = await drawCard(m, photoUrl, brand).catch(() => (photoUrl ? drawCard(m, null, brand) : Promise.reject(new Error('draw'))));
    canvas.className = 'pcard';
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', alt);
    main.append(canvas);
  } catch {
    // Браузер не смог нарисовать картинку: тот же набор полей текстом
    const s = el('section', undefined, 'card');
    s.setAttribute('aria-label', alt);
    s.append(el('h1', [m.first, m.last].filter(Boolean).join(' ')));
    for (const t of [m.position, m.group, m.year ? `Год рождения ${m.year}` : null, m.number !== null ? `Номер ${m.number}` : null]) if (t) s.append(el('p', t));
    s.append(el('p', `Сезон ${m.season}`, 'muted'));
    main.append(s);
  }
  root.replaceChildren(main);
}

export function mountPublicCard(root: HTMLElement, pathname: string, hash = ''): void {
  const tok = cardTokenFromLocation(pathname, hash);
  // Код нужен только для разбора обращений: P = в адресе нет токена, S = сервер вернул пусто. Причину (отключена, устарела) он не раскрывает.
  const dead = (code: 'P' | 'S') => message(root, 'Ссылка не работает', `Попросите родителя прислать новую ссылку. Код: ${code}`);
  if (!tok) return dead('P');
  let busy = false;
  const load = async () => {
    if (busy) return;
    busy = true;
    root.replaceChildren(el('p', 'Загрузка…', 'muted'));
    try {
      const r = await fetchCard(tok);
      if (r === 'config') return message(root, 'Не удалось загрузить карточку', 'Страница временно недоступна. Попробуйте позже.', load);
      if (r === 'error') return message(root, 'Не удалось загрузить карточку', 'Нет связи с сервером. Попробуйте еще раз.', load);
      if (r.data === null || r.data === undefined) return dead('S');
      if (!isCard(r.data)) return message(root, 'Не удалось загрузить карточку', 'Ответ сервера не распознан. Попробуйте позже.', load);
      const [color, photo] = await Promise.all([fetchColor(tok), fetchPhoto(tok)]);
      await render(root, r.data, color, photo);
    } catch {
      message(root, 'Не удалось загрузить карточку', 'Нет связи с сервером. Попробуйте еще раз.', load);
    } finally {
      busy = false;
    }
  };
  void load();
}
