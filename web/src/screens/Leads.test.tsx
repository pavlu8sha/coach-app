import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import Leads from './Leads';

const lead = (id: string, name: string, status: string, extra = {}) => ({
  id, full_name: name, phone: '+995 555 12 34 56', parent_name: 'Анна', username: 'anna', birth_year: 2017, status, note: null, created_at: '2026-10-20T10:00:00Z', source: 'bot', ...extra,
});

describe('«Заявки»', () => {
  it('«В работе» скрывает вступивших и отказавшихся; «Все» показывает всех', async () => {
    fake.db.trials = [lead('a', 'Иван Петров', 'new'), lead('b', 'Вступил Ребенок', 'joined'), lead('c', 'Отказ Ребенок', 'declined')];
    render(<Leads />);
    expect(await screen.findByText('Иван Петров, 2017 г.р.')).toBeInTheDocument();
    expect(screen.queryByText(/Вступил/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Все' }));
    expect(screen.getByText(/Вступил Ребенок/)).toBeInTheDocument();
    const closed = within(screen.getByText(/Отказ Ребенок/).closest('article')!);
    expect(closed.getByText('Подробнее').closest('details')).not.toHaveAttribute('open');
    fireEvent.click(closed.getByText('Подробнее'));
    expect(closed.getByRole('button', { name: 'Отметить контакт' })).toBeInTheDocument();
    expect(fake.rpcCalls('lead_set_status')).toEqual([]);
  });

  it('ссылки на Telegram и телефон безопасно собраны из данных', async () => {
    fake.db.trials = [lead('a', 'Иван Петров', 'new', { username: 'a b"><x', phone: '+995 (555) 12-34-56' })];
    render(<Leads />);
    await screen.findByText('Иван Петров, 2017 г.р.');
    const tg = screen.getByRole('link', { name: 'Telegram' });
    expect(tg.getAttribute('href')).toBe('https://t.me/a%20b%22%3E%3Cx');
    expect(screen.getByRole('link', { name: 'Позвонить' }).getAttribute('href')).toBe('tel:+995555123456');
    expect(document.querySelector('x')).toBeNull();
  });

  it('смена статуса уходит в lead_set_status вместе с заметкой', async () => {
    fake.db.trials = [lead('a', 'Иван Петров', 'new')];
    fake.rpc.lead_set_status = () => null;
    render(<Leads />);
    const card = (await screen.findByText('Иван Петров, 2017 г.р.')).closest('.ks-card') as HTMLElement;
    const summary = within(card).getByText('Заметка');
    expect(summary.closest('details')).not.toHaveAttribute('open');
    fireEvent.click(summary);
    fireEvent.change(within(card).getByLabelText('Заметка'), { target: { value: 'Позвонили' } });
    fireEvent.click(within(card).getByText('Заметка · черновик'));
    expect(summary.closest('details')).not.toHaveAttribute('open');
    expect(within(card).getByLabelText('Заметка')).toHaveValue('Позвонили');
    expect(fake.rpcCalls('lead_set_status')).toEqual([]);
    fireEvent.click(within(card).getByRole('button', { name: 'Отметить контакт' }));
    await waitFor(() => expect(fake.rpcCalls('lead_set_status')).toEqual([{ i: 'a', st: 'contacted', nt: 'Позвонили' }]));
  });

  it.each([
    [null, null, false],
    ['   ', '', false],
    ['+995 555 12 34 56', null, true],
    [null, 'anna', true],
  ])('подсказка о контакте для новой заявки (%s, %s): %s', async (phone, username, visible) => {
    fake.db.trials = [lead('a', 'Иван Петров', 'new', { phone, username })];
    render(<Leads />);
    await screen.findByText('Иван Петров, 2017 г.р.');
    expect(screen.queryAllByRole('link')).toHaveLength(visible ? 1 : 0);
  });

  it('разделяет текущий статус и имеющиеся действия, не подтверждая посещение пробной', async () => {
    fake.db.trials = [lead('a', 'После контакта', 'contacted', { source: 'app' }), lead('b', 'После пробной', 'trial')];
    render(<Leads />);
    const contacted = within((await screen.findByText(/После контакта/)).closest('.ks-card') as HTMLElement);
    expect(contacted.getByText('Связались')).toBeInTheDocument();
    expect(contacted.getByRole('button', { name: 'Отметить «Пробное»' })).toHaveClass('ks-btn');
    const more = contacted.getByText('Другие действия');
    expect(more.closest('details')).not.toHaveAttribute('open');
    fireEvent.click(more);
    expect(within(more.closest('details')!).getByRole('button', { name: 'Отметить «В клубе»' })).toBeInTheDocument();
    const trial = within(screen.getByText(/После пробной/).closest('.ks-card') as HTMLElement);
    expect(trial.getByText('Пробное')).toBeInTheDocument();
    expect(trial.getByRole('button', { name: 'Отметить «В клубе»' })).toBeInTheDocument();
    expect(trial.queryByRole('button', { name: 'Отметить «Пробное»' })).not.toBeInTheDocument();
    expect(fake.rpcCalls('lead_set_status')).toEqual([]);
  });

  it('пока миграция не применена, экран объясняет причину', async () => {
    fake.errors.trials = 'column trials.birth_year does not exist';
    render(<Leads />);
    expect(await screen.findByText(/миграция 0039/)).toBeInTheDocument();
  });
});
