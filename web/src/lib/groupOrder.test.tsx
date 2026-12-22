import { useCallback } from 'react';
import { act, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fake, supabase } from '../test/fakeSupabase';
import ClubSettings from '../screens/ClubSettings';
import LocationEquipment from '../screens/LocationEquipment';
import { createGroupOrder } from './coach';
import { notOrderedCsv } from './equipmentExport';
import { GroupOrderContext, useGroupOrderSource } from './groupOrder';

const row = (club_id: string, value: string) => ({ club_id, value, key: 'groups.order', scope: '' });
const groups = ['U7-A', 'U13-A', 'Batumi'];
const orders = groups.map(name => ({
  id: name, status: 'ready', players: { full_name: name, groups: { name } },
  equipment_order_lines: [{ kit: 'A', quantity: 1 }], equipment_issues: [],
}));

function useTestOrder(club: string) {
  // Fixtures model two isolated authenticated contexts on one fake client.
  const resolve = useCallback(async () => ({ id: club, error: null }), [club]);
  return useGroupOrderSource('user', club, undefined, resolve);
}

function Panel({ club, editor = false }: { club: string; editor?: boolean }) {
  const source = useTestOrder(club);
  return <GroupOrderContext.Provider value={source}>
    {editor && <ClubSettings />}
    <LocationEquipment />
  </GroupOrderContext.Provider>;
}

function options(select: HTMLElement) {
  return within(select).getAllByRole('option').slice(1).map(o => o.textContent);
}

describe('Порядок групп #1014', () => {
  it('две оболочки одновременно используют разные настройки, список меняется после загрузки', async () => {
    fake.db.equipment_orders = orders;
    fake.db.club_settings = [row('a', 'Batumi'), row('b', 'U13-A')];
    const held = fake.hold('club_settings');
    render(<><Panel club="a" /><Panel club="b" /></>);
    const [a, b] = await screen.findAllByRole('combobox', { name: 'Группа' });
    await waitFor(() => expect(options(b)).toEqual(['U13-A', 'U7-A', 'Batumi']));
    expect(options(a)).toEqual(groups);
    await act(async () => held.release());
    await waitFor(() => expect(options(a)).toEqual(['Batumi', 'U7-A', 'U13-A']));
    expect(options(b)[0]).toBe('U13-A');
  });

  it('ответ начального чтения не затирает подтвержденную настройку, сброс возвращает стандарт', async () => {
    fake.db.club_settings = [row('a', 'Batumi')];
    const held = fake.hold('club_settings');
    const { result } = renderHook(() => useTestOrder('a'));
    await waitFor(() => expect(fake.holds.club_settings).toHaveLength(0));
    act(() => result.current.apply('a', 'U13-A'));
    await act(async () => held.release());
    await waitFor(() => expect([...groups].sort(result.current.order.compareGroups)[0]).toBe('U13-A'));
    act(() => result.current.apply('a', ''));
    await waitFor(() => expect([...groups].sort(result.current.order.compareGroups)).toEqual(groups));
  });

  it('старый refresh редактора не затирает подтвержденную запись', async () => {
    fake.db.club_settings = [row('a', 'Batumi')];
    const { result } = renderHook(() => useTestOrder('a'));
    await waitFor(() => expect([...groups].sort(result.current.order.compareGroups)[0]).toBe('Batumi'));
    const held = fake.hold('club_settings');
    act(() => result.current.refresh());
    await waitFor(() => expect(fake.holds.club_settings).toHaveLength(0));
    act(() => result.current.apply('a', 'U13-A'));
    await act(async () => held.release());
    await waitFor(() => expect([...groups].sort(result.current.order.compareGroups)[0]).toBe('U13-A'));
  });

  it('не принимает чужой clubId, даже когда клуб уже определен', async () => {
    fake.db.club_settings = [row('a', 'Batumi')];
    const { result } = renderHook(() => useTestOrder('a'));
    await waitFor(() => expect([...groups].sort(result.current.order.compareGroups)[0]).toBe('Batumi'));
    act(() => result.current.apply('b', 'U13-A'));
    expect([...groups].sort(result.current.order.compareGroups)[0]).toBe('Batumi');
  });

  it('тот же аккаунт сменил клуб во время чтения: серверная перепроверка сбрасывает старый порядок', async () => {
    let canonical = 'a';
    fake.rpc.club_event_current_club = () => canonical;
    fake.db.club_settings = [row('a', 'Batumi'), row('b', 'U13-A')];
    const { result } = renderHook(() => useGroupOrderSource('user', 'a'));
    await waitFor(() => expect([...groups].sort(result.current.order.compareGroups)[0]).toBe('Batumi'));
    const held = fake.hold('club_settings');
    act(() => result.current.refresh());
    await waitFor(() => expect(fake.holds.club_settings).toHaveLength(0));
    canonical = 'b';
    await act(async () => held.release());
    await waitFor(() => expect([...groups].sort(result.current.order.compareGroups)).toEqual(groups));
    // Even a delayed successful write callback from the previous club is ignored.
    await act(async () => { result.current.apply('a', 'Batumi'); });
    expect(fake.rpcCalls('club_event_current_club').length).toBeGreaterThanOrEqual(5);
    expect([...groups].sort(result.current.order.compareGroups)).toEqual(groups);
  });

  it('клуб не определен сервером: порядок не читается', async () => {
    fake.rpc.club_event_current_club = () => null;
    fake.db.club_settings = [row('a', 'Batumi')];
    const reads = vi.spyOn(supabase, 'from');
    try {
      const { result } = renderHook(() => useGroupOrderSource('user', null));
      await waitFor(() => expect(fake.rpcCalls('club_event_current_club')).toHaveLength(1));
      expect([...groups].sort(result.current.order.compareGroups)).toEqual(groups);
      expect(reads).not.toHaveBeenCalledWith('club_settings');
    } finally { reads.mockRestore(); }
  });

  it('при смене клуба не показывает прежний порядок даже при ошибке нового запроса', async () => {
    fake.db.club_settings = [row('a', 'Batumi')];
    const { result, rerender } = renderHook(club => useTestOrder(club), { initialProps: 'a' });
    const first = () => [...groups].sort(result.current.order.compareGroups)[0];
    await waitFor(() => expect(first()).toBe('Batumi'));
    fake.errors.club_settings = 'offline';
    rerender('b');
    expect(first()).toBe('U7-A');
    act(() => result.current.apply('a', 'Batumi'));
    expect(first()).toBe('U7-A');
  });

  it('завершение записи из старого профиля не сбрасывает порядок нового', async () => {
    fake.db.club_settings = [row('a', 'Batumi'), row('b', 'U13-A')];
    const { result, rerender } = renderHook(club => useTestOrder(club), { initialProps: 'a' });
    const first = () => [...groups].sort(result.current.order.compareGroups)[0];
    await waitFor(() => expect(first()).toBe('Batumi'));
    const previous = result.current.apply;
    rerender('b');
    await waitFor(() => expect(first()).toBe('U13-A'));
    act(() => previous('a', 'Batumi'));
    expect(first()).toBe('U13-A');
  });

  it('ввод не переставляет группы до сохранения, сброс обновляет уже открытый список', async () => {
    fake.db.clubs = [{ id: 'a' }];
    fake.db.club_settings = [row('a', 'U7-A')];
    fake.rpc.club_setting_write = ({ expected_club, setting_key, setting_scope, setting_value }) => {
      expect(expected_club).toBe('a');
      expect(setting_key).toBe('groups.order');
      expect(setting_scope).toBe('');
      fake.db.club_settings = setting_value === null ? [] : [row(expected_club, setting_value)];
      return null;
    };
    fake.db.equipment_orders = orders;
    render(<Panel club="a" editor />);
    const select = await screen.findByRole('combobox', { name: 'Группа' });
    const label = await screen.findByText(/^Порядок групп в листе/);
    const card = within(label.closest('.ks-card') as HTMLElement);
    fireEvent.change(card.getByRole('textbox'), { target: { value: 'Batumi' } });
    expect(options(select)).toEqual(groups);
    fireEvent.click(card.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(options(select)[0]).toBe('Batumi'));
    fireEvent.click(await card.findByRole('button', { name: 'По умолчанию' }));
    await waitFor(() => expect(options(select)).toEqual(groups));
  });

  it('порядок в CSV совпадает с группировкой, неизвестные группы сохраняются', () => {
    const custom = createGroupOrder(' batumi, U13-A, BATUMI ');
    const players = groups.map(name => ({ id: name, groups: { name }, full_name: 'Test', status: 'active' }));
    const csv = notOrderedCsv(players, custom.compareGroups);
    const names = custom.groupByGroupName(groups, name => name).map(([name]) => name);
    expect(names).toEqual(['Batumi', 'U13-A', 'U7-A']);
    expect(csv.indexOf(names[0])).toBeGreaterThanOrEqual(0);
    expect(csv.indexOf(names[0])).toBeLessThan(csv.indexOf(names[1]));
    expect(csv.indexOf(names[1])).toBeLessThan(csv.indexOf(names[2]));
  });
});
