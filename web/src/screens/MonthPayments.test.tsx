import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEBT_START } from '../lib/debtSeason';
import { fake } from '../test/fakeSupabase';
import { failNth } from '../test/failNth';
import MonthPayments, { inMonth, tariffFor } from './MonthPayments';

// Дата зафиксирована: с 22-го числа экран открывается на следующем месяце, и тесты не должны зависеть от дня запуска.
vi.useFakeTimers({ toFake: ['Date'] });
vi.setSystemTime(new Date(2026, 9, 15, 12, 0, 0));
afterEach(() => vi.setSystemTime(new Date(2026, 9, 15, 12, 0, 0)));

const monthIso = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
};
const seed = () => {
  fake.db.groups = [{ id: 'g1', name: 'U9' }];
  fake.db.prices = [
    { id: 'price1', group_id: null, kind: 'subscription', amount: 165, valid_from: '2026-09-01', valid_to: null },
    { id: 'price2', group_id: 'g2', kind: 'subscription', amount: 130, valid_from: '2026-09-01', valid_to: null },
  ];
  fake.db.players = [
    { id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'active' },
    { id: 'p2', full_name: 'Сидоров Ян', group_id: 'g1', status: 'active' },
    { id: 'p3', full_name: 'Со Скидкой', group_id: 'g1', status: 'active' },
  ];
  fake.db.payments = [
    { id: 'pay1', player_id: 'p1', amount: 100, paid_on: monthIso() },
    { id: 'pay3', player_id: 'p3', amount: 50, paid_on: monthIso() },
  ];
  fake.db.subscriptions = [{ id: 'sub3', player_id: 'p3', month: monthIso(), discount: true, written_off: false }];
};

describe('tariffFor', () => {
  const prices = [
    { group_id: null, amount: 165, valid_from: '2026-09-01', valid_to: null },
    { group_id: 'g2', amount: 130, valid_from: '2026-09-01', valid_to: null },
    { group_id: null, amount: 170, valid_from: '2026-12-01', valid_to: null },
  ];
  it('своя цена группы важнее общей, будущая цена действует с своего месяца', () => {
    expect(tariffFor(prices, 'g1', '2026-10-01')).toBe(165);
    expect(tariffFor(prices, 'g2', '2026-10-01')).toBe(130);
    expect(tariffFor(prices, 'g1', '2026-12-01')).toBe(170);
    expect(tariffFor(prices, 'g1', '2026-08-01')).toBeNull();
  });
});

describe('inMonth: кто в списке месяца', () => {
  const all = [{ id: 'a' }, { id: 'b' }, { id: 'c' }];
  it('прошедший месяц: только с абонементом или платежом, пришедший позже не должник', () => {
    expect(inMonth(all, '2026-09-01', '2026-11-01', new Set(['a']), new Set(['b'])).map(p => p.id)).toEqual(['a', 'b']);
  });
  it('текущий и будущий месяц: все активные', () => {
    expect(inMonth(all, '2026-11-01', '2026-11-01', new Set(['a']), new Set()).map(p => p.id)).toEqual(['a', 'b', 'c']);
    expect(inMonth(all, '2026-12-01', '2026-11-01', new Set(), new Set()).map(p => p.id)).toEqual(['a', 'b', 'c']);
  });
  it('прошедший месяц без данных вовсе: показываем всех', () => {
    expect(inMonth(all, '2026-09-01', '2026-11-01', new Set(), new Set())).toHaveLength(3);
  });
});

describe('«Оплаты за месяц»', () => {
  it('показывает кто сколько внес, скидку и итог группы', async () => {
    seed();
    render(<MonthPayments />);
    expect(await screen.findByText('100 ₾ из 165 ₾')).toBeInTheDocument();
    expect(screen.getByText('0 ₾ из 165 ₾')).toBeInTheDocument();
    expect(screen.getByText(/^Скидка · 50 ₾$/)).toBeInTheDocument();
    expect(screen.getAllByText('1 из 3')).toHaveLength(2); // плитка «Оплатили» и заголовок группы
    expect(screen.getByText(/внесено 150 ₾ из 495 ₾/)).toBeInTheDocument(); // итог группы
  });

  it('имя и плашка суммы стоят в одной строке без переноса плашки вниз (длинное имя переносится внутри себя)', async () => {
    seed();
    fake.db.players = [{ id: 'p1', full_name: 'Imanuel Charles McLure', group_id: 'g1', status: 'active' }];
    fake.db.payments = [{ id: 'pay1', player_id: 'p1', amount: 165, paid_on: monthIso() }];
    fake.db.subscriptions = [];
    render(<MonthPayments />);
    const pill = await screen.findByText('165 ₾ из 165 ₾');
    const line = pill.closest('.ks-line');
    expect(line).toHaveClass('pin-end');
    expect(line?.lastElementChild).toBe(pill);
    expect(line?.firstElementChild).toHaveTextContent('Imanuel Charles McLure');
  });

  it('нижняя граница списка месяцев — DEBT_START', async () => {
    seed();
    render(<MonthPayments />);
    const select = await screen.findByRole('combobox', { name: 'Месяц' });
    const values = within(select).getAllByRole('option').map(o => (o as HTMLOptionElement).value);
    expect(values).toContain(DEBT_START);
    expect(values).not.toContain('2026-08-01');
  });

  it('деньги ушедшего игрока остаются в итоге месяца, а должником он не становится', async () => {
    seed();
    fake.db.players = [...fake.db.players, { id: 'p9', full_name: 'Ушедший Лева', group_id: 'g1', status: 'inactive' }, { id: 'p8', full_name: 'Ушедший Без Денег', group_id: 'g1', status: 'inactive' }];
    fake.db.payments = [...fake.db.payments, { id: 'pay9', player_id: 'p9', amount: 165, paid_on: monthIso() }];
    render(<MonthPayments />);
    expect(await screen.findByText('Ушедший Лева')).toBeInTheDocument();
    expect(screen.queryByText('Ушедший Без Денег')).toBeNull();
    expect(screen.getByText(/внесено 315 ₾ из 660 ₾/)).toBeInTheDocument(); // 100 + 50 + 165 при четырех в группе
  });

  it('списки групп свернуты по умолчанию, поиск раскрывает их', async () => {
    seed();
    const { container } = render(<MonthPayments />);
    await screen.findByText('100 ₾ из 165 ₾');
    const groups = () => [...container.querySelectorAll('details.ks-group')] as HTMLDetailsElement[];
    expect(groups().length).toBeGreaterThan(0);
    expect(groups().every(d => !d.open)).toBe(true);
    fireEvent.change(screen.getByLabelText('Поиск по ФИ'), { target: { value: 'сидор' } });
    expect(groups().every(d => d.open)).toBe(true);
    fireEvent.change(screen.getByLabelText('Поиск по ФИ'), { target: { value: '' } });
    expect(groups().every(d => !d.open)).toBe(true);
  });

  it('«Только должники» прячет оплативших, поиск ищет по фамилии', async () => {
    seed();
    render(<MonthPayments />);
    await screen.findByText('100 ₾ из 165 ₾');
    fireEvent.click(screen.getByRole('switch', { name: 'Только должники' }));
    expect(screen.queryByText('Скидка')).toBeNull();
    fireEvent.change(screen.getByLabelText('Поиск по ФИ'), { target: { value: 'сидор' } });
    expect(screen.getByText('Сидоров Ян')).toBeInTheDocument();
    expect(screen.queryByText('Иванов Петр')).toBeNull();
  });

  it('«Закрыть без оплаты» есть у всех неоплативших, в том числе с нулем, и пишет вид и причину', async () => {
    seed();
    render(<MonthPayments />);
    await screen.findByText('100 ₾ из 165 ₾');
    const btns = screen.getAllByRole('button', { name: 'Закрыть без оплаты' });
    expect(btns).toHaveLength(2); // Иванов: внесено 100 из 165 и игрок с нулем
    fireEvent.click(btns[0]);
    const dlg = within(await screen.findByRole('dialog'));
    fireEvent.change(dlg.getByLabelText(/Вид закрытия/), { target: { value: 'paid_elsewhere' } });
    fireEvent.change(dlg.getByLabelText(/Причина/), { target: { value: 'отдал тренеру наличными' } });
    fireEvent.click(dlg.getByRole('button', { name: 'Закрыть без оплаты' }));
    await waitFor(() => expect(fake.writes('subscriptions', 'upsert')).toEqual([{ player_id: 'p1', month: monthIso(), discount: true, written_off: false, closed_kind: 'paid_elsewhere', closed_reason: 'отдал тренеру наличными' }]));
  });

  it('быстрый платеж: сумма по умолчанию — остаток, запись в журнал', async () => {
    seed();
    render(<MonthPayments />);
    await screen.findByText('100 ₾ из 165 ₾');
    fireEvent.click(screen.getAllByRole('button', { name: 'Внести платеж' })[0]); // Иванов: внесено 100
    expect(screen.getByLabelText(/Сумма/)).toHaveValue('65');
    fireEvent.change(screen.getByLabelText(/^Способ/), { target: { value: 'Наличные' } });
    fireEvent.click(screen.getByRole('button', { name: 'Записать платеж' }));
    await waitFor(() => expect(fake.paymentAdds()).toHaveLength(1));
    expect(fake.paymentAdds()[0]).toMatchObject({ player_id: 'p1', amount: 65, method: 'Наличные' });
  });

  it('нулевая сумма и будущая дата отклоняются без записи', async () => {
    seed();
    render(<MonthPayments />);
    await screen.findByText('100 ₾ из 165 ₾');
    fireEvent.click(screen.getAllByRole('button', { name: 'Внести платеж' })[0]);
    fireEvent.change(screen.getByLabelText(/Сумма/), { target: { value: '0' } });
    fireEvent.change(screen.getByLabelText(/^Способ/), { target: { value: 'Наличные' } });
    fireEvent.click(screen.getByRole('button', { name: 'Записать платеж' }));
    expect(await screen.findByText('Введите сумму (не ноль).')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/Сумма/), { target: { value: '10' } });
    fireEvent.change(screen.getByLabelText('Дата'), { target: { value: '2999-01-05' } });
    fireEvent.change(screen.getByLabelText(/^Способ/), { target: { value: 'Наличные' } });
    fireEvent.click(screen.getByRole('button', { name: 'Записать платеж' }));
    expect(await screen.findByText(/Дата платежа не может быть в будущем/)).toBeInTheDocument();
    expect(fake.paymentAdds()).toHaveLength(0);
  });
});

describe('«Оплаты за месяц»: когда предлагать следующий месяц (#339)', () => {
  const opened = async () => {
    seed();
    fake.db.clubs = [{ id: 'c1' }];
    render(<MonthPayments />);
    await screen.findByRole('combobox', { name: 'Месяц' });
  };

  it('до 22-го открыт текущий месяц', async () => {
    fake.db.club_settings = [];
    await opened();
    await new Promise(r => setTimeout(r, 30));
    expect((screen.getByRole('combobox', { name: 'Месяц' }) as HTMLSelectElement).value).toBe('2026-10-01');
  });

  it('с 22-го по умолчанию предлагается следующий месяц', async () => {
    vi.setSystemTime(new Date(2026, 9, 22, 12, 0, 0));
    fake.db.club_settings = [];
    await opened();
    await waitFor(() => expect((screen.getByRole('combobox', { name: 'Месяц' }) as HTMLSelectElement).value).toBe('2026-11-01'));
  });

  // Условия приемки: docs/PLAYERS_PAY_STATUS_ACCEPTANCE.md, п. 7. Запись 28.11.2026: при открытии с 22-го экран сначала грузил старый месяц, потом новый,
  // и запоздавший ответ за старый месяц оказывался под заголовком нового.
  it('с 22-го данные грузятся один раз за итоговый месяц: запоздавший ответ за прежний не подменяет его', async () => {
    vi.setSystemTime(new Date(2026, 9, 22, 12, 0, 0));
    seed();
    fake.db.payments = [
      { id: 'pay1', player_id: 'p1', amount: 100, paid_on: '2026-10-05' },
      { id: 'pay2', player_id: 'p1', amount: 165, paid_on: '2026-10-25', for_month: '2026-11-01' },
    ];
    fake.db.club_settings = [];
    fake.db.clubs = [{ id: 'c1' }];
    const held = fake.hold('payments'); // первый запрос платежей ждет
    render(<MonthPayments />);
    await waitFor(() => expect((screen.getByRole('combobox', { name: 'Месяц' }) as HTMLSelectElement).value).toBe('2026-11-01'));
    await new Promise(r => setTimeout(r, 30));
    held.release();
    expect(await screen.findByText('165 ₾ из 165 ₾')).toBeInTheDocument();
    await new Promise(r => setTimeout(r, 30));
    expect(screen.queryByText('100 ₾ из 165 ₾')).toBeNull();
    expect(screen.getByText('165 ₾ из 165 ₾')).toBeInTheDocument();
  });

  // Запись 28.11.2026 (запись экрана Павла): при открытии с 22-го выбор месяца на кадр показывал текущий месяц, затем следующий.
  it('с 22-го выбор месяца не показывается, пока настройки грузятся, и сразу появляется на следующем месяце', async () => {
    vi.setSystemTime(new Date(2026, 9, 22, 12, 0, 0));
    seed();
    fake.db.club_settings = [];
    fake.db.clubs = [{ id: 'c1' }];
    const h = fake.hold('club_settings');
    render(<MonthPayments />);
    await new Promise(r => setTimeout(r, 30));
    expect(screen.queryByRole('combobox', { name: 'Месяц' })).toBeNull();
    h.release();
    const select = (await screen.findByRole('combobox', { name: 'Месяц' })) as HTMLSelectElement;
    expect(select.value).toBe('2026-11-01'); // в первом же кадре, без промежуточного текущего месяца
  });

  it('число берется из настроек клуба', async () => {
    vi.setSystemTime(new Date(2026, 9, 22, 12, 0, 0));
    fake.db.club_settings = [{ club_id: 'c1', key: 'payments.nextMonthDay', scope: '', value: '25' }];
    await opened();
    await new Promise(r => setTimeout(r, 30));
    expect((screen.getByRole('combobox', { name: 'Месяц' }) as HTMLSelectElement).value).toBe('2026-10-01');
  });

  it('неверное число показывает предупреждение и оставляет текущий месяц', async () => {
    fake.db.club_settings = [{ club_id: 'c1', key: 'payments.nextMonthDay', scope: '', value: '40' }];
    await opened();
    expect(await screen.findByText(/недопустима: Не больше 31\./)).toBeInTheDocument();
    expect((screen.getByRole('combobox', { name: 'Месяц' }) as HTMLSelectElement).value).toBe('2026-10-01');
  });
});

describe('закрытие без оплаты показывает вид и причину', () => {
  it('Б9: внесена вся цена месяца, старая скидка не показывается', async () => {
    seed();
    fake.db.prices = [{ id: 'jan', group_id: 'g1', kind: 'subscription', amount: 100, valid_from: monthIso(), valid_to: null }];
    fake.db.subscriptions = [
      { id: 'sub1', player_id: 'p1', month: monthIso(), discount: true, written_off: false, closed_kind: 'discount', closed_reason: 'скидка при приеме оплаты в кассе' },
      { id: 'sub3', player_id: 'p3', month: monthIso(), discount: true, written_off: false, closed_kind: 'discount', closed_reason: 'договорились' },
    ];
    render(<MonthPayments />);
    const full = await screen.findByText('100 ₾ из 100 ₾');
    expect(full).toHaveClass('success');
    expect(screen.queryByText(/скидка при приеме оплаты в кассе/)).toBeNull();
    // заплатил меньше цены: скидка и причина остаются
    expect(screen.getByText('Скидка · 50 ₾')).toBeInTheDocument();
    expect(screen.getByText('Причина: договорились')).toBeInTheDocument();
  });
  it('в строке подпись вида и причина вместо «Скидка»', async () => {
    seed();
    fake.db.subscriptions = [{ id: 'sub1', player_id: 'p1', month: monthIso(), discount: true, written_off: false, closed_kind: 'paid_elsewhere', closed_reason: 'отдал тренеру' }];
    render(<MonthPayments />);
    expect(await screen.findByText(/Оплачено вне приложения/)).toBeInTheDocument();
    expect(screen.getByText('Причина: отдал тренеру')).toBeInTheDocument();
  });

  it('заглушка «до 02.11.2026» из миграции 0100 не показывается', async () => {
    seed();
    fake.db.subscriptions = [{ id: 'sub1', player_id: 'p1', month: monthIso(), discount: true, written_off: false, closed_kind: 'discount', closed_reason: 'до 02.11.2026' }];
    render(<MonthPayments />);
    expect(await screen.findByText(/Скидка/)).toBeInTheDocument();
    expect(screen.queryByText(/до 02\.11\.2026/)).not.toBeInTheDocument();
  });
});

// Условия приемки: docs/PAY_PER_VISIT_ACCEPTANCE.md, п. 14
describe('«Оплаты за месяц»: игрок «Платит за визит»', () => {
  it('в месяцах с месяца начала в списке абонементов не показывается; с платежом за месяц остается', async () => {
    seed();
    fake.db.players = [
      { id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'active', pay_mode: 'per_visit', pay_mode_from: monthIso() },
      { id: 'p2', full_name: 'Сидоров Ян', group_id: 'g1', status: 'active' },
      { id: 'p3', full_name: 'Со Скидкой', group_id: 'g1', status: 'active', pay_mode: 'per_visit', pay_mode_from: monthIso() },
    ];
    fake.db.payments = [{ id: 'pay3', player_id: 'p3', amount: 50, paid_on: monthIso() }];
    render(<MonthPayments />);
    expect(await screen.findByText('Сидоров Ян')).toBeInTheDocument();
    expect(screen.queryByText('Иванов Петр')).toBeNull(); // за визит, платежей за месяц нет
    expect(screen.getByText('Со Скидкой')).toBeInTheDocument(); // за визит, но за месяц есть платеж: деньги не прячем
  });
});

// #701: сбой чтения pay_mode не равен «игроков за визит нет»
describe('«Оплаты за месяц»: сбой чтения режима оплаты (#701)', () => {
  const TEXT = 'Не удалось загрузить данные, необходимые для расчета задолженности. Сумма долга временно недоступна.';
  const tile = (name: string) => screen.getByText(name).closest('.ks-tile') as HTMLElement;
  it('сбой: суммы долга «Не рассчитано», внесенные деньги и список остаются, экран не заменен ошибкой', async () => {
    seed();
    const f = failNth('players', 2); // 1-й запрос — список игроков, 2-й — игроки «за визит»
    render(<MonthPayments />);
    expect(await screen.findByText(TEXT)).toBeInTheDocument();
    expect(screen.queryByText('Не удалось загрузить оплаты')).not.toBeInTheDocument();
    expect(within(tile('Ожидается по тарифам')).getByText('Не рассчитано')).toBeInTheDocument();
    expect(within(tile('Должников')).getByText('Не рассчитано')).toBeInTheDocument();
    expect(within(tile('Оплатили')).getByText('Не рассчитано')).toBeInTheDocument();
    expect(within(tile('Внесено')).getByText(/150/)).toBeInTheDocument();
    f.restore();
  });
  it('при сбое строки видны, но абонементный платеж и «Закрыть без оплаты» недоступны; после повтора возвращаются', async () => {
    seed();
    const f = failNth('players', 2);
    render(<MonthPayments />);
    await screen.findByText(TEXT);
    fireEvent.click(await screen.findByText('Иванов Петр').then(el => el.closest('details')!.querySelector('summary')!));
    expect(screen.getByText('Иванов Петр')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Внести платеж' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Закрыть без оплаты' })).toBeNull();
    f.restore();
    fireEvent.click(screen.getByRole('button', { name: 'Повторить загрузку' }));
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Внести платеж' }).length).toBeGreaterThan(0));
    expect(screen.queryByText(TEXT)).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Закрыть без оплаты' }).length).toBeGreaterThan(0);
  });
  it('«Повторить загрузку»: после успеха расчет восстановлен, платежей не создано', async () => {
    seed();
    fake.db.players = [{ id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'active', pay_mode: 'per_visit', pay_mode_from: monthIso() }, ...((fake.db.players as any[]).slice(1))];
    fake.db.payments = [];
    const f = failNth('players', 2);
    render(<MonthPayments />);
    await screen.findByText(TEXT);
    f.restore();
    const before = fake.db.payments.length;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить загрузку' }));
    await screen.findByText('Сидоров Ян');
    expect(screen.queryByText(TEXT)).not.toBeInTheDocument();
    expect(screen.queryByText('Иванов Петр')).toBeNull(); // «за визит», платежей нет: не в списке абонементов
    expect(screen.getByText('Сидоров Ян')).toBeInTheDocument();
    expect(fake.db.payments.length).toBe(before);
  });
});

describe('«Оплаты за месяц»: признак абонемента у группы (#1008, этап 2)', () => {
  it('группа читается с признаком; признак сильнее названия в обе стороны', async () => {
    seed();
    fake.db.groups = [
      { id: 'g1', name: 'U9', has_subscription: false },
      { id: 'gi', name: 'Индивидуальные / вратарские', has_subscription: true },
    ];
    fake.db.players = [
      { id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'active' },
      { id: 'p4', full_name: 'Петров Индивид', group_id: 'gi', status: 'active' },
    ];
    fake.db.payments = fake.db.payments.filter(p => p.player_id === 'p1');
    fake.db.subscriptions = [];
    render(<MonthPayments />);
    expect(await screen.findByText('Петров Индивид')).toBeInTheDocument();
    expect(screen.queryByText('Иванов Петр')).toBeNull();
  });

  it('признак не задан: индивидуальные и вратарские по названию остаются без абонемента', async () => {
    seed();
    fake.db.groups = [{ id: 'g1', name: 'U9', has_subscription: null }, { id: 'gi', name: 'Индивидуальные / вратарские', has_subscription: null }];
    fake.db.players = [
      { id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'active' },
      { id: 'p4', full_name: 'Петров Индивид', group_id: 'gi', status: 'active' },
    ];
    fake.db.payments = fake.db.payments.filter(p => p.player_id === 'p1');
    fake.db.subscriptions = [];
    render(<MonthPayments />);
    expect(await screen.findByText('Иванов Петр')).toBeInTheDocument();
    expect(screen.queryByText('Петров Индивид')).toBeNull();
  });
});

describe('Полнота месячных оплат и повтор загрузки', () => {
  const rows = (n: number) => Array.from({ length: n }, (_, i) => ({
    id: String(i).padStart(5, '0'), player_id: 'p1', amount: 1, paid_on: monthIso(),
  }));

  it('учитывает платежи за пределами старого лимита и их корректировки', async () => {
    seed();
    fake.db.payments = [...rows(5001), { id: 'last', player_id: 'p1', amount: -2, paid_on: monthIso() }];
    render(<MonthPayments />);
    await waitFor(() => expect(screen.getByText('Внесено').closest('.ks-tile')).toHaveTextContent('4 999 ₾'));
  });

  it('находит игрока за первой тысячей и закрытие абонемента на следующей странице', async () => {
    seed();
    fake.db.players.unshift(...Array.from({ length: 1001 }, (_, i) => ({
      id: String(i), status: 'active', full_name: 'А', group_id: 'other',
    })));
    fake.db.subscriptions = [
      ...rows(500).map(({ id }) => ({ id, player_id: id, month: monthIso() })),
      { ...fake.db.subscriptions[0], id: 'last' },
    ];
    render(<MonthPayments />);
    expect(await screen.findByText('Скидка · 50 ₾')).toBeInTheDocument();
    expect(screen.getByText(/внесено 150 ₾ из 495 ₾/)).toBeInTheDocument();
  });

  it.each(['groups', 'prices', 'players', 'payments', 'subscriptions'])('при сбое %s скрывает итоги до успешного повтора', async table => {
    seed();
    fake.db.payments = rows(501);
    const failure = failNth(table, table === 'payments' ? 2 : 1);
    try {
      render(<MonthPayments />);
      await screen.findByText('Не удалось загрузить оплаты');
      expect(screen.queryByText('Внесено')).toBeNull();
      expect(screen.queryByText('Должников')).toBeNull();
    } finally {
      failure.restore();
    }
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText(/внесено 501 ₾ из 495 ₾/)).toBeInTheDocument();
    expect(fake.rpcCalls('payment_add')).toHaveLength(0);
  });

  it('не показывает итог, если оплата ссылается на недоступного игрока', async () => {
    seed();
    fake.db.payments.push({ id: 'missing', player_id: 'unknown', amount: 10, paid_on: monthIso() });
    render(<MonthPayments />);
    await screen.findByText('Не удалось загрузить оплаты');
    expect(screen.queryByText('Внесено')).toBeNull();
    expect(fake.rpcCalls('payment_add')).toHaveLength(0);
  });

  it('после сетевого исключения разрешает повтор и завершает загрузку при пустом списке групп', async () => {
    seed();
    fake.rejectsNext.groups = 'offline';
    fake.db.groups = [];
    render(<MonthPayments />);
    fireEvent.click(await screen.findByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Внесено')).toBeInTheDocument();
  });

  it('принимает решение о следующем месяце по полуночи Тбилиси', async () => {
    vi.setSystemTime(new Date('2026-10-21T20:01:00Z'));
    seed();
    render(<MonthPayments />);
    expect(await screen.findByRole('combobox', { name: 'Месяц' })).toHaveValue('2026-11-01');
  });

  it('не теряет взносы ушедших игроков при нескольких пакетах идентификаторов', async () => {
    seed();
    const past = rows(81).map(({ id }) => ({ id, status: 'inactive', full_name: 'Test ' + id, group_id: 'g1' }));
    fake.db.players.push(...past);
    fake.db.payments = rows(81).map(p => ({ ...p, player_id: p.id }));
    render(<MonthPayments />);
    expect(await screen.findByText('Test 00080')).toBeInTheDocument();
    expect(screen.getByText('Внесено').closest('.ks-tile')).toHaveTextContent('81 ₾');
  });

  it('при сбое второй страницы режимов сохраняет поступления и блокирует расчет долга', async () => {
    seed();
    fake.db.players.push(...rows(501).map(({ id }) => ({
      id, status: 'inactive', pay_mode: 'per_visit', pay_mode_from: '2026-09-01',
    })));
    const failure = failNth('players', 3);
    try {
      render(<MonthPayments />);
      await screen.findByText('Повторить загрузку');
      expect(screen.getByText('Должников').closest('.ks-tile')).toHaveTextContent('Не рассчитано');
      expect(screen.getByText('Внесено').closest('.ks-tile')).toHaveTextContent('150 ₾');
      expect(screen.queryByText('Внести платеж')).toBeNull();
    } finally {
      failure.restore();
    }
  });

  it('запоздалая ошибка старого месяца не заменяет новый отчет', async () => {
    seed();
    const held = fake.hold('payments');
    render(<MonthPayments />);
    const month = await screen.findByRole('combobox', { name: 'Месяц' });
    await waitFor(() => expect(fake.holds.payments).toHaveLength(0));
    fireEvent.change(month, { target: { value: '2026-11-01' } });
    await screen.findByText('Внесено');
    await act(async () => held.release({ error: { message: 'offline' } }));
    expect(month).toHaveValue('2026-11-01');
    expect(screen.getByText('Внесено').closest('.ks-tile')).toHaveTextContent('0 ₾');
    expect(screen.queryByText('Не удалось загрузить оплаты')).toBeNull();
  });
});
