// @ts-expect-error node:fs в тестах без типов node
import { readFileSync } from 'node:fs';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { NavProvider, NavRoot } from '../nav';
import { today } from '../lib/coach';
import { fake } from '../test/fakeSupabase';
import AdminSection from './AdminSection';
import More from './More';
import OwnerIncome, { lastDay, rowKind } from './OwnerIncome';

// Условия приёмки: docs/acceptance/owner-finance-269-pr-c-2026-12-04.md (Э1–Э14)
const C = 'c1';
const summary = {
  from: '2026-12-01', to: '2026-12-31',
  sources: [
    { club_id: C, source: 'subscription', receipts_count: 2, receipts_sum: 200, reversals_count: 1, reversals_sum: -100, total_sum: 100 },
    { club_id: C, source: 'camp', receipts_count: 2, receipts_sum: 250, reversals_count: 1, reversals_sum: -50, total_sum: 200 },
    { club_id: C, source: 'service', receipts_count: 1, receipts_sum: 105, reversals_count: 0, reversals_sum: 0, total_sum: 105 },
  ],
  paid_flags_without_money: { match: 1, tournament: 0, individual: 2, extra: 0 },
  currency_not_stored: true, branch_unknown: true, legacy_without_recorded_at: 4,
};
const row = (i: number, over: Record<string, unknown> = {}) => ({
  source: 'subscription', source_id: `s${i}`, club_id: C, player_id: `p${i}`, player_name: `Игрок ${i}`, event_id: null, kind: null, op: null,
  direction: 'receipt', amount: 100, paid_on: '2026-12-02', method: 'Наличные', cancels: null, recorded_at: null, ...over,
});
const listOf = (rows: unknown[], total = rows.length) => ({ from: '2026-12-01', to: '2026-12-31', total_count: total, limit: 50, offset: 0, rows });
const setup = (rows: unknown[] = [row(1), row(2, { direction: 'reversal', amount: -100, paid_on: '2026-12-03' })], total = rows.length) => {
  fake.rpc.owner_income_summary = () => summary;
  fake.rpc.owner_income_list = () => listOf(rows, total);
};
const open = (ui = <OwnerIncome />) => render(<NavProvider initial="x"><NavRoot root="x">{ui}</NavRoot></NavProvider>);

describe('Экран «Поступления» владельца', () => {
  it('Э3/Э8: запрашивает сводку и список за текущий месяц, клуб и пользователь не передаются', async () => {
    setup();
    open();
    await screen.findByText('По источникам');
    const from = today().slice(0, 8) + '01';
    expect(fake.rpcCalls('owner_income_summary')[0]).toEqual({ p_from: from, p_to: lastDay(from) });
    expect(fake.rpcCalls('owner_income_list')[0]).toEqual({ p_from: from, p_to: lastDay(from), p_direction: null, p_limit: 50, p_offset: 0 });
    for (const a of [...fake.rpcCalls('owner_income_summary'), ...fake.rpcCalls('owner_income_list')]) {
      expect(Object.keys(a).some(k => /club|user|owner/i.test(k))).toBe(false);
    }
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
    expect(screen.getByText(/Отметок «оплачено» без записи о деньгах за всё время \(не по периоду\): 3 \(матчи 1, турниры 0, индивидуальные 2, дополнительные 0\)/)).toBeInTheDocument();
    expect(screen.getByText(/Старых записей без времени внесения: 4/)).toBeInTheDocument();
  });

  it('Э6: нулевые счётчики не выводятся (кроме валюты и филиала)', async () => {
    fake.rpc.owner_income_summary = () => ({ ...summary, paid_flags_without_money: { match: 0, tournament: 0, individual: 0, extra: 0 }, legacy_without_recorded_at: 0 });
    fake.rpc.owner_income_list = () => listOf([row(1)]);
    open();
    await screen.findByText('Что учтено');
    expect(screen.queryByText(/без записи о деньгах/)).toBeNull();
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
    fireEvent.click(screen.getByRole('tab', { name: 'Период' }));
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
    fireEvent.click(screen.getByRole('tab', { name: 'Период' }));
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

  it('Э8: запрос ещё идёт, период стал некорректным — поздний ответ ничего не показывает', async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>(ok => { release = ok; });
    fake.rpc.owner_income_summary = async () => { await gate; return summary; };
    fake.rpc.owner_income_list = async () => { await gate; return listOf([row(1)]); };
    open();
    fireEvent.click(await screen.findByRole('tab', { name: 'Период' }));
    fireEvent.change(screen.getByLabelText('С'), { target: { value: '2026-12-20' } });
    fireEvent.change(screen.getByLabelText('По'), { target: { value: '2026-12-10' } });
    expect(await screen.findByText('Конец периода раньше начала.')).toBeInTheDocument();
    await act(async () => { release(); await new Promise(r => setTimeout(r, 30)); });
    expect(screen.queryByText('По источникам')).toBeNull();
    expect(screen.queryByText('Игрок 1')).toBeNull();
    expect(document.body.textContent).not.toMatch(/₾/);
  });

  it('Э8: «Показать ещё» в полёте, период стал некорректным — подгруженные строки не появляются', async () => {
    const all = Array.from({ length: 60 }, (_, i) => row(i + 1));
    fake.rpc.owner_income_summary = () => summary;
    let release: () => void = () => {};
    const gate = new Promise<void>(ok => { release = ok; });
    fake.rpc.owner_income_list = async (a: { p_offset: number; p_limit: number }) => {
      if (a.p_offset > 0) await gate;
      return listOf(all.slice(a.p_offset, a.p_offset + a.p_limit), 60);
    };
    open();
    await screen.findByText('Игрок 50');
    fireEvent.click(screen.getByRole('button', { name: 'Показать ещё' }));
    fireEvent.click(screen.getByRole('tab', { name: 'Период' }));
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
    fireEvent.click(screen.getByRole('tab', { name: 'Отмены и возвраты' }));
    await waitFor(() => expect(fake.rpcCalls('owner_income_list').at(-1)).toMatchObject({ p_direction: 'reversal', p_offset: 0 }));
  });

  it('Э9: «Показать ещё» подгружает следующую страницу и прячется, когда всё загружено', async () => {
    const all = Array.from({ length: 53 }, (_, i) => row(i + 1));
    fake.rpc.owner_income_summary = () => summary;
    fake.rpc.owner_income_list = (a: { p_offset: number; p_limit: number }) => listOf(all.slice(a.p_offset, a.p_offset + a.p_limit), 53);
    open();
    await screen.findByText('Игрок 50');
    expect(screen.queryByText('Игрок 51')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Показать ещё' }));
    await screen.findByText('Игрок 53');
    expect(fake.rpcCalls('owner_income_list').at(-1)).toMatchObject({ p_offset: 50 });
    expect(screen.queryByRole('button', { name: 'Показать ещё' })).toBeNull();
  });

  it('Э9: устаревший ответ на прежний фильтр не затирает свежий', async () => {
    fake.rpc.owner_income_summary = () => summary;
    let slow: (v: unknown) => void = () => {};
    let first = true;
    fake.rpc.owner_income_list = (a: { p_direction: string | null }) => {
      if (first) { first = false; return new Promise(ok => { slow = ok; }); }
      return listOf([row(7, { direction: 'reversal', amount: -5, player_name: 'Свежий' })]);
    };
    open();
    fireEvent.click(await screen.findByRole('tab', { name: 'Отмены и возвраты' }));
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
    fake.rpc.owner_income_summary = () => ({ error: { message: 'forbidden', code: '42501' } });
    fake.rpc.owner_income_list = () => ({ error: { message: 'forbidden', code: '42501' } });
    open();
    expect(await screen.findByText('Нет доступа к этому разделу.')).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/₾/);
  });

  it('Э4: ошибка загрузки — понятная фраза, сырой текст базы не показывается', async () => {
    fake.rpc.owner_income_summary = () => ({ error: { message: 'relation "owner_private.grants" does not exist' } });
    fake.rpc.owner_income_list = () => ({ error: { message: 'relation "owner_private.grants" does not exist' } });
    open();
    await screen.findByRole('alert');
    expect(document.body.textContent).not.toMatch(/owner_private|relation/);
  });

  it('Э13: экран не меняет данные и не вызывает ничего, кроме двух RPC', async () => {
    setup();
    open();
    await screen.findByText('По источникам');
    const names = new Set(fake.calls.map(c => `${c.kind}:${c.name}`));
    expect([...names].sort()).toEqual(['rpc:owner_income_list', 'rpc:owner_income_summary']);
    const src = readFileSync('src/screens/OwnerIncome.tsx', 'utf8');
    expect(src).not.toMatch(/\.(insert|update|delete|upsert)\(|\.from\(/);
  });

  it('Э12: раздел открывается через AdminSection и имеет заголовок при загрузке', async () => {
    fake.hang = true;
    const { container } = render(<AdminSection id="owner" groups={[]} onMenuChanged={() => {}} />);
    expect(container.querySelector('h1')?.textContent).toBe('Поступления');
  });
});

describe('«Ещё»: пункт «Поступления» только для владельца', () => {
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
    await screen.findByText('Ещё');
    await waitFor(() => expect(fake.rpcCalls('owner_me')).toHaveLength(1));
    await act(async () => { await new Promise(r => setTimeout(r, 20)); });
    expect(screen.queryByText('Поступления')).toBeNull();
    expect(screen.queryByText('Владелец')).toBeNull();
  });

  it('Э1: при ошибке owner_me пункта нет', async () => {
    fake.rpc.owner_me = () => ({ error: { message: 'not authenticated', code: '42501' } });
    more();
    await screen.findByText('Ещё');
    await act(async () => { await new Promise(r => setTimeout(r, 20)); });
    expect(screen.queryByText('Поступления')).toBeNull();
  });

  it('Э1: раздела нет в «Ещё → Меню» и на нижней панели (список операционных разделов не расширен)', async () => {
    const { SECTIONS } = await import('../lib/adminMenu');
    expect(SECTIONS.some(s => (s.id as string) === 'owner')).toBe(false);
  });

  it('Э12: сохранённый переход в раздел owner допустим для восстановления', async () => {
    const { restorableEntry } = await import('../nav/restore');
    expect(restorableEntry('section', { id: 'owner' })).toBe(true);
    expect(restorableEntry('section', { id: 'нет такого' })).toBe(false);
  });
});
