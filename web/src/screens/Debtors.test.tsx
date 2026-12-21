import { fireEvent, within, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DEBT_START } from '../lib/debtSeason';
import { fake } from '../test/fakeSupabase';
import Debtors from './Debtors';
import Payments from './Payments';

// дата фиксирована: до 22-го следующий месяц в списке не показывается (0230)
vi.useFakeTimers({ toFake: ['Date'] });
vi.setSystemTime(new Date(2026, 10, 15, 12, 0, 0));
const monthIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
};
function seed() {
  fake.rpc.debtors = () => [
    { group_name: 'U9-A', player_id: 'p1', full_name: 'Иванов Петр', tariff: 165, paid: 100, debt: 65 },
    { group_name: 'U9-A', player_id: 'p2', full_name: 'Сидоров Ян', tariff: 165, paid: 0, debt: 165 },
    { group_name: 'weekends', player_id: 'p3', full_name: 'Weekends Игрок', tariff: 130, paid: 0, debt: 130 },
  ];
  fake.db.subscriptions = [{ id: 's1', player_id: 'p9', month: monthIso(), discount: true, players: { full_name: 'Со Скидкой' } }];
  fake.db.clubs = [{ id: 'c1' }];
  fake.db.club_settings = [];
}

describe('«Должники» (администратор)', () => {
  it('показывает группы, суммы и итог', async () => {
    seed();
    render(<Debtors />);
    expect(await screen.findByText('Должны: 3, всего 360 ₾')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'weekends' })).toBeInTheDocument();
    expect(screen.getByText('Внесено 100 ₾ из 165 ₾')).toBeInTheDocument();
    expect(fake.rpcCalls('debtors')).toEqual([{ m: monthIso() }]);
  });

  it('нижняя граница списка месяцев — DEBT_START', async () => {
    seed();
    render(<Debtors />);
    const select = await screen.findByRole('combobox', { name: 'Месяц' });
    const values = within(select).getAllByRole('option').map(o => (o as HTMLOptionElement).value);
    expect(values).toContain(DEBT_START);
    expect(values).not.toContain('2026-08-01');
  });

  it('показ долга родителям выключен по умолчанию и включается кнопкой', async () => {
    seed();
    render(<Debtors />);
    expect(await screen.findByText('Показ долга родителям: выключен')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Включить показ родителям'));
    await waitFor(() => expect(fake.rpcCalls('club_setting_write')).toEqual([{ expected_club: 'c1', setting_key: 'parent_debt_enabled', setting_scope: '', setting_value: 'true' }]));
    expect(await screen.findByText('Показ долга родителям: включен')).toBeInTheDocument();
  });

  it('подсказка о показе долга просит проверить данные в Coach App и не ссылается на старое приложение', async () => {
    seed();
    render(<Debtors />);
    await screen.findByText('Показ долга родителям: выключен');
    expect(screen.getByText(/проверьте в Coach App скидки, суммы и этот список должников/)).toBeInTheDocument();
    expect(screen.getByText(/откроет родителям рассчитанные долги/)).toBeInTheDocument();
    expect(screen.queryByText(/старым приложением/)).toBeNull();
  });

  it('скидку можно отметить и снять', async () => {
    seed();
    render(<Debtors />);
    fireEvent.click((await screen.findAllByText('Закрыть без оплаты'))[0]);
    const dlg = within(await screen.findByRole('dialog'));
    expect(dlg.getByRole('button', { name: 'Закрыть без оплаты' })).toBeDisabled(); // без причины нельзя
    fireEvent.change(dlg.getByLabelText(/Причина/), { target: { value: 'договоренность с родителем' } });
    fireEvent.click(dlg.getByRole('button', { name: 'Закрыть без оплаты' }));
    await waitFor(() => expect(fake.writes('subscriptions', 'upsert')).toContainEqual({ player_id: 'p1', month: monthIso(), discount: true, written_off: false, closed_kind: 'discount', closed_reason: 'договоренность с родителем' }));
    fireEvent.click(await screen.findByText('Снять'));
    await waitFor(() => expect(fake.writes('subscriptions', 'upsert')).toContainEqual({ player_id: 'p9', month: monthIso(), discount: false }));
  });

  it('переведенный в индивидуальные не числится должником (абонемент остался в старой группе)', async () => {
    seed();
    fake.db.groups = [{ id: 'gi', name: 'Индивидуальные / Вратарские' }, { id: 'g9', name: 'U9-A' }];
    fake.db.players = [{ id: 'p1', status: 'active', group_id: 'g9' }, { id: 'p2', status: 'active', group_id: 'gi' }, { id: 'p3', status: 'active', group_id: 'g9' }];
    render(<Debtors />);
    expect(await screen.findByText('Должны: 2, всего 195 ₾')).toBeInTheDocument();
    expect(screen.queryByText('Сидоров Ян')).toBeNull();
  });

  it('#1008: группа с признаком «без абонемента» исключает переведенного, даже если название обычное', async () => {
    seed();
    fake.db.groups = [{ id: 'gx', name: 'Weekend Fun', has_subscription: false }, { id: 'g9', name: 'U9-A', has_subscription: null }];
    fake.db.players = [{ id: 'p1', status: 'active', group_id: 'g9' }, { id: 'p2', status: 'active', group_id: 'gx' }, { id: 'p3', status: 'active', group_id: 'g9' }];
    render(<Debtors />);
    expect(await screen.findByText('Должны: 2, всего 195 ₾')).toBeInTheDocument();
    expect(screen.queryByText('Сидоров Ян')).toBeNull();
  });

  it('#1008: признак «есть абонемент» у группы с названием индивидуальных оставляет должника в списке', async () => {
    seed();
    fake.db.groups = [{ id: 'gi', name: 'Индивидуальные / Вратарские', has_subscription: true }, { id: 'g9', name: 'U9-A' }];
    fake.db.players = [{ id: 'p1', status: 'active', group_id: 'g9' }, { id: 'p2', status: 'active', group_id: 'gi' }, { id: 'p3', status: 'active', group_id: 'g9' }];
    render(<Debtors />);
    expect(await screen.findByText('Сидоров Ян')).toBeInTheDocument();
  });

  it('пустой список — «Должников нет»', async () => {
    seed();
    fake.rpc.debtors = () => [];
    render(<Debtors />);
    expect(await screen.findByText('Должников нет')).toBeInTheDocument();
  });

  it('если функция расчета не установлена, объясняет, что нужна миграция', async () => {
    seed();
    fake.rpc.debtors = () => ({ error: { message: 'Could not find the function public.debtors' } });
    render(<Debtors />);
    expect(await screen.findByText(/еще не установлена в базе \(миграция 0023\)/)).toBeInTheDocument();
  });
});

describe('«Оплата» родителя: долг', () => {
  const kids = () => {
    fake.db.player_guardians = [{ user_id: 'u', players: { id: 'p1', full_name: 'Иван Петров' } }];
    fake.db.payments = [{ player_id: 'p1', amount: 100, paid_on: '2026-10-01' }];
  };
  it('показывает «К оплате» суммой и по месяцам', async () => {
    kids();
    fake.rpc.parent_debts = () => [
      { player_id: 'p1', month: '2026-10-01', tariff: 165, paid: 100, debt: 65 },
      { player_id: 'p1', month: '2026-09-01', tariff: 165, paid: 60, debt: 105 },
    ];
    render(<Payments />);
    expect(await screen.findByText('К оплате: 170 ₾')).toBeInTheDocument();
    expect(screen.getByText('внесено 100 ₾ из 165 ₾')).toBeInTheDocument();
  });
  it('не показывает долг, если показ выключен (функция вернула пусто) или ее нет', async () => {
    kids();
    fake.rpc.parent_debts = () => [];
    const { unmount } = render(<Payments />);
    await screen.findByText('Иван Петров');
    expect(screen.queryByText(/К оплате/)).toBeNull();
    unmount();
    fake.rpc.parent_debts = () => ({ error: { message: 'Could not find the function' } });
    render(<Payments />);
    await screen.findByText('Иван Петров');
    expect(screen.queryByText(/К оплате/)).toBeNull();
  });
  it('нулевой долг не показывается', async () => {
    kids();
    fake.rpc.parent_debts = () => [{ player_id: 'p1', month: '2026-10-01', tariff: 165, paid: 165, debt: 0 }];
    render(<Payments />);
    await screen.findByText('Иван Петров');
    expect(screen.queryByText(/К оплате/)).toBeNull();
  });
});

// Условия приемки: docs/PAY_MODE_RETURN_AND_NEXT_MONTH_ACCEPTANCE.md, часть B, п. 6 (следующий месяц с 22-го — долг, не «вперед»)
describe('«Должники»: следующий месяц с 22-го', () => {
  const monthOptions = () => within(screen.getByLabelText('Месяц')).getAllByRole('option').map(o => (o as HTMLOptionElement).value);
  it('до 22-го списка следующего месяца нет; с 22-го он первый и выбран по умолчанию', async () => {
    seed();
    const { unmount } = render(<Debtors />);
    expect(await screen.findByText('Должны: 3, всего 360 ₾')).toBeInTheDocument();
    expect(monthOptions()[0]).toBe('2026-11-01');
    unmount();
    vi.setSystemTime(new Date(2026, 10, 22, 12, 0, 0));
    seed();
    render(<Debtors />);
    expect(await screen.findByText('Должны: 3, всего 360 ₾')).toBeInTheDocument();
    expect(monthOptions()[0]).toBe('2026-12-01');
    vi.setSystemTime(new Date(2026, 10, 15, 12, 0, 0));
  });
  it('порог берется из настройки клуба: при 25 на 22-е следующего месяца еще нет', async () => {
    seed();
    fake.db.club_settings = [{ club_id: 'c1', key: 'payments.nextMonthDay', scope: null, value: '25' }];
    vi.setSystemTime(new Date(2026, 10, 22, 12, 0, 0));
    render(<Debtors />);
    expect(await screen.findByText('Должны: 3, всего 360 ₾')).toBeInTheDocument();
    expect(monthOptions()[0]).toBe('2026-11-01');
    vi.setSystemTime(new Date(2026, 10, 15, 12, 0, 0));
  });
});

describe('«Должники»: месяц по умолчанию и порог (docs/DEBTORS_DEFAULT_MONTH_ACCEPTANCE.md)', () => {
  const at = (d: number) => vi.setSystemTime(new Date(2026, 10, d, 12, 0, 0));
  const threshold = (v: string | null) => {
    seed();
    fake.db.club_settings = v ? [{ club_id: 'c1', key: 'payments.nextMonthDay', scope: null, value: v }] : [];
  };
  const optionValues = async () => within(await screen.findByRole('combobox', { name: 'Месяц' })).getAllByRole('option').map(o => (o as HTMLOptionElement).value);

  it('порог 25, 23-е: ноябрь, декабря нет, один запрос за ноябрь', async () => {
    threshold('25'); at(23);
    render(<Debtors />);
    expect(await optionValues()).not.toContain('2026-12-01');
    expect(fake.rpcCalls('debtors')).toEqual([{ m: '2026-11-01' }]);
    at(15);
  });

  it('порог 25, 25-е: декабрь, один запрос за декабрь', async () => {
    threshold('25'); at(25);
    render(<Debtors />);
    expect(await optionValues()).toContain('2026-12-01');
    await screen.findByText(/Должны/);
    expect(fake.rpcCalls('debtors')).toEqual([{ m: '2026-12-01' }]);
    at(15);
  });

  it('порог по умолчанию: 21-го ноябрь, 22-го декабрь', async () => {
    threshold(null); at(21);
    const a = render(<Debtors />);
    await screen.findByText(/Должны/);
    expect(fake.rpcCalls('debtors')).toEqual([{ m: '2026-11-01' }]);
    a.unmount();
    threshold(null); at(22);
    render(<Debtors />);
    await screen.findByText(/Должны/);
    expect(fake.rpcCalls('debtors')).toEqual([{ m: '2026-11-01' }, { m: '2026-12-01' }]); // второй рендер: только декабрь
    at(15);
  });

  it('пока настройки грузятся, запросов debtors нет', async () => {
    threshold('25'); at(23);
    const h = fake.hold('club_settings');
    render(<Debtors />);
    await new Promise(r => setTimeout(r, 30));
    expect(fake.rpcCalls('debtors')).toEqual([]);
    h.release();
    await screen.findByText(/Должны/);
    expect(fake.rpcCalls('debtors')).toEqual([{ m: '2026-11-01' }]);
    at(15);
  });
});
