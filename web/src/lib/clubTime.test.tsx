import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { ZONES, clubClock, clubDay, clubZone, deviceZone, fromClubLocal, setClubZone } from './clubTime';
import { clubCurrencyAuthEvent, loadClubCurrency, resetClubCurrency } from './clubCurrency';
import { tbilisiToday } from './campAttention';
import { tbilisiNow } from './extraSessionPhase';
import { fmtWhen, fromTbilisiLocal, toTbilisiLocal } from './matchRsvp';
import ClubTimeZone from '../screens/ClubTimeZone';

const src = import.meta.glob('../**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const migration = import.meta.glob('../../../db/migrations/0424_club_time_zone.sql', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const answer = (zone: string, more = {}) => () => ({ currency: 'GEL', time_zone: zone, ...more });
afterEach(() => { vi.useRealTimers(); });

it('Э1: постоянного пояса вне lib/clubTime.ts в коде нет', () => {
  const bad = Object.entries(src).filter(([file, text]) => !/\.test\.|\/test\/|clubTime\.ts$/.test(file)
    && /Asia\/Tbilisi|\+04:00/.test(text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/[^\n]*/g, '$1'))).map(([file]) => file);
  expect(Object.keys(src).length).toBeGreaterThan(100);
  expect(bad).toEqual([]);
});

it('П1: список городов совпадает с миграцией 0424, устройство знает каждый пояс', () => {
  const sql = Object.values(migration)[0];
  const list = sql.slice(sql.indexOf('check (time_zone in ('), sql.indexOf('));'));
  expect([...list.matchAll(/'([A-Za-z]+\/[A-Za-z_]+)'/g)].map(m => m[1]).sort()).toEqual(Object.keys(ZONES).sort());
  for (const z of Object.keys(ZONES)) expect(deviceZone(z), z).not.toBeNull();
  expect(deviceZone('Mars/Base')).toBeNull();
});

it('Э1: «сегодня» и время матча по часам клуба', () => {
  vi.useFakeTimers({ now: new Date('2026-07-01T21:30:00Z'), toFake: ['Date'] });
  expect([tbilisiToday(), tbilisiNow(), clubClock()]).toEqual(['2026-07-02', { day: '2026-07-02', time: '01:30:00' }, '01:30']);
  setClubZone('America/New_York');
  expect([tbilisiToday(), tbilisiNow(), clubDay()]).toEqual(['2026-07-01', { day: '2026-07-01', time: '17:30:00' }, '2026-07-01']);
  expect(fmtWhen('2026-07-01T22:00:00Z')).toBe('01.07.2026 18:00');
});

it('Э2: поле даты и времени хранит момент по поясу клуба, летом и зимой', () => {
  expect(fromTbilisiLocal('2026-07-01T18:00')).toBe('2026-07-01T18:00:00+04:00');
  setClubZone('Europe/Berlin');
  expect(fromTbilisiLocal('2026-07-01T18:00')).toBe('2026-07-01T18:00:00+02:00');
  expect(fromTbilisiLocal('2026-12-01T18:00')).toBe('2026-12-01T18:00:00+01:00');
  setClubZone('America/New_York');
  expect(fromTbilisiLocal('2026-07-01T18:00')).toBe('2026-07-01T18:00:00-04:00');
  for (const zone of Object.keys(ZONES)) {
    setClubZone(zone);
    for (const t of ['2026-01-15T00:00', '2026-03-29T12:00', '2026-07-01T23:59', '2026-10-25T18:00']) expect(toTbilisiLocal(fromTbilisiLocal(t)), zone).toBe(t);
  }
});

it('Э2: перевод часов: несуществующий час сдвигается вперед, повторяющийся берется первый, пустое не падает', () => {
  setClubZone('Europe/Berlin');
  expect(new Date(fromClubLocal('2026-03-29T02:30')).toISOString()).toBe('2026-03-29T01:30:00.000Z');
  expect(toTbilisiLocal(fromClubLocal('2026-03-29T02:30'))).toBe('2026-03-29T03:30');
  expect(new Date(fromClubLocal('2026-10-25T02:30')).toISOString()).toBe('2026-10-25T00:30:00.000Z');
  expect(Number.isNaN(Date.parse(fromClubLocal('nullT23:59:59')))).toBe(true);
});

it('Э3: 0424 не применена: Тбилиси; сбой сети: последний известный пояс этого человека; выход сбрасывает', async () => {
  fake.rpc.club_currency = () => ({ currency: 'GEL' });
  await loadClubCurrency('a');
  expect(clubZone()).toBe('Asia/Tbilisi');
  fake.rpc.club_currency = answer('Europe/Moscow');
  await loadClubCurrency('a');
  expect(clubZone()).toBe('Europe/Moscow');
  resetClubCurrency();
  expect(clubZone()).toBe('Asia/Tbilisi');
  fake.rpc.club_currency = () => ({ error: { message: 'сеть' } });
  expect(await loadClubCurrency('a')).toBeNull();
  expect(clubZone()).toBe('Europe/Moscow');
  clubCurrencyAuthEvent('SIGNED_IN', { user: { id: 'b' } });
  expect(clubZone()).toBe('Asia/Tbilisi');
  expect(await loadClubCurrency('b')).not.toBeNull();
  fake.rpc.club_currency = answer('Mars/Base');
  expect(await loadClubCurrency('b')).not.toBeNull();
});

it('Э4: выбор города с подтверждением', async () => {
  fake.rpc.club_currency = answer('Asia/Tbilisi', { can_change_zone: true });
  fake.rpc.club_time_zone_set = () => null;
  const saved = vi.fn();
  render(<ClubTimeZone clubId="c1" onSaved={saved} />);
  const select = await screen.findByLabelText('Время клуба по городу');
  await waitFor(() => expect(select).toBeEnabled());
  fireEvent.change(select, { target: { value: 'Europe/Moscow' } });
  expect(screen.getByText(new RegExp(`Сейчас там \\d\\d:\\d\\d\\.`))).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
  expect(fake.rpcCalls('club_time_zone_set')).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Да, изменить' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Сохранено');
  expect(fake.rpcCalls('club_time_zone_set')).toEqual([{ p_club: 'c1', p_zone: 'Europe/Moscow' }]);
  expect(clubZone()).toBe('Europe/Moscow');
  expect(saved).toHaveBeenCalledTimes(1);
});

it('Э4: после занятий поле закрыто; отказ сервера понятен; до 0424 раздела нет', async () => {
  fake.rpc.club_currency = answer('Asia/Tbilisi', { can_change_zone: false });
  const a = render(<ClubTimeZone clubId="c1" onSaved={() => {}} />);
  expect(await screen.findByText(/уже есть занятия/)).toBeInTheDocument();
  expect(screen.getByLabelText('Время клуба по городу')).toBeDisabled();
  a.unmount();
  fake.rpc.club_currency = answer('Asia/Tbilisi', { can_change_zone: true });
  fake.rpc.club_time_zone_set = () => ({ error: { code: '55000', message: 'time zone locked' } });
  const b = render(<ClubTimeZone clubId="c1" onSaved={() => {}} />);
  await waitFor(() => expect(screen.getByLabelText('Время клуба по городу')).toBeEnabled());
  fireEvent.change(screen.getByLabelText('Время клуба по городу'), { target: { value: 'Asia/Baku' } });
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
  fireEvent.click(screen.getByRole('button', { name: 'Да, изменить' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('уже есть занятия');
  expect(clubZone()).toBe('Asia/Tbilisi');
  b.unmount();
  fake.rpc.club_currency = () => ({ currency: 'GEL', can_change: true });
  const c = render(<ClubTimeZone clubId="c1" onSaved={() => {}} />);
  await waitFor(() => expect(c.container).toBeEmptyDOMElement());
  await act(async () => {});
});
