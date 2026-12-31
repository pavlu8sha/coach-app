// Личная карточка-изображение (К1.1, К1.5–К1.8; docs/PLAYER_CARD_IMAGE_ACCEPTANCE.md).
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { seasonStart } from '../lib/seasonStats';
import type { CardInput } from '../lib/playerCard';
import { fake } from '../test/fakeSupabase';
import { backStack } from '../nav/backStack';
import * as card from '../lib/playerCard';
import { setClubColor } from '../ui/telegram-theme';
import * as photoCut from '../lib/photoCut';
import * as cutoutMask from '../lib/cutoutMask';
import PlayerCardImage from './PlayerCardImage';

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tbilisi' }).format(new Date());
const input: CardInput = {
  fullName: 'Петрова Аня', firstName: 'Аня', lastName: 'Петрова', birthDate: '2016-04-02', groupName: 'U10-A',
  position: 'Нападающий', jerseyNumber: 10, jerseyTeam: 'U10', jerseySeasonStart: seasonStart(today),
};

const pngBlob = new Blob(['png'], { type: 'image/png' });
let toBlobImpl: (cb: (b: Blob | null) => void) => void;
const clicks: { download: string }[] = [];
const drawn: string[] = [];
const styles: string[] = [];
const colors: (string | null | undefined)[] = [];

beforeEach(() => {
  fake.rpc.player_photo_get = () => ({ photo: null, can_edit: true });
  toBlobImpl = cb => cb(pngBlob);
  const ctx = new Proxy({}, { get: (_t, k) => (k === 'measureText' ? () => ({ width: 100 }) : k === 'drawImage' ? (img: { src?: string }) => drawn.push(String(img.src)) : () => ({ addColorStop: () => undefined })), set: () => true });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ctx) as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(((cb: (b: Blob | null) => void) => toBlobImpl(cb)) as never);
  vi.stubGlobal('Image', class { onload: () => void = () => {}; onerror: () => void = () => {}; src = ''; constructor() { Object.defineProperty(this, 'src', { set: (v: string) => { Object.defineProperty(this, 'src', { value: v, writable: true }); queueMicrotask(() => (v.startsWith('data:') ? this.onload() : this.onerror())); }, configurable: true }); } });
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  URL.createObjectURL = vi.fn(() => 'blob:card');
  URL.revokeObjectURL = vi.fn();
  clicks.length = 0;
  drawn.length = 0;
  styles.length = 0;
  colors.length = 0;
  const orig = card.renderCardPng;
  vi.spyOn(card, 'renderCardPng').mockImplementation((m, p) => { styles.push(m.theme); colors.push(m.color); return orig(m, p); });
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { clicks.push({ download: this.download }); });
  Object.defineProperty(navigator, 'canShare', { value: undefined, configurable: true });
  Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
});

const cardImg = async () => screen.findByRole('img', { name: /^Карточка игрока/ });
const saveBtn = async () => {
  const b = await screen.findByRole('button', { name: 'Сохранить картинку' });
  await waitFor(() => expect(b).toBeEnabled());
  return b;
};
const open = (i: CardInput = input, onBack = () => {}) => render(<PlayerCardImage playerId="p1" input={i} onBack={onBack} />);

describe('цвет клуба (Ц20)', () => {
  it('карточка рисуется в цвете клуба и перерисовывается, когда цвет сменился', async () => {
    setClubColor('#c8102e');
    open();
    await cardImg();
    expect(new Set(colors)).toEqual(new Set(['#c8102e']));
    act(() => setClubColor(null));
    await waitFor(() => expect(colors.at(-1)).toBeNull());
  });
});

describe('предпросмотр карточки', () => {
  it('К1.14: пока картинка строится, место занято заглушкой, затем показана сама картинка', async () => {
    open();
    expect(screen.getByLabelText('Карточка строится')).toBeInTheDocument();
    const img = await cardImg();
    expect(img.getAttribute('src')).toBe('blob:card');
    expect(screen.queryByLabelText('Карточка строится')).toBeNull();
  });

  it('К1.2/К1.14: описание картинки: имя, номер, позиция, группа, только год рождения', async () => {
    open();
    const img = await cardImg();
    expect(img.getAttribute('alt')).toBe('Карточка игрока: Аня Петрова, номер 10, Нападающий, U10-A, год рождения 2016');
    expect(img.getAttribute('alt')).not.toMatch(/02\.04/);
  });

  it('К1.3: без номера, позиции и даты рождения в описании их нет, карточка цела', async () => {
    open({ ...input, jerseyNumber: null, position: null, birthDate: null });
    const img = await cardImg();
    expect(img.getAttribute('alt')).toBe('Карточка игрока: Аня Петрова, U10-A');
  });

  it('К1.5: переключатель скрывает поле сразу и запоминает выбор для игрока', async () => {
    const { unmount } = open();
    await cardImg();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Позиция' }));
    await waitFor(() => expect(screen.getByRole('img', { name: /^Карточка игрока/ }).getAttribute('alt')).not.toMatch(/Нападающий/));
    unmount();
    open();
    expect(screen.getByRole('checkbox', { name: 'Позиция' })).not.toBeChecked();
    expect((await cardImg()).getAttribute('alt')).not.toMatch(/Нападающий/);
  });

  it('К1.5/К1.13: имя отключить нельзя; стиль выбирается из трех и запоминается', async () => {
    const { unmount } = open();
    expect(screen.queryByRole('checkbox', { name: /Имя|Фамилия/ })).toBeNull();
    expect(screen.getAllByRole('radio').map(r => r.parentElement?.textContent)).toEqual(['Классика', 'Динамика', 'Премиум']);
    expect(screen.getByRole('radio', { name: 'Классика' })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: 'Премиум' }));
    unmount();
    open();
    expect(screen.getByRole('radio', { name: 'Премиум' })).toBeChecked();
  });

  it('К1.13: выбранный стиль уходит в рисунок: PNG строится в нем же', async () => {
    open();
    fireEvent.click(screen.getByRole('radio', { name: 'Динамика' }));
    fireEvent.click(await saveBtn());
    await waitFor(() => expect(clicks.length).toBe(1));
    expect(styles).toContain('dynamic');
  });

  it('К1.1: «Назад» возвращает в профиль', () => {
    const onBack = vi.fn();
    open(input, onBack);
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    expect(onBack).toHaveBeenCalled();
  });

  it('К1.1: системная «Назад» (кнопка Telegram) закрывает карточку: обработчик есть в общем стеке', () => {
    const onBack = vi.fn();
    const before = backStack().size();
    const { unmount } = open(input, onBack);
    expect(backStack().size()).toBe(before + 1);
    expect(backStack().invoke()).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);
    unmount();
    expect(backStack().size()).toBe(before);
  });
});

describe('оборот карточки с QR (О2, О5, О6)', () => {
  const TOK = 'd'.repeat(64);
  const issue = async () => {
    let active = false;
    fake.rpc.player_card_link_get = () => (active ? { active: true, fields: { first_name: true, position: false, number: false, group: false, birth_year: false } } : { active: false });
    fake.rpc.player_card_link_create = () => { active = true; return TOK; };
    open();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'В ссылке: Имя' }));
    fireEvent.click(screen.getByRole('button', { name: 'Создать ссылку' }));
    fireEvent.click(screen.getByRole('button', { name: 'Создать' }));
    return screen.findByRole('button', { name: 'Оборот с QR' });
  };

  it('«Оборот с QR» открывает режим поверх карточки; «Назад» закрывает его, адрес остается', async () => {
    fireEvent.click(await issue());
    const back = await screen.findByRole('img', { name: /^Оборот карточки/ });
    expect(back.getAttribute('src')).toBe('blob:card');
    expect(screen.getByText(/Откройте камерой телефона/)).toBeInTheDocument();
    expect(backStack().invoke()).toBe(true);
    await waitFor(() => expect(screen.queryByRole('img', { name: /^Оборот карточки/ })).toBeNull());
    expect(screen.getByTestId('card-link-url').textContent).toContain(TOK);
  });

  it('сохранение оборота вне Telegram скачивает karta-oborot.png', async () => {
    fireEvent.click(await issue());
    await screen.findByRole('img', { name: /^Оборот карточки/ });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить оборот' }));
    await waitFor(() => expect(clicks).toEqual([{ download: 'karta-oborot.png' }]));
  });

  it('токен не попадает в localStorage', async () => {
    fireEvent.click(await issue());
    await screen.findByRole('img', { name: /^Оборот карточки/ });
    expect(JSON.stringify(Object.entries(localStorage))).not.toContain(TOK);
  });
});

describe('публичная ссылка: заполненность профиля', () => {
  it('в блоке ссылки пустые поля профиля помечены', async () => {
    open({ ...input, firstName: null, lastName: null, position: null });
    await screen.findByRole('checkbox', { name: 'В ссылке: Имя' });
    expect(screen.getByText('— не заполнено в профиле')).toBeInTheDocument();
    expect(screen.getAllByText('— не заполнена в профиле')).toHaveLength(2); // фамилия и позиция
    expect(screen.queryByText(/— не указана/)).toBeNull();
  });
});

describe('сохранить и поделиться', () => {
  it('К1.6: «Сохранить картинку» скачивает karta-Аня-Петрова.png, под кнопками подсказка на случай, если файл не скачался', async () => {
    open();
    fireEvent.click(await saveBtn());
    await waitFor(() => expect(clicks).toEqual([{ download: 'karta-Аня-Петрова.png' }]));
    expect(screen.getByText(/нажмите на картинку и удерживайте/)).toBeInTheDocument();
  });

  it('К1.17: в Telegram «Сохранить картинку» не уводит окно на файл: картинка открывается внутри приложения, «Назад» возвращает на карточку', async () => {
    (window as unknown as { Telegram: unknown }).Telegram = { WebApp: { initData: 'query_id=1', ready() {}, expand() {}, themeParams: {} } };
    try {
      const onBack = vi.fn();
      const { unmount } = open(input, onBack);
      fireEvent.click(await saveBtn());
      const big = await screen.findByRole('img', { name: /^Сохраняемая карточка/ });
      expect(big.getAttribute('src')).toBe('blob:card');
      expect(clicks).toEqual([]);
      expect(screen.getByText(/Нажмите на картинку и удерживайте/)).toBeInTheDocument();
      expect(backStack().invoke()).toBe(true);
      expect(onBack).not.toHaveBeenCalled();
      await screen.findByRole('button', { name: 'Сохранить картинку' });
      expect(screen.queryByRole('img', { name: /^Сохраняемая карточка/ })).toBeNull();
      expect(backStack().invoke()).toBe(true);
      expect(onBack).toHaveBeenCalledTimes(1);
      unmount();
    } finally {
      delete (window as unknown as { Telegram?: unknown }).Telegram;
    }
  });

  it('К1.17: в режиме сохранения размонтирование отзывает адрес картинки', async () => {
    (window as unknown as { Telegram: unknown }).Telegram = { WebApp: { initData: 'query_id=1', ready() {}, expand() {}, themeParams: {} } };
    try {
      let n = 0;
      URL.createObjectURL = vi.fn(() => `blob:n${++n}`);
      const { unmount } = open();
      fireEvent.click(await saveBtn());
      const big = await screen.findByRole('img', { name: /^Сохраняемая карточка/ });
      const savedUrl = big.getAttribute('src');
      const revoke = URL.revokeObjectURL as ReturnType<typeof vi.fn>;
      revoke.mockClear();
      unmount();
      expect(revoke).toHaveBeenCalledWith(savedUrl);
    } finally {
      delete (window as unknown as { Telegram?: unknown }).Telegram;
    }
  });

  it('К1.17: смена игрока закрывает режим сохранения и не показывает прежнюю картинку', async () => {
    (window as unknown as { Telegram: unknown }).Telegram = { WebApp: { initData: 'query_id=1', ready() {}, expand() {}, themeParams: {} } };
    try {
      const { rerender } = open();
      fireEvent.click(await saveBtn());
      await screen.findByRole('img', { name: /^Сохраняемая карточка/ });
      const revoke = URL.revokeObjectURL as ReturnType<typeof vi.fn>;
      revoke.mockClear();
      rerender(<PlayerCardImage playerId="p2" input={input} onBack={() => {}} />);
      expect(screen.queryByRole('img', { name: /^Сохраняемая карточка/ })).toBeNull();
      expect(revoke).toHaveBeenCalledWith('blob:card');
      expect(screen.getByRole('button', { name: 'Сохранить картинку' })).toBeInTheDocument();
    } finally {
      delete (window as unknown as { Telegram?: unknown }).Telegram;
    }
  });

  it('К1.17: в режиме сохранения при поддержке системного «Поделиться» есть кнопка отправки файла, подсказка про нее', async () => {
    (window as unknown as { Telegram: unknown }).Telegram = { WebApp: { initData: 'query_id=1', ready() {}, expand() {}, themeParams: {} } };
    const share = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    try {
      open();
      fireEvent.click(await saveBtn());
      await screen.findByRole('img', { name: /^Сохраняемая карточка/ });
      expect(screen.getByText(/«Поделиться», затем «Сохранить изображение»/)).toBeInTheDocument();
      fireEvent.click(screen.getByRole('button', { name: 'Поделиться' }));
      await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    } finally {
      delete (window as unknown as { Telegram?: unknown }).Telegram;
    }
  });

  it('К1.6: без системного «Поделиться» кнопки нет', () => {
    open();
    expect(screen.queryByRole('button', { name: 'Поделиться' })).toBeNull();
  });

  it('К1.6: с поддержкой файлов «Поделиться» передает тот же PNG', async () => {
    const share = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    open();
    await saveBtn();
    fireEvent.click(screen.getByRole('button', { name: 'Поделиться' }));
    await waitFor(() => expect(share).toHaveBeenCalledTimes(1));
    const arg = (share.mock.calls[0] as unknown as [{ files: File[] }])[0];
    expect(arg.files[0].name).toBe('karta-Аня-Петрова.png');
    expect(arg.files[0].type).toBe('image/png');
  });

  it('К1.7: отмена в «Поделиться» не ошибка', async () => {
    const share = vi.fn(async () => { throw new DOMException('cancel', 'AbortError'); });
    Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
    Object.defineProperty(navigator, 'share', { value: share, configurable: true });
    open();
    await saveBtn();
    fireEvent.click(screen.getByRole('button', { name: 'Поделиться' }));
    await waitFor(() => expect(share).toHaveBeenCalled());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('К1.7: сбой создания картинки: понятный текст без сырой ошибки и повтор работает', async () => {
    open();
    await cardImg();
    toBlobImpl = cb => cb(null);
    fireEvent.click(await saveBtn());
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Не удалось создать картинку');
    expect(alert.textContent).not.toMatch(/blob|null|canvas/i);
    toBlobImpl = cb => cb(pngBlob);
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить картинку' }));
    await waitFor(() => expect(clicks.length).toBe(1));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
});

// ===== К2: приватное фото (docs/PLAYER_PHOTO_ACCEPTANCE.md, Ф2.1–Ф2.7) =====
const b64 = 'AAAA';
const pngFile = () => new File(['x'], 'kid.png', { type: 'image/png' });
const pick = (f: File) => fireEvent.change(screen.getByLabelText('Выбрать фото'), { target: { files: [f] } });

describe('фото в карточке', () => {
  beforeEach(() => {
    vi.stubGlobal('createImageBitmap', async () => ({ width: 800, height: 1000, close: () => undefined }));
  });

  it('Ф2.1/Ф2.2: родителю без фото: «Добавить фото» и подсказка, чекбокса согласия нет', async () => {
    open();
    expect(await screen.findByRole('button', { name: 'Добавить фото' })).toBeInTheDocument();
    expect(screen.getByText(/родители с доступом к его профилю, администратор клуба и тренер его группы/)).toHaveTextContent('По публичной ссылке фото видно, только если для нее включено поле «Фото».');
    expect(screen.queryByRole('checkbox', { name: /огласи/i })).toBeNull();
  });

  it('Ф2.1: ребенку фото видно, кнопок изменения нет', async () => {
    fake.rpc.player_photo_get = () => ({ photo: b64, can_edit: false });
    open();
    await waitFor(() => expect(screen.getByRole('img', { name: /с фото$/ })).toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /Добавить фото|Заменить фото|Удалить фото/ })).toBeNull();
    expect(screen.queryByLabelText('Выбрать фото')).toBeNull();
  });

  it('Ф2.5: фото рисуется на карточке и отключается переключателем «Фото»', async () => {
    fake.rpc.player_photo_get = () => ({ photo: b64, can_edit: true });
    open();
    await waitFor(() => expect(screen.getByRole('img', { name: /с фото$/ })).toBeInTheDocument());
    expect(drawn).toContain(`data:image/jpeg;base64,${b64}`);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Фото' }));
    await waitFor(() => expect(screen.queryByRole('img', { name: /с фото$/ })).toBeNull());
  });

  it('Ф2.5: фото попадает в PNG, а выключенное переключателем не попадает', async () => {
    fake.rpc.player_photo_get = () => ({ photo: b64, can_edit: true });
    open();
    fireEvent.click(await saveBtn());
    await waitFor(() => expect(clicks.length).toBe(1));
    expect(drawn).toContain(`data:image/jpeg;base64,${b64}`);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Фото' }));
    await waitFor(() => expect(screen.queryByRole('img', { name: /с фото$/ })).toBeNull());
    drawn.length = 0;
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить картинку' }));
    await waitFor(() => expect(clicks.length).toBe(2));
    expect(drawn.filter(x => x.startsWith('data:'))).toEqual([]);
  });

  it('Ф2.5: без фото переключателя «Фото» нет', async () => {
    open();
    await saveBtn();
    expect(screen.queryByRole('checkbox', { name: 'Фото' })).toBeNull();
  });

  it('Ф2.3/Ф2.4: загрузка отправляет подготовленный JPEG и показывает фото', async () => {
    const calls: unknown[] = [];
    fake.rpc.player_photo_set = (a: unknown) => { calls.push(a); return { size_bytes: 1 }; };
    open();
    await screen.findByRole('button', { name: 'Добавить фото' });
    pick(pngFile());
    fireEvent.click(await screen.findByRole('button', { name: 'Сохранить фото' }));
    await waitFor(() => expect(screen.getByRole('img', { name: /с фото$/ })).toBeInTheDocument());
    expect(calls).toHaveLength(1);
    expect((calls[0] as { p: string }).p).toBe('p1');
    expect(typeof (calls[0] as { photo: string }).photo).toBe('string');
    expect(screen.getByRole('button', { name: 'Заменить фото' })).toBeInTheDocument();
  });

  it('Ф2.3: не изображение: понятная ошибка, на сервер ничего не уходит', async () => {
    const calls: unknown[] = [];
    fake.rpc.player_photo_set = (a: unknown) => { calls.push(a); return {}; };
    open();
    await screen.findByRole('button', { name: 'Добавить фото' });
    pick(new File(['x'], 'a.pdf', { type: 'application/pdf' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Выберите изображение');
    expect(calls).toHaveLength(0);
  });

  it('Ф2.4: ошибка сервера при загрузке: понятный текст без сырого сообщения, фото не появляется', async () => {
    fake.rpc.player_photo_set = () => ({ error: { message: 'duplicate key value violates unique constraint', code: '23505' } });
    open();
    await screen.findByRole('button', { name: 'Добавить фото' });
    pick(pngFile());
    fireEvent.click(await screen.findByRole('button', { name: 'Сохранить фото' }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).not.toMatch(/duplicate key|23505/);
    expect(screen.queryByRole('img', { name: /с фото$/ })).toBeNull();
  });

  it('Ф2.11а/е: выбор файла открывает кадр, без «Сохранить» ничего не уходит; системная «Назад» возвращает прежнее фото', async () => {
    fake.rpc.player_photo_get = () => ({ photo: b64, can_edit: true });
    open();
    await screen.findByRole('button', { name: 'Заменить фото' });
    pick(pngFile());
    expect(await screen.findByRole('group', { name: 'Рамка карточки' })).toBeInTheDocument();
    await act(async () => {}); // рамка уже нарисована, но ее «Назад» регистрирует эффект: без ожидания изредка срабатывал обработчик прежнего экрана
    act(() => { backStack().invoke(); });
    expect(await screen.findByRole('button', { name: 'Заменить фото' })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Рамка карточки' })).toBeNull();
    await waitFor(() => expect(screen.getByRole('img', { name: /с фото$/ })).toBeInTheDocument());
    expect(fake.rpcCalls('player_photo_set')).toHaveLength(0);
  });

  it('Ф2.11ж: после ошибки сервера кадр остается, повтор сохраняет', async () => {
    fake.rpc.player_photo_set = () => ({ error: { message: 'bad photo' } });
    open();
    await screen.findByRole('button', { name: 'Добавить фото' });
    pick(pngFile());
    const zoom = await screen.findByRole('slider', { name: 'Масштаб' });
    fireEvent.change(zoom, { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить фото' }));
    await screen.findByRole('alert');
    expect(Number((screen.getByRole('slider', { name: 'Масштаб' }) as HTMLInputElement).value)).toBeCloseTo(2, 1);
    fake.rpc.player_photo_set = () => ({ size_bytes: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить фото' }));
    expect(await screen.findByRole('button', { name: 'Заменить фото' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Ф2.11ж: «Назад» во время медленного сохранения не закрывает кадр; после ошибки сети повтор с тем же кадром', async () => {
    let fail!: () => void;
    fake.rpc.player_photo_set = () => new Promise((_ok, no) => { fail = () => no(new TypeError('Failed to fetch')); });
    open();
    await screen.findByRole('button', { name: 'Добавить фото' });
    pick(pngFile());
    fireEvent.change(await screen.findByRole('slider', { name: 'Масштаб' }), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить фото' }));
    await waitFor(() => expect(fake.rpcCalls('player_photo_set')).toHaveLength(1));
    act(() => { backStack().invoke(); }); // кнопка «Назад» Telegram
    expect(screen.getByRole('button', { name: 'Сохраняю фото…' })).toBeDisabled();
    await act(async () => fail());
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(Number((screen.getByRole('slider', { name: 'Масштаб' }) as HTMLInputElement).value)).toBeCloseTo(2, 1);
    fake.rpc.player_photo_set = () => ({ size_bytes: 1 });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить фото' }));
    expect(await screen.findByRole('button', { name: 'Заменить фото' })).toBeInTheDocument();
    const [first, second] = fake.rpcCalls('player_photo_set');
    expect(second).toEqual(first);
  });

  it('Ф2.11з: смена игрока закрывает кадр', async () => {
    const { rerender } = open();
    await screen.findByRole('button', { name: 'Добавить фото' });
    pick(pngFile());
    await screen.findByRole('group', { name: 'Рамка карточки' });
    rerender(<PlayerCardImage playerId="p2" input={input} onBack={() => {}} />);
    expect(screen.queryByRole('group', { name: 'Рамка карточки' })).toBeNull();
    expect(await screen.findByRole('button', { name: 'Добавить фото' })).toBeEnabled();
  });

  it('Ф2.4: «Удалить фото» убирает фото', async () => {
    fake.rpc.player_photo_get = () => ({ photo: b64, can_edit: true });
    const calls: unknown[] = [];
    fake.rpc.player_photo_remove = (a: unknown) => { calls.push(a); return null; };
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Удалить фото' }));
    await waitFor(() => expect(screen.queryByRole('img', { name: /с фото$/ })).toBeNull());
    expect(calls).toEqual([{ p: 'p1' }]);
    expect(screen.getByRole('button', { name: 'Добавить фото' })).toBeInTheDocument();
  });

  it('Ф2.6: сбой чтения фото не превращается в «фото нет»: сообщение, повтор, сохранение заблокировано', async () => {
    fake.rpc.player_photo_get = () => ({ error: { message: 'сбой сети' } });
    open();
    expect(await screen.findByText(/Не удалось загрузить фото/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Сохранить картинку' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Добавить фото' })).toBeNull();
    fake.rpc.player_photo_get = () => ({ photo: b64, can_edit: true });
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    await waitFor(() => expect(screen.getByRole('img', { name: /с фото$/ })).toBeInTheDocument());
  });

  it('Ф2.6: пока фото загружается, сохранение заблокировано и карточка уже показана', () => {
    fake.hang = true;
    open();
    expect(screen.getByLabelText('Карточка строится')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Сохранить картинку' })).toBeDisabled();
    fake.hang = false;
  });

  it('Ф2.7: другой игрок не получает фото прежнего ни в одном кадре', async () => {
    fake.rpc.player_photo_get = (a: { p: string }) => ({ photo: a.p === 'p1' ? b64 : null, can_edit: true });
    const { rerender } = open();
    await waitFor(() => expect(screen.getByRole('img', { name: /с фото$/ })).toBeInTheDocument());
    drawn.length = 0;
    rerender(<PlayerCardImage playerId="p2" input={input} onBack={() => {}} />);
    expect(screen.queryByRole('img', { name: /с фото$/ })).toBeNull();
    await screen.findByRole('button', { name: 'Добавить фото' });
    await cardImg();
    expect(screen.queryByRole('img', { name: /с фото$/ })).toBeNull();
    expect(drawn.filter(x => x.startsWith('data:'))).toEqual([]);
  });

  it('Ф2.7: поздний ответ загрузки игрока p1 не меняет карточку p2', async () => {
    let finish: (v: unknown) => void = () => {};
    fake.rpc.player_photo_get = () => ({ photo: null, can_edit: true });
    fake.rpc.player_photo_set = () => new Promise(r => { finish = r; });
    const { rerender } = open();
    await screen.findByRole('button', { name: 'Добавить фото' });
    pick(pngFile());
    fireEvent.click(await screen.findByRole('button', { name: 'Сохранить фото' }));
    await waitFor(() => expect(fake.rpcCalls('player_photo_set')).toHaveLength(1));
    rerender(<PlayerCardImage playerId="p2" input={input} onBack={() => {}} />);
    await screen.findByRole('button', { name: 'Добавить фото' });
    finish({ size_bytes: 1 });
    await new Promise(r => setTimeout(r, 30));
    expect(screen.queryByRole('img', { name: /с фото$/ })).toBeNull();
    expect(screen.getByRole('button', { name: 'Добавить фото' })).toBeEnabled();
  });

  it('Ф2.7: поздний ответ удаления игрока p1 не убирает фото p2', async () => {
    let finish: (v: unknown) => void = () => {};
    fake.rpc.player_photo_get = (a: { p: string }) => ({ photo: b64, can_edit: true, p: a.p });
    fake.rpc.player_photo_remove = () => new Promise(r => { finish = r; });
    const { rerender } = open();
    fireEvent.click(await screen.findByRole('button', { name: 'Удалить фото' }));
    await waitFor(() => expect(fake.rpcCalls('player_photo_remove')).toHaveLength(1));
    rerender(<PlayerCardImage playerId="p2" input={input} onBack={() => {}} />);
    await screen.findByRole('button', { name: 'Заменить фото' });
    finish(null);
    await new Promise(r => setTimeout(r, 30));
    expect(screen.getByRole('button', { name: 'Заменить фото' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Заменить фото' })).toBeEnabled();
  });

  it('К3: блок «Публичная ссылка» только у родителя (can_edit), у ребенка и других его нет', async () => {
    fake.rpc.player_photo_get = () => ({ photo: null, can_edit: false });
    open();
    await screen.findByText('Фото добавляет родитель.');
    expect(screen.queryByRole('region', { name: 'Публичная ссылка' })).toBeNull();
  });

  it('К3: у родителя блок «Публичная ссылка» есть', async () => {
    open();
    expect(await screen.findByRole('region', { name: 'Публичная ссылка' })).toBeInTheDocument();
  });
});

describe('«Убрать фон» (Ф3)', () => {
  const PHOTO = '/9j/photo';
  const CUT = 'data:image/png;base64,cut';
  let mask: string | null;
  const toggle = () => screen.findByRole('checkbox', { name: 'Убрать фон' });
  beforeEach(() => {
    mask = null;
    vi.stubGlobal('createImageBitmap', async () => ({ width: 800, height: 1000, close: () => undefined }));
    fake.rpc.player_photo_get = () => ({ photo: PHOTO, can_edit: true });
    fake.rpc.player_photo_mask_get = () => ({ mask, rev: 'rev-1' });
    fake.rpc.player_photo_mask_set = (a: { mask: string | null }) => { mask = a.mask; return null; };
    vi.spyOn(photoCut, 'cutPhoto').mockImplementation(async (_p, m) => (m ? CUT : null));
    vi.spyOn(cutoutMask, 'buildMask').mockResolvedValue('MASK');
  });

  it('Ф3.8, Ф3.11: по умолчанию выключен и ничего не считает; включение сохраняет контур к этой версии фото и меняет карточку', async () => {
    const onPhoto = vi.fn();
    render(<PlayerCardImage playerId="p1" input={input} onBack={() => {}} onPhotoChange={onPhoto} />);
    expect(await toggle()).not.toBeChecked();
    expect(cutoutMask.buildMask).not.toHaveBeenCalled();
    fireEvent.click(await toggle());
    await waitFor(() => expect(drawn).toContain(CUT));
    expect(cutoutMask.buildMask).toHaveBeenCalledWith(PHOTO, expect.any(AbortSignal));
    expect(fake.rpcCalls('player_photo_mask_set')).toEqual([{ p: 'p1', mask: 'MASK', rev: 'rev-1' }]);
    await waitFor(async () => expect(await toggle()).toBeEnabled());
    expect(await toggle()).toBeChecked();
    expect(onPhoto).toHaveBeenLastCalledWith(PHOTO, CUT); // главная получает того же игрока без фона
  });

  it('Ф3.9: пока идет вырезание, кнопки заблокированы и показано, что происходит', async () => {
    let done!: (v: string) => void;
    vi.mocked(cutoutMask.buildMask).mockReturnValue(new Promise(r => { done = r; }));
    open();
    fireEvent.click(await toggle());
    expect(await screen.findByText(/Убираю фон…/)).toBeInTheDocument();
    expect(await toggle()).toBeChecked();
    expect(await toggle()).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Заменить фото' })).toBeDisabled();
    await act(async () => done('MASK'));
    await waitFor(async () => expect(await toggle()).toBeEnabled());
  });

  it.each([['net', /Проверьте связь/], ['run', /На этом устройстве не получилось/], ['empty', /Не удалось отделить игрока/]] as const)('Ф3.9: ошибка %s понятна, фото прежнее, на сервер ничего не ушло, можно повторить', async (kind, text) => {
    vi.mocked(cutoutMask.buildMask).mockRejectedValueOnce(new cutoutMask.CutError(kind));
    open();
    fireEvent.click(await toggle());
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
    expect(await toggle()).not.toBeChecked();
    expect(fake.rpcCalls('player_photo_mask_set')).toHaveLength(0);
    fireEvent.click(await toggle());
    await waitFor(() => expect(drawn).toContain(CUT));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  /** Обработка, которая ждет: заканчивается только отменой, как настоящий worker. */
  const hang = () => vi.mocked(cutoutMask.buildMask).mockImplementationOnce((_p, signal) => new Promise((_ok, no) => signal!.addEventListener('abort', () => no(new cutoutMask.CutCancelled()))));

  it('#1509: обработку можно отменить: прежний вид, без ошибки, ничего не сохранено, повтор работает', async () => {
    hang();
    open();
    fireEvent.click(await toggle());
    fireEvent.click(await screen.findByRole('button', { name: 'Не убирать фон' }));
    await waitFor(async () => expect(await toggle()).toBeEnabled());
    expect(await toggle()).not.toBeChecked();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Не убирать фон' })).toBeNull();
    expect(fake.rpcCalls('player_photo_mask_set')).toHaveLength(0);
    fireEvent.click(await toggle());
    await waitFor(() => expect(drawn).toContain(CUT));
    expect(await toggle()).toBeChecked();
  });

  it('#1509: когда контур уже сохраняется, отмены нет', async () => {
    let done!: (v: null) => void;
    fake.rpc.player_photo_mask_set = () => new Promise(r => { done = r; });
    open();
    fireEvent.click(await toggle());
    expect(await screen.findByText('Сохраняю фото…')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Не убирать фон' })).toBeNull();
    await act(async () => done(null));
    await waitFor(async () => expect(await toggle()).toBeEnabled());
    expect(await toggle()).toBeChecked();
  });

  it('#1509: уход с экрана прекращает обработку, контур не сохраняется', async () => {
    hang();
    const { unmount } = open();
    fireEvent.click(await toggle());
    await waitFor(() => expect(cutoutMask.buildMask).toHaveBeenCalled());
    const signal = vi.mocked(cutoutMask.buildMask).mock.calls.at(-1)![1]!;
    await act(async () => unmount());
    expect(signal.aborted).toBe(true);
    expect(fake.rpcCalls('player_photo_mask_set')).toHaveLength(0);
  });

  it.each([['ответ с ошибкой', () => ({ error: { message: 'сбой' } })], ['исключение', () => { throw new Error('сбой'); }]] as const)('#1509: возврат фона не удался (%s): вид прежний, ошибка видна, кнопки работают, повтор не трогает фото', async (_n, fail) => {
    mask = 'MASK';
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const ok = fake.rpc.player_photo_mask_set;
    fake.rpc.player_photo_mask_set = fail;
    open();
    expect(await toggle()).toBeChecked();
    fireEvent.click(await toggle());
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await waitFor(async () => expect(await toggle()).toBeEnabled());
    expect(await toggle()).toBeChecked();
    fake.rpc.player_photo_mask_set = ok;
    fireEvent.click(await toggle());
    await waitFor(async () => expect(await toggle()).not.toBeChecked());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(fake.rpcCalls('player_photo_set')).toHaveLength(0);
    expect(fake.rpcCalls('player_photo_remove')).toHaveLength(0);
  });

  it('#1509: ответ потерялся, но сервер фон вернул: показано действующее состояние без ошибки', async () => {
    mask = 'MASK';
    fake.rpc.player_photo_mask_set = () => { mask = null; throw new Error('Failed to fetch'); };
    open();
    expect(await toggle()).toBeChecked();
    fireEvent.click(await toggle());
    await waitFor(async () => expect(await toggle()).not.toBeChecked());
    await waitFor(async () => expect(await toggle()).toBeEnabled());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Ф3.4: фото заменили на другом устройстве: показано действующее фото и просьба повторить', async () => {
    open();
    await toggle();
    fake.rpc.player_photo_mask_set = () => ({ error: { message: 'photo changed', code: '55000' } });
    fake.rpc.player_photo_get = () => ({ photo: '/9j/other', can_edit: true });
    fireEvent.click(await toggle());
    expect(await screen.findByRole('alert')).toHaveTextContent('Фото уже заменили');
    await waitFor(() => expect(drawn).toContain('data:image/jpeg;base64,/9j/other'));
    expect(await toggle()).not.toBeChecked();
    expect(await toggle()).toBeEnabled();
  });

  it('Ф3.12: выключение возвращает прежнее фото без нового вырезания', async () => {
    mask = 'MASK';
    open();
    expect(await toggle()).toBeChecked();
    await waitFor(() => expect(drawn).toContain(CUT));
    drawn.length = 0;
    fireEvent.click(await toggle());
    await waitFor(() => expect(drawn).toContain(`data:image/jpeg;base64,${PHOTO}`));
    expect(drawn).not.toContain(CUT);
    expect(await toggle()).not.toBeChecked();
    expect(fake.rpcCalls('player_photo_mask_set')).toEqual([{ p: 'p1', mask: null, rev: null }]);
    expect(cutoutMask.buildMask).not.toHaveBeenCalled();
  });

  it('Ф3.12: фон был убран: на новом фото он убирается сам, контур привязан к новой версии', async () => {
    mask = 'MASK';
    fake.rpc.player_photo_set = () => { fake.rpc.player_photo_mask_get = () => ({ mask: null, rev: 'rev-2' }); return { size_bytes: 1 }; };
    open();
    expect(await toggle()).toBeChecked();
    fireEvent.change(screen.getByLabelText('Выбрать фото'), { target: { files: [new File(['x'], 'a.png', { type: 'image/png' })] } });
    fireEvent.click(await screen.findByRole('button', { name: 'Сохранить фото' }));
    await waitFor(() => expect(fake.rpcCalls('player_photo_mask_set')).toEqual([{ p: 'p1', mask: 'MASK', rev: 'rev-2' }]));
    await waitFor(async () => expect(await toggle()).toBeEnabled());
    expect(await toggle()).toBeChecked();
  });

  it('Ф3.13: сервер без 0449: переключателя нет, карточка с фото работает', async () => {
    delete fake.rpc.player_photo_mask_get;
    open();
    expect(await screen.findByRole('button', { name: 'Заменить фото' })).toBeEnabled();
    expect(await screen.findByRole('img', { name: /с фото$/ })).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: 'Убрать фон' })).toBeNull();
  });

  it('Ф3.13: другой сбой чтения контура: «Повторить», а не карточка со старым фоном', async () => {
    fake.rpc.player_photo_mask_get = () => ({ error: { message: 'сбой' } });
    open();
    await screen.findByText(/Не удалось загрузить фото/);
    expect(screen.queryByRole('img', { name: /с фото$/ })).toBeNull();
    fake.rpc.player_photo_mask_get = () => ({ mask: 'MASK', rev: 'rev-1' });
    fireEvent.click(await screen.findByRole('button', { name: 'Повторить' }));
    expect(await toggle()).toBeChecked();
  });

  it('Ф3.3: ребенок видит игрока без фона, переключателя у него нет', async () => {
    mask = 'MASK';
    fake.rpc.player_photo_get = () => ({ photo: PHOTO, can_edit: false });
    open();
    await waitFor(() => expect(drawn).toContain(CUT));
    expect(screen.queryByRole('checkbox', { name: 'Убрать фон' })).toBeNull();
  });

  it('Ф3.14: игрока сменили во время вырезания: контур прежнего не сохраняется и не показывается', async () => {
    let done!: (v: string) => void;
    vi.mocked(cutoutMask.buildMask).mockReturnValue(new Promise(r => { done = r; }));
    const { rerender } = open();
    fireEvent.click(await toggle());
    await waitFor(() => expect(cutoutMask.buildMask).toHaveBeenCalled());
    rerender(<PlayerCardImage playerId="p2" input={input} onBack={() => {}} />);
    await act(async () => done('MASK'));
    expect(await toggle()).toBeEnabled();
    expect(await toggle()).not.toBeChecked();
    expect(fake.rpcCalls('player_photo_mask_set')).toHaveLength(0);
    expect(drawn).not.toContain(CUT);
  });
});
