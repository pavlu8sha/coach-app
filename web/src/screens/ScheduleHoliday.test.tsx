// Каникулы (0396): выбор групп, предпросмотр до отправки, отмена с оповещением и без, снятие, «Назад» (К-01..К-07).
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { backStack } from '../nav/backStack';
import ScheduleHoliday from './ScheduleHoliday';

const preview = {
  groups: [
    { group_id: 'g1', name: 'Isani U9', cancel: 3, already: 0, marked: 0, multi: 0, first: '2026-12-31', last: '2027-01-09', resume: '2027-01-11' },
    { group_id: 'g2', name: 'Ortachala U11', cancel: 2, already: 1, marked: 1, multi: 1, first: '2026-12-31', last: '2027-01-09', resume: '2027-01-12' },
  ],
  families: 4, children: 5, notify_enabled: true, text: 'Каникулы. Новый год.\nIsani U9: каникулы, тренировок нет с чт 31.12 по вс 10.01',
};
let onBack = 0;
let onSaved = 0;

beforeEach(() => {
  localStorage.clear();
  onBack = 0;
  onSaved = 0;
  fake.db.groups = [
    { id: 'g1', name: 'Isani U9', location: 'Исани' },
    { id: 'g2', name: 'Ortachala U11', location: 'Ortachala' },
    { id: 'g3', name: 'U13-A', location: 'Красный парк' },
  ];
  fake.rpc.schedule_holiday_preview = () => preview;
  fake.rpc.schedule_holiday_set = (a: { notify: boolean }) => ({ cancelled: 5, skipped_marked: 1, skipped_already: 1, queued: a.notify ? 4 : 0, notify_enabled: true });
  fake.rpc.schedule_holiday_clear = () => ({ cleared: 5, queued: 0, notify_enabled: true });
});

const open = () => render(<ScheduleHoliday onBack={() => { onBack++; }} onSaved={() => { onSaved++; }} />);
const fill = async () => {
  await screen.findByText('Isani U9');
  fireEvent.click(screen.getByRole('button', { name: 'Выбрать все: Isani' }));
  fireEvent.click(screen.getByRole('button', { name: 'Выбрать все: Ortachala' }));
  fireEvent.change(screen.getByLabelText('С даты'), { target: { value: '2026-12-31' } });
  fireEvent.change(screen.getByLabelText('По дату'), { target: { value: '2027-01-11' } });
};

describe('Каникулы', () => {
  it('К-03: группы выбираются по филиалам, предпросмотр уходит с группами и датами, сохранения нет', async () => {
    open();
    await fill();
    fireEvent.change(screen.getByLabelText('Комментарий'), { target: { value: 'Новый год' } });
    fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));
    await screen.findByText('Проверьте отмену');
    expect(fake.rpcCalls('schedule_holiday_preview')).toEqual([{ gids: ['g1', 'g2'], d_from: '2026-12-31', d_to: '2027-01-11', note: 'Новый год' }]);
    expect(screen.getByText(/Isani U9: каникулы, тренировок нет с чт 31.12 по вс 10.01/)).toBeInTheDocument();
    expect(screen.getByText(/Получат: 4 семьи, детей: 5/)).toBeInTheDocument();
    expect(screen.getByText(/Не отменятся дни с отметками: 1/)).toBeInTheDocument();
    expect(screen.getByText(/две групповые тренировки, отменяется первая/)).toBeInTheDocument();
    expect(fake.rpcCalls('schedule_holiday_set')).toHaveLength(0);
  });

  it('К-05: «Отменить и оповестить» уходит с notify=true, итог показывает число отмен и семей', async () => {
    open();
    await fill();
    fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Отменить и оповестить 4 семьи' }));
    await screen.findByText(/Отменено тренировок: 5/);
    expect(fake.rpcCalls('schedule_holiday_set')).toEqual([{ gids: ['g1', 'g2'], d_from: '2026-12-31', d_to: '2027-01-11', note: null, notify: true }]);
    expect(screen.getByText(/Сообщение поставлено в очередь: 4 семьи/)).toBeInTheDocument();
    expect(screen.getByText(/с уже поставленными отметками: 1/)).toBeInTheDocument();
    expect(onSaved).toBe(1);
  });

  it('К-05: «Отменить без оповещения» уходит с notify=false', async () => {
    open();
    await fill();
    fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Отменить без оповещения' }));
    await screen.findByText(/Родителям сообщение не отправлялось/);
    expect(fake.rpcCalls('schedule_holiday_set')[0].notify).toBe(false);
  });

  it('К-02: без групп и без дат отправки нет; конец раньше начала отклоняется на экране', async () => {
    open();
    await screen.findByText('Isani U9');
    fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));
    expect(await screen.findByText('Выберите хотя бы одну группу.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Выбрать все: Isani' }));
    fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));
    expect(await screen.findByText('Укажите даты каникул.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('С даты'), { target: { value: '2027-01-11' } });
    fireEvent.change(screen.getByLabelText('По дату'), { target: { value: '2027-01-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));
    expect(await screen.findByText('Конец периода раньше начала.')).toBeInTheDocument();
    expect(fake.rpcCalls('schedule_holiday_preview')).toHaveLength(0);
  });

  it('К-02: ошибка базы «нет доступа» показывается понятным текстом', async () => {
    fake.rpc.schedule_holiday_preview = () => ({ data: null, error: { message: 'forbidden' } });
    open();
    await fill();
    fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(fake.rpcCalls('schedule_holiday_set')).toHaveLength(0);
  });

  it('К-11: 101 семья в кнопке в винительном падеже; лимит времени базы не показывается как «Нет связи», повтор возможен', async () => {
    fake.rpc.schedule_holiday_preview = () => ({ ...preview, families: 101 });
    fake.rpc.schedule_holiday_set = () => ({ error: { message: 'canceling statement due to statement timeout' } });
    open();
    await fill();
    fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));
    const go = await screen.findByRole('button', { name: 'Отменить и оповестить 101 семью' });
    fireEvent.click(go);
    expect(await screen.findByRole('alert')).toHaveTextContent('База не успела выполнить действие, оно не сохранено.');
    expect(screen.queryByText(/Нет связи/)).toBeNull();
    expect(screen.getByRole('button', { name: 'Отменить и оповестить 101 семью' })).toBeEnabled();
    expect(onSaved).toBe(0);
  });

  it('К-07: «Снять каникулы» просит подтверждение и вызывает функцию снятия', async () => {
    open();
    await fill();
    fireEvent.click(screen.getByRole('button', { name: 'Снять каникулы' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Снять' }));
    await screen.findByText(/Возвращено тренировок: 5/);
    expect(fake.rpcCalls('schedule_holiday_clear')).toEqual([{ gids: ['g1', 'g2'], d_from: '2026-12-31', d_to: '2027-01-11', notify: true }]);
  });

  const indPreview = { prevent: 3, already: 0, cancel: [{ starts: '2027-01-09T19:00:00', goalkeepers: false, players: 4 }], kept: [{ starts: '2027-01-10T18:00:00', goalkeepers: true }], families: 3, notify_enabled: true };
  const indOnly = async () => {
    fake.rpc.ind_holiday_preview = () => indPreview;
    fake.rpc.ind_holiday_set = () => ({ prevented: 3, cancelled: 1, kept: 1, queued: 3 });
    fake.rpc.ind_holiday_clear = () => ({ restored: 4 });
    open();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Индивидуальные и вратарские' }));
    fireEvent.change(screen.getByLabelText('С даты'), { target: { value: '2026-12-31' } });
    fireEvent.change(screen.getByLabelText('По дату'), { target: { value: '2027-01-11' } });
  };

  it('К-12: без галочки функции индивидуальных не вызываются', async () => {
    open();
    await fill();
    fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Отменить и оповестить 4 семьи' }));
    await screen.findByText(/Отменено тренировок: 5/);
    expect(fake.rpcCalls('ind_holiday_preview')).toHaveLength(0);
    expect(fake.rpcCalls('ind_holiday_set')).toHaveLength(0);
  });

  it('К-12: только индивидуальные, без групп: предпросмотр, отмена и итог', async () => {
    await indOnly();
    fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));
    await screen.findByText('Не будут созданы: 3. Запись на них не откроется.');
    expect(document.body).toHaveTextContent(/Индивидуальная, .*09\.01.* 19:00: записано 4/);
    expect(document.body).toHaveTextContent(/Останутся, там есть оплата или отметки.*Вратарская, .*10\.01.* 18:00/);
    expect(screen.getByText('Записанным уйдет отдельное сообщение: 3 семьи.')).toBeInTheDocument();
    expect(fake.rpcCalls('ind_holiday_set')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Отменить и оповестить родителей' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Индивидуальные и вратарские: отменено 1, не будет создано 3. Остались занятия с оплатой или отметками: 1. Сообщений поставлено в очередь: 3.');
    expect(fake.rpcCalls('ind_holiday_set')).toEqual([{ d_from: '2026-12-31', d_to: '2027-01-11', note: null, notify: true }]);
    expect(fake.rpcCalls('schedule_holiday_preview')).toHaveLength(0);
    expect(fake.rpcCalls('schedule_holiday_set')).toHaveLength(0);
    expect(onSaved).toBe(1);
  });

  it('К-12: группы отменились, индивидуальные нет: экран говорит об этом, повтор возможен', async () => {
    await indOnly();
    fireEvent.click(screen.getByRole('button', { name: 'Выбрать все: Isani' }));
    fake.rpc.ind_holiday_set = () => ({ error: { message: 'canceling statement due to statement timeout' } });
    fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Отменить и оповестить родителей' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Групповые тренировки отменены, индивидуальные и вратарские нет. Нажмите еще раз. База не успела');
    fake.rpc.ind_holiday_set = () => ({ prevented: 3, cancelled: 1, kept: 0, queued: 3 });
    fireEvent.click(screen.getByRole('button', { name: 'Отменить и оповестить родителей' }));
    expect(await screen.findByRole('status')).toHaveTextContent('отменено 1, не будет создано 3');
  });

  it('К-12д: снятие только индивидуальных: подтверждение предупреждает о записях, группы не трогаются', async () => {
    await indOnly();
    fireEvent.click(screen.getByRole('button', { name: 'Снять каникулы' }));
    expect(await screen.findByRole('dialog')).toHaveTextContent('прежние записи не вернутся');
    fireEvent.click(screen.getByRole('button', { name: 'Снять' }));
    expect(await screen.findByRole('status')).toHaveTextContent('Индивидуальных и вратарских снова разрешено: 4.');
    expect(fake.rpcCalls('ind_holiday_clear')).toEqual([{ d_from: '2026-12-31', d_to: '2027-01-11' }]);
    expect(fake.rpcCalls('schedule_holiday_clear')).toHaveLength(0);
  });

  it('«Назад» из формы закрывает режим, из предпросмотра возвращает к форме (через общий стек)', async () => {
    open();
    await fill();
    fireEvent.click(screen.getByRole('button', { name: 'Проверить' }));
    await screen.findByText('Проверьте отмену');
    backStack().invoke();
    await screen.findByRole('button', { name: 'Проверить' });
    expect(onBack).toBe(0);
    backStack().invoke();
    await waitFor(() => expect(onBack).toBe(1));
  });
});
