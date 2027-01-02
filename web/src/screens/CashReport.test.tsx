import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { today } from '../lib/coach';
import { fake } from '../test/fakeSupabase';
import CashReport, { lastDay } from './CashReport';

const report = {
  total: 245,
  by_method: [{ method: 'Наличные', sum: 30 }, { method: 'Перевод', sum: 165 }, { method: 'не указан', sum: 50 }],
  by_staff: [{ staff_id: 'a1', name: 'Гил', sum: -100 }, { staff_id: 'a2', name: 'Дима', sum: 245 }, { staff_id: null, name: 'не указан', sum: 100 }],
  rows: [{ id: 'r1', kind: 'Абонемент', player: 'Аня', amount: 165, paid_on: today(), method: 'Перевод', staff: 'Дима', recorded_at: null, location: 'Исани' }],
};

const pick = (v: string) => fireEvent.change(screen.getByLabelText('Вид оплаты'), { target: { value: v } });

describe('Кассовый отчет', () => {
  beforeEach(() => fake.reset());

  it('запрашивает отчет за сегодня и показывает итоги по способам и сотрудникам', async () => {
    fake.rpc.cash_report = () => ({ data: report, error: null });
    render(<CashReport />);
    await waitFor(() => expect(fake.rpcCalls('cash_report')).toHaveLength(1));
    expect(fake.rpcCalls('cash_report')[0]).toMatchObject({ p_from: today(), p_to: today(), p_location: null, p_method: null });
    await screen.findByText('По сотрудникам');
    expect(screen.getByText('Дима')).toBeInTheDocument();
    // «не указан» есть и в итогах по сотрудникам, и в итогах по способам
    expect(screen.getAllByText('не указан').length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText('Наличные').length).toBeGreaterThan(0);
  });

  it('позволяет выбрать конкретный день', async () => {
    fake.rpc.cash_report = () => ({ data: report, error: null });
    render(<CashReport />);
    await screen.findByText('По сотрудникам');
    fireEvent.click(screen.getByRole('button', { name: 'День' }));
    fireEvent.change(screen.getByLabelText('Дата'), { target: { value: '2026-10-15' } });
    await waitFor(() => expect(fake.rpcCalls('cash_report').at(-1)).toMatchObject({ p_from: '2026-10-15', p_to: '2026-10-15' }));
  });

  it('передает фильтры локации и способа в функцию базы', async () => {
    fake.rpc.cash_report = () => ({ data: report, error: null });
    render(<CashReport />);
    await screen.findByText('По сотрудникам');
    fireEvent.change(screen.getByLabelText('Локация'), { target: { value: 'Isani' } });
    fireEvent.click(screen.getByRole('button', { name: 'Перевод' }));
    await waitFor(() => expect(fake.rpcCalls('cash_report').at(-1)).toMatchObject({ p_location: 'Isani', p_method: 'Перевод' }));
  });

  it('L1/L2: список локаций из справочника филиалов, без запросов к таблицам; выбор передает точное значение, «Все локации» — null', async () => {
    fake.db.groups = [{ location: 'Исани' }, { location: '35-я школа' }];
    fake.db.camps = [{ location: 'Surami' }];
    fake.db.extra_sessions = [{ place: 'Surami Hotel' }];
    fake.rpc.cash_report = () => ({ data: report, error: null });
    render(<CashReport />);
    await screen.findByText('По сотрудникам');
    const sel = screen.getByLabelText('Локация') as HTMLSelectElement;
    expect(sel.tagName).toBe('SELECT');
    expect(Array.from(sel.options).map(o => o.textContent)).toEqual(['Все локации', 'Red Garden', 'Isani', 'Ortachala']);
    expect(fake.calls.filter(c => ['groups', 'camps', 'equipment_orders', 'extra_sessions'].includes(c.name))).toEqual([]);
    fireEvent.change(sel, { target: { value: 'Ortachala' } });
    await waitFor(() => expect(fake.rpcCalls('cash_report').at(-1)).toMatchObject({ p_location: 'Ortachala' }));
    fireEvent.change(sel, { target: { value: '' } });
    await waitFor(() => expect(fake.rpcCalls('cash_report').at(-1)).toMatchObject({ p_location: null }));
  });

  it('L7: операция с разовой площадкой видна при «Все локации», хотя в списке ее нет', async () => {
    fake.rpc.cash_report = () => ({ data: { ...report, rows: [{ ...report.rows[0], location: '35-я школа' }] }, error: null });
    render(<CashReport />);
    expect(await screen.findByText(/35-я школа/)).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: '35-я школа' })).toBeNull();
  });

  it('период: поля «С» и «По» стоят в паре равных колонок', async () => {
    fake.rpc.cash_report = () => ({ data: report, error: null });
    render(<CashReport />);
    await screen.findByText('По сотрудникам');
    fireEvent.click(screen.getByRole('button', { name: 'Период' }));
    expect(screen.getByLabelText('С').closest('.ks-pair')).toBe(screen.getByLabelText('По').closest('.ks-pair'));
  });

  it('L4/L5: вид «Сбор» и пункт «Без сборов» оставляют нужные операции и пересчитывают итоги, которые сходятся', async () => {
    const rows = [
      { id: 'a', kind: 'Абонемент', player: 'Аня', amount: 100, paid_on: today(), method: 'Наличные', staff: 'Дима', recorded_at: null, location: 'Isani' },
      { id: 'b', kind: 'Сбор', player: 'Боря', amount: 300, paid_on: today(), method: 'Перевод', staff: 'Гил', recorded_at: null, location: 'Surami' },
      { id: 'c', kind: 'Сбор', player: 'Вера', amount: -50, paid_on: today(), method: 'Перевод', staff: 'Дима', recorded_at: null, location: 'Surami' },
    ];
    fake.rpc.cash_report = () => ({ data: { total: 350, by_method: [{ method: 'Наличные', sum: 100 }, { method: 'Перевод', sum: 250 }], by_staff: [{ staff_id: 'x', name: 'Гил', sum: 300 }, { staff_id: 'y', name: 'Дима', sum: 50 }], rows }, error: null });
    render(<CashReport />);
    await screen.findByText('По сотрудникам');
    expect(screen.getByText('Аня')).toBeInTheDocument();
    pick('Сбор');
    expect(screen.queryByText('Аня')).toBeNull();
    expect(screen.getByText('Боря')).toBeInTheDocument();
    expect(screen.getByText('Вера')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: /250/ })).toBeInTheDocument(); // итог 300 - 50
    expect(screen.getByText('Операции').parentElement).toHaveTextContent('2');
    pick('__nocamps');
    expect(screen.getByText('Аня')).toBeInTheDocument();
    expect(screen.queryByText('Боря')).toBeNull();
    expect(screen.getByRole('heading', { level: 2, name: /100/ })).toBeInTheDocument();
    pick('');
    expect(screen.getByRole('heading', { level: 2, name: /350/ })).toBeInTheDocument();
    // запрос в базу от фильтра вида не меняется
    expect(new Set(fake.rpcCalls('cash_report').map(a => JSON.stringify(a))).size).toBe(1);
  });

  it('L2: выбор филиала уходит в отчет названием справочника (старые написания приводит canonicalLocation, см. branches.test)', async () => {
    fake.rpc.cash_report = () => ({ data: report, error: null });
    render(<CashReport />);
    await screen.findByText('По сотрудникам');
    expect((screen.getByLabelText('Локация') as HTMLSelectElement).value).toBe('');
    fireEvent.change(screen.getByLabelText('Локация'), { target: { value: 'Isani' } });
    await waitFor(() => expect(fake.rpcCalls('cash_report').at(-1)).toMatchObject({ p_location: 'Isani' }));
  });

  it('L5: два сотрудника с одним именем: фильтр вида недоступен, суммы не склеиваются', async () => {
    const rows = [
      { id: 'a', kind: 'Абонемент', player: 'Аня', amount: 100, paid_on: today(), method: 'Наличные', staff: 'Дима', recorded_at: null, location: 'Isani' },
      { id: 'b', kind: 'Сбор', player: 'Боря', amount: 300, paid_on: today(), method: 'Перевод', staff: 'Дима', recorded_at: null, location: 'Surami' },
    ];
    fake.rpc.cash_report = () => ({ data: { total: 400, by_method: [{ method: 'Наличные', sum: 100 }, { method: 'Перевод', sum: 300 }], by_staff: [{ staff_id: 'x', name: 'Дима', sum: 100 }, { staff_id: 'y', name: 'Дима', sum: 300 }], rows }, error: null });
    render(<CashReport />);
    await screen.findByText('По сотрудникам');
    expect(screen.getByLabelText('Вид оплаты')).toBeDisabled();
    expect(screen.getByText(/Фильтр по виду недоступен/)).toBeInTheDocument();
    expect(screen.getByText('Аня')).toBeInTheDocument(); // показано все, как на сервере
    expect(screen.getAllByText('Дима')).toHaveLength(2); // два сотрудника в итогах, суммы раздельные (100 и 300)
    expect(screen.getAllByText('100 ₾').length).toBeGreaterThan(0);
    expect(screen.getAllByText('300 ₾').length).toBeGreaterThan(0);
  });

  it('показывает ошибку, если отчет не открылся', async () => {
    fake.rpc.cash_report = () => ({ data: null, error: { message: 'forbidden' } });
    render(<CashReport />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText('По сотрудникам')).not.toBeInTheDocument();
  });
});

const mkRow = (id: string, kind: string, player: string, amount: number, staff = 'Дима', method = 'Наличные') => ({ id, kind, player, amount, paid_on: today(), method, staff, recorded_at: null, location: 'Isani' });
const kindsReport = () => {
  const rows = [mkRow('a', 'Абонемент', 'Аня', 100), mkRow('b', 'Индивидуальное', 'Боря', 50, 'Гил', 'Перевод'), mkRow('c', 'Индивидуальное', 'Вера', -20, 'Дима', 'Перевод'), mkRow('d', 'Сбор', 'Глеб', 300, 'Гил', 'Перевод')];
  return { total: 430, by_method: [{ method: 'Наличные', sum: 100 }, { method: 'Перевод', sum: 330 }], by_staff: [{ staff_id: 'x', name: 'Гил', sum: 350 }, { staff_id: 'y', name: 'Дима', sum: 80 }], rows };
};

describe('Кассовый отчет: вид оплаты (#920)', () => {
  beforeEach(() => fake.reset());
  const options = () => Array.from((screen.getByLabelText('Вид оплаты') as HTMLSelectElement).options).map(o => o.textContent);

  it('K1/K2/K9: один список «Вид оплаты» рядом с локацией; суммы видов в пунктах; индивидуальное одной строкой; нет рядов кнопок и дублей', async () => {
    fake.rpc.cash_report = () => ({ data: kindsReport(), error: null });
    render(<CashReport />);
    await screen.findByText('По сотрудникам');
    const sel = screen.getByLabelText('Вид оплаты') as HTMLSelectElement;
    expect(sel.tagName).toBe('SELECT');
    expect(sel.closest('.ks-pair')).toBe(screen.getByLabelText('Локация').closest('.ks-pair'));
    expect(sel.value).toBe('');
    expect(options().map(t => t?.replace(/\s/g, ' '))).toEqual(['Все виды', 'Без сборов', 'Абонемент · 100 ₾', 'Индивидуальное · 30 ₾', 'Сбор · 300 ₾']);
    expect(screen.queryByRole('group', { name: 'Что показывать' })).toBeNull();
    expect(screen.queryByRole('group', { name: 'Вид оплаты' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'По видам' })).toBeNull();
    expect(screen.getByRole('heading', { level: 2, name: /430/ })).toBeInTheDocument();
  });

  it('K3: выбор вида оставляет его операции, итоги по способам и сотрудникам пересчитаны; «Все виды» возвращает все', async () => {
    fake.rpc.cash_report = () => ({ data: kindsReport(), error: null });
    render(<CashReport />);
    await screen.findByText('По сотрудникам');
    pick('Индивидуальное');
    expect(screen.queryByText('Аня')).toBeNull();
    expect(screen.queryByText('Глеб')).toBeNull();
    expect(screen.getByText('Боря')).toBeInTheDocument();
    expect(screen.getByText('Вера')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: /30 ₾/ })).toBeInTheDocument();
    expect(screen.getByText('Операции').parentElement).toHaveTextContent('2');
    expect(screen.getAllByText('30 ₾').length).toBeGreaterThan(1); // итог и «Перевод» (50 − 20)
    pick('');
    expect(screen.getByText('Аня')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: /430/ })).toBeInTheDocument();
  });

  it('K4: «Без сборов» убирает сборы и оставляет остальное; пункт есть только если в отчете есть сборы', async () => {
    fake.rpc.cash_report = () => ({ data: kindsReport(), error: null });
    render(<CashReport />);
    await screen.findByText('По сотрудникам');
    pick('__nocamps');
    expect(screen.queryByText('Глеб')).toBeNull();
    expect(screen.getByText('Аня')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: /130 ₾/ })).toBeInTheDocument(); // 430 − 300
    cleanup();
    const noCamps = kindsReport();
    noCamps.rows = noCamps.rows.filter(x => x.kind !== 'Сбор');
    fake.rpc.cash_report = () => ({ data: noCamps, error: null });
    render(<CashReport />);
    await screen.findByText('По сотрудникам');
    expect(options()).not.toContain('Без сборов');
  });

  it('K5: выбранного вида нет в новых данных (сменили период): как «Все виды»', async () => {
    fake.rpc.cash_report = (a: { p_from: string }) => ({ data: a.p_from === '2026-10-01' ? { ...kindsReport(), rows: kindsReport().rows.filter(x => x.kind === 'Абонемент') } : kindsReport(), error: null });
    render(<CashReport />);
    await screen.findByText('По сотрудникам');
    pick('Сбор');
    fireEvent.click(screen.getByRole('button', { name: 'Месяц' }));
    fireEvent.change(screen.getByLabelText('Месяц'), { target: { value: '2026-10-01' } });
    await waitFor(() => expect(screen.queryByText('Глеб')).toBeNull());
    expect((screen.getByLabelText('Вид оплаты') as HTMLSelectElement).value).toBe('');
    expect(screen.getByText('Аня')).toBeInTheDocument();
  });

  it('K8: смена вида не создает новых запросов', async () => {
    fake.rpc.cash_report = () => ({ data: kindsReport(), error: null });
    render(<CashReport />);
    await screen.findByText('По сотрудникам');
    pick('Сбор');
    pick('');
    expect(fake.rpcCalls('cash_report')).toHaveLength(1);
  });

  it('K6: за период платежей нет', async () => {
    fake.rpc.cash_report = () => ({ data: { total: 0, by_method: [], by_staff: [], rows: [] }, error: null });
    render(<CashReport />);
    expect(await screen.findByText('За период платежей нет')).toBeInTheDocument();
    expect(options()).toEqual(['Все виды']);
  });

  it('K7: тезки-сотрудники: список вида отключен, показано все; без тезок доступен', async () => {
    const r = kindsReport();
    r.by_staff = [{ staff_id: 'x', name: 'Дима', sum: 350 }, { staff_id: 'y', name: 'Дима', sum: 80 }];
    fake.rpc.cash_report = () => ({ data: r, error: null });
    render(<CashReport />);
    await screen.findByText('По сотрудникам');
    expect(screen.getByLabelText('Вид оплаты')).toBeDisabled();
    expect(screen.getByText('Глеб')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: /430/ })).toBeInTheDocument();
    cleanup();
    fake.rpc.cash_report = () => ({ data: kindsReport(), error: null });
    render(<CashReport />);
    await screen.findByText('По сотрудникам');
    expect(screen.getByLabelText('Вид оплаты')).toBeEnabled();
  });
});

describe('Кассовый отчет: календарный месяц (#921)', () => {
  beforeEach(() => fake.reset());

  it('M1/M2: «Месяц» дает выбор месяца; границы — 1-е и последнее число', async () => {
    fake.rpc.cash_report = () => ({ data: report, error: null });
    render(<CashReport />);
    await screen.findByText('По сотрудникам');
    fireEvent.click(screen.getByRole('button', { name: 'Месяц' }));
    const sel = screen.getByLabelText('Месяц') as HTMLSelectElement;
    expect(sel.value).toBe(today().slice(0, 8) + '01');
    fireEvent.change(sel, { target: { value: '2026-10-01' } });
    await waitFor(() => expect(fake.rpcCalls('cash_report').at(-1)).toMatchObject({ p_from: '2026-10-01', p_to: '2026-10-31' }));
    fireEvent.change(sel, { target: { value: '2026-09-01' } });
    await waitFor(() => expect(fake.rpcCalls('cash_report').at(-1)).toMatchObject({ p_from: '2026-09-01', p_to: '2026-09-30' }));
  });

  it('M3/M4: итог месяца включает индивидуальное один раз; пустой месяц показывает «За период платежей нет»', async () => {
    fake.rpc.cash_report = (a: { p_from: string }) => ({ data: a.p_from === '2026-10-01' ? kindsReport() : { total: 0, by_method: [], by_staff: [], rows: [] }, error: null });
    render(<CashReport />);
    await screen.findByText('По сотрудникам');
    fireEvent.click(screen.getByRole('button', { name: 'Месяц' }));
    fireEvent.change(screen.getByLabelText('Месяц'), { target: { value: '2026-10-01' } });
    await screen.findByText('Боря');
    expect(Array.from((screen.getByLabelText('Вид оплаты') as HTMLSelectElement).options).map(o => o.textContent?.replace(/\s/g, ' '))).toContain('Индивидуальное · 30 ₾');
    expect(screen.getByRole('heading', { level: 2, name: /430/ })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Месяц'), { target: { value: '2026-09-01' } });
    expect(await screen.findByText('За период платежей нет')).toBeInTheDocument();
  });

  it('M5: «День» и «Сегодня» работают как раньше', async () => {
    fake.rpc.cash_report = () => ({ data: report, error: null });
    render(<CashReport />);
    await screen.findByText('По сотрудникам');
    fireEvent.click(screen.getByRole('button', { name: 'Месяц' }));
    fireEvent.click(screen.getByRole('button', { name: 'Сегодня' }));
    await waitFor(() => expect(fake.rpcCalls('cash_report').at(-1)).toMatchObject({ p_from: today(), p_to: today() }));
    expect(screen.queryByLabelText('Месяц')).toBeNull();
  });
});

describe('lastDay: последнее число месяца (#921)', () => {
  it.each([
    ['2026-09-01', '2026-09-30'], ['2026-10-01', '2026-10-31'], ['2026-12-01', '2026-12-31'],
    ['2027-02-01', '2027-02-28'], ['2028-02-01', '2028-02-29'], ['2100-02-01', '2100-02-28'],
  ])('%s → %s', (from, to) => expect(lastDay(from)).toBe(to));
});

// Условия: docs/acceptance/cash-desk-fixes-2026-12-15.md (П7)
describe('Кассовый отчет: порядок внесения (14.12)', () => {
  beforeEach(() => fake.reset());
  const row = (id: string, player: string, recorded_at: string | null, paid_on = today()) => ({ id, kind: 'Абонемент', player, amount: 10, paid_on, method: 'Наличные', staff: 'Павел', recorded_at, location: null });

  it('П7: последние внесенные сверху, без времени в конце; у строки время внесения', async () => {
    // сервер отдает по дате оплаты, а внутри дня по времени; внесенная задним числом оплата оказывалась среди старых
    const rows = [row('a', 'Аня', null), row('b', 'Боря', `${today()}T05:00:00Z`), row('c', 'Вера', `${today()}T14:30:00Z`), row('d', 'Глеб', `${today()}T09:15:00Z`)];
    fake.rpc.cash_report = () => ({ data: { total: 40, by_method: [{ method: 'Наличные', sum: 40 }], by_staff: [{ staff_id: 'x', name: 'Павел', sum: 40 }], rows }, error: null });
    render(<CashReport />);
    await screen.findByText('Операции');
    const names = ['Вера', 'Глеб', 'Боря', 'Аня'].map(n => screen.getByText(n));
    for (let i = 1; i < names.length; i++) expect(names[i - 1].compareDocumentPosition(names[i]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText('18:30 · Абонемент · Наличные · Павел')).toBeInTheDocument();
    expect(screen.getByText('Абонемент · Наличные · Павел')).toBeInTheDocument(); // импорт без времени
  });

  it('П7: внесенная не в день оплаты показывает дату внесения; за период видна дата оплаты', async () => {
    const rows = [row('a', 'Аня', '2026-10-03T06:40:00Z', '2026-10-01'), row('b', 'Боря', '2026-10-02T10:00:00Z', '2026-10-02')];
    fake.rpc.cash_report = () => ({ data: { total: 20, by_method: [], by_staff: [], rows }, error: null });
    render(<CashReport />);
    fireEvent.click(screen.getByRole('button', { name: 'Период' }));
    fireEvent.change(screen.getByLabelText('С'), { target: { value: '2026-10-01' } });
    fireEvent.change(screen.getByLabelText('По'), { target: { value: '2026-10-05' } });
    expect(await screen.findByText('01.10.2026 · внесено 03.10.2026 10:40 · Абонемент · Наличные · Павел')).toBeInTheDocument();
    const a = screen.getByText('Аня'); const b = screen.getByText('Боря');
    expect(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy(); // Аню внесли позже Бори
  });
});

it('#1016: после фильтра по виду неизвестный способ входит только в свой итог и общую сумму', async () => {
  const rows = ['Наличные', 'Перевод', 'не указан', 'Наличные'].map((method, i) => ({
    ...report.rows[0], id: String(i), method, amount: [100, 50, 37, -10][i],
  }));
  fake.rpc.cash_report = () => ({ ...report, total: 177, rows, by_method: [
    { method: 'Наличные', sum: 90 }, { method: 'Перевод', sum: 50 }, { method: 'не указан', sum: 37 },
  ] });
  render(<CashReport />);
  await screen.findByText('По сотрудникам');
  pick('Абонемент');
  expect(screen.getByRole('heading', { level: 2, name: /177/ })).toBeInTheDocument();
  for (const [method, amount] of [['Наличные', '90'], ['Перевод', '50'], ['не указан', '37']]) {
    expect(screen.getByText(method, { selector: '.ks-tile b' }).closest('.ks-tile')).toHaveTextContent(amount + ' ₾');
  }
});

describe('#1325: гость сбора в отчете кассы', () => {
  it('подписан «(гость)», игрок без пометки', async () => {
    fake.reset();
    const r = { kind: 'Сбор', amount: 10, paid_on: today(), method: 'Наличные', staff: 'Дима', recorded_at: null, location: null };
    fake.rpc.cash_report = () => ({ data: { ...report, rows: [{ ...r, id: 'g', player: 'Нино', guest: true }, { ...r, id: 'p', player: 'Аня', guest: false }] }, error: null });
    render(<CashReport />);
    expect(await screen.findByText('Нино (гость)')).toBeInTheDocument();
    expect(screen.getByText('Аня')).toBeInTheDocument();
  });
});
