import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { moneyTyping } from '../lib/matchRsvp';
import EventFees from './EventFees';
import { EventForm } from './Events';

// #887: на телефоне с русским языком цифровая клавиатура дает запятую. Раньше поле ее выбрасывало, и «12,5» становилось 125.
describe('ввод суммы: запятая и копейки (#887)', () => {
  it.each([
    ['12,5', '12.5'], ['12.5', '12.5'], ['12,', '12.'], ['12.5,', '12.5'], ['12,555', '12.55'], ['1 250,50 ₾', '1250.50'], ['1,250.50', '1250.50'],
    ['-5', '5'], ['абв', ''], ['', ''], ['30', '30'], ['123456789', '1234567'],
  ])('«%s» в поле становится «%s»', (typed, shown) => {
    expect(moneyTyping(typed)).toBe(shown);
  });

  beforeEach(() => {
    fake.rpc.match_fees_list = () => [{ player_id: 'p1', full_name: 'Иванов Петр', group_name: 'U9', due: 30, paid: 0 }];
    fake.rpc.match_payments_list = () => [];
    fake.rpc.fee_discounts = () => [];
  });
  const open = async () => {
    render(<EventFees eventId="m1" mode="match" reloadKey={0} onChanged={() => {}} addable={[{ id: 'p1', name: 'Иванов Петр' }]} />);
    await screen.findByText('Иванов Петр');
  };

  it('взнос матча: «12,5» уходит на сервер как 12.5, а не 125', async () => {
    fake.rpc.match_fee_save = () => 1;
    await open();
    fireEvent.change(screen.getByLabelText('Взнос с игрока, ₾'), { target: { value: '12,5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('match_fee_save')).toHaveLength(1));
    expect(fake.rpcCalls('match_fee_save')[0]).toMatchObject({ amt: 12.5 });
  });

  it('оплата взноса: «7,5» записывается как 7.5', async () => {
    fake.rpc.match_pay_req = () => ({ paid: 1, duplicate: false });
    await open();
    fireEvent.click(screen.getByLabelText('Платит: Иванов Петр'));
    fireEvent.change(screen.getByLabelText(/^Способ/), { target: { value: 'Наличные' } });
    fireEvent.change(screen.getByLabelText(/^Сумма с каждого/), { target: { value: '7,5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Записать оплату (1)' }));
    await waitFor(() => expect(fake.rpcCalls('match_pay_req')).toHaveLength(1));
    expect(fake.rpcCalls('match_pay_req')[0]).toMatchObject({ ids: ['p1'], amt: 7.5 });
  });

  it('скидка: «22,5» показана в подтверждении как 22.5', async () => {
    await open();
    fireEvent.click(screen.getByRole('button', { name: 'Скидка: Иванов Петр' }));
    fireEvent.change(screen.getByLabelText('Сумма к оплате'), { target: { value: '22,5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Применить' }));
    expect((await screen.findByRole('dialog')).textContent).toMatch(/22\.5\u00A0/);
  });

  it('новый чемпионат: «35,5» уходит в event_create как 35.5', async () => {
    fake.rpc.event_create = () => 'e1';
    render(<EventForm teams={['U9']} events={[]} admin onBack={() => {}} onCreated={() => {}} />);
    fireEvent.change(screen.getByLabelText('Взнос с игрока, ₾'), { target: { value: '35,5' } });
    fireEvent.change(screen.getByLabelText('Название'), { target: { value: 'Кубок' } });
    fireEvent.click(screen.getByRole('button', { name: 'Создать событие' }));
    await waitFor(() => expect(fake.rpcCalls('event_create')).toHaveLength(1));
    expect(fake.rpcCalls('event_create')[0]).toMatchObject({ fee: 35.5 });
  });
});
