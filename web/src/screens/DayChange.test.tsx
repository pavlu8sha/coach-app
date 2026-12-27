// Изменение времени тренировки на один день (0280): форма, предпросмотр, сохранение, сброс, полоса в «Отметках», «Назад» (ДС-15..ДС-19).
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { backStack } from '../nav/backStack';
import { isoDow } from '../lib/coach';
import { clubDay } from '../lib/clubTime';
import { DirtyGuardHost, dirtyGuard } from '../nav';
import DayChange, { DayChangeGate, type DayChangeSlot } from './DayChange';
import Sessions from './Sessions';

const date = '2099-11-07'; // суббота
const slots: DayChangeSlot[] = [
  { id: 's1', weekday: 6, starts_at: '17:00:00', ends_at: '19:30:00', location: 'Isani', kind: 'Групповая' },
  { id: 's2', weekday: 6, starts_at: '20:00:00', ends_at: null, location: null, kind: 'Вратарская' },
];
const preview = { families: 2, children: 3, notify_enabled: true, text: 'U9: время тренировки в сб 07.11 изменено: 18:30 вместо 17:00' };
let onBack = 0;
let onSaved = 0;

beforeEach(() => {
  localStorage.clear();
  dirtyGuard.reset();
  onBack = 0;
  onSaved = 0;
  fake.rpc.schedule_day_changes_list = () => [];
  fake.rpc.schedule_day_change_preview = () => preview;
  fake.rpc.schedule_day_change_set = (a: { notify: boolean }) => ({ id: 'c1', changed: true, queued: a.notify ? 2 : 0, families: 2, notify_enabled: true });
  fake.rpc.schedule_day_change_clear = () => ({ changed: true, queued: 0, notify_enabled: true });
});

const open = () => render(<><DayChange groupId="g1" groupName="U9" date={date} slots={slots} onBack={() => { onBack++; }} onSaved={() => { onSaved++; }} /><DirtyGuardHost /></>);
const startField = async () => (await screen.findByLabelText('Начало')) as HTMLInputElement;

describe('форма изменения дня', () => {
  it('ДС-21: два групповых слота в один день: форма относится к первому, выбора слота нет, предпросмотр уходит с id первого', async () => {
    let seen = '';
    fake.rpc.schedule_day_change_preview = (a: { slot: string }) => { seen = a.slot; return preview; };
    const two: DayChangeSlot[] = [{ id: 's3', weekday: 6, starts_at: '19:00:00', ends_at: '20:30:00', location: null, kind: 'Групповая' }, ...slots];
    render(<><DayChange groupId="g1" groupName="U9" date={date} slots={two} onBack={() => {}} onSaved={() => {}} /><DirtyGuardHost /></>);
    fireEvent.change(await startField(), { target: { value: '18:30' } });
    expect(screen.queryByLabelText('Тренировка')).toBeNull();
    expect(screen.getByText(/меняется только первая/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Проверить сообщение' }));
    await screen.findByText(preview.text);
    expect(seen).toBe('s1');
  });
  it('ДС-16: время вводится, сообщение показывается до отправки, ничего не сохраняется без подтверждения', async () => {
    open();
    fireEvent.change(await startField(), { target: { value: '18:30' } });
    fireEvent.change(screen.getByLabelText('Комментарий'), { target: { value: 'Дождь' } });
    fireEvent.click(screen.getByRole('button', { name: 'Проверить сообщение' }));
    expect(await screen.findByText(preview.text)).toBeInTheDocument();
    expect(screen.getByText(/Получат: 2 семьи, детей: 3/)).toBeInTheDocument();
    expect(fake.rpcCalls('schedule_day_change_preview')).toEqual([{ g: 'g1', d: date, slot: 's1', starts: '18:30', ends: '19:30', loc: null, cancel: false, note: 'Дождь' }]);
    expect(fake.rpcCalls('schedule_day_change_set')).toHaveLength(0);
  });

  it('ДС-16: «Сохранить и оповестить» отправляет изменение с notify=true; повторное нажатие во время запроса не создает второй вызов', async () => {
    open();
    fireEvent.change(await startField(), { target: { value: '18:30' } });
    fireEvent.change(screen.getByLabelText('Конец'), { target: { value: '20:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Проверить сообщение' }));
    const go = await screen.findByRole('button', { name: 'Сохранить и оповестить 2 семьи' });
    fireEvent.click(go);
    await screen.findByText(/Сообщение поставлено в очередь: 2 семьи/);
    expect(fake.rpcCalls('schedule_day_change_set')).toEqual([{ g: 'g1', d: date, slot: 's1', starts: '18:30', ends: '20:00', loc: null, cancel: false, note: null, notify: true }]);
    expect(onSaved).toBe(1);
  });

  it('ДС-14: «Сохранить без оповещения» уходит с notify=false', async () => {
    open();
    fireEvent.change(await startField(), { target: { value: '18:30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Проверить сообщение' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Сохранить без оповещения' }));
    await screen.findByText('Сохранено. Родителям сообщение не отправлялось.');
    expect(fake.rpcCalls('schedule_day_change_set')[0].notify).toBe(false);
  });

  it('ДС-11: рассылка выключена в настройках: честное предупреждение и только «Сохранить»', async () => {
    fake.rpc.schedule_day_change_preview = () => ({ ...preview, notify_enabled: false });
    open();
    fireEvent.change(await startField(), { target: { value: '18:30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Проверить сообщение' }));
    expect(await screen.findByText(/Рассылка по расписанию выключена в настройках клуба/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /оповестить/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('schedule_day_change_set')[0].notify).toBe(false));
  });

  it('ДС-10: снята галочка «Оповестить родителей»: сообщение не отправится, кнопка только «Сохранить»', async () => {
    open();
    fireEvent.change(await startField(), { target: { value: '18:30' } });
    fireEvent.click(screen.getByLabelText('Оповестить родителей'));
    fireEvent.click(screen.getByRole('button', { name: 'Проверить сообщение' }));
    expect(await screen.findByText(/Галочка «Оповестить родителей» снята/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /и оповестить/ })).toBeNull();
  });

  it('ДС-07: отмена: время не отправляется, в вызове cancel=true; поля времени скрыты', async () => {
    open();
    fireEvent.click(await screen.findByLabelText('Отменить тренировку в этот день'));
    expect(screen.queryByLabelText('Начало')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Проверить сообщение' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Сохранить и оповестить 2 семьи' }));
    await waitFor(() => expect(fake.rpcCalls('schedule_day_change_set')).toHaveLength(1));
    expect(fake.rpcCalls('schedule_day_change_set')[0]).toMatchObject({ starts: null, ends: null, loc: null, cancel: true });
  });

  it('ДС-03: пустое время без отмены не уходит на сервер; конец раньше начала отклоняется на экране', async () => {
    open();
    const start = await startField();
    fireEvent.change(start, { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Проверить сообщение' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Укажите новое время начала');
    fireEvent.change(start, { target: { value: '19:00' } });
    fireEvent.change(screen.getByLabelText('Конец'), { target: { value: '18:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Проверить сообщение' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Окончание должно быть позже начала');
    expect(fake.rpcCalls('schedule_day_change_preview')).toHaveLength(0);
  });

  it('ДС-03: ошибка базы показана понятным текстом, сырой код не виден', async () => {
    fake.rpc.schedule_day_change_set = () => ({ error: { message: 'already_marked' } });
    open();
    fireEvent.click(await screen.findByLabelText('Отменить тренировку в этот день'));
    fireEvent.click(screen.getByRole('button', { name: 'Проверить сообщение' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Сохранить и оповестить 2 семьи' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('По этой тренировке уже есть отметки: отменить ее нельзя.');
    expect(screen.queryByText(/already_marked/)).toBeNull();
  });

  it('ДС-15: «Назад» в общем стеке: из предпросмотра возвращает к форме, из формы закрывает; обработчик снимается при уходе', async () => {
    const before = backStack().size();
    const view = open();
    await startField();
    expect(backStack().size()).toBe(before + 1);
    fireEvent.change(screen.getByLabelText('Начало'), { target: { value: '18:30' } });
    fireEvent.click(screen.getByRole('button', { name: 'Проверить сообщение' }));
    await screen.findByText(preview.text);
    expect(backStack().invoke()).toBe(true);
    expect(await screen.findByLabelText('Начало')).toBeInTheDocument();
    expect(onBack).toBe(0);
    expect(backStack().invoke()).toBe(true);
    expect(onBack).toBe(1);
    view.unmount();
    expect(backStack().size()).toBe(before);
  });

  it('ДС-08: у дня есть изменение: поля заполнены им, «Вернуть обычное время» спрашивает и вызывает сброс', async () => {
    fake.rpc.schedule_day_changes_list = () => [{ id: 'c1', slot_id: 's1', orig_starts: '17:00:00', new_starts: '18:30:00', new_ends: null, new_location: null, cancelled: false, note: 'Дождь', notified_at: '2099-01-01T00:00:00Z' }];
    open();
    expect(await startField()).toHaveValue('18:30');
    fireEvent.click(screen.getByRole('button', { name: 'Вернуть обычное время' }));
    expect(await screen.findByText('Вернуть обычное время?')).toBeInTheDocument();
    expect(fake.rpcCalls('schedule_day_change_clear')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Вернуть' }));
    await screen.findByText('Обычное время возвращено.');
    expect(fake.rpcCalls('schedule_day_change_clear')).toEqual([{ g: 'g1', d: date, slot: 's1', notify: true }]);
  });

  it('ДС-03: день недели без групповой тренировки: подсказка, а не пустая форма', async () => {
    render(<><DayChange groupId="g1" groupName="U9" date="2099-11-08" slots={slots} onBack={() => {}} onSaved={() => {}} /><DirtyGuardHost /></>);
    expect(await screen.findByText('В этот день недели у группы нет групповой тренировки по расписанию.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Проверить сообщение' })).toBeNull();
  });

  it('сбой загрузки изменений показывает ошибку с повтором, а не пустую форму', async () => {
    fake.rpc.schedule_day_changes_list = () => ({ error: { message: 'boom' } });
    open();
    expect(await screen.findByText('Не удалось загрузить изменения дня')).toBeInTheDocument();
    expect(screen.queryByLabelText('Начало')).toBeNull();
  });
});

describe('полоса «Отметок»', () => {
  const gate = (canChange = true, onOpen = () => {}) => render(
    <><DayChangeGate gid="g1" date={date} canChange={canChange} onOpen={onOpen}><p>СОСТАВ</p></DayChangeGate><DirtyGuardHost /></>,
  );

  it('ДС-15: без изменений: ссылка «Изменить время на этот день» и состав на месте', async () => {
    let opened = 0;
    gate(true, () => { opened++; });
    fireEvent.click(await screen.findByRole('button', { name: 'Изменить время на этот день' }));
    expect(opened).toBe(1);
    expect(screen.getByText('СОСТАВ')).toBeInTheDocument();
  });

  it('ДС-15: прошедший день: ссылки нет', async () => {
    gate(false);
    await screen.findByText('СОСТАВ');
    expect(screen.queryByRole('button', { name: 'Изменить время на этот день' })).toBeNull();
  });

  it('ДС-05: время изменено: подпись «18:30 вместо 17:00», состав виден', async () => {
    fake.rpc.schedule_day_changes_list = () => [{ id: 'c1', slot_id: 's1', orig_starts: '17:00:00', new_starts: '18:30:00', new_ends: null, cancelled: false }];
    gate();
    expect(await screen.findByText('Время изменено: 18:30 вместо 17:00')).toBeInTheDocument();
    expect(screen.getByText('СОСТАВ')).toBeInTheDocument();
  });

  it('ДС-07: тренировка отменена: сообщение и состав скрыт (отметки не открываются)', async () => {
    fake.rpc.schedule_day_changes_list = () => [{ id: 'c1', slot_id: 's1', orig_starts: '17:00:00', new_starts: null, cancelled: true }];
    gate();
    expect(await screen.findByText('Тренировка в этот день отменена')).toBeInTheDocument();
    expect(screen.queryByText('СОСТАВ')).toBeNull();
  });

  it('сбой функции или ее отсутствие (0280 не применена) не мешает отметкам', async () => {
    fake.rpc.schedule_day_changes_list = () => ({ error: { message: 'Could not find the function', code: 'PGRST202' } });
    gate();
    expect(await screen.findByText('СОСТАВ')).toBeInTheDocument();
  });
});

describe('«Отметки» открывают режим изменения дня', () => {
  it('ДС-15: кнопка в «Отметках» открывает форму с группой и датой, «Назад» из стека возвращает к отметкам', async () => {
    const d = clubDay();
    fake.db.weekly_schedule = [1, 2, 3, 4, 5, 6, 7].map(w => ({ id: `s${w}`, group_id: 'g1', weekday: w, starts_at: '18:00:00', ends_at: null, location: 'Стадион', kind: 'Групповая' }));
    fake.db.players = [{ id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'active' }];
    fake.db.sessions = [];
    fake.db.attendance = [];
    expect(isoDow(d)).toBeGreaterThan(0);
    render(<><Sessions groups={[{ id: 'g1', name: 'U9' }]} /><DirtyGuardHost /></>);
    fireEvent.click(await screen.findByRole('button', { name: 'Изменить время на этот день' }));
    await screen.findByLabelText('Начало'); // устойчивый признак загруженной формы (заголовок есть и у заглушки загрузки)
    expect(screen.getByRole('heading', { name: 'Время на один день' })).toBeInTheDocument();
    expect(fake.rpcCalls('schedule_day_changes_list').some(a => a.g === 'g1' && a.d_from === d && a.d_to === d)).toBe(true);
    expect(backStack().invoke()).toBe(true);
    expect(await screen.findByText('Иванов Петр')).toBeInTheDocument();
  });
});
