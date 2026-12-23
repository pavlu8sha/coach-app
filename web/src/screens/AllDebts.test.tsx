import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
// @ts-expect-error node:fs в тестах без типов node
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { BRANCHES } from '../lib/branches';
import { useNavState } from '../nav';
import { setLangForTests } from '../i18n';
import { fake } from '../test/fakeSupabase';
import AllDebts, { dueTitle, totalsByKind, type DueRow } from './AllDebts';
import Debtors from './Debtors';

// Условия: docs/CLUB_DUES_ACCEPTANCE.md
const report = (rows: DueRow[]) => ({ count: rows.length, rows });
const row = (x: Partial<DueRow>): DueRow => ({
  player_id: 'p1', full_name: 'Иванов Петр', player_status: 'active', group_name: 'U9', kind: 'sub', ref_id: '2026-11-01',
  detail: 'U9', extra: null, on_date: '2026-11-01', location: 'Isani', home_location: 'Isani', due: 165, paid: 100, debt: 65, ...x,
});
function seed() {
  fake.rpc.club_dues_home_branch = () => report([
    row({}),
    row({ kind: 'camp', ref_id: 'c1', detail: 'Winter Camp', location: 'Surami', on_date: '2026-12-20', due: 300, paid: 100, debt: 200 }),
    row({ player_id: 'p2', full_name: 'Сидоров Ян', group_name: 'U11', home_location: 'Ortachala', kind: 'eq', ref_id: 'e1', detail: 'Форма', location: 'Ortachala', on_date: '2026-10-05', due: 80, paid: 0, debt: 80 }),
    row({ player_id: 'p3', full_name: 'Ушедший Игрок', player_status: 'inactive', group_name: null, home_location: null, kind: 'match', ref_id: 'm1', detail: 'U9 — Динамо', location: null, on_date: '2026-11-10', due: 25, paid: 0, debt: 25 }),
  ]);
}
afterEach(() => setLangForTests(null));

describe('«Все долги» (администратор)', () => {
  it('показывает общий итог, итоги по направлениям и игроков по убыванию долга', async () => {
    seed();
    render(<AllDebts />);
    expect(await screen.findByText('370 ₾')).toBeInTheDocument();
    expect(screen.getByText('Должны: 3 игрока')).toBeInTheDocument();
    expect(fake.rpcCalls('club_dues_home_branch')).toHaveLength(1);
    const names = screen.getAllByText(/Иванов Петр|Сидоров Ян|Ушедший Игрок/).map(e => e.textContent);
    expect(names).toEqual(['Иванов Петр', 'Сидоров Ян', 'Ушедший Игрок']);
    expect(screen.getByText('Бывший')).toBeInTheDocument();
  });

  it('раскрывает обязательства игрока: что, сколько внесено и остаток', async () => {
    seed();
    render(<AllDebts />);
    fireEvent.click((await screen.findAllByText('Подробнее'))[0]);
    expect(screen.getByText('Сборы: Winter Camp · 20.12.2026')).toBeInTheDocument();
    expect(screen.getByText('Внесено 100 ₾ из 300 ₾')).toBeInTheDocument();
    expect(screen.getByText('Внесено 100 ₾ из 165 ₾')).toBeInTheDocument();
  });

  it('фильтры по направлению, группе и филиалу пересчитывают итог', async () => {
    seed();
    render(<AllDebts />);
    await screen.findByText('370 ₾');
    fireEvent.change(screen.getByRole('combobox', { name: 'Направление' }), { target: { value: 'eq' } });
    expect(screen.getAllByText('80 ₾').length).toBeGreaterThan(0);
    expect(screen.queryByText('Иванов Петр')).toBeNull();
    fireEvent.change(screen.getByRole('combobox', { name: 'Направление' }), { target: { value: '' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Группа' }), { target: { value: 'U9' } });
    expect(screen.getAllByText('265 ₾').length).toBeGreaterThan(0);
    fireEvent.change(screen.getByRole('combobox', { name: 'Группа' }), { target: { value: '' } });
    fireEvent.change(screen.getByRole('combobox', { name: 'Филиал' }), { target: { value: 'Isani' } });
    expect(screen.getAllByText('265 ₾').length).toBeGreaterThan(0);
    expect(screen.getByText('200 ₾')).toBeInTheDocument();
    expect(screen.queryByText('Сидоров Ян')).toBeNull();
  });

  it('все направления берут домашний филиал, не место услуги', async () => {
    fake.rpc.club_dues_home_branch = () => report([
      row({ location: null, home_location: '  Исани  ' }),
      row({ kind: 'camp', ref_id: 'c1', location: 'Isani', home_location: '  Исани  ', debt: 200 }),
      row({ kind: 'club_event', ref_id: 'ce1', location: 'Ortachala', home_location: '  Исани  ', debt: 20 }),
      row({ kind: 'extra', ref_id: 'x1', location: 'Исани', home_location: '  Исани  ', debt: 30 }),
      row({ player_id: 'p2', full_name: 'Сидоров Ян', group_name: 'U11', kind: 'extra', ref_id: 'x2', location: 'Зал школы', home_location: null, debt: 5 }),
    ]);
    render(<AllDebts />);
    const select = await screen.findByRole('combobox', { name: 'Филиал' });
    const total = () => within(screen.getByLabelText('Итого'));
    expect(within(select).getAllByRole('option').map(o => o.textContent)).toEqual(['Все филиалы', ...BRANCHES, 'Не определен']);
    expect(total().getByText('320 ₾')).toBeInTheDocument();
    fireEvent.change(select, { target: { value: 'Isani' } });
    expect(total().getByText('315 ₾')).toBeInTheDocument();
    fireEvent.change(select, { target: { value: 'Ortachala' } });
    expect(screen.getByText('Долгов нет')).toBeInTheDocument();
    expect(select).toHaveValue('Ortachala');
    fireEvent.change(select, { target: { value: (within(select).getByRole('option', { name: 'Не определен' }) as HTMLOptionElement).value } });
    expect(total().getAllByText('5 ₾')).toHaveLength(2);
    expect(screen.queryByText('Иванов Петр')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Подробнее' }));
    expect(screen.getByText(/Зал школы/)).toBeInTheDocument();
    expect(fake.rpcCalls('club_dues_home_branch')).toHaveLength(1);
  });

  it('устаревшая площадка в сохраненном фильтре не скрывает долги и не сбрасывает направление', async () => {
    // Записываем в тот же NavStore до открытия экрана, как при повторном входе.
    function Restore() {
      const [, setBranch] = useNavState('ad.branch', '');
      const [, setKind] = useNavState('ad.kind', '');
      return <><button onClick={() => { setBranch('Surami'); setKind('camp'); }}>Восстановить</button><AllDebts /></>;
    }
    seed();
    render(<Restore />);
    fireEvent.click(screen.getByRole('button', { name: 'Восстановить' }));
    expect(await screen.findByRole('combobox', { name: 'Филиал' })).toHaveValue('');
    expect(screen.getByRole('combobox', { name: 'Направление' })).toHaveValue('camp');
    expect(within(screen.getByLabelText('Итого')).getAllByText('200 ₾')).toHaveLength(2);
  });

  it('ошибка загрузки не выглядит как «долгов нет»', async () => {
    fake.rpc.club_dues_home_branch = () => ({ error: { message: 'boom' } });
    render(<AllDebts />);
    expect(await screen.findByRole('button', { name: /Повторить/ })).toBeInTheDocument();
    expect(screen.queryByText('Долгов нет')).toBeNull();
  });

  it('без функции в базе говорит про миграцию 0327', async () => {
    fake.rpc.club_dues_home_branch = () => ({ error: { message: 'Could not find the function public.club_dues_home_branch' } });
    render(<AllDebts />);
    expect(await screen.findByText(/миграция 0327/)).toBeInTheDocument();
  });

  it('пустой ответ — «Долгов нет»', async () => {
    fake.rpc.club_dues_home_branch = () => report([]);
    render(<AllDebts />);
    expect(await screen.findByText('Долгов нет')).toBeInTheDocument();
  });

  it('полный ответ >1000 позиций не теряет долги', async () => {
    fake.rpc.club_dues_home_branch = () => report(Array.from({ length: 1001 }, (_, i) =>
      row({ ref_id: String(i), kind: 'extra', debt: 1, due: 1, paid: 0 })));
    render(<AllDebts />);
    expect(await screen.findByText('позиций: 1001', { exact: false })).toBeInTheDocument();
    expect(within(screen.getByLabelText('Итого')).getAllByText('1 001 ₾')).toHaveLength(2);
  });

  it.each([
    null, [], { count: 2, rows: [row({})] },
    report([row({}), row({})]),
    report([row({}), row({ ref_id: 'another', home_location: 'Ortachala' })]),
    report([row({}), row({ ref_id: 'another', group_name: 'U11' })]),
    report([row({ kind: 'unknown' })]),
    report([row({ ref_id: '' })]),
    report([row({ debt: Number.NaN })]),
    { count: 1, rows: [{ ...row({}), home_location: undefined }] },
  ])('неполный или противоречивый отчет не выглядит нулевым (%j)', async data => {
    fake.rpc.club_dues_home_branch = () => data;
    render(<AllDebts />);
    expect(await screen.findByRole('button', { name: /Повторить/ })).toBeInTheDocument();
    expect(screen.queryByLabelText('Итого')).toBeNull();
    expect(screen.queryByText('Долгов нет')).toBeNull();
    fake.rpc.club_dues_home_branch = () => report([row({})]);
    fireEvent.click(screen.getByRole('button', { name: /Повторить/ }));
    expect(await screen.findByText('Иванов Петр')).toBeInTheDocument();
    expect(fake.rpcCalls('club_dues')).toHaveLength(0);
  });

  it('сетевой сбой разрешает повтор полного запроса', async () => {
    fake.rpc.club_dues_home_branch = () => Promise.reject(new Error('offline'));
    render(<AllDebts />);
    await screen.findByRole('button', { name: /Повторить/ });
    fake.rpc.club_dues_home_branch = () => report([]);
    fireEvent.click(screen.getByRole('button', { name: /Повторить/ }));
    expect(await screen.findByText('Долгов нет')).toBeInTheDocument();
  });

  it('поздний ответ прошлого аккаунта после размонтирования не рисует долги', async () => {
    let release!: (value: unknown) => void;
    fake.rpc.club_dues_home_branch = () => new Promise(resolve => { release = resolve; });
    const old = render(<AllDebts />);
    await waitFor(() => expect(release).toBeTypeOf('function'));
    old.unmount();
    fake.rpc.club_dues_home_branch = () => report([]);
    render(<AllDebts />);
    expect(await screen.findByText('Долгов нет')).toBeInTheDocument();
    await act(async () => release(report([row({})])));
    expect(screen.queryByText('Иванов Петр')).toBeNull();
  });

  it('тот же аккаунт при повторном входе использует новую текущую группу, сохраняя сумму и место услуги', async () => {
    const debt = row({ kind: 'camp', ref_id: 'camp1', detail: 'Winter Camp', location: 'Surami', debt: 200, due: 300, paid: 100 });
    fake.rpc.club_dues_home_branch = () => report([debt]);
    const old = render(<AllDebts />);
    await screen.findByText('Иванов Петр');
    expect(within(screen.getByLabelText('Итого')).getAllByText('200 ₾')).toHaveLength(2);
    fireEvent.change(screen.getByRole('combobox', { name: 'Филиал' }), { target: { value: 'Isani' } });
    old.unmount();
    fake.rpc.club_dues_home_branch = () => report([{ ...debt, group_name: 'U11', home_location: 'Ortachala' }]);
    render(<AllDebts />);
    expect(await screen.findByText('Долгов нет')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'Филиал' }), { target: { value: 'Ortachala' } });
    expect(within(screen.getByLabelText('Итого')).getAllByText('200 ₾')).toHaveLength(2);
    expect(screen.getByText(/U11 · Ortachala/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Подробнее' }));
    expect(screen.getByText('Внесено 100 ₾ из 300 ₾')).toBeInTheDocument();
    expect(fake.calls.filter(c => c.kind !== 'rpc')).toHaveLength(0);
  });

  it('по-английски все подписи на английском', async () => {
    setLangForTests('en');
    seed();
    render(<AllDebts />);
    expect(await screen.findByText('Total outstanding')).toBeInTheDocument();
    expect(screen.getByText('Owing: 3 players')).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Direction' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Всего|Подробнее|Направлени|Сборы|Экипировка/);
  });

  it('вкладка «Все долги» в «Должники» открывает сводку', async () => {
    seed();
    fake.rpc.debtors = () => [];
    fake.db.subscriptions = [];
    fake.db.clubs = [{ id: 'c1' }];
    fake.db.club_settings = [];
    render(<Debtors />);
    fireEvent.click(await screen.findByRole('button', { name: 'Все долги' }));
    expect(await screen.findByText('Всего к получению')).toBeInTheDocument();
  });

  it('итоги по направлениям и подписи строк', () => {
    const rows = [row({}), row({ ref_id: '2026-10-01', on_date: '2026-10-01', debt: 165 }), row({ kind: 'ind', ref_id: 'i1', detail: 'gk', on_date: '2026-11-03', debt: 30 })];
    expect(totalsByKind(rows)).toEqual([{ kind: 'sub', debt: 230, players: 1 }, { kind: 'ind', debt: 30, players: 1 }]);
    expect(dueTitle(rows[2])).toBe('Вратари 03.11.2026');
  });

  it('в экране нет русского текста вне tr() и нет буквы йо', () => {
    const src: string = readFileSync('src/screens/AllDebts.tsx', 'utf8');
    expect(src).not.toMatch(/\u0451/);
    const jsx = src.replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/tr\('(?:[^'\\]|\\.)*'/g, "tr(''").replace(/trn\([^)]*\)/g, '');
    expect(jsx).not.toMatch(/>[^<{]*[А-Яа-я]/);
  });
});
