// Публичная страница сбора /camp/<имя> (Issue #470, docs/CAMP_SELF_SIGNUP_ACCEPTANCE.md, условия 57-61, 63).
// Без входа и без Telegram: анонимные вызовы camp_public и camp_guest_form (#1223) обычным fetch (без клиента Supabase, без сессии и без хранения данных). Весь текст из базы выводится через textContent, разметка не создается.

import { CAMP } from '../lib/clubInfo';
import { tr } from '../i18n';
import { botLink, isOwnContentBot } from '../lib/clubProfile';
import { CONSENT_VERSION, guestForm, isGuestForm, type GuestFormData, type RpcReply } from './guestForm';

interface Tariff { name: string; price: number }
interface Period { from: string | null; to: string | null; text: string }
interface PublicCamp {
  camp: { name: string; location: string | null; starts_on: string; ends_on: string; booking_fee: number | null; booking_deadline: string | null; full_payment_deadline: string | null; bot?: string | null; currency?: string | null };
  tariffs: Tariff[];
  terms: Period[];
  seats_available: boolean;
}

const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Имя сбора из пути /camp/<имя>; null, если путь или имя неверные (имя проверяется как при сохранении в настройках сбора). */
export function campSlugFromPath(pathname: string): string | null {
  const parts = pathname.split('/').filter(Boolean);
  if (parts.length !== 2 || parts[0] !== 'camp') return null;
  const s = parts[1].toLowerCase();
  return s.length >= 3 && s.length <= 60 && SLUG.test(s) ? s : null;
}

/** Ссылка на сбор в боте клуба (0361: бот из паспорта клуба сбора); без бота null. */
export const telegramLink = (slug: string, bot: string | null | undefined) => botLink(bot, `camp_${slug}`);

const fmtDate = (iso: string) => iso.split('-').reverse().join('.');
let sign = '₾'; // знак валюты клуба сбора приходит в ответе (0423)
const money = (n: number) => `${Math.round(Number(n) * 100) / 100} ${sign}`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

function isCamp(v: unknown): v is PublicCamp {
  const c = v as PublicCamp | null;
  return Boolean(c && typeof c === 'object' && c.camp && typeof c.camp === 'object' && typeof c.camp.name === 'string'
    && typeof c.camp.starts_on === 'string' && typeof c.camp.ends_on === 'string' && Array.isArray(c.tariffs) && Array.isArray(c.terms));
}

const periodText = (p: Period) => {
  const range = p.from && p.to ? tr('с {x} по {x2}', { x: fmtDate(p.from), x2: fmtDate(p.to) }) : p.from ? tr('с {x}', { x: fmtDate(p.from) }) : p.to ? tr('до {x}', { x: fmtDate(p.to) }) : tr('всегда');
  return `${range}: ${p.text}`;
};

function card(title: string, items: string[]): HTMLElement {
  const s = el('section', undefined, 'card');
  s.append(el('h2', title));
  const ul = el('ul');
  for (const t of items) ul.append(el('li', t));
  s.append(ul);
  return s;
}

// Описание сборов из презентации Winter Camp 2027: постоянный текст приложения, не данные базы
function about(): HTMLElement[] {
  const C = CAMP;
  const hero = el('img', undefined, 'hero');
  hero.src = '/img/camp-hero.jpg';
  hero.alt = C.title;
  hero.loading = 'lazy';
  return [
    hero,
    card(C.atmosphere.label, [C.atmosphere.title, C.atmosphere.text]),
    card(C.program.label, [C.program.lead, C.program.text]),
    card(C.hotel.label, [C.hotel.lead, ...C.hotel.items]),
    card(C.ages.label, C.ages.items.map(a => `${a.group}: ${a.text}`)),
    card(C.life.label, C.life.day.map(d => `${d.title}: ${d.text}`)),
    card(C.family.label, [C.family.lead, C.family.text, C.family.note]),
    card(C.result.label, [...C.result.numbers.map(([n, l]) => `${n} ${l}`), C.result.text]),
  ];
}

/** Форма гостевой заявки: null, если сервер ее не дает; outdated, если текст согласия на странице уже не тот. */
type Guest = GuestFormData | null | 'error' | 'outdated';

function guestBlock(slug: string, guest: Exclude<Guest, null>): HTMLElement {
  if (guest !== 'error' && guest !== 'outdated') return guestForm(slug, guest, money, callRpc);
  const box = el('section', undefined, 'card guest');
  box.append(el('h2', tr('Заявка для гостей')));
  const text = el('p', guest === 'error' ? tr('Не удалось загрузить форму заявки.') : tr('Форма обновилась. Обновите страницу, чтобы отправить заявку.'));
  text.setAttribute('role', 'alert');
  const b = el('button', guest === 'error' ? tr('Повторить') : tr('Обновить страницу'), 'btn');
  b.type = 'button';
  b.addEventListener('click', () => {
    if (guest === 'outdated') return window.location.reload();
    b.disabled = true;
    void fetchGuest(slug).then(next => {
      if (next === null) box.replaceChildren(el('h2', tr('Заявка для гостей')), el('p', tr('Прием заявок на этот сбор закрыт.')));
      else box.replaceWith(guestBlock(slug, next));
    });
  });
  box.append(text, b);
  return box;
}

function renderCamp(root: HTMLElement, slug: string, d: PublicCamp, guest: Guest) {
  sign = d.camp.currency || '₾';
  const c = d.camp;
  if (!isOwnContentBot(c.bot)) document.title = c.name;
  const main = el('main');
  main.append(el('h1', c.name));
  main.append(el('p', `${fmtDate(c.starts_on)} — ${fmtDate(c.ends_on)}${c.location ? ` · ${c.location}` : ''}`, 'muted'));
  main.append(el('p', d.seats_available ? tr('Есть места') : tr('Мест нет'), d.seats_available ? 'pill ok' : 'pill no'));
  const form = guest === null ? null : guestBlock(slug, guest);
  if (form && guest !== 'error' && guest !== 'outdated') {
    // Форма внизу, после описания и условий: кнопка сверху ведет к ней, адрес страницы не меняется
    const go = el('button', tr('Оставить заявку'), 'btn');
    go.type = 'button';
    go.addEventListener('click', () => { form.scrollIntoView?.({ block: 'start', behavior: 'smooth' }); form.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true }); });
    main.append(go);
  }
  if (isOwnContentBot(c.bot)) main.append(...about()); // описание Winter Camp только у сборов Kickstart (#1236 Т6)
  if (d.tariffs.length) main.append(card(tr('Тарифы'), d.tariffs.map(t => `${t.name}: ${money(t.price)}`)));
  const dates: string[] = [];
  if (c.booking_deadline) dates.push(c.booking_fee ? tr('Бронь {x} до {x2}', { x: money(c.booking_fee), x2: fmtDate(c.booking_deadline) }) : tr('Бронь до {x}', { x: fmtDate(c.booking_deadline) }));
  if (c.full_payment_deadline) dates.push(tr('Полная оплата до {x}', { x: fmtDate(c.full_payment_deadline) }));
  if (dates.length) main.append(card(tr('Сроки'), dates));
  if (d.terms.length) main.append(card(tr('Условия отмены'), d.terms.map(periodText)));
  if (form) main.append(form);
  const link = telegramLink(slug, c.bot);
  if (link) {
    const a = el('a', tr('Открыть в Telegram'), 'btn');
    a.href = link;
    main.append(a);
  }
  main.append(el('p', form ? tr('Запись игроков клуба на сбор оформляется в приложении клуба.') : tr('Запись на сбор оформляется в приложении клуба.'), 'muted'));
  root.replaceChildren(main);
}

function renderMessage(root: HTMLElement, title: string, text?: string, retry?: () => void) {
  const main = el('main');
  main.append(el('h1', title));
  if (text) main.append(el('p', text, 'muted'));
  if (retry) {
    const b = el('button', tr('Повторить'), 'btn');
    b.type = 'button';
    b.addEventListener('click', retry);
    main.append(b);
  }
  root.replaceChildren(main);
}

// Публичный ключ (publishable) и адрес базы подставляются при сборке; токен пользователя и cookie не отправляются
async function callRpc(name: string, args: Record<string, unknown>, wait = 20_000): Promise<RpcReply> {
  const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
  const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;
  if (!url || !key) return { ok: false, code: 'config' };
  // Без ограничения кнопка «Отправляем…» могла бы висеть, пока браузер ждет потерянную связь
  const abort = new AbortController();
  const timer = window.setTimeout(() => abort.abort(), wait);
  try {
    const res = await fetch(`${url}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: { apikey: key, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
      credentials: 'omit',
      cache: 'no-store',
      signal: abort.signal,
    });
    if (res.ok) return { ok: true, data: await res.json() };
    const { code, message: reason } = ((await res.json().catch(() => null)) ?? {}) as { code?: string; message?: string };
    return { ok: false, code, reason };
  } catch {
    return { ok: false };
  } finally {
    window.clearTimeout(timer);
  }
}

async function fetchCamp(slug: string): Promise<{ data: unknown } | 'config' | 'error'> {
  const r = await callRpc('camp_public', { sl: slug });
  return r.ok ? { data: r.data } : r.code === 'config' ? 'config' : 'error';
}

async function fetchGuest(slug: string): Promise<Guest> {
  const r = await callRpc('camp_guest_form', { p_slug: slug }, 8_000); // страница ждет обе части, чтобы форма не сдвигала текст
  if (!r.ok) return r.code === 'PGRST202' ? null : 'error'; // функции еще нет: страница как раньше
  if (r.data === null) return null;
  if (!isGuestForm(r.data)) return 'error';
  return r.data.consent_version === CONSENT_VERSION ? r.data : 'outdated';
}

/** Показывает страницу сбора для пути вида /camp/<имя> в элементе root. */
export function mountPublicCamp(root: HTMLElement, pathname: string): void {
  const slug = campSlugFromPath(pathname);
  if (!slug) return renderMessage(root, tr('Сбор не найден'), tr('Проверьте ссылку.'));
  let busy = false;
  const load = async () => {
    if (busy) return;
    busy = true;
    root.replaceChildren(el('p', tr('Загрузка…'), 'muted'));
    try {
      const [r, guest] = await Promise.all([fetchCamp(slug), fetchGuest(slug)]);
      if (r === 'config') return renderMessage(root, tr('Не удалось загрузить сбор'), tr('Страница временно недоступна. Попробуйте позже.'), load);
      if (r === 'error') return renderMessage(root, tr('Не удалось загрузить сбор'), tr('Нет связи с сервером. Попробуйте еще раз.'), load);
      if (r.data === null || r.data === undefined) return renderMessage(root, tr('Сбор не найден или запись закрыта'), tr('Проверьте ссылку или спросите у тренера.'));
      if (!isCamp(r.data)) return renderMessage(root, tr('Не удалось загрузить сбор'), tr('Ответ сервера не распознан. Попробуйте позже.'), load);
      renderCamp(root, slug, r.data, guest);
    } catch {
      renderMessage(root, tr('Не удалось загрузить сбор'), tr('Нет связи с сервером. Попробуйте еще раз.'), load);
    } finally {
      busy = false;
    }
  };
  void load();
}
