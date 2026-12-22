import { FALLBACK_PAYMENT_INFO } from '../lib/paymentInfo';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import Payments from './Payments';

// дата фиксирована: «Платил/Платит за визит» зависит от сегодняшней даты
vi.useFakeTimers({ toFake: ['Date'] });
vi.setSystemTime(new Date(2026, 11, 15, 12, 0, 0));

const IBAN = 'GE11TB7050036080100015';
const BENEFICIARY = 'F.C. Kickstart LLC';

function seed(withKids = true) {
  fake.reset();
  fake.db.payment_info = [{ ...FALLBACK_PAYMENT_INFO, updated_at: FALLBACK_PAYMENT_INFO.updatedAt }];
  fake.db.player_guardians = withKids ? [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня' } }] : [];
  fake.db.payments = [];
  fake.rpc.parent_debts = () => [];
  fake.rpc.parent_dues_with_payment_status = () => [];
}

describe('Оплата родителя: реквизиты и правила (#239)', () => {
  beforeEach(() => seed());

  it('показывает четыре реквизита без изменений и все разделы правил', async () => {
    render(<Payments />);

    for (const value of ['JSC TBC Bank', 'TBCBGE22', IBAN, BENEFICIARY]) {
      expect(await screen.findByText(value)).toBeInTheDocument();
    }
    for (const title of ['1. Абонементы', '2. Пропущенные тренировки не компенсируются', '3. Регулярные пропуски без уведомления', '4. Сохранение места при длительном отсутствии']) {
      expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
    }
    expect(screen.getByText(/с 22-го по 28-е число/)).toBeInTheDocument();
    expect(screen.getByText(/менее 60% тренировок/)).toBeInTheDocument();
    expect(screen.getByText(/оплатив 50% стоимости/)).toBeInTheDocument();
    expect(screen.getByText(/минимум за две недели/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '@coach_siordia' })).toHaveAttribute('href', 'https://t.me/coach_siordia');
    expect(screen.getByText(/Правила и реквизиты обновлены/)).toBeInTheDocument();
  });

  it('копирует IBAN и имя получателя одним нажатием и показывает «Скопировано»', async () => {
    const written: string[] = [];
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (t: string) => { written.push(t); } }, configurable: true });
    render(<Payments />);
    await screen.findByText(IBAN);

    fireEvent.click(screen.getByRole('button', { name: /IBAN/ }));
    await waitFor(() => expect(written).toEqual([IBAN]));
    expect(screen.getByRole('button', { name: 'Скопировано' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Name of Beneficiary/ }));
    await waitFor(() => expect(written).toEqual([IBAN, BENEFICIARY]));
  });

  it('реквизиты и правила видны и без привязанного ребенка', async () => {
    seed(false);
    render(<Payments />);

    expect(await screen.findByText('JSC TBC Bank')).toBeInTheDocument();
    expect(await screen.findByText(/Оплаты появятся, когда администратор подтвердит связь/)).toBeInTheDocument();
  });

  it('родительский экран только читает реквизиты и правила, настроек не меняет', async () => {
    render(<Payments />);
    await screen.findByText(IBAN);

    expect(fake.calls.filter(c => c.kind !== 'rpc')).toHaveLength(0);
    expect(fake.writes('club_settings')).toHaveLength(0);
  });
});

// Условия приемки: docs/PARENT_VISITS_PAYMENTS_ACCEPTANCE.md
describe('Оплата родителя: ребенок на оплате за визит', () => {
  const visit = (on: string, paid: number, group = 'U9-A') => ({ player_id: 'p1', kind: 'own_visit', title: `Оплата за визит: ${group}`, on_date: on, due: 20, paid, debt: 20 - paid, confirmed_paid: paid, historical_paid: 0 });
  beforeEach(() => { seed(); });

  it('показывает статус «Платит за визит с…» и визиты по месяцам; неоплаченные остаются в «К оплате», оплаченные не дублируются', async () => {
    fake.db.players = [{ id: 'p1', pay_mode: 'per_visit', pay_mode_from: '2026-11-01', pay_mode_until: null }];
    fake.rpc.parent_dues_with_payment_status = () => [visit('2026-11-04', 20), visit('2026-11-06', 20), visit('2026-11-11', 0), visit('2026-11-13', 0), visit('2026-10-30', 20)];
    render(<Payments />);
    expect(await screen.findByText('Платит за визит с 01.11.2026')).toBeInTheDocument();
    expect(screen.getByText('Визиты · Ноябрь 2026 г.')).toBeInTheDocument();
    expect(screen.getByText('4 визита, начислено 80 ₾')).toBeInTheDocument();
    expect(screen.getByText('40 из 80 ₾')).toBeInTheDocument();
    expect(screen.getByText('Визиты · Октябрь 2026 г.')).toBeInTheDocument();
    expect(screen.getByText('1 визит, начислено 20 ₾')).toBeInTheDocument();
    expect(screen.getByText('20 ₾', { selector: '.ks-slot *' })).toBeInTheDocument();
    expect(screen.getByText('К оплате: 40 ₾')).toBeInTheDocument();
    expect(screen.queryByText('Оплаты по другим видам')).not.toBeInTheDocument();
  });

  it('склонение: 2, 5 и 21 визит', async () => {
    fake.db.players = [{ id: 'p1', pay_mode: 'per_visit', pay_mode_from: '2026-09-01', pay_mode_until: null }];
    const many = (n: number, month: string) => Array.from({ length: n }, (_, i) => visit(`${month}-${String(i + 1).padStart(2, '0')}`, 20));
    fake.rpc.parent_dues_with_payment_status = () => [...many(2, '2026-09'), ...many(5, '2026-10'), ...many(21, '2026-11')];
    render(<Payments />);
    expect(await screen.findByText('2 визита, начислено 40 ₾')).toBeInTheDocument();
    expect(screen.getByText('5 визитов, начислено 100 ₾')).toBeInTheDocument();
    expect(screen.getByText('21 визит, начислено 420 ₾')).toBeInTheDocument();
  });

  it('вернулся на абонемент: «Платил за визит с … до …, дальше абонемент»; назначенный возврат — «Платит за визит до …»', async () => {
    fake.db.players = [{ id: 'p1', pay_mode: 'subscription', pay_mode_from: '2026-11-01', pay_mode_until: '2026-12-01' }];
    fake.rpc.parent_dues_with_payment_status = () => [visit('2026-11-04', 20)];
    const { unmount } = render(<Payments />);
    expect(await screen.findByText('Платил за визит с 01.11.2026 до 01.12.2026, дальше абонемент')).toBeInTheDocument();
    unmount();
    fake.db.players = [{ id: 'p1', pay_mode: 'subscription', pay_mode_from: '2026-11-01', pay_mode_until: '2999-01-01' }];
    render(<Payments />);
    expect(await screen.findByText('Платит за визит до 01.01.2999, дальше абонемент')).toBeInTheDocument();
  });

  it('ребенок на абонементе: блока визитов и статуса нет, экран прежний', async () => {
    fake.db.players = [{ id: 'p1', pay_mode: 'subscription', pay_mode_from: null, pay_mode_until: null }];
    render(<Payments />);
    await screen.findByText('Аня');
    expect(screen.queryByText(/Платит за визит|Платил за визит/)).not.toBeInTheDocument();
    expect(screen.queryByText(/^Визиты · /)).not.toBeInTheDocument();
  });

  it('сбой чтения типа оплаты: предупреждение с «Повторить», а не «нет оплаты за визит»', async () => {
    fake.errors.players = 'connection lost';
    render(<Payments />);
    expect(await screen.findByText('Не удалось загрузить задолженность')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Повторить загрузку' })).toBeInTheDocument();
  });
});

describe('Оплата родителя: задолженности и история (#903)', () => {
  beforeEach(() => { seed(); });

  it('показывает долг по абонементу: месяц, остаток и внесенную часть', async () => {
    fake.rpc.parent_debts = () => [
      { player_id: 'p1', month: '2026-10-01', tariff: 165, paid: 65, debt: 100 },
    ];
    render(<Payments />);

    expect(await screen.findByText('К оплате: 100 ₾')).toBeInTheDocument();
    expect(screen.getByText('Октябрь 2026 г.')).toBeInTheDocument();
    expect(screen.getByText('внесено 65 ₾ из 165 ₾')).toBeInTheDocument();
  });

  it('показывает долги по доп. тренировке, экипировке и сбору и складывает их без двойного учета', async () => {
    fake.rpc.parent_debts = () => [
      { player_id: 'p1', month: '2026-10-01', tariff: 165, paid: 65, debt: 100 },
    ];
    fake.rpc.parent_dues_with_payment_status = () => [
      { player_id: 'p1', kind: 'extra', title: 'Дополнительная тренировка, U9-A', on_date: '2026-11-05', due: 20, paid: 5, debt: 15, confirmed_paid: 5, historical_paid: 0 },
      { player_id: 'p1', kind: 'eq', title: 'Форма', on_date: '2026-09-10', due: 160, paid: 60, debt: 100 },
      { player_id: 'p1', kind: 'eq', title: 'Носки', on_date: '2026-09-12', due: 40, paid: 40, debt: 0 },
      { player_id: 'p1', kind: 'camp', title: 'Winter Camp 2027', on_date: '2027-01-10', due: 1350, paid: 350, debt: 1000 },
    ];
    render(<Payments />);

    expect(await screen.findByText('К оплате: 1215 ₾')).toBeInTheDocument();
    expect(screen.getByText('Дополнительные тренировки · внесено 5 ₾ из 20 ₾')).toBeInTheDocument();
    expect(screen.getByText('Экипировка · внесено 60 ₾ из 160 ₾')).toBeInTheDocument();
    expect(screen.getByText('Сборы · внесено 350 ₾ из 1350 ₾')).toBeInTheDocument();
    expect(screen.getAllByText('Дополнительная тренировка, U9-A · 05.11.2026').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Форма · 10.09.2026').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Winter Camp 2027 · 10.01.2027').length).toBeGreaterThan(0);
    expect(screen.getByText('Оплаты по другим видам')).toBeInTheDocument();
    expect(screen.getByText('Носки · 12.09.2026')).toBeInTheDocument();
  });

  it('#1025: исторический взнос не выглядит реальным, смешанные суммы разделены, долга нет', async () => {
    fake.rpc.parent_dues_with_payment_status = () => [
      { player_id: 'p1', kind: 'match', title: 'Матч: отметка из архива', on_date: null, due: 30, paid: 30, debt: 0, confirmed_paid: 0, historical_paid: 30 },
      { player_id: 'p1', kind: 'event', title: 'Чемпионат: смешанная оплата', on_date: null, due: 40, paid: 40, debt: 0, confirmed_paid: 15, historical_paid: 25 },
    ];
    render(<Payments />);
    const marks = (await screen.findByText('Исторические отметки')).closest('details')!;
    const summary = screen.getByText('Сводка начислений').closest('details')!;
    expect(within(marks).getByText('30 ₾')).toBeInTheDocument();
    expect(within(marks).getByText('25 ₾')).toBeInTheDocument();
    expect(within(marks).queryByText('15 ₾')).toBeNull();
    expect(within(summary).getByText('15 ₾')).toBeInTheDocument();
    expect(summary).toContainElement(marks);
    expect(summary.open).toBe(false);
    expect(within(marks).getByText(/а не платежи/)).not.toBeVisible();
    expect(screen.queryByText(/К оплате:/)).toBeNull();
  });

  it('#1231: сводка доступна даже если есть только исторические отметки, а в истории их нет', async () => {
    fake.rpc.parent_dues_with_payment_status = () => [
      { player_id: 'p1', kind: 'match', title: 'Матч: только старая отметка', on_date: null, due: 30, paid: 30, debt: 0, confirmed_paid: 0, historical_paid: 30 },
    ];
    fake.rpc.parent_payment_history = () => ({ snapshot: 'test', changed: false, rows: [] });
    render(<Payments />);
    const outer = await screen.findByText('Сводка начислений');
    const marks = screen.getByText('Исторические отметки');
    expect(outer.closest('details')?.open).toBe(false);
    expect(marks).not.toBeVisible();
    fireEvent.click(outer);
    expect(marks).toBeVisible();
    fireEvent.click(marks);
    expect(screen.getByText(/а не платежи/)).toBeVisible();
    fireEvent.click(screen.getByText('Взносы матчей'));
    expect(screen.getByText('Матч: только старая отметка')).toBeVisible();

    fireEvent.click(screen.getByRole('button', { name: /^История платежей:/ }));
    const history = within(screen.getByRole('region', { name: /^История платежей:/ }));
    expect(await history.findByText('Нет записей о платежах.')).toBeVisible();
    expect(history.queryByText('Матч: только старая отметка')).toBeNull();
  });

  it('#1231: закрытые без оплаты и исторические отметки не смешиваются с фактическими операциями', async () => {
    fake.rpc.parent_dues_with_payment_status = () => [
      { player_id: 'p1', kind: 'extra', title: 'Закрытое занятие', on_date: '2026-12-11', due: 30, paid: 0, debt: 0, confirmed_paid: 0, historical_paid: 0, waived: 30 },
      { player_id: 'p1', kind: 'own_visit', title: 'Оплата за визит', on_date: '2026-12-12', due: 20, paid: 0, debt: 0, confirmed_paid: 0, historical_paid: 0, waived: 20 },
      { player_id: 'p1', kind: 'match', title: 'Старая отметка', on_date: null, due: 10, paid: 10, debt: 0, confirmed_paid: 0, historical_paid: 10 },
    ];
    fake.rpc.parent_payment_history = () => ({ snapshot: 'journal', changed: false, rows: [
      { kind: 'subscription', subscription_month: '2026-12-01', paid_on: '2026-11-27', amount: 150, method: 'Перевод' },
    ] });
    render(<Payments />);
    const summary = await screen.findByText('Сводка начислений');
    expect(screen.queryByText(/К оплате:/)).toBeNull();
    fireEvent.click(summary);
    expect(screen.getByText('Закрыто без оплаты: 30 ₾')).toBeVisible();
    expect(screen.getByText(/начислено 20 ₾, закрыто без оплаты 20 ₾/)).toBeVisible();
    const marks = screen.getByText('Исторические отметки').closest('details')!;
    expect(marks.open).toBe(false);
    expect(within(marks).getByText('Старая отметка')).not.toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /^История платежей:/ }));
    const journal = within(screen.getByRole('region', { name: /^История платежей:/ }));
    fireEvent.change(journal.getByRole('combobox', { name: 'Категория' }), { target: { value: 'all' } });
    expect(await journal.findByText('150 ₾')).toBeVisible();
    expect(journal.getAllByRole('listitem')).toHaveLength(1);
    expect(journal.queryByText('Старая отметка')).toBeNull();
    expect(journal.queryByText(/Закрыто без оплаты/)).toBeNull();
  });

  it('#1205: категории отметок независимы, одинаковые строки сохранены, визиты остаются по месяцам', async () => {
    const extra = { player_id: 'p1', kind: 'extra', title: 'Festival', due: 15.5, paid: 15.5, debt: 0, confirmed_paid: 0, historical_paid: 15.5 };
    fake.rpc.parent_dues_with_payment_status = () => [
      { ...extra, on_date: '2026-11-03' }, { ...extra, on_date: '2026-11-05' },
      { ...extra, player_id: 'p2', title: 'Чужая запись' },
      { ...extra, kind: 'match', historical_paid: 0, confirmed_paid: 15.5 },
      ...['2026-11-06', '2026-11-11'].map(date => ({ ...extra, kind: 'own_visit', title: 'Визит', on_date: date, paid: 20, due: 20, historical_paid: 20 })),
    ];
    render(<Payments />);
    fireEvent.click(await screen.findByText('Сводка начислений'));
    const heading = await screen.findByText('Исторические отметки');
    const marks = heading.closest('details')!;
    expect(marks.open).toBe(false);
    fireEvent.click(heading);
    const group = within(marks);
    expect(group.getAllByText(/Эти суммы не входят/)).toHaveLength(1);
    expect(group.queryByText(/Исторически отмечено оплаченным/)).toBeNull();
    expect(group.queryByText('Чужая запись')).toBeNull();
    expect(group.queryByText('Взносы матчей')).toBeNull();
    const trainings = group.getByText('Дополнительные тренировки');
    const visits = group.getByText('Оплата за визит');
    expect(trainings.closest('details')!.open).toBe(false);
    expect(visits.closest('details')!.open).toBe(false);
    fireEvent.click(trainings);
    expect(group.getAllByText('Festival')).toHaveLength(2);
    expect(group.getAllByText('15.50 ₾')).toHaveLength(2);
    fireEvent.click(visits);
    expect(trainings.closest('details')!.open).toBe(true);
    expect(group.getByText('Визиты · Ноябрь 2026 г.')).toBeInTheDocument();
    expect(group.getByText('40 ₾')).toBeInTheDocument();
    fireEvent.click(trainings);
    expect(visits.closest('details')!.open).toBe(true);
  });

  it('показывает долг и историю оплат одновременно, не дублируя историю', async () => {
    fake.rpc.parent_debts = () => [
      { player_id: 'p1', month: '2026-10-01', tariff: 165, paid: 65, debt: 100 },
    ];
    fake.rpc.parent_dues_with_payment_status = () => [
      { player_id: 'p1', kind: 'eq', title: 'Форма', on_date: '2026-09-10', due: 160, paid: 60, debt: 100 },
    ];
    fake.db.payments = [
      { player_id: 'p1', amount: 65, paid_on: '2026-10-03' },
      { player_id: 'p1', amount: 165, paid_on: '2026-09-05' },
    ];
    render(<Payments />);

    expect(await screen.findByText('К оплате: 200 ₾')).toBeInTheDocument();
    expect(screen.getAllByText('Абонемент · Октябрь 2026 г.')).toHaveLength(1);
    expect(screen.getAllByText('Абонемент · Сентябрь 2026 г.')).toHaveLength(1);
    expect(screen.getByText('65 ₾')).toBeInTheDocument();
    expect(screen.getByText('165 ₾')).toBeInTheDocument();
    expect(screen.getByText('Оплаты по другим видам')).toBeInTheDocument();
    expect(screen.getByText('60 ₾')).toBeInTheDocument();
  });

  it('без задолженности не показывает «К оплате», но оставляет историю оплат', async () => {
    fake.rpc.parent_dues_with_payment_status = () => [
      { player_id: 'p1', kind: 'eq', title: 'Форма', on_date: '2026-09-10', due: 160, paid: 160, debt: 0 },
    ];
    fake.db.payments = [{ player_id: 'p1', amount: 165, paid_on: '2026-10-01' }];
    render(<Payments />);

    expect(await screen.findByText('Абонемент · Октябрь 2026 г.')).toBeInTheDocument();
    expect(screen.getByText('165 ₾')).toBeInTheDocument();
    expect(screen.queryByText(/К оплате:/)).not.toBeInTheDocument();
    expect(screen.queryByText('Платежей пока нет.')).not.toBeInTheDocument();
    expect(screen.getByText('Оплаты по другим видам')).toBeInTheDocument();
    expect(screen.getByText('Форма · 10.09.2026')).toBeInTheDocument();
  });

  it('при ошибке одного RPC предупреждает о неполных долгах и показывает известные данные', async () => {
    fake.rpc.parent_debts = () => [
      { player_id: 'p1', month: '2026-10-01', tariff: 165, paid: 65, debt: 100 },
    ];
    fake.rpc.parent_dues_with_payment_status = () => ({ data: null, error: { message: 'dues unavailable' } });
    fake.db.payments = [{ player_id: 'p1', amount: 65, paid_on: '2026-10-03' }];
    render(<Payments />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить задолженность');
    expect(screen.getByRole('alert')).toHaveTextContent('сведения о долгах могут быть неполными');
    expect(screen.getByRole('button', { name: 'Повторить загрузку' })).toBeInTheDocument();
    expect(screen.getByText('К оплате: 100 ₾')).toBeInTheDocument();
    expect(screen.getByText('Абонемент · Октябрь 2026 г.')).toBeInTheDocument();
  });

  it('при ошибке обоих RPC предупреждает, а не показывает ложное отсутствие долга', async () => {
    fake.rpc.parent_debts = () => ({ data: null, error: { message: 'debts unavailable' } });
    fake.rpc.parent_dues_with_payment_status = () => ({ data: null, error: { message: 'dues unavailable' } });
    fake.db.payments = [{ player_id: 'p1', amount: 165, paid_on: '2026-09-05' }];
    render(<Payments />);

    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить задолженность');
    expect(screen.getByRole('alert')).toHaveTextContent('сведения о долгах могут быть неполными');
    expect(screen.getByRole('button', { name: 'Повторить загрузку' })).toBeInTheDocument();
    expect(screen.queryByText(/К оплате:/)).not.toBeInTheDocument();
    expect(screen.getByText('Абонемент · Сентябрь 2026 г.')).toBeInTheDocument();
  });
});
