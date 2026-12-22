import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { CURRENCIES, currency, currencySign, maxAmount, setCurrency } from './currency';
import { clubCurrencyAuthEvent, loadClubCurrency, resetClubCurrency } from './clubCurrency';
import { settingDef, settingError } from './clubSettings';
import { gel } from './clubEvents';
import { feeText } from './matchRsvp';
import { setLangForTests, tr } from '../i18n';
import ClubCurrency from '../screens/ClubCurrency';

const src = import.meta.glob('../**/*.{ts,tsx}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const migration = import.meta.glob('../../../db/migrations/0422_club_currency.sql', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

it('Э1: знак клуба в суммах, подписях и настройках; подстановки не меняются', () => {
  expect(gel(30)).toBe('30 ₾');
  setCurrency('AMD');
  expect(gel(30)).toBe('30 ֏');
  expect(feeText(5)).toBe('5\u00a0֏');
  expect(tr('Сумма, ₾')).toBe('Сумма, ֏');
  expect(settingDef('matches.guestFee')!.title).toContain('֏');
  setLangForTests('en');
  expect(tr('Сумма, ₾')).toContain('֏');
  setLangForTests(null);
  setCurrency('USD');
  expect(tr('Сумма, ₾')).toBe('Сумма, $');
});

it('Э1: вне tr() и списка валют знака ₾ в коде нет', () => {
  const bad: string[] = [];
  for (const [file, text] of Object.entries(src)) {
    if (/\.test\.|\/test\/|\/i18n\/|\/lib\/currency\.ts$|camp\/publicCamp\.ts$/.test(file) || file === './currency.ts') continue;
    const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/[^\n]*/g, '$1').replace(/\btr\(\s*'(?:[^'\\]|\\.)*'/g, '');
    if (code.includes('₾')) bad.push(file);
  }
  expect(Object.keys(src).length).toBeGreaterThan(100);
  expect(bad).toEqual([]);
});

it('В1: список и знаки совпадают с миграцией 0422', () => {
  const sql = Object.values(migration)[0];
  const body = sql.slice(sql.indexOf('club_currency_sign'), sql.indexOf('club_money_started'));
  const server = Object.fromEntries([...body.matchAll(/when '([A-Z]{3})' then '([^']+)'/g)].map(m => [m[1], m[2]]));
  expect({ GEL: '₾', ...server }).toEqual(Object.fromEntries(Object.entries(CURRENCIES).map(([k, v]) => [k, v.sign])));
  for (const list of sql.matchAll(/in \(('GEL'[^)]*)\)/g)) {
    expect(list[1].match(/[A-Z]{3}/g)!.sort()).toEqual(Object.keys(CURRENCIES).sort());
  }
});

it('В7: граница суммы зависит от валюты', () => {
  expect(maxAmount()).toBe(100000);
  expect(settingError(settingDef('visit.fee')!, '150000')).not.toBeNull();
  setCurrency('UZS');
  expect(settingError(settingDef('visit.fee')!, '150000')).toBeNull();
});

it('Э2: 0422 не применена: ₾; сбой: последняя известная валюта этого человека, иначе ошибка', async () => {
  fake.rpc.club_currency = () => ({ error: { code: 'PGRST202', message: 'no' } });
  expect(await loadClubCurrency('a')).toBeNull();
  expect(currencySign()).toBe('₾');
  fake.rpc.club_currency = () => ({ error: { message: 'сеть' } });
  expect(await loadClubCurrency('a')).not.toBeNull();
  fake.rpc.club_currency = () => ({ currency: 'KZT' });
  expect(await loadClubCurrency('a')).toBeNull();
  resetClubCurrency();
  fake.rpc.club_currency = () => ({ error: { message: 'сеть' } });
  expect(await loadClubCurrency('a')).toBeNull();
  expect(currency()).toBe('KZT');
  resetClubCurrency();
  expect(await loadClubCurrency('b')).not.toBeNull();
  expect(currency()).toBe('GEL');
});

it('Э3: выход и другой аккаунт сбрасывают валюту, поздний ответ не применяется', async () => {
  fake.rpc.club_currency = () => ({ currency: 'AMD' });
  await loadClubCurrency('a');
  clubCurrencyAuthEvent('TOKEN_REFRESHED', { user: { id: 'a' } });
  expect(currency()).toBe('AMD');
  clubCurrencyAuthEvent('SIGNED_IN', { user: { id: 'b' } });
  expect(currency()).toBe('GEL');
  expect(localStorage.getItem('ks-club-currency')).toBeNull();
  const late = loadClubCurrency('a');
  clubCurrencyAuthEvent('SIGNED_OUT', null);
  await late;
  expect(currency()).toBe('GEL');
});

it('Э4: выбор с подтверждением сохраняет валюту', async () => {
  fake.rpc.club_currency = () => ({ currency: 'GEL', can_change: true });
  fake.rpc.club_currency_set = () => null;
  const saved = vi.fn();
  render(<ClubCurrency clubId="c1" onSaved={saved} />);
  const select = await screen.findByLabelText('Все суммы в приложении');
  await waitFor(() => expect(select).toBeEnabled());
  expect(screen.getAllByRole('option')).toHaveLength(18);
  fireEvent.change(select, { target: { value: 'RUB' } });
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
  expect(fake.rpcCalls('club_currency_set')).toHaveLength(0);
  fireEvent.click(screen.getByRole('button', { name: 'Да, изменить' }));
  expect(await screen.findByRole('status')).toHaveTextContent('Сохранено');
  expect(fake.rpcCalls('club_currency_set')).toEqual([{ p_club: 'c1', p_currency: 'RUB' }]);
  expect(currency()).toBe('RUB');
  expect(saved).toHaveBeenCalledTimes(1);
});

it('Э4: при начислениях поле закрыто; отказ сервера понятен и валюту не меняет', async () => {
  fake.rpc.club_currency = () => ({ currency: 'GEL', can_change: false });
  const first = render(<ClubCurrency clubId="c1" onSaved={() => {}} />);
  expect(await screen.findByText(/уже есть начисления/)).toBeInTheDocument();
  expect(screen.getByLabelText('Все суммы в приложении')).toBeDisabled();
  expect(screen.queryByRole('button', { name: 'Сохранить' })).toBeNull();
  first.unmount();
  fake.rpc.club_currency = () => ({ currency: 'GEL', can_change: true });
  fake.rpc.club_currency_set = () => ({ error: { code: '55000', message: 'currency locked' } });
  render(<ClubCurrency clubId="c1" onSaved={() => {}} />);
  await waitFor(() => expect(screen.getByLabelText('Все суммы в приложении')).toBeEnabled());
  fireEvent.change(screen.getByLabelText('Все суммы в приложении'), { target: { value: 'EUR' } });
  fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
  fireEvent.click(screen.getByRole('button', { name: 'Да, изменить' }));
  expect(await screen.findByRole('alert')).toHaveTextContent('уже есть начисления');
  expect(currency()).toBe('GEL');
  await act(async () => {});
});
