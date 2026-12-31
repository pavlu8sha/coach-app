// Гостевая заявка на странице сбора (#1223, docs/acceptance/camp-guest-web-ui.md, Э1–Э7). Сервер: camp_guest_form и camp_guest_submit (0480).
// Код заявки секретный: живет только в памяти страницы, не пишется в адрес, хранилища и журналы.
import { locale, tr } from '../i18n';

/** Версия, к которой относится текст согласия ниже. Другой смысл текста: новая версия на сервере и здесь. */
export const CONSENT_VERSION = 'camp-guest-1';
export const consentText = () => tr('Я родитель или законный представитель ребенка и даю согласие на обработку указанных данных клубом для рассмотрения заявки на сбор и связи со мной. Неподтвержденная заявка удаляется.');

export interface GuestTariff { id: string; name: string; price: number }
export interface GuestFormData { /** Официальный бот клуба сбора: ссылка подтверждения может вести только в него. */ bot: string; consent_version: string; tariffs: GuestTariff[] }
export type RpcReply = { ok: true; data: unknown } | { ok: false; code?: string; /** Ответ базы для выбора нашего текста, сам он не показывается. */ reason?: string };
export type Rpc = (name: string, args: Record<string, unknown>) => Promise<RpcReply>;

export function isGuestForm(v: unknown): v is GuestFormData {
  const f = v as GuestFormData | null;
  return Boolean(f && typeof f === 'object' && typeof f.bot === 'string' && /^[A-Za-z0-9_]{3,64}$/.test(f.bot) && typeof f.consent_version === 'string' && Array.isArray(f.tariffs) && f.tariffs.length > 0
    && f.tariffs.every(t => t && typeof t.id === 'string' && typeof t.name === 'string'));
}

/** Ссылка подтверждения только в официальный бот этого сбора и только с кодом этой заявки (#1654). Регистр Telegram не различает только в имени бота. */
export function confirmLink(v: unknown, bot: string, code: string): string | null {
  const m = typeof v === 'string' ? /^https:\/\/t\.me\/([A-Za-z0-9_]{3,64})\?start=cg_([0-9a-f-]{36})$/.exec(v) : null;
  return m && m[1].toLowerCase() === bot.toLowerCase() && m[2] === code ? m[0] : null;
}

// Проверки те же, что на сервере (camp_guest_name_ok и camp_guest_submit): сервер решает, экран подсказывает
const clean = (s: string) => s.trim().replace(/\s+/g, ' ');
const nameOk = (s: string) => { const t = clean(s); return t.length >= 2 && t.length <= 80 && /\p{L}/u.test(t) && !/[0-9/\\:@<>#_]/.test(t); };
const phoneOk = (s: string) => { const t = s.trim(); return t.length >= 5 && t.length <= 30 && /^[0-9+()\- ]+$/.test(t) && t.replace(/\D/g, '').length >= 5; };
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const birthOk = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && s >= '2000-01-01' && s <= today();

const LIFE = 30 * 60_000;
/** Срок по часам телефона. Если они спешат или отстают, считаем полчаса от ответа: иначе ссылка пропала бы сразу. */
const deadline = (expires: Date): Date => {
  const left = expires.getTime() - Date.now();
  return left > 0 && left <= LIFE + 60_000 ? expires : new Date(Date.now() + LIFE);
};

const REFUSALS: Record<string, string> = {
  'consent required': tr('Нужно согласие на обработку данных. Если галочка стоит, обновите страницу.'),
  'bad application': tr('Проверьте данные в форме.'),
  'camp closed': tr('Прием заявок на этот сбор закрыт.'),
  'camp full': tr('На сборе нет свободных мест.'),
  'tariff not found': tr('Тариф изменился. Обновите страницу.'),
  'code used': tr('Не получилось отправить. Нажмите кнопку еще раз.'),
  'too many requests': tr('Слишком много заявок. Попробуйте позже.'),
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string, cls?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}

export function guestForm(slug: string, data: GuestFormData, money: (n: number) => string, rpc: Rpc): HTMLElement {
  const box = el('section', undefined, 'card guest');
  box.id = 'guest';
  const form = el('form');
  form.noValidate = true; // подсказки браузера были бы на языке телефона, а не страницы
  form.autocomplete = 'off';
  const step = (n: 1 | 2) => { const e = el('div', tr('Шаг {n} из 2', { n }), 'guest-step'); e.dataset.step = String(n); return e; };
  const title = el('h2', tr('Заявка для гостей'));
  title.tabIndex = -1;
  form.append(step(1), title,
    el('p', tr('Для детей, которые не занимаются в клубе. Родители игроков клуба записываются в приложении.')),
    el('p', tr('Заявка не бронирует место: решение принимает администратор клуба. Отправить ее нужно через Telegram.')));

  let code = '';
  let bot = data.bot;
  const checks: { input: HTMLInputElement | HTMLSelectElement; valid: () => boolean; error: HTMLElement; text: string }[] = [];
  let seq = 0;
  const field = <T extends HTMLInputElement | HTMLSelectElement>(label: string, input: T, valid: () => boolean, text: string): T => {
    const id = `guest-f${++seq}`;
    const error = el('span', undefined, 'field-error');
    error.id = `${id}-error`;
    input.id = id;
    input.setAttribute('aria-required', 'true');
    const l = el('label', label);
    l.htmlFor = id;
    const row = el('div', undefined, input.type === 'checkbox' ? 'field check' : 'field');
    if (input.type === 'checkbox') row.append(input, l, error);
    else row.append(l, input, error);
    form.append(row);
    checks.push({ input, valid, error, text });
    return input;
  };
  const input = (type: string, max?: number) => { const i = el('input'); i.type = type; if (max) i.maxLength = max; return i; };
  const mark = (c: (typeof checks)[number], bad: boolean) => {
    c.error.textContent = bad ? c.text : '';
    if (bad) { c.input.setAttribute('aria-invalid', 'true'); c.input.setAttribute('aria-describedby', c.error.id); }
    else { c.input.removeAttribute('aria-invalid'); c.input.removeAttribute('aria-describedby'); }
  };

  const nameText = tr('От 2 до 80 букв, без цифр.');
  const childInput = input('text', 80);
  const child = field(tr('Имя и фамилия ребенка'), childInput, () => nameOk(childInput.value), nameText);
  const birthInput = input('date');
  birthInput.min = '2000-01-01';
  birthInput.max = today();
  const birth = field(tr('Дата рождения ребенка'), birthInput, () => birthOk(birthInput.value), tr('Укажите дату рождения.'));
  const select = el('select');
  for (const t of data.tariffs) { const o = el('option', `${t.name} · ${money(t.price)}`); o.value = t.id; select.append(o); }
  const tariff = field(tr('Тариф'), select, () => select.value !== '', tr('Выберите тариф.'));
  const parentInput = input('text', 80);
  const parent = field(tr('Имя и фамилия родителя'), parentInput, () => nameOk(parentInput.value), nameText);
  const phoneInput = input('tel', 30);
  const phone = field(tr('Телефон для связи'), phoneInput, () => phoneOk(phoneInput.value), tr('Укажите телефон: не меньше 5 цифр.'));
  const consentInput = input('checkbox');
  const consent = field(consentText(), consentInput, () => consentInput.checked, tr('Без согласия заявку принять нельзя.'));

  const message = el('p', undefined, 'form-error');
  message.setAttribute('role', 'alert');
  const send = el('button', tr('Продолжить'), 'btn');
  send.type = 'submit';
  form.append(message, send);
  box.append(form);

  const changed = (e: Event) => {
    code = ''; // данные другие: прежний код к ним не относится
    message.textContent = '';
    const c = checks.find(x => x.input === e.target);
    if (c && c.input.getAttribute('aria-invalid')) mark(c, !c.valid());
  };
  form.addEventListener('input', changed);
  form.addEventListener('change', changed);

  let busy = false;
  const lock = (on: boolean) => {
    busy = on;
    for (const c of checks) c.input.disabled = on;
    send.disabled = on;
    send.textContent = on ? tr('Отправляем…') : tr('Продолжить');
  };
  const show = (node: HTMLElement, focus: HTMLElement) => {
    box.replaceChildren(node);
    focus.focus({ preventScroll: true });
    box.scrollIntoView?.({ block: 'start' });
  };

  const confirm = (link: string, expires: Date) => {
    const done = el('div');
    const head = el('h2', tr('Подтвердите заявку в Telegram'));
    head.tabIndex = -1;
    const time = expires.toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
    const text = el('p', tr('Заявка еще не отправлена. Подтвердите ее в боте до {time}. Заявка не бронирует место: решение принимает администратор.', { time }));
    text.setAttribute('role', 'status');
    const a = el('a', tr('Подтвердить в Telegram'), 'btn telegram');
    a.href = link;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    const hint = el('p', tr('Ответ клуба придет в приложение: «О клубе» → «Заявки на сборы». Его видно и в боте по этой же ссылке.'));
    const edit = el('button', tr('Изменить данные'), 'btn plain');
    edit.type = 'button';
    let timer = 0;
    edit.addEventListener('click', () => { window.clearTimeout(timer); show(form, title); });
    done.append(step(2), head, text, a, hint, edit);
    const expire = () => {
      code = '';
      a.remove();
      hint.remove();
      text.textContent = tr('Время вышло, ссылка больше не действует. Если вы не подтвердили заявку в боте, отправьте форму еще раз.');
      edit.textContent = tr('Вернуться к форме');
    };
    // Телефон в фоне останавливает таймер, поэтому срок сверяется и при возврате на страницу
    const tick = () => {
      if (!done.isConnected) return document.removeEventListener('visibilitychange', tick);
      window.clearTimeout(timer);
      const left = expires.getTime() - Date.now();
      if (left <= 0) { document.removeEventListener('visibilitychange', tick); return expire(); }
      timer = window.setTimeout(tick, Math.min(left, 60_000));
    };
    show(done, head);
    document.addEventListener('visibilitychange', tick);
    tick();
  };

  // Ссылка не совпала с ботом или кодом. Клуб мог сменить бота, пока форма была открыта: перечитываем форму, а отправляет человек сам.
  // Код и данные прежние, поэтому повтор вернет ту же заявку, а не создаст вторую.
  const recheck = async (): Promise<string> => {
    const r = await rpc('camp_guest_form', { p_slug: slug });
    if (r.ok && r.data === null) return tr('Прием заявок на этот сбор закрыт.');
    if (r.ok && isGuestForm(r.data)) {
      if (r.data.consent_version !== data.consent_version) return tr('Форма обновилась. Обновите страницу, чтобы отправить заявку.');
      if (r.data.bot.toLowerCase() !== bot.toLowerCase()) {
        bot = r.data.bot;
        return tr('Клуб обновил настройки. Проверьте данные и нажмите «Продолжить» еще раз.');
      }
    }
    return tr('Не удалось проверить ссылку подтверждения. Нажмите «Продолжить» еще раз или обновите страницу.');
  };

  form.addEventListener('submit', event => {
    event.preventDefault();
    if (busy) return;
    message.textContent = '';
    for (const c of checks) mark(c, !c.valid());
    const first = checks.find(c => !c.valid());
    if (first) return first.input.focus();
    code ||= crypto.randomUUID();
    const args = { p_slug: slug, p_code: code, p_child: clean(child.value), p_birth: birth.value, p_parent: clean(parent.value), p_phone: phone.value.trim(), p_tariff: tariff.value, p_consent: consent.checked ? data.consent_version : null };
    lock(true);
    void rpc('camp_guest_submit', args).then(async r => {
      if (r.ok) {
        const d = r.data as { link?: unknown; expires_at?: unknown } | null;
        const link = confirmLink(d?.link, bot, code);
        const expires = new Date(String(d?.expires_at ?? ''));
        const text = link && !Number.isNaN(expires.getTime()) ? null : await recheck();
        lock(false);
        if (link && text === null) return confirm(link, deadline(expires));
        message.textContent = text;
        return;
      }
      lock(false);
      if (r.reason === 'code used') code = '';
      message.textContent = REFUSALS[r.reason ?? ''] ?? tr('Не удалось отправить. Проверьте связь и нажмите еще раз: вторая заявка не появится.');
    });
  });
  return box;
}
