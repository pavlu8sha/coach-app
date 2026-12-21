import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import EventFees from './EventFees';

// Условия приемки: docs/acceptance/match-fee-save-700.md (#700 PR-2, «все или ничего» для взноса матча)
type Row = { player_id: string; full_name: string; group_name: string | null; due: number; paid: number };
const before: Row[] = [
  { player_id: 'p1', full_name: 'Иванов Петр', group_name: 'U9', due: 30, paid: 0 },
  { player_id: 'p2', full_name: 'Петров Илья', group_name: 'U9', due: 12, paid: 12 },
];
const saved: Row[] = [
  { player_id: 'p1', full_name: 'Иванов Петр', group_name: 'U9', due: 40, paid: 0 },
  { player_id: 'p2', full_name: 'Петров Илья', group_name: 'U9', due: 12, paid: 12 },
  { player_id: 'p9', full_name: 'Новый Игрок', group_name: 'U9', due: 40, paid: 0 },
];
let server: Row[];
beforeEach(() => {
  server = before;
  fake.rpc.match_fees_list = () => server;
  fake.rpc.match_payments_list = () => [];
  fake.rpc.fee_discounts = () => [];
  fake.rpc.match_fee_add = () => 1;
  fake.rpc.match_set_fee = () => null;
});

const open = async () => {
  render(<EventFees eventId="m1" mode="match" reloadKey={0} onChanged={() => {}} addable={[{ id: 'p1', name: 'Иванов Петр' }, { id: 'p9', name: 'Новый Игрок' }]} />);
  await screen.findByText('Иванов Петр');
  fireEvent.change(screen.getByLabelText('Взнос с игрока, ₾'), { target: { value: '40' } });
};
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
const noOldCalls = () => {
  expect(fake.rpcCalls('match_fee_add')).toHaveLength(0);
  expect(fake.rpcCalls('match_set_fee')).toHaveLength(0);
};

describe('взнос матча сохраняется одной операцией (#700)', () => {
  it('В1/В2: один вызов match_fee_save со снимком экрана, затем перечитывание', async () => {
    fake.rpc.match_fee_save = () => { server = saved; return 1; };
    await open();
    save();
    await screen.findByText('Взнос сохранен.');
    expect(fake.rpcCalls('match_fee_save')).toEqual([{ m: 'm1', ids: ['p9'], amt: 40, p_expected: { p1: 30, p2: 12 } }]);
    noOldCalls();
    await screen.findByText('Новый Игрок');
  });

  it('В6: ошибка сервера не показывает успех, экран перечитывает взносы', async () => {
    fake.rpc.match_fee_save = () => ({ error: { message: 'forbidden', code: '42501' } });
    await open();
    const reads = fake.rpcCalls('match_fees_list').length;
    save();
    await waitFor(() => expect(fake.rpcCalls('match_fees_list').length).toBeGreaterThan(reads));
    await waitFor(() => expect(document.querySelector('.error')).not.toBeNull());
    expect(screen.queryByText('Взнос сохранен.')).toBeNull();
    expect(fake.rpcCalls('match_fee_save')).toHaveLength(1);
    noOldCalls();
  });

  it('В4/В6: конфликт с чужим изменением показывает актуальные данные и просит сохранить снова', async () => {
    fake.rpc.match_fee_save = () => {
      server = [{ ...before[0], due: 25 }, before[1]];
      return { error: { message: 'match fees changed', code: '40001' } };
    };
    await open();
    save();
    await screen.findByText('Взносы изменились. Загружены актуальные данные. Проверьте и сохраните снова.');
    await screen.findByText(/К оплате 25/);
    expect(screen.queryByText('Взнос сохранен.')).toBeNull();
    expect(fake.rpcCalls('match_fee_save')).toHaveLength(1);
  });

  it('В6: обрыв связи без повтора; если на сервере уже новая сумма, это сообщается', async () => {
    fake.rpc.match_fee_save = () => { server = saved; throw new Error('network'); };
    await open();
    save();
    await screen.findByText('Взнос совпадает с сохраненным на сервере.');
    expect(fake.rpcCalls('match_fee_save')).toHaveLength(1);
    noOldCalls();
  });

  it('В6: обрыв связи, на сервере старые суммы: успех не показан, повтора нет', async () => {
    fake.rpc.match_fee_save = () => { throw new Error('network'); };
    await open();
    save();
    await screen.findByText('Сохранение не подтверждено. Взносы загружены с сервера, можно сохранить снова.');
    expect(screen.queryByText('Взнос сохранен.')).toBeNull();
    expect(fake.rpcCalls('match_fee_save')).toHaveLength(1);
  });

  it('В6: если и проверка не удалась, экран не делает вид, что сохранено', async () => {
    fake.rpc.match_fee_save = () => {
      fake.rpc.match_fees_list = () => { throw new Error('network'); };
      throw new Error('network');
    };
    await open();
    save();
    await screen.findByText('Не удалось проверить сохранение. Обновите экран, прежде чем сохранять снова.');
    expect(fake.rpcCalls('match_fee_save')).toHaveLength(1);
  });

  it('В6 (#1294): после неизвестного исхода и сбоя сверки «Сохранить» заблокирована до успешной загрузки', async () => {
    fake.rpc.match_fee_save = () => {
      fake.rpc.match_fees_list = () => { throw new Error('network'); };
      throw new Error('network');
    };
    await open();
    save();
    await screen.findByText('Не удалось проверить сохранение. Обновите экран, прежде чем сохранять снова.');
    const btn = screen.getByRole('button', { name: 'Сохранить' }) as HTMLButtonElement;
    await waitFor(() => expect(btn.disabled).toBe(true));
    fireEvent.click(btn);
    expect(fake.rpcCalls('match_fee_save')).toHaveLength(1);
    // повтор только чтения: запись при этом не отправляется
    fake.rpc.match_fees_list = () => server;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить загрузку' }));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Сохранить' }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.queryByText('Не удалось проверить сохранение. Обновите экран, прежде чем сохранять снова.')).toBeNull();
    expect(fake.rpcCalls('match_fee_save')).toHaveLength(1);
  });

  it('В6 (#1294): если загрузка снова не удалась, «Сохранить» остается заблокированной', async () => {
    fake.rpc.match_fee_save = () => {
      fake.rpc.match_fees_list = () => { throw new Error('network'); };
      throw new Error('network');
    };
    await open();
    save();
    await screen.findByText('Не удалось проверить сохранение. Обновите экран, прежде чем сохранять снова.');
    const reads = fake.rpcCalls('match_fees_list').length;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить загрузку' }));
    await waitFor(() => expect(fake.rpcCalls('match_fees_list').length).toBeGreaterThan(reads));
    expect((screen.getByRole('button', { name: 'Сохранить' }) as HTMLButtonElement).disabled).toBe(true);
    expect(fake.rpcCalls('match_fee_save')).toHaveLength(1);
  });

  it('В7: повторное нажатие во время запроса ничего не отправляет', async () => {
    let answer!: (v: unknown) => void;
    fake.rpc.match_fee_save = () => new Promise(ok => { answer = ok; });
    await open();
    save();
    save();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('match_fee_save')).toHaveLength(1));
    server = saved;
    answer(1);
    await screen.findByText('Взнос сохранен.');
    expect(fake.rpcCalls('match_fee_save')).toHaveLength(1);
  });
});
