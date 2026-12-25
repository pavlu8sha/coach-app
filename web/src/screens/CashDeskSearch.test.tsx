import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { setLangForTests, tr } from '../i18n';
import { fake } from '../test/fakeSupabase';
import { CashTestScope } from '../test/cashScope';
import CashDesk from './CashDesk';

function open() {
  render(<CashTestScope><CashDesk /></CashTestScope>);
}
const input = () => screen.getByLabelText(tr('Игрок (введите ФИ и выберите из списка)'));
const type = (value: string) => fireEvent.change(input(), { target: { value } });
const row = (id: string, full_name: string) => ({
  id, full_name, group_id: 'g1', external_id: null, birth_date: null, status: 'active', group_name: 'U9',
});
const found = (name: string) => screen.queryByRole('button', { name: new RegExp(name) });
const empty = () => screen.queryByText(tr('Никого не найдено'));
const loading = () => screen.queryByText(tr('Поиск…'));
const error = () => screen.queryByText(tr('Не удалось выполнить поиск'));
const calls = () => fake.rpcCalls('cash_find_players');

afterEach(() => setLangForTests(null));

describe('Прием оплат: состояния поиска игрока (#1268)', () => {
  it.each(['ru','en','ka'] as const)('idle, debounce/loading и пустой результат различаются (%s)', async lang => {
    setLangForTests(lang);
    let finish!: (v: unknown) => void;
    fake.rpc.cash_find_players = () => new Promise(resolve => { finish = resolve; });
    open();
    type(' А ');
    expect(calls()).toHaveLength(0);
    expect(loading()).toBeNull();
    expect(empty()).toBeNull();
    type(' АБ ');
    expect(loading()).toBeVisible();
    expect(empty()).toBeNull();
    await waitFor(() => expect(finish).toBeTypeOf('function'));
    expect(calls()).toEqual([{ q: 'АБ' }]);
    expect(loading()).toBeVisible();
    await act(async () => finish([]));
    expect(await screen.findByText(tr('Никого не найдено'))).toBeVisible();
    expect(loading()).toBeNull();
    expect(error()).toBeNull();
  });

  it.each(['response','rejection'] as const)('сбой (%s) — ошибка с повтором того же поиска, а не пустой результат', async mode => {
    fake.rpc.cash_find_players = () => mode === 'response'
      ? { error: { message: 'offline' } } : Promise.reject(new Error('offline'));
    open();
    type('Sample');
    expect(await screen.findByText('Не удалось выполнить поиск')).toBeVisible();
    expect(empty()).toBeNull();
    fake.rpc.cash_find_players = () => [row('p1','Sample Player')];
    fireEvent.click(screen.getByRole('button', { name: 'Повторить поиск' }));
    expect(loading()).toBeVisible();
    expect(error()).toBeNull();
    expect(await screen.findByRole('button', { name: /Sample Player/ })).toBeVisible();
    expect(calls()).toEqual([{ q:'Sample' },{ q:'Sample' }]);
  });

  it('новый ввод сразу скрывает прежнюю строку и подсказку, поздний ответ не заменяет свежий', async () => {
    let finish!: (v: unknown) => void;
    fake.rpc.cash_find_players = ({ q }) => q === 'First' ? [row('p1','First Player')]
      : q === 'Second' ? new Promise(resolve => { finish = resolve; }) : [row('p3','Third Player')];
    open();
    type('First');
    expect(await screen.findByRole('button', { name:/First Player/ })).toBeVisible();
    expect(document.querySelector('datalist option[value="First Player"]')).not.toBeNull();
    type('Second');
    expect(loading()).toBeVisible();
    expect(found('First Player')).toBeNull();
    expect(document.querySelector('datalist option[value="First Player"]')).toBeNull();
    await waitFor(() => expect(finish).toBeTypeOf('function'));
    type('Third');
    expect(await screen.findByRole('button', { name:/Third Player/ })).toBeVisible();
    await act(async () => finish([row('p2','Second Player')]));
    expect(found('Third Player')).toBeVisible();
    expect(found('Second Player')).toBeNull();
  });

  it('очистка во время запроса возвращает idle и игнорирует поздний ответ', async () => {
    let finish!: (v: unknown) => void;
    fake.rpc.cash_find_players = () => new Promise(resolve => { finish = resolve; });
    open();
    type('Sample');
    await waitFor(() => expect(finish).toBeTypeOf('function'));
    type('');
    expect(loading()).toBeNull();
    expect(empty()).toBeNull();
    await act(async () => finish([row('p1','Sample Player')]));
    expect(found('Sample Player')).toBeNull();
    expect(error()).toBeNull();
    expect(calls()).toEqual([{ q:'Sample' }]);
  });
});
