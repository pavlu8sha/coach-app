import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import EventFees from './EventFees';

// Условия приемки: docs/MATCH_FEE_SINGLE_PLACE_ACCEPTANCE.md
function seed(fee: number | null | undefined, rows = [{ player_id: 'p1', full_name: 'Иванов Петр', group_name: 'U9', due: 20, paid: 0 }]) {
  fake.db.matches = fee === undefined ? [] : [{ id: 'm1', fee }];
  fake.rpc.match_fees_list = () => rows;
  fake.rpc.match_payments_list = () => [];
  fake.rpc.fee_discounts = () => [];
  fake.rpc.match_pay_req = () => null;
  fake.rpc.match_fee_add = () => 1;
  fake.rpc.match_set_fee = () => null;
}
const open = async (rsvp = true, addable: { id: string; name: string }[] = []) => {
  render(<EventFees eventId="m1" mode="match" rsvp={rsvp} reloadKey={0} onChanged={() => {}} addable={addable} />);
  await screen.findByText('Иванов Петр');
};

describe('взносы матча с подтверждением: сумма в одном месте', () => {
  it('поля суммы и «Сохранить» нет, сумма показана с неразрывным пробелом и подсказкой', async () => {
    seed(30);
    await open();
    expect(screen.queryByLabelText('Взнос с игрока, ₾')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Сохранить' })).toBeNull();
    expect(document.body.textContent).toContain('Взнос с игрока: 30 ₾');
    expect(screen.getByText(/Сумма меняется в разделе «Состав и ответы»/)).toBeInTheDocument();
  });

  it.each([[null], [0]])('сумма матча %s: «Взнос не задан», поля нет', async fee => {
    seed(fee);
    await open();
    expect(screen.getByText(/Взнос не задан\./)).toBeInTheDocument();
    expect(screen.getByText(/Укажите взнос в разделе «Состав и ответы» → «Изменить данные матча»/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Взнос с игрока, ₾')).toBeNull();
  });

  it('оплата по-прежнему записывается', async () => {
    seed(30);
    await open();
    fireEvent.click(screen.getByLabelText('Платит: Иванов Петр'));
    fireEvent.change(screen.getByLabelText('Способ'), { target: { value: 'Наличные' } });
    fireEvent.click(screen.getByRole('button', { name: /Записать оплату/ }));
    await waitFor(() => expect(fake.rpcCalls('match_pay_req')).toHaveLength(1));
  });

  it('«Добавить игроков состава во взнос» берет сумму матча', async () => {
    seed(30);
    await open(true, [{ id: 'p9', name: 'Новый Игрок' }]);
    fireEvent.click(screen.getByRole('button', { name: /Добавить игроков состава во взнос/ }));
    await waitFor(() => expect(fake.rpcCalls('match_fee_add')).toEqual([{ m: 'm1', ids: ['p9'], amt: 30 }]));
    expect(fake.rpcCalls('match_set_fee')).toHaveLength(0);
  });

  it('без суммы матча добавление игроков ничего не вызывает и показывает подсказку', async () => {
    seed(null);
    await open(true, [{ id: 'p9', name: 'Новый Игрок' }]);
    fireEvent.click(screen.getByRole('button', { name: /Добавить игроков состава во взнос/ }));
    await waitFor(() => expect(screen.getAllByText(/Укажите взнос в разделе «Состав и ответы»/)).toHaveLength(2)); // подсказка в блоке и сообщение у кнопки
    expect(fake.rpcCalls('match_fee_add')).toHaveLength(0);
  });

  it('ошибка чтения суммы матча: блок как раньше, поле и «Сохранить» на месте', async () => {
    seed(undefined);
    fake.rpc.match_fees_list = () => [{ player_id: 'p1', full_name: 'Иванов Петр', group_name: 'U9', due: 20, paid: 0 }];
    // матча в базе нет: чтение суммы не вернуло данных
    await open();
    expect(screen.getByLabelText('Взнос с игрока, ₾')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Сохранить' })).toBeInTheDocument();
  });

  it('матч без подтверждения: поле и «Сохранить» как раньше', async () => {
    seed(30);
    await open(false);
    expect(screen.getByLabelText('Взнос с игрока, ₾')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Сохранить' })).toBeInTheDocument();
    expect(screen.queryByText(/Взнос не задан/)).toBeNull();
  });

  it('пока сумма матча читается, ручной ввод недоступен и match_set_fee не вызывается', async () => {
    seed(30);
    const held = fake.hold('matches');
    render(<EventFees eventId="m1" mode="match" rsvp reloadKey={0} onChanged={() => {}} />);
    await waitFor(() => expect(fake.holds.matches).toHaveLength(0)); // запрос суммы взят на удержание и еще не завершен
    expect(screen.queryByLabelText('Взнос с игрока, ₾')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Сохранить' })).toBeNull();
    held.release();
    await screen.findByText('Иванов Петр');
    expect(screen.queryByLabelText('Взнос с игрока, ₾')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Сохранить' })).toBeNull();
    expect(document.body.textContent).toContain('Взнос с игрока: 30\u00A0₾');
    expect(fake.rpcCalls('match_set_fee')).toHaveLength(0);
  });

  it('#844: если каноническая сумма исчезла между чтением и записью, не показывает ложный успех', async () => {
    seed(30);
    fake.rpc.match_fee_add = () => 0;
    await open(true, [{ id: 'p9', name: 'Новый игрок' }]);
    fireEvent.click(await screen.findByRole('button', { name: /Добавить игроков состава во взнос/ }));
    expect(await screen.findByText('Новых взносов не назначено.')).toBeInTheDocument();
    expect(screen.queryByText('Игроки добавлены во взнос.')).toBeNull();
  });

  it('сумма матча 0: «Добавить игроков» не вызывает match_fee_add', async () => {
    seed(0);
    await open(true, [{ id: 'p9', name: 'Новый Игрок' }]);
    fireEvent.click(screen.getByRole('button', { name: /Добавить игроков состава во взнос/ }));
    await waitFor(() => expect(screen.getAllByText(/Укажите взнос в разделе «Состав и ответы»/).length).toBeGreaterThan(0));
    expect(fake.rpcCalls('match_fee_add')).toHaveLength(0);
  });

  it('сумму перечитывают перед добавлением: взнос 30→25 в «Состав» уходит как 25', async () => {
    seed(30);
    await open(true, [{ id: 'p9', name: 'Новый Игрок' }]);
    fake.db.matches = [{ id: 'm1', fee: 25 }];
    fireEvent.click(screen.getByRole('button', { name: /Добавить игроков состава во взнос/ }));
    await waitFor(() => expect(fake.rpcCalls('match_fee_add')).toEqual([{ m: 'm1', ids: ['p9'], amt: 25 }]));
  });

  it('#887: запятая остается десятичным разделителем в подтверждении и RPC', async () => {
    seed(25);
    fake.db.matches = [{ id: 'm1', fee: 25, starts_at: '2020-01-01T10:00:00+04:00', lifecycle_status: 'published' }];
    fake.rpc.match_fee_set_started = () => 1;
    await open();
    fireEvent.change(screen.getByLabelText('Изменить взнос с игрока, ₾'), { target: { value: '1,25' } });
    fireEvent.click(screen.getByRole('button', { name: 'Назначить игравшим' }));
    expect(document.body.textContent).toContain('1.25\u00a0₾');
    fireEvent.click(screen.getByRole('button', { name: 'Назначить' }));
    await waitFor(() => expect(fake.rpcCalls('match_fee_set_started')).toEqual([{ m: 'm1', p_fee: 1.25 }]));
  });

  it('#887: лишние знаки не изменяются молча и не отправляются', async () => {
    seed(25);
    fake.db.matches = [{ id: 'm1', fee: 25, starts_at: '2020-01-01T10:00:00+04:00', lifecycle_status: 'published' }];
    await open();
    fireEvent.change(screen.getByLabelText('Изменить взнос с игрока, ₾'), { target: { value: '20.105' } });
    fireEvent.click(screen.getByRole('button', { name: 'Назначить игравшим' }));
    expect(await screen.findByText(/Взнос за матч: укажите сумму числом/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Назначить' })).toBeNull();
    expect(fake.rpcCalls('match_fee_set_started')).toHaveLength(0);
  });

  it('у игроков сумма не равна сумме матча: блок это показывает', async () => {
    seed(null, [{ player_id: 'p1', full_name: 'Иванов Петр', group_name: 'U9', due: 20, paid: 0 }]);
    await open();
    expect(screen.getByText(/У части игроков сумма отличается от суммы матча/)).toBeInTheDocument();
  });

  it('суммы совпадают: предупреждения нет; дробная сумма как в приглашении', async () => {
    seed(12.5, [{ player_id: 'p1', full_name: 'Иванов Петр', group_name: 'U9', due: 12.5, paid: 0 }]);
    await open();
    expect(screen.queryByText(/У части игроков сумма отличается/)).toBeNull();
    expect(document.body.textContent).toContain('Взнос с игрока: 12.50\u00A0₾');
  });
  // Условия приемки docs/MATCH_FEE_PLAYED_ONLY_ACCEPTANCE.md, п. 3-4
  it('счетчик «Оплатили K из N игравших»; оплативший неигравший помечен и не входит в N', async () => {
    seed(25, [
      { player_id: 'p1', full_name: 'Иванов Петр', group_name: 'U7', due: 25, paid: 25 },
      { player_id: 'p2', full_name: 'Петров Иван', group_name: 'U7', due: 25, paid: 0 },
      { player_id: 'p3', full_name: 'Сидоров Олег', group_name: 'U7', due: 25, paid: 25 },
    ]);
    render(<EventFees eventId="m1" mode="match" rsvp reloadKey={0} onChanged={() => {}} addable={[]} playedIds={['p1', 'p2']} />);
    await screen.findByText('Иванов Петр');
    expect(screen.getByText(/Оплатили 1 из 2 игравших/)).toBeInTheDocument();
    expect(screen.getByText(/Оплатили, но не играли: 1/)).toBeInTheDocument();
    expect(document.body.textContent).toContain('Не играл, оплатил 25\u00A0₾');
  });

  it('никто не отмечен «Играл»: счетчика нет', async () => {
    seed(25);
    render(<EventFees eventId="m1" mode="match" rsvp reloadKey={0} onChanged={() => {}} addable={[]} playedIds={[]} />);
    await screen.findByText('Иванов Петр');
    expect(screen.queryByText(/игравших/)).toBeNull();
  });
  it('когда игравшие отмечены, кнопка «Добавить игроков состава» считает только игравших без взноса', async () => {
    seed(25);
    const addable = [{ id: 'p1', name: 'Иванов Петр' }, { id: 'p8', name: 'Не играл' }, { id: 'p9', name: 'Играл без взноса' }];
    render(<EventFees eventId="m1" mode="match" rsvp reloadKey={0} onChanged={() => {}} addable={addable} playedIds={['p1', 'p9']} />);
    await screen.findByText('Иванов Петр');
    fireEvent.click(screen.getByRole('button', { name: /Добавить игроков состава во взнос.*\(1\)/ }));
    await waitFor(() => expect(fake.rpcCalls('match_fee_add')).toEqual([{ m: 'm1', ids: ['p9'], amt: 25 }]));
  });

  it('никто не отмечен «Играл»: кнопка добавляет весь состав, как до игры', async () => {
    seed(25);
    render(<EventFees eventId="m1" mode="match" rsvp reloadKey={0} onChanged={() => {}} addable={[{ id: 'p8', name: 'Новый' }, { id: 'p9', name: 'Еще' }]} playedIds={[]} />);
    await screen.findByText('Иванов Петр');
    expect(screen.getByRole('button', { name: /Добавить игроков состава во взнос.*\(2\)/ })).toBeInTheDocument();
  });
  it('игравший без строки взноса входит в N как неоплативший (P2 ревью #884)', async () => {
    seed(25, [{ player_id: 'p1', full_name: 'Иванов Петр', group_name: 'U7', due: 25, paid: 25 }]);
    render(<EventFees eventId="m1" mode="match" rsvp reloadKey={0} onChanged={() => {}} addable={[]} playedIds={['p1', 'p2']} />);
    await screen.findByText('Иванов Петр');
    expect(screen.getByText(/Оплатили 1 из 2 игравших/)).toBeInTheDocument();
  });

  it('нет ни одной строки взноса: счетчик «игравших» не показывается (нет «0 из N» до назначения взноса)', async () => {
    seed(25, []);
    render(<EventFees eventId="m1" mode="match" rsvp reloadKey={0} onChanged={() => {}} addable={[]} playedIds={['p1', 'p2']} />);
    await waitFor(() => expect(screen.getByText(/Не оплачено всего/)).toBeInTheDocument());
    expect(screen.queryByText(/игравших/)).toBeNull();
  });
});
