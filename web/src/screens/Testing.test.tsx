import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { setLangForTests } from '../i18n';
import { decimal, testingAuthEvent, type Catalog, type Definition, type Sheet } from '../lib/testing';
import { fake } from '../test/fakeSupabase';
import Sessions from './Sessions';
import PlayerProgress from './PlayerProgress';

const group = { id: 'g1', name: 'Test squad' };
const def: Definition = { id: 'd1', name: 'Control square', unit: 's', protocol: '1 lap' };
const sample = () => ({
  id: 's1', name: def.name, unit: def.unit, protocol: def.protocol, definition_id: def.id, test_date: '2026-01-03',
  revision: 0, published: false, can_publish: true, rows: ['Alpha', 'Bravo', 'Charlie', 'Delta'].map((full_name, i) => ({
    full_name, player_id: String(i), skipped: false, reason: null, value: null, previous_date: i === 0 ? '2025-11-22' : null, previous_value: i === 0 ? '0' : null,
  })),
}) satisfies Sheet;
function seed(definitions: Definition[] = [def]) {
  const sheet: Sheet = sample();
  const catalog: Catalog = { definitions, sheets: [] };
  fake.rpc.testing_groups = () => [group];
  fake.rpc.testing_catalog = () => catalog;
  fake.rpc.testing_create_definition = a => {
    const id = 'd' + (definitions.length + 1);
    definitions.push({ id, name: a.p_name, unit: a.p_unit, protocol: a.p_protocol }); return id;
  };
  fake.rpc.testing_open = a => {
    const d = definitions.find(d => d.id === a.p_definition)!;
    Object.assign(sheet, { definition_id: d.id, name: d.name, unit: d.unit, protocol: d.protocol, test_date: a.p_date });
    if (!catalog.sheets.length) catalog.sheets.push(sheet); return sheet.id;
  };
  fake.rpc.testing_sheet = () => structuredClone(sheet);
  fake.rpc.testing_save = a => {
    if (a.p_revision !== sheet.revision) return { error: { code: '40001', message: 'stale revision' } };
    for (const update of a.p_rows) Object.assign(sheet.rows.find(r => r.player_id === update.player_id)!, update);
    return ++sheet.revision;
  };
  fake.rpc.testing_publish = () => { sheet.published = true; return null; };
  fake.rpc.testing_history = ({ p_player }) => sheet.published ? sheet.rows.filter(r => r.player_id === p_player && r.value != null)
    .map(r => ({ definition_id: sheet.definition_id, name: sheet.name, unit: sheet.unit, protocol: sheet.protocol, test_date: sheet.test_date, value: r.value })) : [];
  return sheet;
}
const start = async () => {
  render(<Sessions groups={[group]} />);
  fireEvent.click(await screen.findByRole('button', { name: 'Тестирования' }));
};
const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));
const fill = (name: string, value: string) => fireEvent.change(screen.getByLabelText(name), { target: { value } });
const row = (name: string) => within(screen.getByRole('region', { name }));
const enter = (name: string, value: string) => fireEvent.change(row(name).getByRole('textbox', { name: /Результат/ }), { target: { value } });
const open = async () => {
  await start(); await click('Открыть ведомость'); await screen.findByText('Alpha');
};
beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
afterEach(() => { setLangForTests(null); });

it('from staff entry: two custom definitions, past date, explicit zero / comma / skipped / blank; save, reopen and publish; own history only', async () => {
  seed([]);
  await start();
  for (const [name, unit, protocol] of [['Gate touches', 'count', '30 seconds'], ['Control square', 's', '1 lap']]) {
    await click('Создать тест');
    fill('Название теста', name); fill('Единица измерения', unit); fill('Методика, условия и попытки (необязательно)', protocol);
    await click('Сохранить тест');
    await waitFor(() => expect(screen.getByLabelText('Тест')).toHaveDisplayValue([name, unit, protocol].join(' · ')));
  }
  fill('Дата тестирования', '2026-01-03'); await click('Открыть ведомость');
  await screen.findByText('Alpha');
  expect(fake.rpcCalls('testing_open')).toEqual([{ p_group: 'g1', p_definition: 'd2', p_date: '2026-01-03' }]);
  expect(row('Alpha').getByText(/Предыдущий результат: 0 s/)).toBeInTheDocument();
  enter('Alpha', '0'); enter('Bravo', '12,75'); fireEvent.click(row('Charlie').getByLabelText('Пропуск'));
  fireEvent.change(row('Charlie').getByLabelText('Причина пропуска (необязательно)'), { target: { value: 'No attempt' } });
  await click('Сохранить черновик'); await screen.findByText('Черновик сохранен. Семьи его не видят.');
  expect(fake.rpcCalls('testing_save')[0].p_rows).toEqual([
    { player_id: '0', value: '0', reason: null, skipped: false }, { player_id: '1', value: '12.75', reason: null, skipped: false },
    { player_id: '2', value: null, reason: 'No attempt', skipped: true }, { player_id: '3', value: null, reason: null, skipped: false },
  ]);
  const family = render(<PlayerProgress playerId="0" />);
  await screen.findByText('Опубликованных результатов пока нет.'); family.unmount();
  await click('Назад'); await click('Control square · s · 1 lap 03.01.2026 · Черновик');
  await screen.findByText('Alpha'); expect(row('Alpha').getByRole('textbox')).toHaveValue('0');
  expect(row('Charlie').getByLabelText('Пропуск')).toBeChecked();
  await click('Проверить и опубликовать'); await click('Отмена'); expect(fake.rpcCalls('testing_publish')).toHaveLength(0);
  await click('Проверить и опубликовать'); await click('Опубликовать');
  expect(await screen.findByText('Опубликованную ведомость нельзя редактировать.')).toBeInTheDocument();
  expect(fake.rpcCalls('testing_publish')).toEqual([{ p_sheet: 's1', p_revision: 1 }]);
  expect(screen.queryByRole('textbox')).toBeNull();
  render(<PlayerProgress playerId="0" />);
  const history = within(await screen.findByRole('region', { name: 'История тестирований' }));
  await history.findByText('Control square: 0 s'); expect(history.queryByText(/12.75|No attempt|Bravo/)).toBeNull();
});

it('validation and permissions: skip-only is a draft, nonpublisher cannot publish', async () => {
  const sheet = seed(); sheet.can_publish = false;
  await open(); enter('Alpha', '-1');
  expect(screen.getByRole('button', { name: 'Сохранить черновик' })).toBeDisabled();
  fireEvent.click(row('Alpha').getByLabelText('Пропуск'));
  await click('Сохранить черновик'); await screen.findByText('Черновик сохранен. Семьи его не видят.');
  expect(screen.queryByRole('button', { name: 'Проверить и опубликовать' })).toBeNull();
});

it('does not turn a stale save into publication: preserves local edits and requires fresh sheet', async () => {
  const sheet = seed(); await open(); enter('Alpha', '7'); sheet.revision++; sheet.rows[0].value = '9';
  await click('Сохранить черновик');
  await screen.findByRole('alert'); expect(row('Alpha').getByRole('textbox')).toHaveValue('7');
  expect(screen.queryByRole('button', { name: 'Проверить и опубликовать' })).toBeNull();
  await click('Загрузить ведомость заново');
  await waitFor(() => expect(row('Alpha').getByRole('textbox')).toHaveValue('9'));
});

it('account and player switches hide history immediately and ignore old responses', async () => {
  let release!: (x: unknown) => void;
  fake.rpc.testing_history = ({ p_player }) => p_player === 'old' ? new Promise(r => { release = r; }) : [];
  const view = render(<PlayerProgress playerId="old" />);
  await waitFor(() => expect(fake.rpcCalls('testing_history')).toHaveLength(1));
  view.rerender(<PlayerProgress playerId="new" />);
  await screen.findByText('Опубликованных результатов пока нет.');
  await act(async () => release([{ definition_id: 'd1', name: 'Old value', unit: 's', value: 3, test_date: '2026-01-01' }]));
  expect(screen.queryByText(/Old value/)).toBeNull();
  fake.rpc.testing_history = () => [{ definition_id: 'd2', name: 'Private tally', unit: 'x', value: '0', test_date: '2026-01-02' }];
  act(() => testingAuthEvent('SIGNED_IN', { user: { id: 'A' } }));
  await screen.findByText('Private tally: 0 x');
  act(() => testingAuthEvent('SIGNED_OUT', null));
  expect(screen.queryByText(/Private tally/)).toBeNull();
  await screen.findByText('Недостаточно прав для этого действия.');
  act(() => testingAuthEvent('SIGNED_IN', { user: { id: 'next' } }));
});

it('exact decimal limits and both separators; empty is never zero', () => {
  expect(['', '0', '001,230000', '999999999999.000001', '-1', '1e3', '0.0000001', '1234567890123'].map(decimal)).toEqual([null, '0', '1.23', '999999999999.000001', undefined, undefined, undefined, undefined]);
});

it('filters existing sheets by date without changing the date for a new sheet', async () => {
  seed();
  fake.rpc.testing_catalog = () => ({ definitions: [def], sheets: ['2026-01-03', '2026-01-02', '2026-01-02']
    .map((test_date, i) => ({ ...sample(), id: String(i), test_date })) });
  await start();
  const filter = await screen.findByLabelText('Фильтр по дате');
  const day = screen.getByLabelText('Дата тестирования') as HTMLInputElement;
  const original = day.value;
  expect(within(filter).getAllByRole('option')).toHaveLength(3);
  fill('Фильтр по дате', '2026-01-02');
  expect(screen.queryByText(/03\.01\.2026/,{ selector: 'span' })).toBeNull();
  expect(screen.getAllByText(/02\.01\.2026/, { selector: 'span' })).toHaveLength(2);
  expect(day.value).toBe(original);
  fireEvent.click(screen.getAllByText(/02\.01\.2026/, { selector: 'span' })[0]);
  await screen.findByText('Alpha');
  await click('Назад');
  expect(await screen.findByLabelText('Фильтр по дате')).toHaveValue('2026-01-02');
  fill('Фильтр по дате', '');
  expect(screen.getByText(/03\.01\.2026/, { selector: 'span' })).toBeVisible();
  expect(fake.rpcCalls('testing_open')).toHaveLength(0);
});

it('resends identical rows and revision after a lost reply, without publishing', async () => {
  seed();
  let lost = true;
  fake.rpc.testing_save = () => {
    if (lost) { lost = false; return { error: { message: 'offline' } }; }
    return 1;
  };
  await open();
  enter('Alpha', '0');
  await click('Сохранить черновик');
  await screen.findByRole('alert');
  await click('Сохранить черновик');
  await screen.findByText('Черновик сохранен. Семьи его не видят.');
  const requests = fake.rpcCalls('testing_save');
  expect(requests).toHaveLength(2);
  expect(requests[1]).toEqual(requests[0]);
  expect(fake.rpcCalls('testing_publish')).toHaveLength(0);
});

it.each(['ru', 'en'] as const)('shows a skip without reason, unit or false zero in %s', async locale => {
  setLangForTests(locale);
  fake.rpc.testing_history = () => [{ ...def, value: null, skipped: true, reason: 'private', test_date: '2026-01-03' }];
  render(<PlayerProgress playerId="a" />);
  const item = await screen.findByText(/Control square:/);
  expect(item.textContent).toBe(locale === 'ru' ? 'Control square: Пропуск' : 'Control square: Skipped');
  expect(screen.queryByText(/private/)).toBeNull();
});
