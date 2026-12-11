// Личная карточка-изображение (К1.1, К1.5–К1.8; docs/PLAYER_CARD_IMAGE_ACCEPTANCE.md).
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { seasonStart } from '../lib/seasonStats';
import type { CardInput } from '../lib/playerCard';
import PlayerCardImage from './PlayerCardImage';

const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tbilisi' }).format(new Date());
const input: CardInput = {
  fullName: 'Петрова Аня', firstName: 'Аня', lastName: 'Петрова', birthDate: '2016-04-02', groupName: 'U10-A',
  position: 'Нападающий', jerseyNumber: 10, jerseyTeam: 'U10', jerseySeasonStart: seasonStart(today),
};

const pngBlob = new Blob(['png'], { type: 'image/png' });
let toBlobImpl: (cb: (b: Blob | null) => void) => void;
const clicks: { download: string }[] = [];

beforeEach(() => {
  toBlobImpl = cb => cb(pngBlob);
  const ctx = new Proxy({}, { get: (_t, k) => (k === 'measureText' ? () => ({ width: 100 }) : () => ({ addColorStop: () => undefined })), set: () => true });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation((() => ctx) as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(((cb: (b: Blob | null) => void) => toBlobImpl(cb)) as never);
  vi.stubGlobal('Image', class { onload: () => void = () => {}; onerror: () => void = () => {}; set src(_v: string) { queueMicrotask(() => this.onerror()); } });
  URL.createObjectURL = vi.fn(() => 'blob:card');
  URL.revokeObjectURL = vi.fn();
  clicks.length = 0;
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { clicks.push({ download: this.download }); });
  Object.defineProperty(navigator, 'canShare', { value: undefined, configurable: true });
  Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
});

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
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить картинку' }));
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
    fireEvent.click(screen.getByRole('button', { name: 'Поделиться' }));
    await waitFor(() => expect(share).toHaveBeenCalled());
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('К1.7: сбой создания картинки: понятный текст без сырой ошибки и повтор работает', async () => {
    toBlobImpl = cb => cb(null);
    open();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить картинку' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Не удалось создать картинку');
    expect(alert.textContent).not.toMatch(/blob|null|canvas/i);
    toBlobImpl = cb => cb(pngBlob);
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить картинку' }));
    await waitFor(() => expect(clicks.length).toBe(1));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });
});
