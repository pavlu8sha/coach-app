import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import TrainerLog from './TrainerLog';

// Условия: docs/acceptance/coach-history-911.md
const history = (over: Record<string, unknown> = {}) => ({
  day: '2026-12-22', month: '2026-12-01', state: 'ready', first: '2026-10-05',
  trainings: [
    { day: '2026-12-21', time: '17:00', group: 'U10', kind: 'Групповая', location: 'Isani' },
    { day: '2026-12-20', time: null, group: 'U14', kind: 'Групповая', location: null },
  ],
  matches: [{ day: '2026-12-12', team: 'U10', opponent: 'Динамо', ours: 3, theirs: 1, roles: ['Тренер', 'Оператор'] }],
  ...over,
});
const count = (label: string) => screen.getByText(label).previousElementSibling?.textContent;

describe('«Моя история» тренера', () => {
  it('И1-И3: открывается первой, числа совпадают со списками, прежние вкладки на месте', async () => {
    fake.rpc.coach_history = () => history();
    render(<TrainerLog readOnly />);
    expect(await screen.findByText('21.12 · 17:00 · U10')).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map(t => t.textContent)).toEqual(['Мои', 'День', 'Месяц', 'Игры', 'Статистика']);
    expect(screen.getByRole('tab', { name: 'Мои' })).toHaveAttribute('aria-selected', 'true');
    expect(count('Проведено занятий')).toBe('2');
    expect(count('Сыграно матчей')).toBe('1');
    expect(screen.getByText('20.12 · U14')).toBeInTheDocument();
    expect(screen.getByText('12.12 · U10 – Динамо')).toBeInTheDocument();
    expect(screen.getByText('Тренер, Оператор')).toBeInTheDocument();
    expect(screen.getByText('3:1')).toBeInTheDocument();
  });

  it('И1: у администратора вкладки «Мои» нет и личная история не запрашивается', async () => {
    render(<TrainerLog />);
    expect(screen.queryByRole('tab', { name: 'Мои' })).toBeNull();
    await waitFor(() => expect(screen.getByRole('tab', { name: 'День' })).toHaveAttribute('aria-selected', 'true'));
    expect(fake.rpcCalls('coach_history')).toHaveLength(0);
  });

  it('И5, И11: месяцы от первого факта до текущего, на сервер уходит только месяц', async () => {
    fake.rpc.coach_history = () => history();
    render(<TrainerLog readOnly />);
    const select = await screen.findByRole('combobox', { name: 'Месяц' }) as HTMLSelectElement;
    expect([...select.options].map(o => o.value)).toEqual(['2026-12-01', '2026-11-01', '2026-10-01']);
    expect(select.value).toBe('2026-12-01');
    fireEvent.change(select, { target: { value: '2026-11-01' } });
    await waitFor(() => expect(fake.rpcCalls('coach_history')).toEqual([{ p_month: null }, { p_month: '2026-11-01' }]));
  });

  it('И15: поздний ответ прежнего месяца не заменяет новый', async () => {
    let late: (v: unknown) => void = () => {};
    fake.rpc.coach_history = (a: { p_month: string | null }) => a.p_month === null ? history()
      : a.p_month === '2026-11-01' ? new Promise(r => { late = r; })
        : history({ month: '2026-10-01', matches: [], trainings: [{ day: '2026-10-05', time: '19:00', group: 'НОВЫЙ', kind: 'Групповая', location: null }] });
    render(<TrainerLog readOnly />);
    fireEvent.change(await screen.findByRole('combobox', { name: 'Месяц' }), { target: { value: '2026-11-01' } });
    await waitFor(() => expect(fake.rpcCalls('coach_history')).toHaveLength(2));
    expect(screen.queryByText('21.12 · 17:00 · U10')).toBeNull();
    fireEvent.change(screen.getByRole('combobox', { name: 'Месяц' }), { target: { value: '2026-10-01' } });
    expect(await screen.findByText('05.10 · 19:00 · НОВЫЙ')).toBeInTheDocument();
    late(history({ month: '2026-11-01', trainings: [{ day: '2026-11-05', time: '19:00', group: 'СТАРЫЙ', kind: 'Групповая', location: null }] }));
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByText(/СТАРЫЙ/)).toBeNull();
    expect(screen.getByText('05.10 · 19:00 · НОВЫЙ')).toBeInTheDocument();
  });

  it('И15: ошибка отличается от пустого месяца, «Повторить» загружает', async () => {
    fake.rpc.coach_history = () => ({ error: { message: 'boom' } });
    render(<TrainerLog readOnly />);
    expect(await screen.findByText('Не удалось загрузить историю')).toBeInTheDocument();
    expect(screen.queryByText('Проведено занятий')).toBeNull();
    fake.rpc.coach_history = () => history({ first: null, trainings: [], matches: [] });
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('За этот месяц записей нет')).toBeInTheDocument();
    expect(count('Проведено занятий')).toBe('0');
  });

  it('И12: нет связи или имени в учете — пояснение, а не нули', async () => {
    fake.rpc.coach_history = () => ({ day: '2026-12-22', month: '2026-12-01', state: 'unlinked' });
    const { unmount } = render(<TrainerLog readOnly />);
    expect(await screen.findByText('Аккаунт не связан с карточкой тренера')).toBeInTheDocument();
    expect(screen.queryByText('Проведено занятий')).toBeNull();
    unmount();
    fake.rpc.coach_history = () => ({ day: '2026-12-22', month: '2026-12-01', state: 'unnamed' });
    render(<TrainerLog readOnly />);
    expect(await screen.findByText('В карточке тренера нет имени в учете')).toBeInTheDocument();
  });

  it('И16: миграция не применена — пояснение, остальные вкладки работают', async () => {
    render(<TrainerLog readOnly />);
    expect(await screen.findByText('Личная история пока недоступна')).toBeInTheDocument();
    fake.rpc.trainer_stats = () => [];
    fireEvent.click(screen.getByRole('tab', { name: 'День' }));
    await waitFor(() => expect(screen.queryByText('Личная история пока недоступна')).toBeNull());
    expect(screen.getByRole('tab', { name: 'День' })).toHaveAttribute('aria-selected', 'true');
  });
});
