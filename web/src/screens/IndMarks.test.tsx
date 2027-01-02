import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { dirtyGuard } from '../nav';
import { fake } from '../test/fakeSupabase';
import IndMarks, { type IndSession } from './IndMarks';

const session: IndSession = {
  id: 's1', starts_at: '2026-11-03T18:00:00', topic: null, goalkeepers: false,
  individual_bookings: [
    { player_id: 'p1', attended: null, players: { full_name: 'Иванов Петр' } },
    { player_id: 'p2', attended: null, players: { full_name: 'Сидоров Ян' } },
  ],
};
const baseline = [
  { player_id: 'p1', full_name: 'Иванов Петр', attended: null, version: 'v1' },
  { player_id: 'p2', full_name: 'Сидоров Ян', attended: null, version: 'v2' },
];
const saved = baseline.map((p, i) => ({ ...p, attended: i === 0, version: 'saved-' + i }));
const present = (name: string) => within(screen.getByRole('group', { name: 'Посещаемость: ' + name })).getByRole('button', { name: 'Был' });
const markPair = async () => {
  const save = await screen.findByRole('button', { name: 'Сохранить отметки' });
  expect(save).toBeDisabled();
  fireEvent.click(present('Иванов Петр'));
  expect(save).toBeDisabled();
  fireEvent.click(screen.getAllByRole('button', { name: 'Не был' })[1]);
  expect(save).toBeEnabled();
  return save;
};

describe('Отметки индивидуального занятия', () => {
  it('#1309: строки и кнопки «Был / Не был» с разметкой общих групповых отметок', async () => {
    fake.rpc.training_attendance_snapshot = () => baseline;
    render(<IndMarks session={session} onBack={() => {}} />);
    const row = await screen.findByRole('group', { name: 'Посещаемость: Иванов Петр' });
    expect(row).toHaveClass('ks-mark', 'ks-coach-attendance-mark');
    const was = within(row).getByRole('button', { name: 'Был' });
    const absent = within(row).getByRole('button', { name: 'Не был' });
    expect(was.closest('.ks-coach-attendance-actions')).toContainElement(absent);
    expect(was).toHaveClass('mk', 'present');
    fireEvent.click(was);
    expect(was).toHaveClass('on');
    expect(was).toHaveAttribute('aria-pressed', 'true');
    // Повторное нажатие снимает отметку, как раньше
    fireEvent.click(was);
    expect(was).toHaveAttribute('aria-pressed', 'false');
  });

  it('все отметки отправляются одним пакетом, результат берется из ответа сервера', async () => {
    fake.rpc.training_attendance_snapshot = () => baseline;
    fake.rpc.training_attendance_save_batch = () => saved;
    render(<IndMarks session={session} onBack={() => {}} />);
    fireEvent.click(await markPair());
    await waitFor(() => expect(fake.rpcCalls('training_attendance_save_batch')).toEqual([{
      p_kind: 'ind', p_session: 's1', p_updates: [
        { player_id: 'p1', version: 'v1', was: true }, { player_id: 'p2', version: 'v2', was: false },
      ],
    }]));
    expect(await screen.findByText('Отметки сохранены.')).toBeInTheDocument();
    expect(dirtyGuard.isDirty()).toBe(false);
    expect(session.individual_bookings.every(b => b.attended == null)).toBe(true);
    expect(screen.getByRole('button', { name: 'Сохранить отметки' })).toBeDisabled();
  });

  it('конфликт версии показывает свежий серверный набор без повторной записи', async () => {
    const concurrent = [{ ...baseline[0], attended: false, version: 'concurrent' }, baseline[1]];
    let reads = 0;
    fake.rpc.training_attendance_snapshot = () => ++reads === 1 ? baseline : concurrent;
    fake.rpc.training_attendance_save_batch = () => ({ data: null, error: { message: 'attendance snapshot conflict', code: '40001' } });
    render(<IndMarks session={session} onBack={() => {}} />);
    fireEvent.click(await markPair());
    expect(await screen.findByRole('alert')).toHaveTextContent('Отметки изменились');
    expect(present('Иванов Петр')).toHaveAttribute('aria-pressed', 'false');
    expect(fake.rpcCalls('training_attendance_save_batch')).toHaveLength(1);
  });

  it('если тренер не может отметить будущее занятие, сохраняет прежний понятный текст ошибки', async () => {
    fake.rpc.training_attendance_snapshot = () => baseline;
    fake.rpc.training_attendance_save_batch = () => ({ data: null, error: { message: 'date in the future', code: '22023' } });
    render(<IndMarks session={session} onBack={() => {}} />);
    fireEvent.click(await markPair());
    expect(await screen.findByRole('alert')).toHaveTextContent('Нельзя отметить занятие, которое еще не прошло.');
    expect(fake.rpcCalls('training_attendance_save_batch')).toHaveLength(1);
  });

  it('после потерянного результата и сбоя перечитывания можно только перепроверить', async () => {
    let reads = 0;
    fake.rpc.training_attendance_snapshot = () => ++reads === 1 ? baseline : reads === 2
      ? { data: null, error: { message: 'offline' } } : saved;
    fake.rpc.training_attendance_save_batch = () => ({ data: null, error: { message: 'lost response' } });
    render(<IndMarks session={{ ...session, kind: 'extra' }} onBack={() => {}} />);
    const save = await markPair();
    fireEvent.click(save);
    const retry = await screen.findByRole('button', { name: 'Повторить проверку' });
    expect(save).toBeDisabled();
    expect(present('Иванов Петр')).toBeDisabled();
    expect(dirtyGuard.isDirty()).toBe(true);
    fireEvent.click(retry);
    expect(await screen.findByText('Отметки совпадают с сохраненными на сервере.')).toBeInTheDocument();
    expect(dirtyGuard.isDirty()).toBe(false);
    expect(fake.rpcCalls('training_attendance_save_batch')).toHaveLength(1);
    expect(fake.rpcCalls('training_attendance_save_batch')[0]).toMatchObject({ p_kind: 'extra' });
  });
});

it('защищает частичный ввод при возврате и снимает защиту при отмене правки', async () => {
  fake.rpc.training_attendance_snapshot = () => baseline;
  const back = vi.fn();
  const ask = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  dirtyGuard.setAsker(ask);
  try {
    const view = render(<IndMarks session={{ ...session, goalkeepers: true }} onBack={back} />);
    await screen.findByText('Иванов Петр');
    expect(dirtyGuard.isDirty()).toBe(false);
    fireEvent.click(present('Иванов Петр'));
    const leave = screen.getByRole('button', { name: 'Назад' });
    fireEvent.click(leave);
    expect(await dirtyGuard.confirmLeave()).toBe(false);
    expect(back).not.toHaveBeenCalled();
    expect(present('Иванов Петр')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(present('Иванов Петр'));
    expect(dirtyGuard.isDirty()).toBe(false);
    fireEvent.click(present('Иванов Петр'));
    fireEvent.click(leave);
    await waitFor(() => expect(back).toHaveBeenCalledTimes(1));
    view.unmount();
    expect(dirtyGuard.isDirty()).toBe(false);
    expect(fake.rpcCalls('training_attendance_save_batch')).toHaveLength(0);
  } finally { dirtyGuard.setAsker(null); }
});

it('после восстановления связи проверяет состав только вручную и не пишет при ошибке чтения', async () => {
  let reads = 0;
  fake.rpc.training_attendance_snapshot = () => ++reads === 2 ? { data: null, error: { message: 'offline' } } : baseline;
  fake.rpc.training_attendance_save_batch = () => saved;
  render(<IndMarks session={session} onBack={() => {}} />);
  fireEvent(window, new Event('offline'));
  const save = await markPair();
  expect(screen.getByText(/Нет сети/)).toBeVisible();
  fireEvent(window, new Event('online'));
  expect(reads).toBe(1);
  fireEvent.click(save);
  await screen.findByText('Не удалось загрузить отметки.');
  expect(dirtyGuard.isDirty()).toBe(true);
  expect(fake.rpcCalls('training_attendance_save_batch')).toHaveLength(0);
  fireEvent.click(save);
  await screen.findByText('Отметки сохранены.');
  expect(reads).toBe(3);
  expect(fake.rpcCalls('training_attendance_save_batch')).toHaveLength(1);
});

it('после изменения на другом устройстве сохраняет остальные правки и ждёт решения тренера', async () => {
  let reads = 0;
  fake.rpc.training_attendance_snapshot = () => ++reads === 1 ? baseline : [
    { ...baseline[0], attended: false, version: 'new' }, baseline[1],
  ];
  render(<IndMarks session={session} onBack={() => {}} />);
  const save = await markPair();
  fireEvent(window, new Event('offline'));
  fireEvent(window, new Event('online'));
  fireEvent.click(save);
  await screen.findByText(/Отметки изменились/);
  expect(present('Иванов Петр')).toHaveAttribute('aria-pressed', 'true');
  expect(screen.getByText(/На сервере — Не был/)).toBeVisible();
  expect(save).toBeDisabled();
  fireEvent.click(present('Иванов Петр'));
  expect(save).toBeEnabled();
  expect(screen.getAllByRole('button', { name: 'Не был' })[1]).toHaveAttribute('aria-pressed', 'true');
  expect(dirtyGuard.isDirty()).toBe(true);
  expect(fake.rpcCalls('training_attendance_save_batch')).toHaveLength(0);
});
