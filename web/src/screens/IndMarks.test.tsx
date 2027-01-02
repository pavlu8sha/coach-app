import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useState } from 'react';
import { clubDay as today } from '../lib/clubTime';
import { DirtyGuardHost, dirtyGuard, NavProvider, NavRoot } from '../nav';
import { BottomNav } from '../ui/components';
import Sessions from './Sessions';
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

// The real Sessions route uses managed BackNav; this harness keeps the actual
// shared nav/confirmation/bottom tabs, with synthetic RPCs and no App boot.
function JournalRoute() {
  const [section, setSection] = useState<'marks' | 'other'>('marks');
  return <NavProvider initial="marks">
    {section === 'marks'
      ? <NavRoot root="marks"><Sessions groups={[]} /></NavRoot>
      : <p>Другой раздел</p>}
    <BottomNav label="Разделы" value={section} onChange={setSection}
      items={[{ value: 'marks', label: 'Отметки', icon: 'user' }, { value: 'other', label: 'Другой раздел', icon: 'user' }]} />
    <DirtyGuardHost />
  </NavProvider>;
}

const openJournal = async (kind: 'ind' | 'goalkeepers' | 'extra') => {
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  const d = today();
  fake.rpc.ind_roster_list = () => kind === 'extra' ? [] : baseline.map(p => ({
    session_id: session.id, starts_at: d + 'T18:00:00', topic: 'Тестовое занятие',
    goalkeepers: kind === 'goalkeepers', player_id: p.player_id, full_name: p.full_name, attended: p.attended,
  }));
  fake.rpc.extra_roster_list = () => kind !== 'extra' ? [] : baseline.map(p => ({
    session_id: session.id, starts_on: d, place: 'Тестовое занятие',
    player_id: p.player_id, full_name: p.full_name, attended: p.attended,
  }));
  render(<JournalRoute />);
  fireEvent.click(await screen.findByRole('tab', { name: 'Индивидуальные' }));
  fireEvent.click(await screen.findByText('Записано: 2'));
  await screen.findByRole('group', { name: 'Посещаемость: Иванов Петр' });
  expect(dirtyGuard.isDirty()).toBe(false);
};

const guardDialog = async () => {
  const dialog = await screen.findByRole('dialog', { name: 'Уйти?' });
  expect(dialog).toHaveTextContent('При уходе локальный ввод будет потерян. Если отметки уже отправлены, после возврата проверьте, сохранились ли они.');
  expect(dialog).not.toHaveTextContent('Введенные изменения не сохранятся.');
  return dialog;
};
const cancelLeave = async () => {
  fireEvent.click(within(await guardDialog()).getByRole('button', { name: 'Отмена' }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
};
const confirmLeave = async () => fireEvent.click(within(await guardDialog()).getByRole('button', { name: 'Уйти' }));
const attempts = () => fake.rpcCalls('training_attendance_save_batch');
const expectDraft = () => {
  expect(present('Иванов Петр')).toHaveAttribute('aria-pressed', 'true');
  expect(within(screen.getByRole('group', { name: 'Посещаемость: Сидоров Ян' })).getByRole('button', { name: 'Не был' })).toHaveAttribute('aria-pressed', 'true');
};

describe('unsaved individual marks in the real journal route', () => {
  it('ordinary Back cancellation retains edits, system Back discard leaves and reopening reads server, no write', async () => {
    fake.rpc.training_attendance_snapshot = () => baseline;
    await openJournal('ind');
    await markPair();
    expect(dirtyGuard.isDirty()).toBe(true);
    const unload = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unload);
    expect(unload.defaultPrevented).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    await cancelLeave();
    expectDraft();
    expect(attempts()).toHaveLength(0);
    act(() => { window.history.back(); });
    await confirmLeave();
    await screen.findByText('Записано: 2');
    await waitFor(() => expect(dirtyGuard.isDirty()).toBe(false));
    fireEvent.click(screen.getByText('Записано: 2'));
    await screen.findByRole('group', { name: 'Посещаемость: Иванов Петр' });
    expect(present('Иванов Петр')).toHaveAttribute('aria-pressed', 'false');
    expect(fake.rpcCalls('training_attendance_snapshot')).toEqual([
      { p_kind: 'ind', p_session: 's1' }, { p_kind: 'ind', p_session: 's1' },
    ]);
    expect(attempts()).toHaveLength(0);
  });

  it('unknown result stays pending on canceled tab change; fresh unchanged versions enable only explicit retry, success clears guard', async () => {
    let reads = 0;
    fake.rpc.training_attendance_snapshot = () => ++reads === 2 ? { data: null, error: { message: 'offline' } } : baseline;
    fake.rpc.training_attendance_save_batch = () => ({ data: null, error: { message: 'lost response' } });
    await openJournal('goalkeepers');
    fireEvent.click(await markPair());
    const retry = await screen.findByRole('button', { name: 'Повторить проверку' });
    expect(screen.getByRole('alert')).toHaveTextContent('Не удалось проверить сохранение.');
    expect(dirtyGuard.isDirty()).toBe(true);
    expect(attempts()).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Другой раздел' }));
    await cancelLeave();
    expectDraft();
    expect(retry).toBeVisible();
    expect(screen.getByRole('button', { name: 'Сохранить отметки' })).toBeDisabled();
    expect(attempts()).toHaveLength(1);
    fireEvent.click(retry);
    await screen.findByText(/Сохранение не подтверждено/);
    expectDraft();
    expect(dirtyGuard.isDirty()).toBe(true);
    expect(attempts()).toHaveLength(1);
    const original = attempts()[0];
    fake.rpc.training_attendance_save_batch = () => saved;
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить отметки' }));
    expect(await screen.findByText('Отметки сохранены.')).toBeVisible();
    await waitFor(() => expect(dirtyGuard.isDirty()).toBe(false));
    expect(attempts()).toEqual([original, original]);
    fireEvent.click(screen.getByRole('button', { name: 'Другой раздел' }));
    expect(await screen.findByText('Другой раздел', { selector: 'p' })).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('fresh version conflict clears guard and leaves authoritative rows without a replay', async () => {
    const other = [{ ...baseline[0], attended: false, version: 'concurrent' }, baseline[1]];
    let reads = 0;
    fake.rpc.training_attendance_snapshot = () => ++reads === 1 ? baseline : other;
    fake.rpc.training_attendance_save_batch = () => ({ data: null, error: { message: 'attendance snapshot conflict', code: '40001' } });
    await openJournal('extra');
    fireEvent.click(await markPair());
    expect(await screen.findByRole('alert')).toHaveTextContent('Отметки изменились');
    await waitFor(() => expect(dirtyGuard.isDirty()).toBe(false));
    expect(present('Иванов Петр')).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    expect(await screen.findByText('Записано: 2')).toBeVisible();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(attempts()).toHaveLength(1);
    expect(attempts()[0]).toMatchObject({ p_kind: 'extra' });
  });

  it('leave after cancel during an in-flight save drops local draft, not a promise about server outcome; no replay or late read', async () => {
    let deliver!: (data: unknown) => void;
    const response = new Promise(done => { deliver = done; });
    fake.rpc.training_attendance_snapshot = () => baseline;
    fake.rpc.training_attendance_save_batch = () => response;
    await openJournal('ind');
    fireEvent.click(await markPair());
    await waitFor(() => expect(attempts()).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    await cancelLeave();
    expectDraft();
    expect(screen.getByRole('button', { name: 'Сохранить отметки' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Другой раздел' }));
    await confirmLeave();
    expect(await screen.findByText('Другой раздел', { selector: 'p' })).toBeVisible();
    await waitFor(() => expect(dirtyGuard.isDirty()).toBe(false));
    await act(async () => deliver({ data: null, error: { message: 'lost response' } }));
    expect(attempts()).toHaveLength(1);
    expect(fake.rpcCalls('training_attendance_snapshot')).toHaveLength(1);
    expect(screen.queryByText('Отметки сохранены.')).toBeNull();
  });

  it('native Telegram Back on unknown result cancels or discards local pending without another batch', async () => {
    let back: (() => void) | null = null;
    const enableClosingConfirmation = vi.fn(), disableClosingConfirmation = vi.fn();
    const BackButton = { onClick: vi.fn((fn: () => void) => { back = fn; }), offClick: vi.fn(), show: vi.fn(), hide: vi.fn() };
    // No App/auth boot and no MainButton; only inert local Telegram Back methods.
    vi.stubGlobal('Telegram', { WebApp: { initData: 'synthetic-navigation-only', BackButton, enableClosingConfirmation, disableClosingConfirmation } });
    let reads = 0;
    fake.rpc.training_attendance_snapshot = () => ++reads === 1 ? baseline : { data: null, error: { message: 'offline' } };
    fake.rpc.training_attendance_save_batch = () => ({ data: null, error: { message: 'lost response' } });
    await openJournal('extra');
    fireEvent.click(await markPair());
    await screen.findByRole('button', { name: 'Повторить проверку' });
    expect(screen.getByRole('alert')).toHaveTextContent('Не удалось проверить сохранение.');
    expect(screen.queryByRole('button', { name: 'Назад' })).toBeNull();
    expect(enableClosingConfirmation).toHaveBeenCalled();
    expect(BackButton.onClick).toHaveBeenCalledTimes(1);
    act(() => back?.());
    await cancelLeave();
    expectDraft();
    expect(screen.getByRole('button', { name: 'Повторить проверку' })).toBeVisible();
    expect(attempts()).toHaveLength(1);
    act(() => back?.());
    await confirmLeave();
    expect(await screen.findByText('Записано: 2')).toBeVisible();
    await waitFor(() => expect(dirtyGuard.isDirty()).toBe(false));
    expect(disableClosingConfirmation).toHaveBeenCalled();
    expect(attempts()).toHaveLength(1);
    expect(fake.rpcCalls('training_attendance_snapshot')).toHaveLength(2);
  });
});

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

it('после изменения на другом устройстве сохраняет остальные правки и ждет решения тренера', async () => {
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
