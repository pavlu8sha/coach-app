import { fireEvent, screen, waitFor, within } from '@testing-library/dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setLangForTests } from '../i18n';
import { confirmLink, isGuestForm } from './guestForm';
import { mountPublicCamp } from './publicCamp';

// Гостевая заявка на странице сбора (#1223, docs/acceptance/camp-guest-web-ui.md, Э1–Э7)
const T1 = '11111111-1111-4111-8111-111111111111', T2 = '22222222-2222-4222-8222-222222222222';
const camp = {
  camp: { name: 'Летний лагерь', location: 'Бакуриани', starts_on: '2027-07-02', ends_on: '2027-07-09', booking_fee: null, booking_deadline: null, full_payment_deadline: null, bot: 'club_b_bot' },
  tariffs: [{ name: 'Футболист', price: 850 }], terms: [], seats_available: true,
};
const FORM = { bot: 'club_b_bot', consent_version: 'camp-guest-1', tariffs: [{ id: T1, name: 'Футболист', price: 850 }, { id: T2, name: 'Вратарь', price: 900 }] };
type Res = { status?: number; body: unknown } | 'offline';
const refuse = (message: string, code = '22023', status = 400): Res => ({ status, body: { code, message } });
const good = (code: string): Res => ({ body: { link: `https://t.me/club_b_bot?start=cg_${code}`, expires_at: new Date(Date.now() + 30 * 60_000).toISOString() } });

let form: () => Res; let submit: (args: any) => Res | Promise<Res>; let sent: any[];
beforeEach(() => {
  vi.stubEnv('VITE_SUPABASE_URL', 'http://fake.supabase');
  vi.stubEnv('VITE_SUPABASE_PUBLISHABLE_KEY', 'sb_publishable_test');
  form = () => ({ body: FORM });
  submit = a => good(a.p_code);
  sent = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
    const args = JSON.parse(String(init.body));
    expect(init.credentials).toBe('omit');
    let r: Res;
    if (url.endsWith('/camp_public')) r = { body: camp };
    else if (url.endsWith('/camp_guest_form')) r = form();
    else { sent.push(args); r = await submit(args); }
    if (r === 'offline') throw new TypeError('Failed to fetch');
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200 });
  }));
});
afterEach(() => { setLangForTests(null); vi.useRealTimers(); });

async function mount() {
  document.body.innerHTML = '<div id="root"></div>';
  mountPublicCamp(document.getElementById('root')!, '/camp/leto-2027');
  await screen.findByRole('heading', { name: 'Летний лагерь' });
}
const type = (label: string, value: string) => fireEvent.input(screen.getByLabelText(label), { target: { value } });
const consent = () => screen.getByRole('checkbox') as HTMLInputElement;
function fill() {
  type('Имя и фамилия ребенка', '  Гость   Новый ');
  type('Дата рождения ребенка', '2016-05-04');
  fireEvent.change(screen.getByLabelText('Тариф'), { target: { value: T2 } });
  type('Имя и фамилия родителя', 'Мама Гостя');
  type('Телефон для связи', '+995 555 11-22-33');
  fireEvent.click(consent());
}
const press = () => fireEvent.click(screen.getByRole('button', { name: 'Продолжить' }));

describe('когда форма видна (Э1, Э2)', () => {
  it('прием закрыт или функции нет: страница прежняя', async () => {
    for (const r of [{ body: null }, { status: 404, body: { code: 'PGRST202', message: 'Could not find the function' } }] as Res[]) {
      form = () => r;
      await mount();
      expect(document.querySelector('form, input, .guest')).toBeNull();
      expect(screen.queryByRole('button', { name: 'Оставить заявку' })).toBeNull();
      expect(screen.getByText('Запись на сбор оформляется в приложении клуба.')).toBeInTheDocument();
    }
  });
  it('сбой загрузки формы виден, данные сбора остаются, «Повторить» показывает форму', async () => {
    form = () => 'offline';
    await mount();
    expect(screen.getByRole('alert')).toHaveTextContent('Не удалось загрузить форму заявки.');
    form = () => ({ body: FORM });
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByLabelText('Имя и фамилия ребенка')).toBeInTheDocument();
  });
  it('другая версия согласия: формы нет, просим обновить страницу', async () => {
    form = () => ({ body: { ...FORM, consent_version: 'camp-guest-2' } });
    await mount();
    expect(document.querySelector('form')).toBeNull();
    expect(screen.getByRole('button', { name: 'Обновить страницу' })).toBeInTheDocument();
  });
  it('ответ неожиданной формы не роняет страницу', async () => {
    for (const body of [{ ...FORM, tariffs: [] }, { ...FORM, bot: undefined }, { ...FORM, bot: 'evil.example/x' }]) {
      form = () => ({ body });
      await mount();
      expect(screen.getByRole('alert')).toHaveTextContent('Не удалось загрузить форму заявки.');
    }
    expect(isGuestForm(null)).toBe(false);
  });
});

describe('поля и согласие (Э3, Э7)', () => {
  it('пустая форма: ошибки под полями, фокус на первом, запроса нет; галочка снята', async () => {
    await mount();
    expect(consent().checked).toBe(false);
    press();
    const child = screen.getByLabelText('Имя и фамилия ребенка');
    expect(child).toHaveFocus();
    expect(child).toHaveAccessibleDescription('От 2 до 80 букв, без цифр.');
    expect(consent()).toHaveAccessibleDescription('Без согласия заявку принять нельзя.');
    expect(sent).toHaveLength(0);
    type('Имя и фамилия ребенка', 'Гость Новый');
    expect(child).not.toHaveAttribute('aria-invalid');
  });
  it.each([['Имя и фамилия ребенка', 'Гость 2'], ['Имя и фамилия родителя', 'a@b'], ['Телефон для связи', '12 34'], ['Телефон для связи', '555 11 22 вечером'], ['Дата рождения ребенка', '1999-12-31'], ['Дата рождения ребенка', '2999-01-01']])('неверно: %s «%s», запроса нет', async (label, value) => {
    await mount();
    fill();
    type(label, value);
    press();
    expect(screen.getByLabelText(label)).toHaveAttribute('aria-invalid', 'true');
    expect(sent).toHaveLength(0);
  });
  it('согласие дословно на трех языках', async () => {
    const texts = {
      ru: 'Я родитель или законный представитель ребенка и даю согласие на обработку указанных данных клубом для рассмотрения заявки на сбор и связи со мной. Неподтвержденная заявка удаляется.',
      en: "I am the child's parent or legal guardian and I agree that the club processes these details to review the camp application and contact me. An unconfirmed application is deleted.",
      ka: 'მე ვარ ბავშვის მშობელი ან კანონიერი წარმომადგენელი და ვაძლევ კლუბს თანხმობას მითითებული მონაცემების დამუშავებაზე ბანაკზე განაცხადის განსახილველად და ჩემთან დასაკავშირებლად. დაუდასტურებელი განაცხადი წაიშლება.',
    } as const;
    for (const l of ['ru', 'en', 'ka'] as const) {
      setLangForTests(l);
      await mount();
      expect(screen.getByLabelText(texts[l])).toBe(consent());
      if (l !== 'ru') expect(document.querySelector('.guest form')!.textContent!.replace(/Футболист|Вратарь/g, '')).not.toMatch(/[А-Яа-я]/);
    }
  });
});

describe('отправка и подтверждение (Э4–Э6)', () => {
  it('отправляет ровно поля контракта и показывает ссылку в бота; следов в браузере нет', async () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const address = window.location.href;
    await mount();
    fill();
    press();
    const link = await screen.findByRole('link', { name: 'Подтвердить в Telegram' });
    expect(sent).toHaveLength(1);
    expect(sent[0]).toEqual({ p_slug: 'leto-2027', p_code: expect.stringMatching(/^[0-9a-f-]{36}$/), p_child: 'Гость Новый', p_birth: '2016-05-04', p_parent: 'Мама Гостя', p_phone: '+995 555 11-22-33', p_tariff: T2, p_consent: 'camp-guest-1' });
    expect(link).toHaveAttribute('href', `https://t.me/club_b_bot?start=cg_${sent[0].p_code}`);
    expect(screen.getByRole('status')).toHaveTextContent(/Заявка еще не отправлена.*до \d{2}:\d{2}.*не бронирует место/);
    expect(screen.getByRole('heading', { name: 'Подтвердите заявку в Telegram' })).toHaveFocus();
    expect(window.location.href).toBe(address);
    expect(setItem).not.toHaveBeenCalled();
    expect(document.cookie).toBe('');
    setItem.mockRestore();
  });
  it('потерянный ответ: повтор с тем же кодом; правка данных дает новый код', async () => {
    submit = () => 'offline';
    await mount();
    fill();
    press();
    expect(await screen.findByText(/Не удалось отправить/)).toBeInTheDocument();
    submit = a => good(a.p_code);
    press();
    await screen.findByRole('link', { name: 'Подтвердить в Telegram' });
    expect(sent[1]).toEqual(sent[0]);
    fireEvent.click(screen.getByRole('button', { name: 'Изменить данные' }));
    expect(screen.getByLabelText('Имя и фамилия родителя')).toHaveValue('Мама Гостя');
    type('Имя и фамилия родителя', 'Папа Гостя');
    press();
    await waitFor(() => expect(sent).toHaveLength(3));
    expect(sent[2].p_code).not.toBe(sent[0].p_code);
  });
  it('двойное нажатие отправляет один запрос, поля закрыты', async () => {
    let release: (r: Res) => void = () => {};
    submit = () => new Promise<Res>(r => { release = r; });
    await mount();
    fill();
    press();
    const busy = await screen.findByRole('button', { name: 'Отправляем…' });
    expect(busy).toBeDisabled();
    expect(screen.getByLabelText('Имя и фамилия ребенка')).toBeDisabled();
    fireEvent.submit(document.querySelector('form')!);
    expect(sent).toHaveLength(1);
    release(good(sent[0].p_code));
    await screen.findByRole('link', { name: 'Подтвердить в Telegram' });
  });
  it.each([['consent required', 'Нужно согласие'], ['bad application', 'Проверьте данные'], ['camp closed', 'Прием заявок на этот сбор закрыт'], ['camp full', 'нет свободных мест'], ['tariff not found', 'Тариф изменился'], ['too many requests', 'Слишком много заявок'], ['relation secret_table', 'Не удалось отправить']])('отказ «%s» понятным текстом, данные остаются', async (message, text) => {
    submit = () => refuse(message, message === 'too many requests' ? '54000' : '22023', message === 'too many requests' ? 500 : 400);
    await mount();
    fill();
    press();
    await waitFor(() => expect(within(document.querySelector('form')!).getByRole('alert')).toHaveTextContent(text));
    expect(document.body.textContent).not.toContain('secret_table');
    expect(screen.getByLabelText('Имя и фамилия ребенка')).not.toBeDisabled();
  });
  it('код занят: следующий повтор с новым кодом', async () => {
    submit = () => refuse('code used');
    await mount();
    fill();
    press();
    await screen.findByText('Не получилось отправить. Нажмите кнопку еще раз.');
    press();
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1].p_code).not.toBe(sent[0].p_code);
  });
  // #1654: ссылка сверяется с ботом сбора и кодом именно этой заявки
  const UNCHECKED = 'Не удалось проверить ссылку подтверждения. Нажмите «Продолжить» еще раз или обновите страницу.';
  const linkTo = (link: unknown, expires_at: unknown = new Date(Date.now() + 1e6).toISOString()): Res => ({ body: { link, expires_at } });
  it.each<[string, (code: string) => Res]>([
    ['чужой сайт', c => linkTo(`https://evil.example/club_b_bot?start=cg_${c}`)],
    ['другой бот', c => linkTo(`https://t.me/evil_bot?start=cg_${c}`)],
    ['код другой заявки', () => linkTo('https://t.me/club_b_bot?start=cg_11111111-1111-4111-8111-111111111111')],
    ['лишнее в конце ссылки', c => linkTo(`https://t.me/club_b_bot?start=cg_${c}&x=1`)],
    ['ссылки нет', () => linkTo(undefined)],
    ['срока нет', c => linkTo(`https://t.me/club_b_bot?start=cg_${c}`, 'нет')],
    ['пустой ответ', () => ({ body: null })],
  ])('неверный ответ (%s): кнопки подтверждения нет, данные остаются, повтор с тем же кодом', async (_, answer) => {
    submit = a => answer(a.p_code);
    await mount();
    fill();
    press();
    expect(await screen.findByText(UNCHECKED)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Подтвердить в Telegram' })).toBeNull();
    expect(document.body.innerHTML).not.toMatch(/evil|start=cg_/);
    expect(screen.getByLabelText('Имя и фамилия родителя')).toHaveValue('Мама Гостя');
    submit = a => good(a.p_code);
    press();
    expect(await screen.findByRole('link', { name: 'Подтвердить в Telegram' })).toBeInTheDocument();
    expect(sent[1]).toEqual(sent[0]);
  });
  it('клуб сменил бота: форма перечитана, новая ссылка только после повторного нажатия', async () => {
    await mount();
    fill();
    form = () => ({ body: { ...FORM, bot: 'club_new_bot' } });
    submit = a => linkTo(`https://t.me/club_new_bot?start=cg_${a.p_code}`);
    press();
    expect(await screen.findByText('Клуб обновил настройки. Проверьте данные и нажмите «Продолжить» еще раз.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Подтвердить в Telegram' })).toBeNull();
    expect(sent).toHaveLength(1);
    press();
    expect(await screen.findByRole('link', { name: 'Подтвердить в Telegram' })).toHaveAttribute('href', `https://t.me/club_new_bot?start=cg_${sent[0].p_code}`);
    expect(sent[1]).toEqual(sent[0]);
  });
  it.each<[string, () => Res, string]>([
    ['прием закрыли', () => ({ body: null }), 'Прием заявок на этот сбор закрыт.'],
    ['сменился текст согласия', () => ({ body: { ...FORM, bot: 'club_new_bot', consent_version: 'camp-guest-2' } }), 'Форма обновилась. Обновите страницу, чтобы отправить заявку.'],
    ['нет связи', () => 'offline', UNCHECKED],
    ['ответ без бота', () => ({ body: { ...FORM, bot: null } }), UNCHECKED],
  ])('при перечитывании %s: понятный текст, ссылки нет', async (_, next, text) => {
    await mount();
    fill();
    form = next;
    submit = a => linkTo(`https://t.me/club_new_bot?start=cg_${a.p_code}`);
    press();
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Подтвердить в Telegram' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Продолжить' })).toBeEnabled();
  });
  it('пока форма перечитывается, вторая отправка невозможна', async () => {
    await mount();
    fill();
    submit = () => linkTo('https://t.me/evil_bot?start=cg_x');
    press();
    fireEvent.submit(document.querySelector('form')!);
    await screen.findByText(UNCHECKED);
    expect(sent).toHaveLength(1);
  });
  it('сверка ссылки: регистр имени бота не важен, остальное точно', () => {
    expect(confirmLink(`https://t.me/Club_B_bot?start=cg_${T1}`, 'club_b_bot', T1)).toBe(`https://t.me/Club_B_bot?start=cg_${T1}`);
    for (const x of ['javascript:alert(1)', `http://t.me/club_b_bot?start=cg_${T1}`, `https://t.me/club_b_bot?start=cg_${T2}`, `https://t.me/club_b_bot2?start=cg_${T1}`, 'https://t.me/club_b_bot?start=cg_', null]) expect(confirmLink(x, 'club_b_bot', T1)).toBeNull();
    const code = 'abcdef11-1111-4111-8111-111111111111';
    expect(confirmLink(`https://t.me/CLUB_B_BOT?start=cg_${code}`, 'club_b_bot', code)).toBe(`https://t.me/CLUB_B_BOT?start=cg_${code}`);
    for (const x of [`https://t.me/club_b_bot?start=CG_${code}`, `https://t.me/club_b_bot?START=cg_${code}`, `https://t.me/club_b_bot?start=cg_${code.toUpperCase()}`, `HTTPS://T.ME/club_b_bot?start=cg_${code}`]) expect(confirmLink(x, 'club_b_bot', code)).toBeNull();
    expect(confirmLink('https://t.me/club_b_bot?start=cg_', 'club_b_bot', '')).toBeNull();
  });
  it('срок вышел: ссылка пропадает, форма возвращается с данными и новым кодом', async () => {
    await mount();
    fill();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    press();
    await screen.findByRole('link', { name: 'Подтвердить в Telegram' });
    await vi.advanceTimersByTimeAsync(31 * 60_000);
    expect(screen.queryByRole('link', { name: 'Подтвердить в Telegram' })).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent('Время вышло');
    fireEvent.click(screen.getByRole('button', { name: 'Вернуться к форме' }));
    press();
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1].p_code).not.toBe(sent[0].p_code);
  });
  it('часы телефона спешат: ссылка не пропадает сразу', async () => {
    submit = a => ({ body: { link: `https://t.me/club_b_bot?start=cg_${a.p_code}`, expires_at: new Date(Date.now() - 3_600_000).toISOString() } });
    await mount();
    fill();
    press();
    expect(await screen.findByRole('link', { name: 'Подтвердить в Telegram' })).toBeInTheDocument();
  });
});
