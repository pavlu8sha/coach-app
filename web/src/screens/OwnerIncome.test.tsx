// @ts-expect-error node:fs в тестах без типов node
import { readFileSync } from 'node:fs';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { NavProvider, NavRoot } from '../nav';
import { today } from '../lib/coach';
import { fake } from '../test/fakeSupabase';
import { setLangForTests } from '../i18n';
import AdminSection from './AdminSection';
import More from './More';
import OwnerIncome, { lastDay, previousPeriod, rowKind } from './OwnerIncome';

// Условия приемки: docs/acceptance/owner-finance-269-pr-c-2026-12-04.md (Э1–Э14)
const C = 'c1';
const summary = {
  from: '2026-12-01', to: '2026-12-31',
  sources: [
    { club_id: C, source: 'subscription', receipts_count: 2, receipts_sum: 200, reversals_count: 1, reversals_sum: -100, total_sum: 100 },
    { club_id: C, source: 'camp', receipts_count: 2, receipts_sum: 250, reversals_count: 1, reversals_sum: -50, total_sum: 200 },
    { club_id: C, source: 'service', receipts_count: 1, receipts_sum: 105, reversals_count: 0, reversals_sum: 0, total_sum: 105 },
  ],
  paid_flags_without_money: { match: 1, tournament: 0, individual: 2, extra: 0, visit: 1, own_visit: 0 },
  paid_flags_info: {
    match: { count: 1, sum: 30 }, tournament: { count: 0, sum: 0 }, individual: { count: 2, sum: 50 }, extra: { count: 0, sum: 0 },
    visit: { count: 1, sum: 20 }, own_visit: { count: 0, sum: 0 }, total: { count: 4, sum: 100 },
  },
  currency_not_stored: true, branch_unknown: true, legacy_without_recorded_at: 4,
};
const row = (i: number, over: Record<string, unknown> = {}) => ({
  source: 'subscription', source_id: `s${i}`, club_id: C, player_id: `p${i}`, player_name: `Игрок ${i}`, event_id: null, kind: null, op: null,
  direction: 'receipt', amount: 100, paid_on: '2026-12-02', method: 'Наличные', cancels: null, recorded_at: null, ...over,
});
const listOf = (rows: unknown[], total = rows.length) => ({ from: '2026-12-01', to: '2026-12-31', total_count: total, limit: 50, offset: 0, rows });
const setup = (rows: unknown[] = [row(1), row(2, { direction: 'reversal', amount: -100, paid_on: '2026-12-03' })], total = rows.length) => {
  fake.rpc.owner_income_month_summary = () => summary;
  fake.rpc.owner_income_list = () => listOf(rows, total);
};
const open = (ui = <OwnerIncome />) => render(<NavProvider initial="x"><NavRoot root="x">{ui}</NavRoot></NavProvider>);

describe('Экран «Поступления» владельца', () => {
  it('Э3/Э8: запрашивает сводку и список за текущий месяц, клуб и пользователь не передаются', async () => {
    setup();
    open();
    await screen.findByText('По источникам');
    const from = today().slice(0, 8) + '01';
    expect(fake.rpcCalls('owner_income_month_summary')[0]).toEqual({ p_month: from });
    expect(fake.rpcCalls('owner_income_summary')).toHaveLength(0);
    expect(fake.rpcCalls('owner_income_list')[0]).toEqual({ p_from: from, p_to: lastDay(from), p_direction: null, p_limit: 50, p_offset: 0 });
    for (const a of [...fake.rpcCalls('owner_income_month_summary'), ...fake.rpcCalls('owner_income_list')]) {
      expect(Object.keys(a).some(k => /club|user|owner/i.test(k))).toBe(false);
    }
  });

  it('#1153: сводка месяца и произвольного периода показывают разные суммы, журнал остается по дате платежа', async () => {
    setup([row(1, { player_name: 'Оплатил январь в декабре' })]);
    fake.rpc.owner_income_summary = () => ({ ...summary, sources: [summary.sources[1]] });
    open();
    await screen.findByText('По источникам');
    expect(screen.getByText('Поступления 200 ₾ · возвраты -100 ₾')).toBeInTheDocument();
    expect(screen.getByText('Оплатил январь в декабре')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Период' }));
    await waitFor(() => expect(screen.queryByText('Поступления 200 ₾ · возвраты -100 ₾')).toBeNull());
    expect(await screen.findByText('Поступления 250 ₾ · возвраты -50 ₾')).toBeInTheDocument();
    expect(screen.getByText('Оплатил январь в декабре')).toBeInTheDocument();
    expect(fake.rpcCalls('owner_income_summary')).toHaveLength(1);
  });

  it('4б: прочие поступления показаны отдельным блоком и не входят в суммы родителей; без них блока нет', async () => {
    setup();
    fake.rpc.owner_other_income_list = () => ({ total_sum: 300, items: [{ id: 'o1', received_on: today().slice(0, 8) + '05', amount: 300, source: 'Спонсор Альфа', target_name: null }] });
    open();
    await screen.findByText('Спонсор Альфа');
    expect(screen.getByText('Прочие поступления')).toBeTruthy();
    expect(screen.getByText(/в суммы платежей родителей ниже не входят/)).toBeTruthy();
    expect(fake.rpcCalls('owner_other_income_list')[0]).toMatchObject({ p_include_voided: false });
  });

  it('4б: пустой журнал прочих поступлений или сбой его запроса экран «Поступления» не ломает', async () => {
    setup();
    fake.rpc.owner_other_income_list = () => ({ data: null, error: { message: 'network' } });
    open();
    await screen.findByRole('heading', { name: 'Поступления', level: 1 });
    await waitFor(() => expect(fake.rpcCalls('owner_other_income_list').length).toBeGreaterThan(0));
    expect(screen.queryByText('Прочие поступления')).toBeNull();
  });

  it('Э4: пока данные грузятся — заголовок есть, пустого состояния и нулевых сумм нет', async () => {
    fake.hang = true;
    const { container } = open();
    await act(async () => { await new Promise(r => setTimeout(r, 30)); });
    expect(container.querySelector('h1')?.textContent).toBe('Поступления');
    expect(container.querySelector('.ks-empty')).toBeNull();
    expect(container.textContent).not.toMatch(/0 ₾|нет поступлений/i);
  });

  it('Э5: поступления и отмены показаны отдельными числами, разбивка по источникам', async () => {
    setup();
    open();
    await screen.findByText('По источникам');
    const tiles = document.querySelector('.ks-tiles')!;
    expect(within(tiles as HTMLElement).getByText('Поступления').parentElement?.textContent).toContain('555');
    expect(within(tiles as HTMLElement).getByText('Отмены и возвраты').parentElement?.textContent).toContain('-150');
    expect(screen.getByText('Абонементы')).toBeInTheDocument();
    expect(screen.getByText('Сборы')).toBeInTheDocument();
    expect(screen.getByText('Взносы за матчи')).toBeInTheDocument();
    expect(screen.getByText('Услуги')).toBeInTheDocument();
    // итог = поступления + отмены (555 - 150 = 405)
    expect(document.querySelector('h2.ks-list-head')?.textContent).toContain('405');
  });

  it('Э6: честно говорит, чего данные не знают (валюта, филиал, отметки без денег, старые записи)', async () => {
    setup();
    open();
    await screen.findByText('Что учтено');
    expect(screen.getByText(/Валюта в данных не хранится/)).toBeInTheDocument();
    expect(screen.getByText(/разбивки по филиалам нет/)).toBeInTheDocument();
    // #1025 PR-1: шесть видов с числом и суммой, общий итог, подпись «не деньги»
    expect(screen.getByText(/Исторические отметки «оплачено» без записи о деньгах за все время \(не по периоду\): 4 на 100/)).toBeInTheDocument();
    expect(screen.getByText(/не подтвержденные поступления.*в суммы и графики не входят/)).toBeInTheDocument();
    const kinds = screen.getByRole('list', { name: 'Исторические отметки по видам' });
    expect(within(kinds).getAllByRole('listitem')).toHaveLength(6);
    expect(within(kinds).getByText(/Матчи: 1/)).toBeInTheDocument();
    expect(within(kinds).getByText(/Индивидуальные: 2/)).toBeInTheDocument();
    expect(within(kinds).getByText(/Доп\. посещения: 1/)).toBeInTheDocument();
    expect(within(kinds).getByText(/Оплата за визит: 0/)).toBeInTheDocument();
    expect(screen.getByText(/Старых записей без времени внесения: 4/)).toBeInTheDocument();
  });

  it('Э6: нулевые счетчики не выводятся (кроме валюты и филиала)', async () => {
    fake.rpc.owner_income_month_summary = () => ({ ...summary, paid_flags_without_money: { match: 0, tournament: 0, individual: 0, extra: 0, visit: 0, own_visit: 0 }, paid_flags_info: undefined, legacy_without_recorded_at: 0 });
    fake.rpc.owner_income_list = () => listOf([row(1)]);
    open();
    await screen.findByText('Что учтено');
    expect(screen.queryByText(/без записи о деньгах/)).toBeNull();
    expect(screen.queryByRole('list', { name: 'Исторические отметки по видам' })).toBeNull();
    expect(screen.queryByText(/без времени внесения/)).toBeNull();
    expect(screen.getByText(/Валюта в данных не хранится/)).toBeInTheDocument();
  });

  it('Э7: строка списка — игрок, вид, дата, способ; отмена помечена; комментариев и автора нет', async () => {
    setup([row(1, { source: 'camp', kind: 'booking' }), row(2, { source: 'service', kind: 'equipment', direction: 'reversal', amount: -80 })]);
    open();
    await screen.findByText('Игрок 1');
    expect(screen.getByText(/Сбор · бронь · 02\.12/)).toBeInTheDocument();
    expect(screen.getByText(/Экипировка/)).toBeInTheDocument();
    expect(screen.getByText(/Отмена · Экипировка/)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/recorded_by|comment|комментар/i);
  });

  it('Э7: подписи видов', () => {
    expect(rowKind(row(1, { source: 'subscription' }) as any)).toBe('Абонемент');
    expect(rowKind(row(1, { source: 'camp', kind: 'refund' }) as any)).toBe('Сбор · возврат');
    expect(rowKind(row(1, { source: 'match' }) as any)).toBe('Взнос за матч');
    expect(rowKind(row(1, { source: 'tournament' }) as any)).toBe('Взнос за турнир');
    expect(rowKind(row(1, { source: 'service', kind: 'individual' }) as any)).toBe('Индивидуальное');
    expect(rowKind(row(1, { source: 'service', kind: 'extra' }) as any)).toBe('Доп. занятие');
  });

  it('Э8: свой период; конец раньше начала и период длиннее 400 дней на сервер не уходят', async () => {
    setup();
    open();
    await screen.findByText('По источникам');
    fireEvent.click(screen.getByRole('button', { name: 'Период' }));
    const n0 = fake.rpcCalls('owner_income_summary').length;
    fireEvent.change(screen.getByLabelText('С'), { target: { value: '2026-12-20' } });
    fireEvent.change(screen.getByLabelText('По'), { target: { value: '2026-12-10' } });
    expect(await screen.findByText('Конец периода раньше начала.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('С'), { target: { value: '2024-01-01' } });
    fireEvent.change(screen.getByLabelText('По'), { target: { value: '2026-12-31' } });
    expect(await screen.findByText(/Период не длиннее 400 дней/)).toBeInTheDocument();
    await act(async () => { await new Promise(r => setTimeout(r, 20)); });
    const calls = fake.rpcCalls('owner_income_summary').slice(n0);
    expect(calls.every(c => c.p_from <= c.p_to && (Date.parse(c.p_to) - Date.parse(c.p_from)) / 86400000 <= 400)).toBe(true);
  });

  it('Э8: после загрузки данных переход к некорректному периоду убирает суммы и операции', async () => {
    setup();
    open();
    await screen.findByText('По источникам');
    fireEvent.click(screen.getByRole('button', { name: 'Период' }));
    fireEvent.change(screen.getByLabelText('С'), { target: { value: '2026-12-20' } });
    fireEvent.change(screen.getByLabelText('По'), { target: { value: '2026-12-10' } });
    expect(await screen.findByText('Конец периода раньше начала.')).toBeInTheDocument();
    expect(screen.queryByText('По источникам')).toBeNull();
    expect(screen.queryByText('Игрок 1')).toBeNull();
    expect(document.body.textContent).not.toMatch(/₾/);
    // и длинный период (больше 400 дней) тоже ничего не показывает
    fireEvent.change(screen.getByLabelText('С'), { target: { value: '2024-01-01' } });
    fireEvent.change(screen.getByLabelText('По'), { target: { value: '2026-12-31' } });
    expect(await screen.findByText(/Период не длиннее 400 дней/)).toBeInTheDocument();
    expect(screen.queryByText('По источникам')).toBeNull();
    expect(document.body.textContent).not.toMatch(/₾/);
  });

  it('Э8: запрос еще идет, период стал некорректным — поздний ответ ничего не показывает', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>(ok => { release = ok; });
    fake.rpc.owner_income_month_summary = async () => { await gate; return summary; };
    fake.rpc.owner_income_list = async () => { await gate; return listOf([row(1)]); };
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Период' }));
    fireEvent.change(screen.getByLabelText('С'), { target: { value: '2026-12-20' } });
    fireEvent.change(screen.getByLabelText('По'), { target: { value: '2026-12-10' } });
    expect(await screen.findByText('Конец периода раньше начала.')).toBeInTheDocument();
    await act(async () => { release(); await new Promise(r => setTimeout(r, 30)); });
    expect(screen.queryByText('По источникам')).toBeNull();
    expect(screen.queryByText('Игрок 1')).toBeNull();
    expect(document.body.textContent).not.toMatch(/₾/);
  });

  it('Э8: «Показать еще» в полете, период стал некорректным — подгруженные строки не появляются', async () => {
    const all = Array.from({ length: 60 }, (_, i) => row(i + 1));
    fake.rpc.owner_income_month_summary = () => summary;
    let release: () => void = () => {};
    const gate = new Promise<void>(ok => { release = ok; });
    fake.rpc.owner_income_list = async (a: { p_offset: number; p_limit: number }) => {
      if (a.p_offset > 0) await gate;
      return listOf(all.slice(a.p_offset, a.p_offset + a.p_limit), 60);
    };
    open();
    await screen.findByText('Игрок 50');
    fireEvent.click(screen.getByRole('button', { name: 'Показать еще' }));
    fireEvent.click(screen.getByRole('button', { name: 'Период' }));
    fireEvent.change(screen.getByLabelText('С'), { target: { value: '2026-12-20' } });
    fireEvent.change(screen.getByLabelText('По'), { target: { value: '2026-12-10' } });
    await screen.findByText('Конец периода раньше начала.');
    await act(async () => { release(); await new Promise(r => setTimeout(r, 30)); });
    expect(screen.queryByText('Игрок 55')).toBeNull();
    expect(screen.queryByText('Игрок 1')).toBeNull();
  });

  it('Э9: фильтр «Отмены и возвраты» уходит на сервер и список грузится с начала', async () => {
    setup();
    open();
    await screen.findByText('По источникам');
    fireEvent.click(screen.getByRole('button', { name: 'Отмены и возвраты' }));
    await waitFor(() => expect(fake.rpcCalls('owner_income_list').at(-1)).toMatchObject({ p_direction: 'reversal', p_offset: 0 }));
  });

  it('Э9: «Показать еще» подгружает следующую страницу и прячется, когда все загружено', async () => {
    const all = Array.from({ length: 53 }, (_, i) => row(i + 1));
    fake.rpc.owner_income_month_summary = () => summary;
    fake.rpc.owner_income_list = (a: { p_offset: number; p_limit: number }) => listOf(all.slice(a.p_offset, a.p_offset + a.p_limit), 53);
    open();
    await screen.findByText('Игрок 50');
    expect(screen.queryByText('Игрок 51')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Показать еще' }));
    await screen.findByText('Игрок 53');
    expect(fake.rpcCalls('owner_income_list').at(-1)).toMatchObject({ p_offset: 50 });
    expect(screen.queryByRole('button', { name: 'Показать еще' })).toBeNull();
  });

  it('Э9: устаревший ответ на прежний фильтр не затирает свежий', async () => {
    fake.rpc.owner_income_month_summary = () => summary;
    let slow: (v: unknown) => void = () => {};
    let first = true;
    fake.rpc.owner_income_list = (a: { p_direction: string | null }) => {
      if (first) { first = false; return new Promise(ok => { slow = ok; }); }
      return listOf([row(7, { direction: 'reversal', amount: -5, player_name: 'Свежий' })]);
    };
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Отмены и возвраты' }));
    await screen.findByText('Свежий');
    await act(async () => { slow(listOf([row(8, { player_name: 'Устаревший' })])); await new Promise(r => setTimeout(r, 20)); });
    expect(screen.queryByText('Устаревший')).toBeNull();
    expect(screen.getByText('Свежий')).toBeInTheDocument();
  });

  it('Э10: пустой период — пустое состояние только после ответа сервера', async () => {
    setup([]);
    open();
    expect(await screen.findByText('За период поступлений нет')).toBeInTheDocument();
  });

  it('Э2: отказ сервера — «Нет доступа» без сумм', async () => {
    fake.rpc.owner_income_month_summary = () => ({ error: { message: 'forbidden', code: '42501' } });
    fake.rpc.owner_income_list = () => ({ error: { message: 'forbidden', code: '42501' } });
    open();
    expect(await screen.findByText('Нет доступа к этому разделу.')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/₾/);
  });

  it('Э4: ошибка загрузки — понятная фраза, сырой текст базы не показывается', async () => {
    fake.rpc.owner_income_month_summary = () => ({ error: { message: 'relation "owner_private.grants" does not exist' } });
    fake.rpc.owner_income_list = () => ({ error: { message: 'relation "owner_private.grants" does not exist' } });
    open();
    await screen.findByRole('alert');
    expect(document.body.textContent).not.toMatch(/owner_private|relation/);
  });

  it('Э13: экран не меняет данные и не вызывает ничего, кроме трех RPC owner_income_*', async () => {
    setup();
    open();
    await screen.findByText('По источникам');
    const names = new Set(fake.calls.map(c => `${c.kind}:${c.name}`));
    expect([...names].sort()).toEqual(['rpc:owner_income_breakdown', 'rpc:owner_income_list', 'rpc:owner_income_month_summary', 'rpc:owner_income_services', 'rpc:owner_income_subscriptions', 'rpc:owner_other_income_list']);
    const src = readFileSync('src/screens/OwnerIncome.tsx', 'utf8');
    expect(src).not.toMatch(/\.(insert|update|delete|upsert)\(|\.from\(/);
  });

  it('Э12: раздел открывается через AdminSection и имеет заголовок при загрузке', async () => {
    fake.hang = true;
    const { container } = render(<AdminSection id="owner" groups={[]} onMenuChanged={() => {}} />);
    expect(container.querySelector('h1')?.textContent).toBe('Поступления');
  });
});

describe('«Еще»: пункт «Поступления» только для владельца', () => {
  const more = () => render(
    <NavProvider initial="more"><NavRoot root="more"><More groups={[]} bar={[]} onMenuChanged={() => {}} /></NavRoot></NavProvider>,
  );

  it('Э1: владелец видит пункт и открывает экран', async () => {
    fake.rpc.owner_me = () => ({ is_owner: true, club_ids: [C] });
    setup();
    more();
    fireEvent.click(await screen.findByText('Поступления'));
    expect(await screen.findByText('По источникам')).toBeInTheDocument();
  });

  it('Э1: без роли владельца (ответ false) пункта нет', async () => {
    fake.rpc.owner_me = () => ({ is_owner: false, club_ids: [] });
    more();
    await screen.findByText('Еще');
    await waitFor(() => expect(fake.rpcCalls('owner_me')).toHaveLength(1));
    await act(async () => { await new Promise(r => setTimeout(r, 20)); });
    expect(screen.queryByText('Поступления')).toBeNull();
    expect(screen.queryByText('Владелец')).toBeNull();
  });

  it('Э1: при ошибке owner_me пункта нет', async () => {
    fake.rpc.owner_me = () => ({ error: { message: 'not authenticated', code: '42501' } });
    more();
    await screen.findByText('Еще');
    await act(async () => { await new Promise(r => setTimeout(r, 20)); });
    expect(screen.queryByText('Поступления')).toBeNull();
  });

  it('Э1: раздела нет в «Еще → Меню» и на нижней панели (список операционных разделов не расширен)', async () => {
    const { SECTIONS } = await import('../lib/adminMenu');
    expect(SECTIONS.some(s => (s.id as string) === 'owner')).toBe(false);
  });

  it('Э12: сохраненный переход в раздел owner допустим для восстановления', async () => {
    const { restorableEntry } = await import('../nav/restore');
    expect(restorableEntry('section', { id: 'owner' })).toBe(true);
    expect(restorableEntry('section', { id: 'нет такого' })).toBe(false);
  });
});

// Условия приемки: docs/acceptance/owner-finance-269-pr-d-2026-12-04.md (Р10–Р13, раздел «Разрезы»)
const sl = (rc: number, rs: number, vc: number, vs: number) => ({ receipts_count: rc, receipts_sum: rs, reversals_count: vc, reversals_sum: vs, total_sum: rs + vs });
const bdata = (over: Record<string, unknown> = {}) => ({
  from: '2026-12-01', to: '2026-12-31', currency_not_stored: true, branch_unknown: true,
  by_location: [
    { club_id: C, location: 'Isani', ...sl(2, 300, 0, 0) },
    { club_id: C, location: 'isani ', ...sl(1, 100, 0, 0) },
    { club_id: C, location: null, ...sl(1, 50, 1, -20) },
  ],
  by_group: [
    { club_id: C, group_id: 'g1', group_name: 'U9 Isani', ...sl(2, 300, 0, 0) },
    { club_id: C, group_id: null, group_name: null, ...sl(2, 150, 1, -20) },
  ],
  by_method: [{ method: 'Наличные', ...sl(2, 300, 0, 0) }, { method: 'не указан', ...sl(2, 150, 1, -20) }],
  by_week: [{ week_start: '2026-11-30', ...sl(3, 400, 0, 0) }, { week_start: '2026-12-07', ...sl(1, 50, 1, -20) }],
  current: { receipts_sum: 450, reversals_sum: -20, total_sum: 430 },
  previous: { from: '2026-11-01', to: '2026-11-30', receipts_sum: 300, reversals_sum: 0, total_sum: 300 },
  ...over,
});

describe('Экран «Поступления»: разрезы (PR-D)', () => {
  it('Р12: вызывает owner_income_breakdown с прошлым календарным месяцем, клуб и пользователь не передаются', async () => {
    setup();
    fake.rpc.owner_income_breakdown = () => bdata();
    open();
    await screen.findByText('Прошлый период');
    const from = today().slice(0, 8) + '01';
    const c = fake.rpcCalls('owner_income_breakdown')[0] as Record<string, string>;
    expect(c.p_from).toBe(from);
    expect(c.p_to).toBe(lastDay(from));
    expect(c.p_prev_to < from).toBe(true);
    expect(c.p_prev_from.endsWith('-01')).toBe(true);
    expect(Object.keys(c).some(k => /club|user|owner/i.test(k))).toBe(false);
  });

  it('Р12: пока данные грузятся блока «Разрезы» нет', async () => {
    fake.hang = true;
    const { container } = open();
    await act(async () => { await new Promise(r => setTimeout(r, 30)); });
    expect(container.textContent).not.toMatch(/Филиалы|Недели|Способ оплаты/);
  });

  it('Р10: сравнение — разница и процент считает экран; при нулевой базе «нет данных»', async () => {
    setup();
    fake.rpc.owner_income_breakdown = () => bdata();
    open();
    await screen.findByText('Прошлый период');
    expect(screen.getByText(/Разница: \+.*130.*\(\+43%\)/)).toBeInTheDocument();
  });
  it('Р10: нулевая прошлая база — процент не показывается', async () => {
    setup();
    fake.rpc.owner_income_breakdown = () => bdata({ previous: { from: '2026-11-01', to: '2026-11-30', receipts_sum: 0, reversals_sum: 0, total_sum: 0 } });
    open();
    await screen.findByText(/процент: нет данных/);
  });
  it('Р10: если сервер не вернул previous, блока сравнения нет', async () => {
    setup();
    fake.rpc.owner_income_breakdown = () => bdata({ previous: null });
    open();
    await screen.findByText('Филиалы');
    expect(screen.queryByText('Прошлый период')).toBeNull();
  });

  it('Р5/Р11: филиалы сводятся к справочнику, «Филиал не определен» отдельной строкой с пояснением', async () => {
    setup();
    fake.rpc.owner_income_breakdown = () => bdata();
    open();
    await screen.findByText('Филиалы');
    expect(screen.getByText('Isani')).toBeInTheDocument();      // два написания слились в одну строку
    expect(screen.getAllByText('Isani')).toHaveLength(1);
    expect(screen.getByText('Филиал не определен')).toBeInTheDocument();
    expect(screen.getByText(/группы абонемента того месяца, за который платят/)).toHaveTextContent('на момент приема платежа');
    expect(screen.getByText(/группы абонемента того месяца/)).toHaveTextContent('При оплате вперед, пока абонемента нет, берется текущая группа игрока');
    expect(screen.queryByText(/по текущей группе игрока/)).toBeNull();
    expect(screen.getByText(/без сохраненной группы абонемента/)).toHaveTextContent('старые записи на матчи, турниры, мероприятия');
    expect(screen.getByText(/без сохраненной группы абонемента/)).toHaveTextContent('записи ребенка без группы');
  });
  it('#1572: пояснения филиала абонемента и неопределенного филиала на EN и KA по правилу месяца абонемента', async () => {
    try {
      setLangForTests('en');
      setup();
      fake.rpc.owner_income_breakdown = () => bdata();
      open();
      await screen.findByText(/subscription group for the month being paid/);
      expect(screen.queryByText(/current branch/)).toBeNull();
      expect(screen.getByText(/no saved subscription group/)).toHaveTextContent('older match, tournament, event');
    } finally { setLangForTests('ru'); }
  });
  it('#1572: пояснения на грузинском', async () => {
    try {
      setLangForTests('ka');
      setup();
      fake.rpc.owner_income_breakdown = () => bdata();
      open();
      await screen.findByText(/იმ თვის აბონემენტის ჯგუფის ფილიალს/);
      expect(screen.queryByText(/მოთამაშის მიმდინარე ჯგუფით/)).toBeNull();
      expect(screen.getByText(/შენახული აბონემენტის ჯგუფის გარეშე/)).toBeInTheDocument();
    } finally { setLangForTests('ru'); }
  });
  it('Р11: если во всех строках филиала нет, экран пишет, что филиалов в данных нет', async () => {
    setup();
    fake.rpc.owner_income_breakdown = () => bdata({ by_location: [{ club_id: C, location: null, ...sl(4, 450, 1, -20) }] });
    open();
    await screen.findByText(/Филиалов в данных нет/);
  });

  it('Р6/Р7/Р8/Р9: группы, способы оплаты, недели; доли считает экран из чисел сервера', async () => {
    setup();
    fake.rpc.owner_income_breakdown = () => bdata();
    open();
    await screen.findByText('Группы');
    expect(screen.getByText('U9 Isani')).toBeInTheDocument();
    expect(screen.getByText('Без группы')).toBeInTheDocument();
    expect(screen.getByText('Наличные')).toBeInTheDocument();
    expect(screen.getByText('не указан')).toBeInTheDocument();
    expect(screen.getByText(/Неделя с 30/)).toBeInTheDocument();
    expect(screen.getByText(/Неделя с 07/)).toBeInTheDocument();
    expect(screen.getAllByText(/70% от итога/).length).toBeGreaterThan(0);   // 300 / 430
    expect(screen.getAllByText(/возвраты .*-20/).length).toBeGreaterThan(0);
  });

  it('Р12: при отказе разреза сводка и операции остаются, блока разрезов нет', async () => {
    setup();
    fake.rpc.owner_income_breakdown = () => ({ error: { message: 'boom', code: 'XX000' } });
    open();
    await screen.findByText('По источникам');
    await screen.findByText(/Разрезы сейчас недоступны/);
    expect(screen.queryByText('Филиалы')).toBeNull();
    expect(screen.getByText(/разбивки по филиалам нет/)).toBeInTheDocument();
  });

  it('Р12: breakdown отвергнут (сетевой сбой), сводка и операции остаются', async () => {
    setup();
    fake.rpc.owner_income_breakdown = () => { throw new Error('network down'); };
    open();
    await screen.findByText('По источникам');
    await screen.findByText(/Разрезы сейчас недоступны/);
    expect(screen.queryByText(/Не получилось|ошибка/i)).toBeNull();
    expect(screen.getByText('Игрок 1')).toBeInTheDocument();
  });

  it('Р12: previousPeriod — месяц и произвольный период', () => {
    expect(previousPeriod('month', '2026-03-01', '2026-03-31')).toEqual({ from: '2026-02-01', to: '2026-02-28' });
    expect(previousPeriod('month', '2026-01-01', '2026-01-31')).toEqual({ from: '2025-12-01', to: '2025-12-31' });
    expect(previousPeriod('custom', '2026-12-08', '2026-12-14')).toEqual({ from: '2026-12-01', to: '2026-12-07' });
    expect(previousPeriod('custom', '2026-12-10', '2026-12-10')).toEqual({ from: '2026-12-09', to: '2026-12-09' });
  });

  it('Р13: виды услуг «Доп. посещение», «Оплата за визит», «Мероприятие»', () => {
    const r = (kind: string) => rowKind({ source: 'service', source_id: 'x', club_id: C, player_name: null, kind, direction: 'receipt', amount: 1, paid_on: '2026-12-01', method: null });
    expect(r('visit')).toBe('Доп. посещение');
    expect(r('own_visit')).toBe('Оплата за визит');
    expect(r('event')).toBe('Мероприятие');
  });
  it('А6: блок «Абонементы за месяц»: плитки, статусы, пояснение; запрос за выбранный месяц без клуба', async () => {
    setup();
    fake.rpc.owner_income_subscriptions = () => ({ month: today().slice(0, 8) + '01', count: 3, due_sum: 450, paid_sum: 230, paid_count: 1, partial_count: 1, unpaid_count: 1, closed_count: 1, other_paid_sum: 40, paid_in_month_for_other_sum: 150, paid_for_month_outside_sum: 150 });
    render(<NavProvider initial="x"><NavRoot root="x"><OwnerIncome /></NavRoot></NavProvider>);
    await screen.findByText(/^Абонементы за /);
    const subscription = screen.getByRole('region', { name: 'За месяц абонемента' });
    expect(within(subscription).getByText('230 ₾')).toBeInTheDocument();
    const payments = await screen.findByRole('region', { name: 'По дате оплаты' });
    expect(within(payments).getByRole('heading', { level: 2 })).toHaveTextContent('По дате оплаты');
    expect(within(payments).queryByText('230 ₾')).toBeNull();
    expect(within(payments).getByText(/учитывается дата платежа/)).toBeInTheDocument();
    expect(fake.rpcCalls('owner_income_subscriptions')[0]).toEqual({ p_month: today().slice(0, 8) + '01' });
    expect(screen.getByText('Оплачено полностью')).toBeTruthy();
    expect(screen.getByText('Не оплачено')).toBeTruthy();
    expect(screen.getByText('Закрыто вручную (скидка, списание или оплата вне приложения)')).toBeTruthy();
    expect(screen.queryByText(/без оплаты/)).toBeNull(); // paid_elsewhere не выдается за «без оплаты»
    expect(screen.getByText(/Внесено в этом месяце за другие месяцы: 150 ₾; за этот месяц внесено в другие месяцы: 150 ₾/)).toBeTruthy();
  });

  it('А6: сбой блока абонементов не прячет остальной экран', async () => {
    setup();
    fake.rpc.owner_income_subscriptions = () => ({ data: null, error: { message: 'boom' } });
    render(<NavProvider initial="x"><NavRoot root="x"><OwnerIncome /></NavRoot></NavProvider>);
    await screen.findByText(/Абонементы за месяц сейчас недоступны/);
    expect(screen.getByText('Поступления', { selector: 'h1' })).toBeTruthy();
  });

  const kind = (o: Partial<Record<string, number>> = {}) => ({ count: 0, due_sum: 0, paid_sum: 0, paid_count: 0, partial_count: 0, unpaid_count: 0, ...o });
  it('С7: блок «Занятия за месяц»: плитки по видам, статусы, пояснение; запрос за выбранный месяц', async () => {
    setup();
    const m = today().slice(0, 8) + '01';
    fake.rpc.owner_income_services = () => ({ month: m, individual: kind({ count: 3, due_sum: 150, paid_sum: 65, paid_count: 1, partial_count: 1, unpaid_count: 1 }), extra: kind(), paid_in_month_for_other_sum: 90, paid_for_month_outside_sum: 50 });
    render(<NavProvider initial="x"><NavRoot root="x"><OwnerIncome /></NavRoot></NavProvider>);
    await screen.findByText(/^Занятия за /);
    expect(fake.rpcCalls('owner_income_services')[0]).toEqual({ p_month: m });
    expect(screen.getByText('Индивидуальные')).toBeTruthy();
    expect(screen.queryByText('Дополнительные')).toBeNull(); // вид без занятий не показывается
    expect(screen.getByText(/Внесено в этом месяце за занятия других месяцев: 90 ₾; за занятия этого месяца внесено в другие месяцы: 50 ₾/)).toBeTruthy();
  });

  it('С7: без занятий в месяце блока нет, пустых нулей тоже', async () => {
    setup();
    fake.rpc.owner_income_services = () => ({ month: today().slice(0, 8) + '01', individual: kind(), extra: kind(), paid_in_month_for_other_sum: 0, paid_for_month_outside_sum: 0 });
    render(<NavProvider initial="x"><NavRoot root="x"><OwnerIncome /></NavRoot></NavProvider>);
    await waitFor(() => expect(fake.rpcCalls('owner_income_services').length).toBe(1));
    await screen.findByText('По источникам');
    expect(screen.queryByText(/^Занятия за /)).toBeNull();
  });

  it('С7: сбой блока занятий не прячет остальной экран', async () => {
    setup();
    fake.rpc.owner_income_services = () => ({ data: null, error: { message: 'boom' } });
    render(<NavProvider initial="x"><NavRoot root="x"><OwnerIncome /></NavRoot></NavProvider>);
    await screen.findByText(/Занятия за месяц сейчас недоступны/);
    expect(screen.getByText('Поступления', { selector: 'h1' })).toBeTruthy();
  });
});

it('#1325: оплата гостя сбора в журнале подписана «(гость)», запись без имени и игрок без пометки', async () => {
  setup([row(1, { source: 'camp', player_id: null, player_name: 'Нино' }), row(2), row(3, { source: 'camp', player_id: null, player_name: null })]);
  open();
  expect(await screen.findByText('Нино (гость)')).toBeInTheDocument();
  expect(screen.getByText('Игрок 2')).toBeInTheDocument();
  expect(screen.getByText('Без имени')).toBeInTheDocument();
});
