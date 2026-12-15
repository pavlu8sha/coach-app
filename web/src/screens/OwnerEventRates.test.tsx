import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { setLangForTests } from '../i18n';
import OwnerEventRates from './OwnerEventRates';

// Условия приемки: docs/acceptance/owner-finance-269-rates-by-role-2026-12-14.md (Р5, Р6, Р9)
const M = '00000000-0000-0000-0000-00000290d001';
const EVENTS = [
  { source: 'match', source_key: `${M}|Иванов Иван`, staff: 'Иванов Иван', work_date: '2026-11-08', title: 'Матч U10 — Динамо', status: 'new', amount: 100, event_rate: null },
  { source: 'match', source_key: `${M}|Вова|Тренер на стажировке`, staff: 'Вова', work_date: '2026-11-08', title: 'Матч U10 — Динамо (Тренер на стажировке) · ставка на событие', status: 'new', amount: 80,
    event_rate: { id: 'e1', amount: 80, reason: 'договорились' } },
  { source: 'training', source_key: 't1', staff: 'Петров Петр', work_date: '2026-11-03', title: 'U10 · Групповая', status: 'done', amount: 25, event_rate: null },
];
const open = (onChanged: (m: string) => void = () => {}) => render(<OwnerEventRates month="2026-11-01" onChanged={onChanged} />);

describe('Ставка на отдельное событие', () => {
  it('Р5: матчи месяца видны, тренировки по галочке; ставка на событие подписана', async () => {
    fake.rpc.owner_salary_calc_events = () => EVENTS;
    open();
    await screen.findByText('Иванов Иван');
    expect(fake.rpcCalls('owner_salary_calc_events')[0]).toEqual({ p_month: '2026-11-01' });
    expect(screen.getByText(/Ставка на событие: 80 ₾, договорились/)).toBeTruthy();
    expect(screen.queryByText('Петров Петр')).toBeNull();
    fireEvent.click(screen.getByLabelText(/Показать и тренировки/));
    expect(screen.getByText('Петров Петр')).toBeTruthy();
  });

  it('Р5, Р6: сохранение ставки на событие с причиной, сообщение о пересчете', async () => {
    fake.rpc.owner_salary_calc_events = () => EVENTS;
    fake.rpc.owner_pay_rate_event_set = () => ({ id: 'e2', reaccrued: true });
    const msgs: string[] = [];
    open(m => msgs.push(m));
    fireEvent.click(await screen.findByLabelText('Изменить ставку: Иванов Иван, 08.11.2026'));
    const save = screen.getByRole('button', { name: 'Сохранить ставку' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Сумма на это событие/), { target: { value: '150' } });
    fireEvent.change(screen.getByLabelText('Причина'), { target: { value: 'был старшим' } });
    fireEvent.click(save);
    await waitFor(() => expect(msgs).toEqual(['Ставка на событие сохранена, начисление пересчитано.']));
    expect(fake.rpcCalls('owner_pay_rate_event_set')[0]).toEqual({ p_source: 'match', p_source_key: `${M}|Иванов Иван`, p_amount: 150, p_reason: 'был старшим' });
  });

  it('Р6: закрытый месяц: понятная ошибка, форма остается', async () => {
    fake.rpc.owner_salary_calc_events = () => EVENTS;
    fake.rpc.owner_pay_rate_event_void = () => ({ data: null, error: { message: 'period closed' } });
    open();
    fireEvent.click(await screen.findByLabelText('Отменить ставку на событие: Вова, 08.11.2026'));
    fireEvent.change(screen.getByLabelText('Причина отмены'), { target: { value: 'ошибка' } });
    fireEvent.click(screen.getByRole('button', { name: 'Подтвердить отмену' }));
    expect(await screen.findByText('Месяц закрыт: ставку на событие в нем не изменить.')).toBeTruthy();
    expect(fake.rpcCalls('owner_pay_rate_event_void')[0]).toEqual({ p_id: 'e1', p_reason: 'ошибка' });
  });

  it('Р9: по-английски', async () => {
    setLangForTests('en');
    fake.rpc.owner_salary_calc_events = () => EVENTS;
    open();
    expect(await screen.findByText('Rate for a single event')).toBeTruthy();
    expect(screen.getByText(/Event rate: 80 ₾, договорились/)).toBeTruthy();
    setLangForTests('ru');
  });
});
