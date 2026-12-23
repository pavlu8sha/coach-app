// Правки по скриншотам Павла 08.12 (#1044, #706). Стили vitest не считает: правила CSS проверяются по тексту файла,
// разметка и классы проверяются рендером. Ширина 390 px и iPhone остаются ручной проверкой.
// @ts-expect-error в проекте нет типов node; vitest читает файлы напрямую
import { readFileSync } from 'node:fs';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NavProvider } from '../nav';
import { BAR_COLOR, payBarTone } from '../lib/seasonStats';
import { fake } from '../test/fakeSupabase';
import IndTemplates from '../screens/IndTemplates';
import MonthPayments from '../screens/MonthPayments';
import ParentSchedule from '../screens/ParentSchedule';

const styles: string = readFileSync('src/styles.css', 'utf8');
const rule = (selector: string) => styles.split('\n').find(l => l.startsWith(selector)) ?? '';

vi.useFakeTimers({ toFake: ['Date'] });
vi.setSystemTime(new Date(2026, 9, 15, 12, 0, 0));
afterEach(() => vi.setSystemTime(new Date(2026, 9, 15, 12, 0, 0)));
const month = '2026-10-01';

describe('п.2 и п.4: «Последние матчи» в статистике группы', () => {
  const stats: string = readFileSync('src/screens/Stats.tsx', 'utf8');
  it('счет и бейдж закреплены справа (pin-end), длинное название не сдвигает их на новую строку', () => {
    expect(stats).toMatch(/<li className="ks-line pin-end"/);
  });
  it('ничья желтая (warning), как в «Матчах» родителя и профиле игрока', () => {
    expect(stats).toMatch(/const RES_TONE = \{ В: 'success', Н: 'warning', П: 'danger' \}/);
    const matches: string = readFileSync('src/screens/Matches.tsx', 'utf8');
    expect(matches).toMatch(/d: \{ letter: tr\('Н'\), name: tr\('Ничья'\), tone: 'warning' \}/);
  });
});

describe('п.3: «Матчи» родителя, отступ над рядом последних матчей', () => {
  it('строка «Последние матчи» после плиток итогов с отступом, как в профиле игрока', () => {
    const matches: string = readFileSync('src/screens/Matches.tsx', 'utf8');
    expect(matches).toMatch(/<ResultTiles wins=\{res\.wins\} draws=\{res\.draws\} losses=\{res\.losses\} \/>\s*<div className="ks-line" style=\{\{ marginTop: 10 \}\}>/);
  });
});

describe('п.5: «Расписание» родителя, заголовок совпадает с вкладкой и стоит над переключателем', () => {
  it('на каждой вкладке один заголовок с ее названием, над переключателем', async () => {
    fake.db.player_guardians = [];
    fake.db.groups = [];
    fake.db.sessions = [];
    render(<NavProvider initial="schedule"><ParentSchedule /></NavProvider>);
    for (const tab of ['Календарь', 'Группы', 'Запись на занятия']) {
      fireEvent.click(await screen.findByRole('tab', { name: tab }));
      const h1 = await screen.findByRole('heading', { level: 1, name: tab });
      expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
      const head = h1.closest('header') as HTMLElement;
      expect(head).toHaveClass('ks-ps-head');
      expect(within(head).getByRole('tablist')).toBeInTheDocument();
      expect(head.firstElementChild).toBe(h1);
    }
  });
});

describe('п.6: форма шаблона занятия', () => {
  it('поля времени в одной сетке с выравниванием по низу, перед кнопками отступ', async () => {
    fake.db.individual_templates = [];
    fake.db.clubs = [{ id: 'c1' }];
    render(<IndTemplates />);
    fireEvent.click(await screen.findByRole('button', { name: 'Новый шаблон' }));
    fireEvent.click(screen.getByRole('button', { name: 'Добавить окончание' }));
    const end = screen.getByLabelText('Окончание');
    expect(end.closest('.ks-template-times')).not.toBeNull();
    expect(screen.getByLabelText('Начало').closest('.ks-template-times')).toBe(end.closest('.ks-template-times'));
    expect(screen.getByRole('button', { name: 'Создать' }).parentElement).toHaveClass('ks-template-actions');
    expect(rule('.ks-template-times, .ks-template-actions')).toMatch(/align-items: end/);
    expect(rule('.ks-template-actions')).toMatch(/padding-top: 14px/);
  });
});

const seedPayments = (paid: Record<string, number>) => {
  fake.db.groups = [{ id: 'g1', name: 'U9' }];
  fake.db.prices = [{ id: 'price1', group_id: null, kind: 'subscription', amount: 100, valid_from: '2026-09-01', valid_to: null }];
  fake.db.players = ['p1', 'p2', 'p3', 'p4'].map(id => ({ id, full_name: `Игрок ${id}`, group_id: 'g1', status: 'active' }));
  fake.db.payments = Object.entries(paid).map(([player_id, amount]) => ({ id: 'payment-' + player_id, player_id, amount, paid_on: month }));
  fake.db.subscriptions = [];
};
const groupBar = async () => {
  await screen.findByText(/внесено .* из /);
  return document.querySelector('.ks-group .ks-bar') as HTMLElement;
};

describe('Цвет полосы оплаты группы по доле оплативших (как светофор посещаемости)', () => {
  it('пороги по умолчанию 50 и 80: ниже 50% красный, от 80% зеленый, между ними желтый', () => {
    expect(payBarTone(25, 50, 80, false, false)).toBe('danger');
    expect(payBarTone(49, 50, 80, false, false)).toBe('danger');
    expect(payBarTone(50, 50, 80, false, false)).toBe('warning');
    expect(payBarTone(80, 50, 80, false, false)).toBe('success');
    expect(payBarTone(100, 50, 80, false, false)).toBe('success');
  });
  it('«Не рассчитано» или неверные пороги: без светофора', () => {
    expect(payBarTone(10, 50, 80, true, false)).toBe('neutral');
    expect(payBarTone(10, 50, 80, false, true)).toBe('neutral');
  });
  it('оплатил 1 из 4: полоса красная, а не зеленая; суммы не меняются', async () => {
    seedPayments({ p1: 100 });
    render(<MonthPayments />);
    const bar = await groupBar();
    expect(bar.dataset.tone).toBe('danger');
    expect((bar.firstElementChild as HTMLElement).style.width).toBe('25%');
    expect((bar.firstElementChild as HTMLElement).style.background).toBe(BAR_COLOR.danger);
    expect(screen.getByText('внесено 100 ₾ из 400 ₾')).toBeInTheDocument();
  });
  it('оплатили 2 из 4: желтая; все: зеленая', async () => {
    seedPayments({ p1: 100, p2: 100 });
    const { unmount } = render(<MonthPayments />);
    expect((await groupBar()).dataset.tone).toBe('warning');
    unmount();
    seedPayments({ p1: 100, p2: 100, p3: 100, p4: 100 });
    render(<MonthPayments />);
    expect((await groupBar()).dataset.tone).toBe('success');
  });
});

describe('#706: имя и фамилия игрока в одну строку при бейдже «Скидка»', () => {
  it('строка игрока помечена ks-pay-head: имя без переноса, бейдж справа переносится внутри себя', async () => {
    seedPayments({ p1: 60 });
    fake.db.players = [{ id: 'p1', full_name: 'Shemiakin Konstantin', group_id: 'g1', status: 'active' }];
    fake.db.subscriptions = [{ id: 'sub1', player_id: 'p1', month, discount: true, written_off: false }];
    render(<MonthPayments />);
    fireEvent.click(await screen.findByText('U9'));
    const pill = await screen.findByText(/^Скидка · 60 ₾$/);
    const line = pill.closest('.ks-line') as HTMLElement;
    expect(line).toHaveClass('pin-end', 'ks-pay-head');
    expect(line.firstElementChild).toHaveTextContent('Shemiakin Konstantin');
    expect(line.lastElementChild).toBe(pill);
    expect(rule('.ks-pay-head > b')).toMatch(/white-space: nowrap/);
    expect(rule('.ks-pay-head > .ks-pill')).toMatch(/white-space: normal/);
    expect(rule('.ks-pay-head > .ks-pill')).toMatch(/text-align: left/);
  });
});
