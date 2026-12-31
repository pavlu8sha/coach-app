import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { VerifiedPlayers } from './Players';

const name = (n: number) => `Synthetic Player ${String(n).padStart(3, '0')}`;
const row = (n: number) => screen.getByText(name(n)).closest('.ks-row')!;
const avatar = (n: number) => row(n).querySelector('.ks-family-avatar')!;
const photo = (n: number) => row(n).querySelector('img.ks-family-avatar-image');
const observers = new Map<Element, IntersectionObserverCallback>();
// The synthetic observer already knows the row element. Avoid a full DOM
// search per notification (quadratic work for the 100-player fixture).
const observedByName = new Map<string, Element>();
const rowName = (el: Element) => el.closest('.ks-row')?.querySelector('.ks-row-title')?.textContent ?? '';
const forgetObserved = (el: Element) => {
  observers.delete(el);
  const title = rowName(el);
  if (observedByName.get(title) === el) observedByName.delete(title);
};
let countObservers = 0;
class Observer {
  private nodes = new Set<Element>();
  constructor(private cb: IntersectionObserverCallback) { countObservers++; }
  observe(el: Element) {
    this.nodes.add(el);
    observers.set(el, this.cb);
    observedByName.set(rowName(el), el);
  }
  unobserve(el: Element) { this.nodes.delete(el); forgetObserved(el); }
  disconnect() { for (const el of this.nodes) forgetObserved(el); this.nodes.clear(); }
}
const inView = new Set<Element>();
const report = (n: number, visible: boolean) => {
  const el = observedByName.get(name(n));
  if (!el) throw new Error(`Unregistered synthetic observer: ${name(n)}`);
  if (visible) inView.add(el); else inView.delete(el);
  observers.get(el)!([{ target: el, isIntersecting: visible, intersectionRatio: visible ? 1 : 0 } as IntersectionObserverEntry], {} as IntersectionObserver);
};
const deferred = () => {
  let resolve!: (result: unknown) => void;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
};
// All RPC fixtures resolve synchronously or via a deferred controlled below.
// Flush React's promises explicitly and drive the real 150ms viewport delay
// with a synthetic clock; no network or wall-clock polling is needed.
const advance = async (ms = 200) => {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
};
const click = async (el: Element) => {
  await act(async () => { fireEvent.click(el); });
};
const renderList = async () => {
  await act(async () => { render(<VerifiedPlayers />); });
  expect(row(0)).toBeInTheDocument();
};
const thumbnail = 'data:image/jpeg;base64,tiny-synthetic';
const seed = (n = 15) => {
  fake.db.users = [{ id: 'u', is_admin: true, club_id: 'c1' }];
  fake.db.groups = [{ id: 'g1', name: 'U10-A', club_id: 'c1' }];
  fake.db.players = Array.from({ length: n }, (_, i) => ({
    id: `p${i}`, club_id: 'c1', full_name: name(i), group_id: 'g1', birth_date: null, status: 'active', external_id: null,
  }));
};
const open = async () => {
  await renderList();
  const details = row(0).closest('details')!;
  expect(details.open).toBe(false);
  await click(details.querySelector('summary')!);
  expect(details.open).toBe(true);
  return details;
};
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  observers.clear(); observedByName.clear(); inView.clear(); countObservers = 0;
  vi.stubGlobal('IntersectionObserver', Observer);
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const visible = inView.has(this);
    return { x: 10, y: visible ? 30 : 5000, left: 10, top: visible ? 30 : 5000, right: 50, bottom: visible ? 70 : 5040, width: 40, height: 40, toJSON() {} } as DOMRect;
  });
  vi.stubGlobal('Image', class {
    naturalWidth = 600; naturalHeight = 840;
    onload?: () => void; onerror?: () => void;
    set src(value: string) { queueMicrotask(() => value.endsWith('broken') ? this.onerror?.() : this.onload?.()); }
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ({ drawImage: vi.fn() }) as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockImplementation(function (this: HTMLCanvasElement) {
    expect(this.width).toBe(80); expect(this.height).toBe(80);
    return thumbnail;
  });
});
afterEach(() => { vi.useRealTimers(); });

describe('#1513 миниатюры только видимых строк', () => {
  it.each([15, 50, 100])('закрытая группа (%s игроков) не загружает фото, один наблюдатель', async count => {
    seed(count);
    await renderList();
    expect(row(0).closest('details')!.open).toBe(false);
    act(() => { for (let n = 0; n < count; n++) report(n, false); });
    await advance();
    expect(fake.rpcCalls('player_photo_get')).toHaveLength(0);
    expect(observers.size).toBe(count);
    expect(observedByName.size).toBe(count);
    expect(countObservers).toBe(1);
  });

  it('не более двух чтений одновременно; уход из видимости отменяет очередь и быстрый скролл', async () => {
    seed(50);
    const first = deferred(), second = deferred();
    fake.rpc.player_photo_get = ({ p }) => p === 'p0' ? first.promise : p === 'p1' ? second.promise : { photo: 'synthetic' };
    await open();
    act(() => { for (let n = 0; n < 6; n++) report(n, true); });
    await advance(149);
    expect(fake.rpcCalls('player_photo_get')).toHaveLength(0);
    await advance(1);
    expect(fake.rpcCalls('player_photo_get')).toEqual([{ p: 'p0' }, { p: 'p1' }]);
    act(() => { for (let n = 0; n < 6; n++) report(n, false); });
    // Rows briefly passing through the viewport never request a JPEG.
    act(() => { for (let n = 6; n < 40; n++) { report(n, true); report(n, false); } report(40, true); });
    await advance();
    expect(fake.rpcCalls('player_photo_get')).toHaveLength(2);
    await act(async () => first.resolve({ photo: 'synthetic' }));
    expect(fake.rpcCalls('player_photo_get')).toEqual([{ p: 'p0' }, { p: 'p1' }, { p: 'p40' }]);
    await act(async () => second.resolve({ photo: null }));
    expect(photo(40)).toHaveAttribute('src', thumbnail);
    expect(photo(1)).toBeNull(); expect(photo(20)).toBeNull();
  });

  it('фото: миниатюра 80px; пустое, ошибка чтения и битое изображение оставляют инициалы', async () => {
    seed();
    fake.rpc.player_photo_get = ({ p }) => p === 'p0' ? { photo: 'synthetic' } : p === 'p1' ? { photo: null } : p === 'p2' ? { error: { message: 'offline' } } : { photo: 'broken' };
    await open();
    act(() => [0, 1, 2, 3].forEach(n => report(n, true)));
    await advance();
    expect(fake.rpcCalls('player_photo_get')).toHaveLength(4);
    expect(photo(0)).toHaveAttribute('src', thumbnail);
    fireEvent.load(photo(0)!);
    expect(photo(0)).toHaveAttribute('data-ready', 'true');
    expect(photo(1)).toBeNull(); expect(photo(2)).toBeNull(); expect(photo(3)).toBeNull();
    expect(avatar(2)).toHaveTextContent('SP');
    expect(fake.rpcCalls('player_photo_mask_get')).toHaveLength(0);
  });

  it('закрытие/раскрытие и возврат из карточки перечитывают фото, удаленная картинка исчезает', async () => {
    seed();
    let current: string | null = 'synthetic';
    fake.rpc.player_photo_get = () => ({ photo: current });
    const group = await open();
    act(() => report(0, true));
    await advance();
    expect(photo(0)).toHaveAttribute('src', thumbnail);
    await click(group.querySelector('summary')!);
    expect(group.open).toBe(false);
    fireEvent(group, new Event('toggle'));
    expect(photo(0)).toBeNull();
    current = null;
    await click(group.querySelector('summary')!);
    expect(group.open).toBe(true);
    act(() => report(0, true));
    await advance();
    expect(fake.rpcCalls('player_photo_get')).toHaveLength(2);
    expect(photo(0)).toBeNull();
    current = 'synthetic-new';
    await click(row(0));
    expect(screen.getByRole('heading', { name: name(0) })).toBeInTheDocument();
    expect(fake.rpcCalls('player_photo_get')).toHaveLength(3);
    current = null;
    await click(screen.getByRole('button', { name: 'Назад' }));
    expect(row(0)).toBeInTheDocument();
    const fresh = row(0).closest('details')!;
    await click(fresh.querySelector('summary')!);
    expect(fresh.open).toBe(true);
    act(() => report(0, true));
    await advance();
    expect(fake.rpcCalls('player_photo_get')).toHaveLength(4);
    expect(photo(0)).toBeNull();
    expect(avatar(0)).toHaveTextContent('SP');
  });

  it('поиск убирает ожидающие строки, новые результаты не наследуют фото', async () => {
    seed();
    const first = deferred(), second = deferred();
    fake.rpc.player_photo_get = ({ p }) => p === 'p0' ? first.promise : p === 'p1' ? second.promise : { photo: null };
    await open();
    act(() => [0, 1, 2, 3].forEach(n => report(n, true)));
    await advance();
    expect(fake.rpcCalls('player_photo_get')).toHaveLength(2);
    await act(async () => { fireEvent.change(screen.getByLabelText('Поиск игроков'), { target: { value: name(14) } }); });
    expect(screen.queryByText(name(0))).toBeNull();
    act(() => report(14, true));
    await advance();
    await act(async () => { first.resolve({ photo: 'synthetic' }); second.resolve({ photo: 'synthetic' }); });
    expect(fake.rpcCalls('player_photo_get')).toEqual([{ p: 'p0' }, { p: 'p1' }, { p: 'p14' }]);
    expect(photo(14)).toBeNull();
  });
});
