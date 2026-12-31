import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import About from './About';
import CampApplicationsMine from './CampApplicationsMine';
import Profile from './Profile';

// Статус гостевых заявок у семьи (#1223, docs/acceptance/camp-guest-web-ui.md, Э11–Э12)
const row = { id: 'a1', camp_id: 'c1', camp_name: 'Летний лагерь', starts_on: '2027-07-02', ends_on: '2027-07-09', child_name: 'Гость Новый', tariff_name: 'Футболист', state: 'new', decision_note: null as string | null, created_at: '2027-01-10T08:00:00Z' };
const mine = (onCamp = vi.fn()) => { render(<CampApplicationsMine onBack={vi.fn()} onCamp={onCamp} />); return onCamp; };

describe('экран «Заявки на сборы»', () => {
  it('на рассмотрении: место не забронировано, кнопки сбора нет; «Обновить» показывает решение и открывает сбор', async () => {
    fake.rpc.camp_my_applications = () => [row];
    const onCamp = mine();
    expect(await screen.findByText('На рассмотрении')).toBeInTheDocument();
    expect(screen.getByText(/Место пока не забронировано/)).toBeInTheDocument();
    expect(screen.getByText(/02\.07\.2027 — 09\.07\.2027 · Футболист/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Открыть сбор' })).toBeNull();
    fake.rpc.camp_my_applications = () => [{ ...row, state: 'approved', decision_note: 'Ждем вас' }];
    fireEvent.click(screen.getByRole('button', { name: 'Обновить' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Открыть сбор' }));
    expect(onCamp).toHaveBeenCalledTimes(1);
    expect(screen.getByText('Комментарий клуба: Ждем вас')).toBeInTheDocument();
  });
  it('отклонена, отменена, незнакомый статус и пустые поля не роняют экран', async () => {
    fake.rpc.camp_my_applications = () => [{ ...row, state: 'rejected' }, { ...row, id: 'a2', state: 'cancelled' }, { ...row, id: 'a3', state: 'later', starts_on: null, ends_on: null, tariff_name: null }];
    mine();
    expect(await screen.findByText('Отклонена')).toBeInTheDocument();
    expect(screen.getByText('Запись отменена')).toBeInTheDocument();
    expect(screen.getByText('Статус неизвестен')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Открыть сбор' })).toBeNull();
  });
  it('сбой не выглядит как «заявок нет»', async () => {
    fake.rpc.camp_my_applications = () => ({ error: { message: 'offline' } });
    mine();
    expect(await screen.findByText('Не удалось загрузить заявки')).toBeInTheDocument();
    expect(screen.queryByText('Заявок на сборы нет')).toBeNull();
    fake.rpc.camp_my_applications = () => [];
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Заявок на сборы нет')).toBeInTheDocument();
  });
});

describe('вход на экран', () => {
  const about = (role: 'guest' | 'parent' | 'child' | 'coach') => render(<About role={role} onChangeRole={vi.fn()} />);
  it.each(['guest', 'parent', 'coach'] as const)('«О клубе» (%s): кнопка только при своих заявках и ведет на экран', async role => {
    fake.rpc.camp_my_applications = () => [row];
    about(role);
    fireEvent.click(await screen.findByRole('button', { name: /Заявки на сборы/ }));
    expect(await screen.findByRole('heading', { name: 'Заявки на сборы' })).toBeInTheDocument();
    expect(await screen.findByText('Гость Новый')).toBeInTheDocument();
  });
  it('заявок нет: кнопки нет; ребенку раздел не показываем и не запрашиваем', async () => {
    fake.rpc.camp_my_applications = () => [];
    const { unmount } = about('guest');
    await waitFor(() => expect(fake.rpcCalls('camp_my_applications')).toHaveLength(1));
    expect(screen.queryByRole('button', { name: /Заявки на сборы/ })).toBeNull();
    unmount();
    fake.calls = [];
    about('child');
    await waitFor(() => expect(screen.getByRole('main')).toBeInTheDocument());
    expect(fake.rpcCalls('camp_my_applications')).toHaveLength(0);
  });
  it('сбой проверки в «О клубе»: строка с «Повторить»', async () => {
    fake.rpc.camp_my_applications = () => ({ error: { message: 'offline' } });
    about('guest');
    const note = await screen.findByText(/Не удалось проверить заявки на сборы/);
    fake.rpc.camp_my_applications = () => [row];
    fireEvent.click(note.querySelector('button')!);
    expect(await screen.findByRole('button', { name: /Заявки на сборы/ })).toBeInTheDocument();
  });
  it('«Профиль»: строка ведет на экран, «Открыть сбор» открывает «Сборы»', async () => {
    fake.rpc.camp_my_applications = () => [{ ...row, state: 'approved' }];
    render(<Profile />);
    fireEvent.click(await screen.findByText('Заявки на сборы'));
    fireEvent.click(await screen.findByRole('button', { name: 'Открыть сбор' }));
    expect(await screen.findByRole('heading', { name: 'Сборы' })).toBeInTheDocument();
  });
});
