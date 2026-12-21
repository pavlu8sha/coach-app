import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { createPlayerCardMemoScope } from '../lib/playerCardMemo';
import PlayerPayMode from './PlayerPayMode';

// Условия приемки: docs/PAY_PER_VISIT_ACCEPTANCE.md, п. 1 и 13 (тип игрока в карточке)
beforeEach(() => {
  fake.db.players = [{ id: 'p1', pay_mode: 'subscription', pay_mode_from: null }];
  fake.rpc.player_set_pay_mode = () => null;
  fake.rpc.player_visit_month = () => ({ visits: 6, accrued: 120, paid: 100, subscription_price: 165 });
});

describe('«Тип оплаты» в карточке игрока', () => {
  it('по умолчанию «Абонемент»; смена на «Платит за визит» идет через player_set_pay_mode с датой', async () => {
    render(<PlayerPayMode playerId="p1" />);
    expect(await screen.findByText('Абонемент')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Сменить на «Платит за визит»' }));
    expect(screen.getByText(/Старые оплаты в абонемент остаются как есть/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Платит за визит с'), { target: { value: '2026-11-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Платит за визит' }));
    await waitFor(() => expect(fake.rpcCalls('player_set_pay_mode')).toEqual([{ p: 'p1', mode: 'per_visit', from_d: '2026-11-01' }]));
  });

  it('у игрока «за визит» показан факт за месяц без слов о выгоде; можно вернуть абонемент', async () => {
    fake.db.players = [{ id: 'p1', pay_mode: 'per_visit', pay_mode_from: '2026-11-01' }];
    render(<PlayerPayMode playerId="p1" />);
    expect(await screen.findByText(/визитов 6, начислено 120 ₾, оплачено 100 ₾\. Абонемент в этом месяце: 165 ₾\./)).toBeInTheDocument();
    expect(screen.queryByText(/выгод|переплат|экономи/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Изменить тип оплаты' }));
    fireEvent.change(screen.getByLabelText('Вернуть абонемент с'), { target: { value: '2026-12-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Вернуть абонемент' }));
    await waitFor(() => expect(fake.rpcCalls('player_set_pay_mode')).toEqual([{ p: 'p1', mode: 'subscription', from_d: '2026-12-01' }]));
  });

  // Условия приемки: docs/PAY_MODE_RETURN_AND_NEXT_MONTH_ACCEPTANCE.md, часть A, п. 2, 6, 7 (возврат с датой)
  it('после возврата с датой показаны период «за визит» и дата возврата; назначенный возврат еще считается «за визит»', async () => {
    fake.db.players = [{ id: 'p1', pay_mode: 'subscription', pay_mode_from: '2026-09-01', pay_mode_until: '2026-10-01' }];
    const { unmount } = render(<PlayerPayMode playerId="p1" />);
    expect(await screen.findByText(/с 01\.10\.2026 \(до этого за визит с 01\.09\.2026\)/)).toBeInTheDocument();
    unmount();
    fake.db.players = [{ id: 'p1', pay_mode: 'subscription', pay_mode_from: '2026-11-01', pay_mode_until: '2999-01-01' }];
    render(<PlayerPayMode playerId="p1" />);
    expect(await screen.findByText('Платит за визит')).toBeInTheDocument();
    expect(screen.getByText(/абонемент с 01\.01\.2999/)).toBeInTheDocument();
  });

  it('возврат предупреждает: неоплаченные визиты остаются долгом, месяц возврата целиком абонементный', async () => {
    fake.db.players = [{ id: 'p1', pay_mode: 'per_visit', pay_mode_from: '2026-11-01' }];
    render(<PlayerPayMode playerId="p1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Изменить тип оплаты' }));
    expect(screen.getByText(/Месяц этой даты целиком абонементный.*Неоплаченные визиты остаются долгом/)).toBeInTheDocument();
  });

  // Замечание ревью PR #871 (P2): открытие формы не должно терять уже назначенную дату возврата
  it('у игрока с назначенным возвратом форма показывает эту дату, повторное сохранение ее не меняет', async () => {
    fake.db.players = [{ id: 'p1', pay_mode: 'subscription', pay_mode_from: '2026-11-01', pay_mode_until: '2999-12-15' }];
    const calls: unknown[] = [];
    fake.rpc.player_set_pay_mode = (a: unknown) => { calls.push(a); return null; };
    render(<PlayerPayMode playerId="p1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Изменить тип оплаты' }));
    expect((screen.getByLabelText('Вернуть абонемент с') as HTMLInputElement).value).toBe('2999-12-15');
    fireEvent.click(screen.getByRole('button', { name: 'Вернуть абонемент' }));
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(calls[0]).toMatchObject({ p: 'p1', mode: 'subscription', from_d: '2999-12-15' });
  });

  it('у игрока «за визит» без назначенного возврата дата по умолчанию — первое число следующего месяца', async () => {
    fake.db.players = [{ id: 'p1', pay_mode: 'per_visit', pay_mode_from: '2026-11-01' }];
    render(<PlayerPayMode playerId="p1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Изменить тип оплаты' }));
    expect((screen.getByLabelText('Вернуть абонемент с') as HTMLInputElement).value).toMatch(/^\d{4}-\d{2}-01$/);
  });

  it('ошибка чтения типа оплаты показывает сообщение и «Повторить», а не пустое место', async () => {
    fake.errorsNext.players = 'Failed to fetch';
    render(<PlayerPayMode playerId="p1" />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить тип оплаты');
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Абонемент')).toBeInTheDocument();
  });

  // Условия приемки: docs/PAY_PER_VISIT_VISITS_ACCEPTANCE.md, п. 8 (доп. посещения входят в число визитов)
  it('доп. посещения входят в число визитов и названы в скобках; без них строка прежняя', async () => {
    fake.db.players = [{ id: 'p1', pay_mode: 'per_visit', pay_mode_from: '2026-11-01' }];
    fake.rpc.player_visit_month = () => ({ visits: 2, guest_visits: 1, accrued: 40, paid: 20, subscription_price: 165 });
    const { unmount } = render(<PlayerPayMode playerId="p1" />);
    expect(await screen.findByText(/визитов 2 \(из них доп\. посещений 1\), начислено 40 ₾, оплачено 20 ₾\. Абонемент в этом месяце: 165 ₾\./)).toBeInTheDocument();
    expect(screen.queryByText(/выгод|переплат|экономи/i)).not.toBeInTheDocument();
    unmount();
    fake.rpc.player_visit_month = () => ({ visits: 1, guest_visits: 0, accrued: 20, paid: 20, subscription_price: null });
    render(<PlayerPayMode playerId="p1" />);
    expect(await screen.findByText(/визитов 1, начислено 20 ₾, оплачено 20 ₾\./)).toBeInTheDocument();
    expect(screen.queryByText(/из них доп/)).not.toBeInTheDocument();
  });

  it('без миграции (нет колонок) панель не показывается', async () => {
    fake.db.players = [];
    const { container } = render(<PlayerPayMode playerId="p1" />);
    await waitFor(() => expect(container.querySelector('section')).toBeNull());
  });
});

// docs/UI_PLAYER_CARD_BLINK_2026-12-18_ACCEPTANCE.md, п. 3: панель не появляется позже остальной карточки при возврате
describe('«Тип оплаты»: повторное открытие', () => {
  it('тип оплаты в первом кадре при повторном открытии того же игрока', async () => {
    const scope = createPlayerCardMemoScope('u', 'fixture-club');
    const contents = () => <PlayerPayMode playerId="p1" memoScope={scope} playerClubId="fixture-club" />;
    const first = render(contents());
    expect(await screen.findByText('Абонемент')).toBeInTheDocument();
    first.unmount();
    render(contents());
    expect(screen.getByText('Абонемент')).toBeInTheDocument();
  });

  it('у другого игрока до ответа базы панели нет', () => {
    render(<PlayerPayMode playerId="p2" />);
    expect(screen.queryByText('Абонемент')).toBeNull();
  });
});

it('подтвержденный тип оплаты виден до ответа отчета и остается доступен при его сбое', async () => {
  fake.db.players = [{ id: 'p1', pay_mode: 'per_visit', pay_mode_from: '2026-11-01' }];
  let reject!: (e: Error) => void;
  fake.rpc.player_visit_month = () => new Promise((_, fail) => { reject = fail; });
  render(<PlayerPayMode playerId="p1" />);
  await waitFor(() => expect(typeof reject).toBe('function'));
  expect(screen.getByRole('button', { name: 'Изменить тип оплаты' })).toBeInTheDocument();
  expect(screen.queryByText(/визитов/)).not.toBeInTheDocument();
  await act(async () => { reject(new Error('synthetic report unavailable')); });
  expect(screen.getByRole('button', { name: 'Изменить тип оплаты' })).toBeInTheDocument();
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
});

it('сбой отчета очищает старый итог, не скрывая панель при повторном открытии', async () => {
  const scope = createPlayerCardMemoScope('u', 'fixture-club');
  const content = () => <PlayerPayMode playerId="p1" memoScope={scope} playerClubId="fixture-club" />;
  fake.db.players = [{ id: 'p1', pay_mode: 'per_visit', pay_mode_from: '2026-11-01' }];
  const first = render(content());
  expect(await screen.findByText(/визитов 6/)).toBeInTheDocument();
  first.unmount();
  let reject!: (e: Error) => void;
  fake.rpc.player_visit_month = () => new Promise((_, fail) => { reject = fail; });
  const second = render(content());
  expect(screen.getByText(/визитов 6/)).toBeInTheDocument();
  await waitFor(() => expect(typeof reject).toBe('function'));
  expect(screen.getByText(/визитов 6/)).toBeInTheDocument();
  await act(async () => { reject(new Error('synthetic report unavailable')); });
  expect(screen.getByText('Платит за визит')).toBeInTheDocument();
  expect(screen.queryByText(/визитов 6/)).not.toBeInTheDocument();
  second.unmount();
  render(content());
  expect(screen.getByText('Платит за визит')).toBeInTheDocument();
  expect(screen.queryByText(/визитов 6/)).not.toBeInTheDocument();
});

it('не применяет отложенный отчет после завершения области карточки', async () => {
  const scope = createPlayerCardMemoScope('u', 'fixture-club');
  const write = vi.spyOn(scope, 'write');
  fake.db.players = [{ id: 'p1', pay_mode: 'per_visit', pay_mode_from: '2026-11-01' }];
  let release!: (data: unknown) => void;
  fake.rpc.player_visit_month = () => new Promise(resolve => { release = resolve; });
  const content = () => <PlayerPayMode playerId="p1" memoScope={scope} playerClubId="fixture-club" />;
  const view = render(content());
  await waitFor(() => expect(typeof release).toBe('function'));
  expect(screen.getByText('Платит за визит')).toBeInTheDocument();
  write.mockClear();
  scope.revoke();
  await act(async () => { release({ visits: 6, accrued: 120, paid: 100 }); });
  view.rerender(content());
  expect(screen.queryByText(/визитов 6/)).not.toBeInTheDocument();
  expect(write).not.toHaveBeenCalled();
});
