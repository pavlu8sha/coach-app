import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { today } from '../lib/coach';
import { tbilisiToday } from '../lib/campAttention';
import { seasonStart } from '../lib/seasonStats';
import { fake } from '../test/fakeSupabase';
import PlayerEdit, { type PlayerForm } from './PlayerEdit';

const groups = [{ id: 'g1', name: 'U13-C' }, { id: 'g2', name: 'U13-B' }, { id: 'g3', name: 'Индивидуальные / вратарские' }, { id: 'g4', name: 'Isani' }];
const initial: PlayerForm = {
  id: 'p1', full_name: 'Иванов Петр', first_name: null, last_name: null, primary_position: null,
  jersey_number: null, jersey_team: null, jersey_season_start: null, birth_date: null, group_id: 'g1', status: 'active',
};
const blank: PlayerForm = { full_name: '', first_name: null, last_name: null, primary_position: null, jersey_number: null, jersey_team: null, jersey_season_start: null, birth_date: null, group_id: 'g1', status: 'active' };
const open = (onDone = vi.fn(), init = initial) => {
  if (init.id && !(fake.db.players ?? []).some(r => r.id === init.id)) (fake.db.players ??= []).push({ id: init.id, group_id: init.group_id });
  render(<PlayerEdit initial={init} groups={groups} clubId="c1" onDone={onDone} onCancel={() => {}} />);
  return onDone;
};

describe('Данные ребенка: перевод в другую группу (#261)', () => {
  it('смена группы меняет группу и в абонементе текущего месяца', async () => {
    const onDone = open();
    fireEvent.change(screen.getByLabelText('Группа'), { target: { value: 'g2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(fake.rpcCalls('player_save')).toEqual([expect.objectContaining({ p_id: 'p1', p_row: expect.objectContaining({ group_id: 'g2' }) })]);
    // абонемент и игрок меняются на сервере внутри player_save, клиент прямых записей не делает
    expect(fake.writes('players')).toEqual([]);
    expect(fake.writes('subscriptions')).toEqual([]);
  });
  it('без смены группы абонемент не трогаем', async () => {
    const onDone = open();
    fireEvent.change(screen.getByLabelText('Имя'), { target: { value: 'Петр Иванович' } });
    fireEvent.change(screen.getByLabelText('Фамилия'), { target: { value: 'Иванов' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(fake.rpcCalls('player_save')).toEqual([expect.objectContaining({ p_row: expect.objectContaining({ group_id: 'g1' }) })]);
    expect(fake.writes('subscriptions')).toEqual([]);
  });
  it('если сервер отклонил сохранение (в том числе ошибка абонемента), показывается ошибка и форма остается', async () => {
    const onDone = open();
    fake.rpc.player_save = () => ({ error: { message: 'boom' } });
    fireEvent.change(screen.getByLabelText('Группа'), { target: { value: 'g2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByText('Не удалось сохранить. Попробуйте еще раз.')).toBeInTheDocument();
    expect(screen.queryByText('boom')).toBeNull();
    expect(onDone).not.toHaveBeenCalled();
    expect(fake.writes('players')).toEqual([]);
  });
});

describe('Данные ребенка: заголовок экрана (#244)', () => {
  it('заголовок экрана — h1', () => {
    open();
    expect(screen.getByRole('heading', { level: 1, name: 'Данные ребенка' })).toBeInTheDocument();
  });
});

describe('Профиль игрока: имя, позиция и номер (#654)', () => {
  it('старая запись без отдельных имени и фамилии показывает сохраненное полное имя', () => {
    open();
    expect(screen.getByLabelText('Сохраненное полное имя')).toHaveValue('Иванов Петр');
  });

  it('сохраняет имя, фамилию, позицию и номер; full_name собирается как «Фамилия Имя»', async () => {
    const onDone = open();
    fireEvent.change(screen.getByLabelText('Имя'), { target: { value: 'Петр Иванович' } });
    fireEvent.change(screen.getByLabelText('Фамилия'), { target: { value: 'Иванов' } });
    fireEvent.change(screen.getByLabelText('Основная позиция'), { target: { value: 'Нападающий' } });
    fireEvent.change(screen.getByLabelText('Игровой номер'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(fake.rpcCalls('player_save')).toEqual([{
      p_id: 'p1',
      p_club: null,
      p_row: expect.objectContaining({ full_name: 'Иванов Петр Иванович' }),
      p_profile: { first_name: 'Петр Иванович', last_name: 'Иванов', primary_position: 'Нападающий', jersey_number: 10 },
    }]);
    expect(fake.writes('players')).toEqual([]);
    expect(fake.writes('player_profiles')).toEqual([]);
  });

  it('номер недоступен для индивидуальных и вратарских: подсказка называет эти группы', () => {
    open(vi.fn(), { ...initial, group_id: 'g3' });
    expect(screen.getByLabelText('Игровой номер')).toBeDisabled();
    expect(screen.getByText(/Для индивидуальных и вратарских групп номера нет/)).toBeInTheDocument();
  });

  it('номер доступен для группы вне команд (Isani, 0279): команда ISANI в подсказке', async () => {
    const onDone = open(vi.fn(), { ...initial, group_id: 'g4' });
    expect(screen.getByLabelText('Игровой номер')).toBeEnabled();
    expect(screen.getByText(/Команда: ISANI/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Игровой номер'), { target: { value: '14' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(fake.rpcCalls('player_save')[0]).toMatchObject({ p_profile: expect.objectContaining({ jersey_number: 14 }) });
  });

  it('номер, уже занятый другим игроком команды, не блокирует сохранение (повторы допустимы, 0279)', async () => {
    fake.db.player_jersey_history = [{ player_id: 'other', team: 'U13-B/C', season_start: seasonStart(today()), number: 10, valid_to: null }];
    const onDone = open();
    fireEvent.change(screen.getByLabelText('Игровой номер'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(fake.rpcCalls('player_save')).toHaveLength(1);
    expect(screen.queryByText(/уже занят/)).toBeNull();
  });

  it('новый игрок с номером, который уже у другого игрока команды, создается', async () => {
    fake.db.player_jersey_history = [{ player_id: 'other', team: 'U13-B/C', season_start: seasonStart(today()), number: 10, valid_to: null }];
    const onDone = open(vi.fn(), blank);
    fireEvent.change(screen.getByLabelText('Фамилия'), { target: { value: 'Петров' } });
    fireEvent.change(screen.getByLabelText('Имя'), { target: { value: 'Петр' } });
    fireEvent.change(screen.getByLabelText('Игровой номер'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(fake.rpcCalls('player_save')).toHaveLength(1);
  });

  it('история изменений только для чтения', async () => {
    fake.db.player_profile_history = [{ player_id: 'p1', field: 'primary_position', old_value: null, new_value: 'Нападающий', changed_at: '2026-11-16T10:00:00Z' }];
    fake.db.player_jersey_history = [{ player_id: 'p1', number: 10, team: 'U13-B/C', season_start: '2026-09-01', valid_from: '2026-11-16T10:00:00Z', valid_to: null }];
    open();
    fireEvent.click(await screen.findByText('История изменений'));
    expect(screen.getByText('Позиция: — → Нападающий')).toBeInTheDocument();
    expect(screen.getByText(/Номер 10: U13-B\/C, сезон с 01.09.2026 — действует/)).toBeInTheDocument();
  });

  it('новый игрок создается одним вызовом player_save с клубом, без прямых записей', async () => {
    const onDone = open(vi.fn(), blank);
    fireEvent.change(screen.getByLabelText('Фамилия'), { target: { value: 'Петров' } });
    fireEvent.change(screen.getByLabelText('Имя'), { target: { value: 'Петр' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(fake.rpcCalls('player_save')).toEqual([expect.objectContaining({ p_id: null, p_club: 'c1', p_row: expect.objectContaining({ full_name: 'Петров Петр' }) })]);
    expect(fake.writes('players')).toEqual([]);
    expect(fake.writes('player_profiles')).toEqual([]);
  });

  it('ошибка сервера при создании: сообщение, форма остается, повтор не создает второго игрока', async () => {
    const onDone = open(vi.fn(), blank);
    fake.rpc.player_save = () => ({ error: { message: 'jersey number is available only for a team group' } });
    fireEvent.change(screen.getByLabelText('Фамилия'), { target: { value: 'Петров' } });
    fireEvent.change(screen.getByLabelText('Имя'), { target: { value: 'Петр' } });
    fireEvent.change(screen.getByLabelText('Игровой номер'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByText('Не удалось сохранить. Попробуйте еще раз.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('player_save')).toHaveLength(2));
    expect(fake.rpcCalls('player_save').every(a => a.p_id === null)).toBe(true);
    expect(onDone).not.toHaveBeenCalled();
  });

  // И3.10: известные ошибки переводятся, технический текст не показывается
  it.each([
    ['forbidden', 'Нет прав на сохранение.'],
    ['group belongs to another club', 'Группа не относится к клубу игрока.'],
    ['player not found', 'Игрок не найден. Обновите список.'],
    ['new row violates check constraint "player_profiles_check" SQLSTATE 23514', 'Не удалось сохранить. Попробуйте еще раз.'],
  ])('ошибка сервера «%s» показывается понятным текстом', async (raw, shown) => {
    open();
    fake.rpc.player_save = () => ({ error: { message: raw } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByText(shown)).toBeInTheDocument();
    expect(screen.queryByText(raw)).toBeNull();
  });
});

// И3.9: отклоненный Promise не оставляет форму заблокированной
describe('Данные ребенка: сбой сети при сохранении', () => {
  const fill = () => {
    fireEvent.change(screen.getByLabelText('Фамилия'), { target: { value: 'Петров' } });
    fireEvent.change(screen.getByLabelText('Имя'), { target: { value: 'Петр' } });
    fireEvent.change(screen.getByLabelText('Основная позиция'), { target: { value: 'Вратарь' } });
    fireEvent.change(screen.getByLabelText('Игровой номер'), { target: { value: '10' } });
  };
  const SAFE = 'Не удалось сохранить. Попробуйте еще раз.';
  const expectRecovered = async (onDone: ReturnType<typeof vi.fn>) => {
    expect(await screen.findByText(SAFE)).toBeInTheDocument();
    expect(screen.queryByText(/network down/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Сохранить' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Отмена' })).toBeEnabled();
    expect(screen.getByLabelText('Фамилия')).toHaveValue('Петров');
    expect(screen.getByLabelText('Основная позиция')).toHaveValue('Вратарь');
    expect(screen.getByLabelText('Игровой номер')).toHaveValue(10);
    expect(onDone).not.toHaveBeenCalled();
  };
  const retry = async (onDone: ReturnType<typeof vi.fn>) => {
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
  };

  it('отказ поиска тезки', async () => {
    const onDone = open(vi.fn(), blank);
    fill();
    fake.rejects.players = 'network down';
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await expectRecovered(onDone);
    fake.rejects.players = '';
    delete fake.rejects.players;
    await retry(onDone);
    expect(fake.rpcCalls('player_save')).toHaveLength(1);
  });

  it('отказ player_save', async () => {
    const onDone = open(vi.fn(), blank);
    fill();
    fake.rpc.player_save = () => Promise.reject(new Error('network down'));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await expectRecovered(onDone);
    delete fake.rpc.player_save;
    await retry(onDone);
    expect(fake.rpcCalls('player_save')).toHaveLength(2);
  });
});

describe('Дата вступления (0251, #895)', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-04T21:30:00Z')); // уже 5 декабря в Тбилиси
    return () => { vi.useRealTimers(); };
  });

  const withJoined: PlayerForm = { ...blank, external_id: null, joined_on: null };
  it('новый игрок: подставлена сегодняшняя дата, она уходит в player_save', async () => {
    const onDone = open(vi.fn(), withJoined);
    expect(screen.getByLabelText('Дата вступления')).toHaveValue(tbilisiToday());
    fireEvent.change(screen.getByLabelText('Фамилия'), { target: { value: 'Петров' } });
    fireEvent.change(screen.getByLabelText('Имя'), { target: { value: 'Петр' } });
    fireEvent.change(screen.getByLabelText('Дата вступления'), { target: { value: '2026-12-05' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(fake.rpcCalls('player_save')).toEqual([expect.objectContaining({ p_row: expect.objectContaining({ joined_on: '2026-12-05' }) })]);
  });
  const save = () => fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
  const changeDate = (value: string) => fireEvent.change(screen.getByLabelText('Дата вступления'), { target: { value } });

  it('новый игрок с давней датой сохраняется только после подтверждения', async () => {
    const done = open(vi.fn(), { ...withJoined, first_name: 'Петр', last_name: 'Петров' });
    changeDate('2020-12-12');
    save();
    expect(await screen.findByRole('dialog')).toHaveTextContent('12.12.2020');
    expect(fake.rpcCalls('player_save')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Все верно' }));
    await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
    expect(fake.rpcCalls('player_save')).toEqual([expect.objectContaining({ p_row: expect.objectContaining({ joined_on: '2020-12-12' }) })]);
  });

  it('на сутки старше года по Тбилиси — можно отменить и исправить на ровно год', async () => {
    const done = open(vi.fn(), { ...initial, joined_on: null });
    changeDate('2025-12-04');
    save();
    fireEvent.click(await screen.findByRole('button', { name: 'Исправить дату' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Сохранить' })).toBeEnabled());
    expect(screen.getByLabelText('Дата вступления')).toHaveValue('2025-12-04');
    // фокус возвращает useEffect: он выполняется после показа, поэтому ждем его, а не проверяем сразу
    await waitFor(() => expect(screen.getByLabelText('Дата вступления')).toHaveFocus());
    expect(fake.rpcCalls('player_save')).toHaveLength(0);
    expect(done).not.toHaveBeenCalled();
    changeDate('2025-12-05');
    save();
    await waitFor(() => expect(done).toHaveBeenCalledOnce());
  });

  it('не запрашивает подтверждение неизмененной старой даты', async () => {
    const done = open(vi.fn(), { ...initial, joined_on: '2020-01-01' });
    save();
    await waitFor(() => expect(done).toHaveBeenCalledOnce());
    expect(fake.rpcCalls('player_save')[0].p_row).not.toHaveProperty('joined_on');
  });

  it('29 февраля граница приходится на 28 февраля прошлого года', async () => {
    vi.setSystemTime(new Date('2028-02-29T12:00:00Z'));
    const done = open(vi.fn(), { ...initial, joined_on: null });
    changeDate('2027-02-28');
    save();
    await waitFor(() => expect(done).toHaveBeenCalledOnce());
  });

  it('подсказка: у гостя пустая дата значит «без ограничения», у обычного игрока — день добавления', () => {
    open(vi.fn(), { ...initial, external_id: 'GUEST-X', joined_on: null });
    expect(screen.getByText(/ограничения по дате нет/)).toBeInTheDocument();
    cleanup();
    open(vi.fn(), { ...initial, external_id: null, joined_on: null });
    expect(screen.getByText(/считается день добавления игрока/)).toBeInTheDocument();
  });

  it('правка без изменения даты не отправляет joined_on, с изменением отправляет, пустое значение сбрасывает', async () => {
    const onDone = open(vi.fn(), { ...initial, external_id: null, joined_on: '2026-11-01' });
    expect(screen.getByLabelText('Дата вступления')).toHaveValue('2026-11-01');
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(fake.rpcCalls('player_save')[0].p_row).not.toHaveProperty('joined_on');
  });
  it('правка: измененная и очищенная дата уходят в player_save', async () => {
    const onDone = open(vi.fn(), { ...initial, external_id: null, joined_on: '2026-11-01' });
    fireEvent.change(screen.getByLabelText('Дата вступления'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(fake.rpcCalls('player_save')[0].p_row).toEqual(expect.objectContaining({ joined_on: null }));
  });
  it('0255: у гостя и игрока из импорта поле есть (пусто по умолчанию) и дата уходит в player_save', async () => {
    const onDone = open(vi.fn(), { ...initial, external_id: 'GUEST-RAK-DORIAN', joined_on: null });
    const field = screen.getByLabelText('Дата вступления');
    expect(field).toHaveValue('');
    fireEvent.change(field, { target: { value: '2026-12-03' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(fake.rpcCalls('player_save')[0].p_row).toEqual(expect.objectContaining({ joined_on: '2026-12-03' }));
  });
  it('поля нет, пока миграция не применена (joined_on не загружена), в том числе у игрока из импорта', () => {
    open(vi.fn(), { ...initial, external_id: 'KS-0001' });
    expect(screen.queryByLabelText('Дата вступления')).toBeNull();
  });
  it('поля нет, если колонка joined_on не пришла с сервера', () => {
    open(vi.fn(), { ...initial, external_id: null });
    expect(screen.queryByLabelText('Дата вступления')).toBeNull();
  });
});

describe('Статус в форме игрока (#707, С4)', () => {
  it('у существующего игрока статус только показывается: выбора нет, в player_save уходит прежний статус', async () => {
    const onDone = open(vi.fn(), { ...initial, status: 'paused' });
    expect(screen.queryByRole('combobox', { name: 'Статус' })).not.toBeInTheDocument();
    expect(screen.getByText('Пауза')).toBeInTheDocument();
    expect(screen.getByText('Паузу, уход и возвращение ставьте в карточке игрока: там сохраняется история и причина.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(fake.rpcCalls('player_save')[0]).toMatchObject({ p_row: expect.objectContaining({ status: 'paused' }) });
  });
  it('новый игрок создается только активным, выбора статуса и слова «Ушел» в форме нет', async () => {
    open(vi.fn(), blank);
    expect(screen.queryByRole('combobox', { name: 'Статус' })).not.toBeInTheDocument();
    expect(screen.queryByText('Ушел')).not.toBeInTheDocument();
  });
});
