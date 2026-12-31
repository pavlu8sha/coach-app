// Публичная ссылка на карточку в приложении (К3, П2.3–П2.4; docs/PLAYER_CARD_PUBLIC_ACCEPTANCE.md).
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import PlayerCardLink from './PlayerCardLink';

const TOK = 'b'.repeat(64);
let link: { active: boolean; theme?: string; fields?: Record<string, boolean> };
const open = (filled?: Partial<Record<'first_name' | 'last_name' | 'position' | 'number' | 'group' | 'birth_year', boolean>>, onShowBack?: (url: string) => void) => render(<PlayerCardLink playerId="p1" filled={filled} onShowBack={onShowBack} />);
const ready = () => screen.findByRole('checkbox', { name: 'В ссылке: Имя' });

beforeEach(() => {
  link = { active: false };
  fake.rpc.player_card_link_get = () => link;
  fake.rpc.player_card_link_create = () => { link = { active: true, fields: { first_name: true, last_name: false, position: false, number: false, group: false, birth_year: false } }; return TOK; };
  fake.rpc.player_card_link_regen = () => 'c'.repeat(64);
  fake.rpc.player_card_link_set = () => null;
  fake.rpc.player_card_link_revoke = () => { link = { active: false }; return null; };
  Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
  Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => undefined) }, configurable: true });
});

describe('публичная ссылка: оборот с QR (О1)', () => {
  it('кнопка «Оборот с QR» только пока адрес показан, передает полный адрес', async () => {
    const onShowBack = vi.fn();
    open(undefined, onShowBack);
    await ready();
    expect(screen.queryByRole('button', { name: 'Оборот с QR' })).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'В ссылке: Имя' }));
    fireEvent.click(screen.getByRole('button', { name: 'Создать ссылку' }));
    fireEvent.click(screen.getByRole('button', { name: 'Создать' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Оборот с QR' }));
    expect(onShowBack).toHaveBeenCalledWith(`${window.location.origin}/card#${TOK}`);
  });

  it('если ссылка выпущена раньше (адреса нет), кнопки нет', async () => {
    link = { active: true, fields: { first_name: true, last_name: false, position: false, number: false, group: false, birth_year: false } };
    open(undefined, vi.fn());
    await screen.findByText(/Адрес не хранится/);
    expect(screen.queryByRole('button', { name: 'Оборот с QR' })).toBeNull();
  });

  it('токен не пишется в localStorage', async () => {
    open(undefined, vi.fn());
    await ready();
    fireEvent.click(screen.getByRole('checkbox', { name: 'В ссылке: Имя' }));
    fireEvent.click(screen.getByRole('button', { name: 'Создать ссылку' }));
    fireEvent.click(screen.getByRole('button', { name: 'Создать' }));
    await screen.findByRole('button', { name: 'Оборот с QR' });
    expect(JSON.stringify(Object.entries(localStorage))).not.toContain(TOK);
  });
});

describe('публичная ссылка: пометки пустых полей', () => {
  it('поле без данных в профиле помечено, поле с данными нет; выбрать пустое все равно можно', async () => {
    open({ first_name: false, position: false, number: false, group: true, birth_year: true });
    await ready();
    expect(screen.getByText('— не заполнено в профиле')).toBeInTheDocument();
    expect(screen.getByText('— не заполнена в профиле')).toBeInTheDocument();
    expect(screen.getByText('— нет номера на этот сезон')).toBeInTheDocument();
    expect(screen.queryByText(/— не указана/)).toBeNull();
    expect(screen.queryByText(/— не указан/)).toBeNull();
    fireEvent.click(screen.getByRole('checkbox', { name: 'В ссылке: Имя' }));
    expect(screen.getByRole('checkbox', { name: 'В ссылке: Имя' })).toBeChecked();
  });

  it('если данные о заполненности не переданы, пометок нет', async () => {
    const { container } = open();
    await ready();
    expect(container.textContent).not.toMatch(/не заполнен|нет номера/);
  });
});

describe('публичная ссылка: выпуск', () => {
  it('П2.3: по умолчанию все поля выключены, создать нельзя; фамилия и фото (0389) по выбору родителя', async () => {
    open();
    await ready();
    expect(screen.getByText(/Карточку может открыть любой, у кого есть ссылка/)).toHaveTextContent('Фамилия и фото видны, только если для ссылки включены эти поля.');
    expect(screen.getAllByRole('checkbox').map(c => (c as HTMLInputElement).checked)).toEqual([false, false, false, false, false, false, false]);
    expect(screen.getAllByRole('checkbox').map(c => c.getAttribute('aria-label'))).toEqual(['В ссылке: Имя', 'В ссылке: Фамилия', 'В ссылке: Позиция', 'В ссылке: Номер', 'В ссылке: Группа', 'В ссылке: Год рождения', 'В ссылке: Фото']);
    expect(screen.getByRole('button', { name: 'Создать ссылку' })).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'В ссылке: Имя' }));
    expect(screen.getByRole('button', { name: 'Создать ссылку' })).toBeEnabled();
  });

  it('П2.3: создание требует подтверждения; адрес показывается один раз и копируется', async () => {
    open();
    fireEvent.click(await ready());
    fireEvent.click(screen.getByRole('button', { name: 'Создать ссылку' }));
    expect(fake.rpcCalls('player_card_link_create')).toHaveLength(0);
    expect(screen.getByRole('group', { name: 'Подтверждение' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Создать' }));
    const addr = (await screen.findByTestId('card-link-url'));
    expect(addr.textContent).toBe(`${window.location.origin}/card#${TOK}`);
    expect(fake.rpcCalls('player_card_link_create')).toEqual([{ p: 'p1', fields: { first_name: true, last_name: false, position: false, number: false, group: false, birth_year: false } }]);
    fireEvent.click(screen.getByRole('button', { name: 'Копировать' }));
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith(`${window.location.origin}/card#${TOK}`));
  });

  it('«Открыть» в Telegram открывает ссылку во внешнем браузере без копирования', async () => {
    const openLink = vi.fn();
    (window as unknown as { Telegram: unknown }).Telegram = { WebApp: { initData: 'x', openLink, ready() {}, expand() {}, themeParams: {} } };
    try {
      open();
      fireEvent.click(await ready());
      fireEvent.click(screen.getByRole('button', { name: 'Создать ссылку' }));
      fireEvent.click(screen.getByRole('button', { name: 'Создать' }));
      await screen.findByTestId('card-link-url');
      fireEvent.click(screen.getByRole('button', { name: 'Открыть' }));
      expect(openLink).toHaveBeenCalledWith(`${window.location.origin}/card#${TOK}`);
    } finally {
      delete (window as unknown as { Telegram?: unknown }).Telegram;
    }
  });

  it('если буфер обмена недоступен, адрес выделяется целиком для ручного копирования', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn(async () => { throw new Error('no'); }) }, configurable: true });
    open();
    fireEvent.click(await ready());
    fireEvent.click(screen.getByRole('button', { name: 'Создать ссылку' }));
    fireEvent.click(screen.getByRole('button', { name: 'Создать' }));
    const addr = (await screen.findByTestId('card-link-url'));
    fireEvent.click(screen.getByRole('button', { name: 'Копировать' }));
    await screen.findByText(/Не удалось скопировать/);
    expect(addr.style.userSelect).toBe('all'); // одно касание выделяет адрес целиком
  });

  it('отмена подтверждения ничего не создает', async () => {
    open();
    fireEvent.click(await ready());
    fireEvent.click(screen.getByRole('button', { name: 'Создать ссылку' }));
    fireEvent.click(screen.getByRole('button', { name: 'Отмена' }));
    expect(fake.rpcCalls('player_card_link_create')).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Создать ссылку' })).toBeInTheDocument();
  });

  it('П2.4: двойное нажатие «Создать» выпускает одну ссылку', async () => {
    open();
    fireEvent.click(await ready());
    fireEvent.click(screen.getByRole('button', { name: 'Создать ссылку' }));
    const go = screen.getByRole('button', { name: 'Создать' });
    fireEvent.click(go);
    fireEvent.click(go);
    await screen.findByTestId('card-link-url');
    expect(fake.rpcCalls('player_card_link_create')).toHaveLength(1);
  });

  it('П2.4: ошибка выпуска: понятный текст, адреса нет, ссылка не считается созданной', async () => {
    fake.rpc.player_card_link_create = () => ({ error: { message: 'link exists', code: '23505' } });
    open();
    fireEvent.click(await ready());
    fireEvent.click(screen.getByRole('button', { name: 'Создать ссылку' }));
    fireEvent.click(screen.getByRole('button', { name: 'Создать' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByTestId('card-link-url')).toBeNull();
  });

  it('П2.4: сбой загрузки состояния не превращается в «ссылки нет»: повтор', async () => {
    fake.rpc.player_card_link_get = () => ({ error: { message: 'network', code: '' } });
    open();
    expect(await screen.findByRole('button', { name: 'Повторить' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Создать ссылку' })).toBeNull();
  });
});

describe('публичная ссылка: управление', () => {
  beforeEach(() => { link = { active: true, fields: { first_name: true, last_name: false, position: true, number: false, group: false, birth_year: false } }; });

  it('П2.3: активная ссылка: поля подставлены, адрес не показывается (не хранится)', async () => {
    open();
    await ready();
    expect((screen.getByRole('checkbox', { name: 'В ссылке: Позиция' }) as HTMLInputElement).checked).toBe(true);
    expect(screen.queryByTestId('card-link-url')).toBeNull();
    expect(screen.getByText(/Адрес не хранится/)).toBeInTheDocument();
  });

  it('фото ребенка (0389): по умолчанию выключено, родитель включает его отдельно', async () => {
    open();
    const photo = await screen.findByRole('checkbox', { name: 'В ссылке: Фото' });
    expect(photo).not.toBeChecked();
    fireEvent.click(photo);
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить поля' }));
    await waitFor(() => expect(fake.rpcCalls('player_card_link_set')).toEqual([{ p: 'p1', fields: { first_name: true, last_name: false, position: true, number: false, group: false, birth_year: false, photo: true } }]));
  });

  it('смена полей отправляет набор; пустой набор сохранить нельзя', async () => {
    open();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'В ссылке: Номер' }));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить поля' }));
    await waitFor(() => expect(fake.rpcCalls('player_card_link_set')).toEqual([{ p: 'p1', fields: { first_name: true, last_name: false, position: true, number: true, group: false, birth_year: false } }]));
    await waitFor(() => expect(screen.getByRole('checkbox', { name: 'В ссылке: Номер' })).not.toBeChecked()); // после сохранения поля перечитаны с сервера
    ['Имя', 'Позиция'].forEach(n => fireEvent.click(screen.getByRole('checkbox', { name: `В ссылке: ${n}` })));
    expect(screen.getByRole('button', { name: 'Сохранить поля' })).toBeDisabled();
  });

  it('«Выпустить новую» показывает новый адрес', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Выпустить новую' }));
    const addr = (await screen.findByTestId('card-link-url'));
    expect(addr.textContent).toBe(`${window.location.origin}/card#${'c'.repeat(64)}`);
  });

  it('«Отключить» возвращает к выпуску', async () => {
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Отключить' }));
    expect(await screen.findByRole('button', { name: 'Создать ссылку' })).toBeInTheDocument();
    expect(fake.rpcCalls('player_card_link_revoke')).toEqual([{ p: 'p1' }]);
  });
});

describe('публичная ссылка: стиль и фамилия (0283)', () => {
  const withTheme = (theme: 'classic' | 'dynamic' | 'premium') => render(<PlayerCardLink playerId="p1" theme={theme} />);
  beforeEach(() => { fake.rpc.player_card_link_theme = () => null; });

  it('Н: стиль карточки отличается от стиля ссылки: уходит на сервер без сообщений', async () => {
    link = { active: true, theme: 'classic', fields: { first_name: true, last_name: false, position: false, number: false, group: false, birth_year: false } };
    withTheme('premium');
    await screen.findByText(/Адрес не хранится/);
    await waitFor(() => expect(fake.rpcCalls('player_card_link_theme')).toEqual([{ p: 'p1', t: 'premium' }]));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('Н: стили совпадают: сервер не вызывается', async () => {
    link = { active: true, theme: 'dynamic', fields: { first_name: true, last_name: false, position: false, number: false, group: false, birth_year: false } };
    withTheme('dynamic');
    await screen.findByText(/Адрес не хранится/);
    expect(fake.rpcCalls('player_card_link_theme')).toEqual([]);
  });

  it('Н: без активной ссылки стиль не отправляется', async () => {
    withTheme('premium');
    await screen.findByRole('checkbox', { name: 'В ссылке: Имя' });
    expect(fake.rpcCalls('player_card_link_theme')).toEqual([]);
  });

  it('Н: после выпуска новой ссылки стиль родителя отправляется (сервер дает classic по умолчанию)', async () => {
    withTheme('premium');
    fireEvent.click(await screen.findByRole('checkbox', { name: 'В ссылке: Имя' }));
    fireEvent.click(screen.getByRole('button', { name: 'Создать ссылку' }));
    fireEvent.click(screen.getByRole('button', { name: 'Создать' }));
    await screen.findByTestId('card-link-url');
    await waitFor(() => expect(fake.rpcCalls('player_card_link_theme')).toEqual([{ p: 'p1', t: 'premium' }]));
  });

  it('Н: ошибка отправки стиля не показывается родителю и повторяется при следующей смене', async () => {
    link = { active: true, theme: 'classic', fields: { first_name: true, last_name: false, position: false, number: false, group: false, birth_year: false } };
    fake.rpc.player_card_link_theme = () => ({ error: { message: 'boom' } });
    const r = withTheme('premium');
    await screen.findByText(/Адрес не хранится/);
    await waitFor(() => expect(fake.rpcCalls('player_card_link_theme').length).toBe(1));
    expect(screen.queryByRole('alert')).toBeNull();
    r.rerender(<PlayerCardLink playerId="p1" theme="dynamic" />);
    await waitFor(() => expect(fake.rpcCalls('player_card_link_theme').length).toBe(2));
  });

  it('Н: галочка «Фамилия» уходит в набор полей и по умолчанию выключена', async () => {
    link = { active: true, theme: 'classic', fields: { first_name: true, last_name: false, position: false, number: false, group: false, birth_year: false } };
    open();
    const box = await screen.findByRole('checkbox', { name: 'В ссылке: Фамилия' });
    expect((box as HTMLInputElement).checked).toBe(false);
    fireEvent.click(box);
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить поля' }));
    await waitFor(() => expect(fake.rpcCalls('player_card_link_set')).toEqual([{ p: 'p1', fields: { first_name: true, last_name: true, position: false, number: false, group: false, birth_year: false } }]));
  });
});
