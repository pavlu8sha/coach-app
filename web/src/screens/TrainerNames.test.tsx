import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { isoDow, today } from '../lib/coach';
import { fake } from '../test/fakeSupabase';
import SlotEdit from './SlotEdit';
import TrainerLog from './TrainerLog';
import TrainerRegistry from './TrainerRegistry';
import { StaffGames } from './TrainerStaff';

// Условия: docs/acceptance/trainer-registry-910-stage2.md
const options = [
  { name: 'Гио', display_name: 'Гио', card: true, groups: [] },
  { name: 'Паша', display_name: 'Павел', card: true, groups: ['g1'] },
];
const slot = (over = {}) => ({ weekday: isoDow(today()), starts_at: '17:00:00', ends_at: '18:00:00', location: 'Зал', coaches: 'Архивный', kind: 'Групповая', source_key: `${isoDow(today())}|17:00|U9`, ...over });
const names = (el: HTMLElement) => [...(el as HTMLSelectElement).options].slice(1).map(o => o.value);
const click = async (name: string | RegExp) => fireEvent.click(await screen.findByRole('button', { name }));
const confirm = async (name: string) => fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name }));

describe('Списки выбора из реестра (Р8–Р11, Р21)', () => {
  it('журнал предлагает имена реестра, архивного из расписания нет, в учет пишется имя в учете', async () => {
    fake.rpc.trainer_options = () => options;
    fake.db.weekly_schedule = [slot()];
    fake.db.training_log = [{ id: 'l1', held_on: today(), coach: 'Архивный', location: null, group_label: 'U9', kind: 'Групповая', starts_at: '17:00:00', ends_at: '18:00:00', hours: 1, held: true }];
    render(<TrainerLog />);
    const add = await screen.findByLabelText('Добавить тренера');
    await waitFor(() => expect(names(add)).toEqual(['Гио', 'Паша']));
    expect(within(add).getByText('Паша (Павел)')).toBeInTheDocument();
    expect(screen.getByText(/Архивный · 1 ч/)).toBeInTheDocument();
    fireEvent.change(add, { target: { value: 'Паша' } });
    await waitFor(() => expect(fake.rpcCalls('tl_add')[0]).toMatchObject({ coach: 'Паша', label: 'U9' }));
  });

  it('ошибка списка видна и повторяется, прочие данные дня на месте', async () => {
    fake.rpc.trainer_options = () => ({ error: { message: 'Failed to fetch' } });
    fake.db.weekly_schedule = [slot()];
    fake.db.training_log = [];
    render(<TrainerLog />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить список тренеров.');
    expect(await screen.findByText('Не отмечена')).toBeInTheDocument();
    fake.rpc.trainer_options = () => options;
    await click('Повторить');
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  });

  it('тренер без права правки список выбора не запрашивает', async () => {
    fake.db.weekly_schedule = [slot()];
    render(<TrainerLog readOnly />);
    fireEvent.click(screen.getByRole('tab', { name: 'День' }));
    await screen.findByText('Не отмечена');
    expect(fake.rpcCalls('trainer_options')).toHaveLength(0);
  });

  it('тренировка, добавленная в приложении без ключа импорта, видна под названием группы', async () => {
    fake.rpc.trainer_options = () => options;
    fake.db.weekly_schedule = [slot({ source_key: null, coaches: 'Гио', groups: { name: 'U12' } })];
    render(<TrainerLog />);
    await click('Проведена');
    await waitFor(() => expect(fake.rpcCalls('tl_confirm')[0]).toMatchObject({ label: 'U12', coaches: ['Гио'] }));
  });

  it('штат матча берет имена из реестра', async () => {
    fake.rpc.trainer_options = () => options;
    fake.rpc.match_staff_list = () => [{ match_id: 'm1', played_on: '2026-10-03', team: 'U9', opponent: null, goals_for: 1, goals_against: 0, staff: [] }];
    render(<StaffGames period={{ f: '2026-10-01', t: '2026-10-31' }} admin />);
    await click('Изменить');
    await click('+ сотрудник');
    await waitFor(() => expect(names(screen.getByLabelText('Сотрудник'))).toEqual(['Гио', 'Паша']));
  });
});

describe('Тренеры в форме расписания (Р10)', () => {
  const form = (coaches: string | null) => {
    fake.db.weekly_schedule = [{ id: 's1', coaches }];
    const done = vi.fn();
    render(<SlotEdit groupId="g1" initial={{ id: 's1', weekday: 1, starts_at: '17:00', ends_at: '18:00', location: 'Зал', kind: 'Групповая', coaches }} onDone={done} onCancel={() => {}} />);
    return done;
  };
  it('тренеры группы первыми, прежнее имя вне списка сохраняется', async () => {
    fake.rpc.trainer_options = () => options;
    form('Старый; Гио');
    const box = screen.getByRole('group', { name: 'Тренеры' });
    await within(box).findByText('Паша (Павел)');
    expect(within(box).getAllByRole('button').map(b => b.textContent)).toEqual(['Паша (Павел)', 'Старый', 'Гио']);
    expect(within(box).getByRole('button', { name: 'Старый' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(within(box).getByRole('button', { name: 'Паша (Павел)' }));
    fireEvent.click(within(box).getByRole('button', { name: 'Гио' }));
    await click('Сохранить');
    await waitFor(() => expect(fake.writes('weekly_schedule', 'update')[0]).toMatchObject({ coaches: 'Старый, Паша' }));
  });
  it('без правки тренеров строка расписания уходит без изменений', async () => {
    fake.rpc.trainer_options = () => options;
    form('Старый; Гио');
    await screen.findByText('Паша (Павел)');
    await click('Сохранить');
    await waitFor(() => expect(fake.writes('weekly_schedule', 'update')[0]).toMatchObject({ coaches: 'Старый; Гио' }));
  });
  it('без миграции остается прежнее текстовое поле', async () => {
    form('Гио');
    expect(await screen.findByRole('textbox', { name: 'Тренеры' })).toHaveValue('Гио');
  });
});

describe('Имя в учете в реестре (Р2, Р6, Р12, Р13)', () => {
  const card = (id: string, display_name: string, status = 'active') => ({ id, display_name, status, revision: 3, user_id: null, account: null, assignments: [] });
  const unbound = [{ name: 'Дима', trainings: 40, matches: 5, slots: 2, last_on: '2026-12-20' }];
  beforeEach(() => {
    fake.rpc.trainer_list = () => ({ groups: [{ id: 'g1', name: 'U10' }], trainers: [card('t1', 'Павел'), card('t2', 'Дмитрий'), card('t3', 'Ушел', 'inactive')] });
    fake.rpc.trainer_names = () => ({ cards: [{ id: 't1', log_name: 'Паша', slots: 1 }, { id: 't2', log_name: null, slots: 0 }, { id: 't3', log_name: 'Ушел', slots: 2 }], unbound });
  });

  it('в списке видны имя в учете, карточка без имени и архивный в расписании', async () => {
    render(<TrainerRegistry />);
    expect(await screen.findByText(/В учете: Паша/)).toBeInTheDocument();
    expect(screen.getByText(/Нет имени в учете: в списках выбора не появится/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Архив' }));
    expect(screen.getByText(/Имя осталось в расписании: 2/)).toBeInTheDocument();
  });

  it('карточка из имени учета: сохраняется и связывается, название можно поменять', async () => {
    render(<TrainerRegistry />);
    fireEvent.click(await screen.findByText('Имена без карточки · 1'));
    fireEvent.click(screen.getByText('Дима'));
    fireEvent.change(screen.getByLabelText('Имя тренера'), { target: { value: 'Дмитрий С.' } });
    await click('Сохранить');
    await screen.findByText('Карточка сохранена и связана с именем «Дима».');
    const id = fake.rpcCalls('trainer_save')[0].p_trainer_id;
    expect(fake.rpcCalls('trainer_save')[0]).toMatchObject({ p_revision: 0, p_display_name: 'Дмитрий С.' });
    expect(fake.rpcCalls('trainer_set_log_name')).toEqual([{ p_trainer_id: id, p_revision: 1, p_name: 'Дима' }]);
  });

  it('новая карточка с именем из учета спрашивает, тот ли это человек; отмена ничего не пишет', async () => {
    render(<TrainerRegistry />);
    await click('Добавить тренера');
    fireEvent.change(screen.getByLabelText('Имя тренера'), { target: { value: ' дима ' } });
    await click('Сохранить');
    expect(await screen.findByRole('dialog')).toHaveTextContent('Тренировок: 40');
    await confirm('Отмена');
    expect(fake.rpcCalls('trainer_save')).toHaveLength(0);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Сохранить' })).toBeEnabled());
    await click('Сохранить');
    await confirm('Да, связать');
    await waitFor(() => expect(fake.rpcCalls('trainer_set_log_name')[0]).toMatchObject({ p_name: 'Дима' }));
  });

  it('сбой связи после сохранения карточки не выдается за успех', async () => {
    fake.rpc.trainer_set_log_name = () => ({ error: { message: 'trainer name taken' } });
    render(<TrainerRegistry />);
    fireEvent.click(await screen.findByText('Дима'));
    await click('Сохранить');
    expect(await screen.findByText(/имя «Дима» не связано/)).toBeInTheDocument();
  });

  it('связать существующую карточку и отвязать имя: с подтверждением', async () => {
    render(<TrainerRegistry />);
    fireEvent.click(await screen.findByText('Дмитрий'));
    fireEvent.change(screen.getByLabelText('Имя из учета'), { target: { value: 'Дима' } });
    await click('Связать');
    await confirm('Связать');
    await screen.findByText('Имя в учете сохранено.');
    fireEvent.click(await screen.findByText('Павел'));
    await click('Отвязать');
    expect(await screen.findByRole('dialog')).toHaveTextContent('Паша');
    await confirm('Отвязать');
    await screen.findByText('Имя в учете отвязано.');
    expect(fake.rpcCalls('trainer_set_log_name')).toEqual([
      { p_trainer_id: 't2', p_revision: 3, p_name: 'Дима' }, { p_trainer_id: 't1', p_revision: 3, p_name: null }]);
  });

  it('ошибка чтения имен не прячется', async () => {
    fake.rpc.trainer_names = () => ({ error: { message: 'boom' } });
    render(<TrainerRegistry />);
    await screen.findByText('Не удалось загрузить тренеров');
  });
});
