// Личная карточка-изображение (К1.1, К1.5–К1.8; docs/PLAYER_CARD_IMAGE_ACCEPTANCE.md).
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { seasonStart } from '../lib/seasonStats';
import type { CardInput } from '../lib/playerCard';
import { fake } from '../test/fakeSupabase';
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

beforeEach(() => {
  fake.rpc.player_photo_get = () => ({ photo: null, can_edit: true });
  toBlobImpl = cb => cb(pngBlob);
  const ctx = new Proxy({}, { get: (_t, k) => (k === 'measureText' ? () => ({ width: 100 }) : k === 'drawImage' ? (img: { src?: string }) => drawn.push(String(img.src)) : () => ({ addColorStop: () => undefined })), set: () => true });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ctx) as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(((cb: (b: Blob | null) => void) => toBlobImpl(cb)) as never);
  vi.stubGlobal('Image', class { onload: () => void = () => {}; onerror: () => void = () => {}; src = ''; constructor() { Object.defineProperty(this, 'src', { set: (v: string) => { Object.defineProperty(this, 'src', { value: v, writable: true }); queueMicrotask(() => (v.startsWith('data:') ? this.onload() : this.onerror())); }, configurable: true }); } });
  URL.createObjectURL = vi.fn(() => 'blob:card');
  URL.revokeObjectURL = vi.fn();
  clicks.length = 0;
  drawn.length = 0;
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { clicks.push({ download: this.download }); });
  Object.defineProperty(navigator, 'canShare', { value: undefined, configurable: true });
  Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
});

const saveBtn = async () => {
  const b = await screen.findByRole('button', { name: 'Сохранить картинку' });
  await waitFor(() => expect(b).toBeEnabled());
  return b;
};
const open = (i: CardInput = input, onBack = () => {}) => render(<PlayerCardImage playerId="p1" input={i} onBack={onBack} />);

describe('предпросмотр карточки', () => {
  it('К1.2: имя, фамилия, номер, позиция, группа, год рождения, клуб', () => {
    open();
    const card = screen.getByLabelText('Карточка игрока');
    expect(card).toHaveTextContent('Аня');
    expect(card).toHaveTextContent('Петрова');
    expect(card).toHaveTextContent('10');
    expect(card).toHaveTextContent('Нападающий');
    expect(card).toHaveTextContent('U10-A');
    expect(card).toHaveTextContent('2016');
    expect(card).not.toHaveTextContent('02.04');
    expect(card).toHaveTextContent('FC KICKSTART');
  });

  it('К1.3: без номера, позиции и даты рождения строк нет, карточка цела', () => {
    open({ ...input, jerseyNumber: null, position: null, birthDate: null });
    const card = screen.getByLabelText('Карточка игрока');
    expect(card).toHaveTextContent('Аня');
    expect(card.textContent).not.toMatch(/Нападающий|\b0\b|undefined|null/);
  });

  it('К1.5: переключатель скрывает поле сразу и запоминает выбор для игрока', () => {
    const { unmount } = open();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Позиция' }));
    expect(screen.getByLabelText('Карточка игрока')).not.toHaveTextContent('Нападающий');
    unmount();
    open();
    expect(screen.getByRole('checkbox', { name: 'Позиция' })).not.toBeChecked();
    expect(screen.getByLabelText('Карточка игрока')).not.toHaveTextContent('Нападающий');
  });

  it('К1.5: имя отключить нельзя; цвет выбирается', () => {
    open();
    expect(screen.queryByRole('checkbox', { name: /Имя|Фамилия/ })).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Зелёный' }));
    expect(screen.getByLabelText('Карточка игрока').className).toContain('ks-pcard-green');
  });

  it('К1.1: «Назад» возвращает в профиль', () => {
    const onBack = vi.fn();
    open(input, onBack);
    fireEvent.click(screen.getByRole('button', { name: /К профилю/ }));
    expect(onBack).toHaveBeenCalled();
  });
});

describe('сохранить и поделиться', () => {
  it('К1.6: «Сохранить картинку» скачивает karta-Аня-Петрова.png и показывает готовую картинку', async () => {
    open();
    fireEvent.click(await saveBtn());
    await waitFor(() => expect(clicks).toEqual([{ download: 'karta-Аня-Петрова.png' }]));
    expect(await screen.findByAltText('Готовая карточка игрока')).toBeInTheDocument();
  });

  it('К1.6: без системного «Поделиться» кнопки нет', () => {
    open();
    expect(screen.queryByRole('button', { name: 'Поделиться' })).toBeNull();
  });

  it('К1.6: с поддержкой файлов «Поделиться» передаёт тот же PNG', async () => {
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
    toBlobImpl = cb => cb(null);
    open();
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
    expect(screen.getByText(/Фото видите только вы и ребёнок/)).toBeInTheDocument();
    expect(screen.queryByRole('checkbox', { name: /огласи/i })).toBeNull();
  });

  it('Ф2.1: ребёнку фото видно, кнопок изменения нет', async () => {
    fake.rpc.player_photo_get = () => ({ photo: b64, can_edit: false });
    open();
    expect(await screen.findByAltText('Фото игрока')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Добавить фото|Заменить фото|Удалить фото/ })).toBeNull();
    expect(screen.queryByLabelText('Выбрать фото')).toBeNull();
  });

  it('Ф2.5: фото показано в предпросмотре и отключается переключателем «Фото»', async () => {
    fake.rpc.player_photo_get = () => ({ photo: b64, can_edit: true });
    open();
    const img = await screen.findByAltText('Фото игрока');
    expect(img.getAttribute('src')).toBe(`data:image/jpeg;base64,${b64}`);
    fireEvent.click(screen.getByRole('checkbox', { name: 'Фото' }));
    expect(screen.queryByAltText('Фото игрока')).toBeNull();
  });

  it('Ф2.5: фото попадает в PNG, а выключенное переключателем не попадает', async () => {
    fake.rpc.player_photo_get = () => ({ photo: b64, can_edit: true });
    open();
    fireEvent.click(await saveBtn());
    await waitFor(() => expect(clicks.length).toBe(1));
    expect(drawn).toContain(`data:image/jpeg;base64,${b64}`);
    drawn.length = 0;
    fireEvent.click(screen.getByRole('checkbox', { name: 'Фото' }));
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
    expect(await screen.findByAltText('Фото игрока')).toBeInTheDocument();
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
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).not.toMatch(/duplicate key|23505/);
    expect(screen.queryByAltText('Фото игрока')).toBeNull();
  });

  it('Ф2.4: «Удалить фото» убирает фото', async () => {
    fake.rpc.player_photo_get = () => ({ photo: b64, can_edit: true });
    const calls: unknown[] = [];
    fake.rpc.player_photo_remove = (a: unknown) => { calls.push(a); return null; };
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Удалить фото' }));
    await waitFor(() => expect(screen.queryByAltText('Фото игрока')).toBeNull());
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
    expect(await screen.findByAltText('Фото игрока')).toBeInTheDocument();
  });

  it('Ф2.6: пока фото загружается, сохранение заблокировано и карточка уже показана', () => {
    fake.hang = true;
    open();
    expect(screen.getByLabelText('Карточка игрока')).toHaveTextContent('Аня');
    expect(screen.getByRole('button', { name: 'Сохранить картинку' })).toBeDisabled();
    fake.hang = false;
  });

  it('Ф2.7: другой игрок не получает фото прежнего ни в одном кадре', async () => {
    fake.rpc.player_photo_get = (a: { p: string }) => ({ photo: a.p === 'p1' ? b64 : null, can_edit: true });
    const { rerender } = open();
    expect(await screen.findByAltText('Фото игрока')).toBeInTheDocument();
    rerender(<PlayerCardImage playerId="p2" input={input} onBack={() => {}} />);
    expect(screen.queryByAltText('Фото игрока')).toBeNull();
    await screen.findByRole('button', { name: 'Добавить фото' });
    expect(screen.queryByAltText('Фото игрока')).toBeNull();
  });
});
