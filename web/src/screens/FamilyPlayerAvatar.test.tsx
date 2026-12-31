import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import * as card from '../lib/playerCard';
import Profile from './Profile';
import PlayerProfile from './PlayerProfile';
import FamilyPlayerAvatar from '../ui/FamilyPlayerAvatar';

const one = { id: 'p1', full_name: 'Synthetic One', groups: { name: 'U10-A' } };
const two = { id: 'p2', full_name: 'Synthetic Two', groups: { name: 'U9-B' } };
const three = { id: 'p3', full_name: 'Synthetic Three', groups: { name: 'U9-B' } };
const jpeg = (s: string) => `data:image/jpeg;base64,${s}`;
const seed = () => {
  fake.db.players = [one, two, three];
  fake.db.player_guardians = [one, two, three].map(player => ({
    player_id: player.id, user_id: 'u', consent_revoked_at: null, players: player,
  }));
  fake.rpc.child_linked = () => true;
};
const row = (name: string) => screen.getByText(name).closest('.ks-row')!;
const avatar = (el: Element) => el.querySelector('.ks-family-avatar')!;
const photo = (el: Element) => el.querySelector('img.ks-family-avatar-image');
const image = async (el: Element, src: string) => {
  await waitFor(() => expect(photo(el)).toHaveAttribute('src', jpeg(src)));
  expect(photo(el)).toHaveAttribute('data-ready', 'false');
  fireEvent.load(photo(el)!);
  expect(photo(el)).toHaveAttribute('data-ready', 'true');
};
const openList = async () => {
  render(<Profile />);
  fireEvent.click(screen.getByRole('button', { name: 'Мои дети' }));
  await screen.findByText(one.full_name);
};
const deferred = () => {
  let resolve!: (result: unknown) => void;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
};

describe('#1522 семейные аватары', () => {
  it('Профиль → Мои дети: имена доступны до фото; загрузка, отсутствие и ошибка независимы', async () => {
    seed();
    const pending = deferred();
    fake.rpc.player_photo_get = ({ p }) => p === 'p1' ? pending.promise : p === 'p2' ? { photo: null } : { error: { message: 'offline' } };
    await openList();
    await waitFor(() => expect(fake.rpcCalls('player_photo_get')).toEqual([{ p: 'p1' }, { p: 'p2' }, { p: 'p3' }]));
    expect(row(one.full_name)).toHaveTextContent('SO');
    expect(avatar(row(one.full_name))).toHaveAttribute('aria-hidden', 'true');
    expect(photo(row(one.full_name))).toBeNull();
    expect(row(two.full_name)).toHaveTextContent('ST');
    expect(row(three.full_name)).toHaveTextContent('ST');
    expect(photo(row(two.full_name))).toBeNull();
    expect(photo(row(three.full_name))).toBeNull();
    await act(async () => pending.resolve({ photo: 'synthetic-one' }));
    await image(row(one.full_name), 'synthetic-one');
    expect(fake.rpcCalls('player_photo_mask_get')).toHaveLength(0);
    fireEvent.error(photo(row(one.full_name))!);
    expect(photo(row(one.full_name))).toBeNull();
    expect(avatar(row(one.full_name))).toHaveTextContent('SO');
  });

  it('видимая строка получает фото один раз, невидимая не запускает чтение до появления', async () => {
    const observed = new Map<Element, IntersectionObserverCallback>();
    class Observer {
      constructor(private cb: IntersectionObserverCallback) {}
      observe(el: Element) { observed.set(el, this.cb); }
      disconnect() {}
    }
    vi.stubGlobal('IntersectionObserver', Observer);
    fake.rpc.player_photo_get = () => ({ photo: 'synthetic' });
    const { container } = render(<FamilyPlayerAvatar playerId="p1" name="Synthetic One" lazy />);
    const el = container.querySelector('.ks-family-avatar')!;
    expect(fake.rpcCalls('player_photo_get')).toHaveLength(0);
    act(() => observed.get(el)!([{ target: el, isIntersecting: false } as IntersectionObserverEntry], {} as IntersectionObserver));
    expect(fake.rpcCalls('player_photo_get')).toHaveLength(0);
    await act(async () => {
      const entry = { target: el, isIntersecting: true } as IntersectionObserverEntry;
      observed.get(el)!([entry], {} as IntersectionObserver);
      observed.get(el)!([entry], {} as IntersectionObserver);
    });
    expect(fake.rpcCalls('player_photo_get')).toEqual([{ p: 'p1' }]);
    await image(el, 'synthetic');
  });

  it('обычная смена ребенка не отображает позднее фото прежнего', async () => {
    const pending = deferred();
    fake.rpc.player_photo_get = ({ p }) => p === 'p1' ? pending.promise : { photo: 'synthetic-two' };
    const { container, rerender } = render(<FamilyPlayerAvatar playerId="p1" name={one.full_name} large />);
    await waitFor(() => expect(fake.rpcCalls('player_photo_get')).toEqual([{ p: 'p1' }]));
    rerender(<FamilyPlayerAvatar playerId="p2" name={two.full_name} large />);
    await image(container, 'synthetic-two');
    await act(async () => pending.resolve({ photo: 'synthetic-one' }));
    expect(photo(container)).toHaveAttribute('src', jpeg('synthetic-two'));
    expect(photo(container)).toHaveClass('lg');
  });

  it('Профиль → Мои дети → профиль игрока: актуальное фото после возвращения из карточки, удаление не оставляет старое фото', async () => {
    seed();
    let current: string | null = 'synthetic-before';
    fake.rpc.player_photo_get = ({ p }) => ({ photo: p === 'p1' ? current : null, can_edit: true });
    fake.rpc.player_photo_remove = () => { current = null; return null; };
    fake.rpc.player_training_history = () => [];
    vi.spyOn(card, 'renderCardPng').mockResolvedValue(new Blob(['synthetic'], { type: 'image/png' }));
    vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:synthetic-card'), revokeObjectURL: vi.fn() }));
    await openList();
    await image(row(one.full_name), 'synthetic-before');
    fireEvent.click(row(one.full_name));
    const header = await screen.findByRole('region', { name: 'Игрок' });
    await image(header, 'synthetic-before');
    fireEvent.click(screen.getByRole('button', { name: 'Карточка игрока' }));
    await screen.findByRole('button', { name: 'Удалить фото' });
    current = 'synthetic-replacement'; // обычное обновление сохраненного фото во время открытой карточки
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    await image(await screen.findByRole('region', { name: 'Игрок' }), 'synthetic-replacement');
    fireEvent.click(screen.getByRole('button', { name: 'Карточка игрока' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Удалить фото' }));
    await screen.findByRole('button', { name: 'Добавить фото' });
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    const after = await screen.findByRole('region', { name: 'Игрок' });
    expect(photo(after)).toBeNull();
    expect(avatar(after)).toHaveTextContent('SO');
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    await screen.findByText(one.full_name);
    expect(photo(row(one.full_name))).toBeNull();
    expect(avatar(row(one.full_name))).toHaveTextContent('SO');
    expect(fake.rpcCalls('player_photo_remove')).toEqual([{ p: 'p1' }]);
    current = 'synthetic-new';
    fireEvent.click(row(one.full_name));
    await image(await screen.findByRole('region', { name: 'Игрок' }), 'synthetic-new');
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    await image(row(one.full_name), 'synthetic-new');
  });

  it('профиль игрока с недоступным фото остается рабочим и не касается контура', async () => {
    fake.db.players = [one];
    fake.rpc.player_photo_get = () => Promise.reject(new Error('offline'));
    render(<PlayerProfile playerId="p1" onBack={() => {}} />);
    const header = await screen.findByRole('region', { name: 'Игрок' });
    await waitFor(() => expect(fake.rpcCalls('player_photo_get')).toEqual([{ p: 'p1' }]));
    expect(photo(header)).toBeNull();
    expect(avatar(header)).toHaveTextContent('SO');
    expect(screen.getByRole('button', { name: 'Карточка игрока' })).toBeEnabled();
    expect(fake.rpcCalls('player_photo_mask_get')).toHaveLength(0);
  });
});
