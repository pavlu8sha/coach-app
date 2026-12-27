import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { isoDow, today } from '../lib/coach';
import { fake } from '../test/fakeSupabase';
import TrainerLog from './TrainerLog';

// Заголовок карточки: время внутри неразрывного span, поэтому ищем по полному тексту <b>
const title = (t: string) => (_: string, el: Element | null) => el?.tagName === 'B' && el.textContent === t.replace(' · ', '');

function seed(logs: Record<string, unknown>[] = []) {
  fake.db.weekly_schedule = [
    { weekday: isoDow(today()), starts_at: '17:00:00', ends_at: '18:30:00', location: 'Зал', coaches: 'Павел, Соприк', kind: 'Групповая', source_key: `${isoDow(today())}|17:00|U9` },
    { weekday: isoDow(today()), starts_at: '17:00:00', ends_at: '18:30:00', location: 'Зал', coaches: 'Павел, Соприк', kind: 'Групповая', source_key: `${isoDow(today())}|17:00|U9` }, // дубль строки группы в отметках
  ];
  fake.db.training_log = logs;
}
const row = (id: string, coach: string, held = true) => ({ id, held_on: today(), coach, location: 'Зал', group_label: 'U9', kind: 'Групповая', starts_at: '17:00:00', ends_at: '18:30:00', hours: 1.5, held });

describe('«Учет тренеров»', () => {
  it('план из расписания показывается один раз; «Проведена» подтверждает с тренерами по плану', async () => {
    seed();
    fake.rpc.tl_confirm = () => 2;
    render(<TrainerLog />);
    expect(await screen.findByText(title('U9 · 17:00–18:30'))).toBeInTheDocument();
    expect(screen.getAllByText(title('U9 · 17:00–18:30'))).toHaveLength(1);
    expect(screen.getByText(/по плану: Павел, Соприк/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Проведена' }));
    await waitFor(() => expect(fake.rpcCalls('tl_confirm')).toHaveLength(1));
    expect(fake.rpcCalls('tl_confirm')[0]).toMatchObject({ d: today(), label: 'U9', kind: 'Групповая', st: '17:00', en: '18:30', coaches: ['Павел', 'Соприк'] });
  });

  it('слоты одной группы с разным временем (16:45 и 17:00) склеиваются в одну карточку с ранним временем', async () => {
    const dow = isoDow(today());
    fake.db.weekly_schedule = [
      { weekday: dow, starts_at: '17:00:00', ends_at: '18:00:00', location: 'Зал', coaches: 'Павел, Соприк', kind: 'Групповая', source_key: `${dow}|16:45|U10-A/B` },
      { weekday: dow, starts_at: '16:45:00', ends_at: '18:00:00', location: 'Зал', coaches: 'Павел, Соприк', kind: 'Групповая', source_key: `${dow}|16:45|U10-A/B` },
    ];
    fake.db.training_log = [];
    fake.rpc.tl_confirm = () => 2;
    render(<TrainerLog />);
    expect(await screen.findByText(title('U10-A/B · 16:45–18:00'))).toBeInTheDocument();
    expect(screen.getAllByText(title('U10-A/B · 16:45–18:00'))).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: 'Проведена' }));
    await waitFor(() => expect(fake.rpcCalls('tl_confirm')[0]).toMatchObject({ label: 'U10-A/B', st: '16:45', coaches: ['Павел', 'Соприк'] }));
  });

  it('проведенная запись с другим временем не дает второй карточки «Не отмечена»', async () => {
    const dow = isoDow(today());
    fake.db.weekly_schedule = [
      { weekday: dow, starts_at: '17:15:00', ends_at: '18:30:00', location: 'Зал', coaches: 'Паша, Цотне', kind: 'Групповая', source_key: `${dow}|17:15|U10-A/B` },
    ];
    fake.db.training_log = ['Паша', 'Цотне'].map((c, i) => ({ ...row('x' + i, c), group_label: 'U10-A/B', starts_at: '17:00:00' }));
    render(<TrainerLog />);
    expect(await screen.findByText(title('U10-A/B · 17:00–18:30'))).toBeInTheDocument();
    expect(screen.getAllByText(title('U10-A/B · 17:00–18:30'))).toHaveLength(1);
    expect(screen.queryByText('Не отмечена')).not.toBeInTheDocument();
    expect(screen.getByText(/Паша · 1.5 ч/)).toBeInTheDocument();
  });

  it('проведенная тренировка: тренеры и часы, замена и добавление', async () => {
    seed([row('l1', 'Павел')]);
    fake.rpc.tl_replace_coach = () => null;
    fake.rpc.tl_add = () => 'x';
    render(<TrainerLog />);
    const card = (await screen.findByText(title('U9 · 17:00–18:30'))).closest('.ks-card') as HTMLElement;
    expect(within(card).getByText('Проведена')).toBeInTheDocument();
    expect(within(card).getByText('Павел · 1.5 ч')).toBeInTheDocument();
    fireEvent.change(within(card).getByLabelText('Заменить тренера Павел'), { target: { value: 'Соприк' } });
    await waitFor(() => expect(fake.rpcCalls('tl_replace_coach')).toEqual([{ i: 'l1', new_coach: 'Соприк' }]));
    fireEvent.change(within(card).getByLabelText('Добавить тренера'), { target: { value: 'Соприк' } });
    await waitFor(() => expect(fake.rpcCalls('tl_add')).toHaveLength(1));
    expect(fake.rpcCalls('tl_add')[0]).toMatchObject({ d: today(), coach: 'Соприк', label: 'U9' });
  });

  it('до подтверждения правка времени, места и тренеров уходит в «Проведена»', async () => {
    seed();
    fake.rpc.tl_confirm = () => 1;
    render(<TrainerLog />);
    fireEvent.click(await screen.findByRole('button', { name: /Изменить время, место, тренеров/ }));
    fireEvent.change(screen.getByLabelText('Начало'), { target: { value: '18:00' } });
    fireEvent.change(screen.getByLabelText('Конец'), { target: { value: '19:30' } });
    fireEvent.change(screen.getByLabelText('Место'), { target: { value: 'Стадион' } });
    fireEvent.click(screen.getByRole('button', { name: 'Соприк' })); // снять Соприка из плана
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByText(title('U9 · 18:00–19:30'))).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Проведена' }));
    await waitFor(() => expect(fake.rpcCalls('tl_confirm')).toHaveLength(1));
    expect(fake.rpcCalls('tl_confirm')[0]).toMatchObject({ st: '18:00', en: '19:30', loc: 'Стадион', coaches: ['Павел'] });
  });

  it('у проведенной тренировки время и место меняются в базе', async () => {
    seed([row('l1', 'Павел'), row('l2', 'Соприк')]);
    fake.rpc.tl_edit_session = () => 2;
    render(<TrainerLog />);
    fireEvent.click(await screen.findByRole('button', { name: /Изменить время, место/ }));
    fireEvent.change(screen.getByLabelText('Начало'), { target: { value: '18:30' } });
    fireEvent.change(screen.getByLabelText('Конец'), { target: { value: '20:00' } });
    fireEvent.change(screen.getByLabelText('Место'), { target: { value: 'Другой зал' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('tl_edit_session')).toHaveLength(1));
    expect(fake.rpcCalls('tl_edit_session')[0]).toMatchObject({ d: today(), label: 'U9', old_st: '17:00', new_st: '18:30', new_loc: 'Другой зал' });
  });

  // #915 (0473): отказ базы понятен, а введенная правка остается на экране
  it.each([
    ['session exists at new time', /уже записана другая проведенная тренировка/],
    ['ambiguous session', /разные тренировки с одним названием/],
  ])('перенос отклонен базой (%s): понятный текст, форма открыта', async (message, text) => {
    seed([row('l1', 'Павел')]);
    fake.rpc.tl_edit_session = () => ({ error: { message } });
    render(<TrainerLog />);
    fireEvent.click(await screen.findByRole('button', { name: /Изменить время, место/ }));
    fireEvent.change(screen.getByLabelText('Начало'), { target: { value: '18:30' } });
    fireEvent.change(screen.getByLabelText('Конец'), { target: { value: '20:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByText(text)).toBeInTheDocument();
    expect(screen.getByLabelText('Начало')).toHaveValue('18:30');
  });

  it('будущую тренировку подтвердить нельзя — понятное сообщение', async () => {
    seed();
    fake.rpc.tl_confirm = () => ({ error: { message: 'date in the future' } });
    render(<TrainerLog />);
    fireEvent.click(await screen.findByRole('button', { name: 'Проведена' }));
    expect(await screen.findByText('Тренировку, которая еще не прошла, подтвердить нельзя.')).toBeInTheDocument();
  });

  it('месяц: часы и число тренировок по тренерам', async () => {
    seed([row('l1', 'Павел'), { ...row('l2', 'Павел'), hours: 1 }, row('l3', 'Соприк')]);
    render(<TrainerLog />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Месяц' }));
    const pavel = (await screen.findByText('Павел', { selector: 'b' })).closest('.ks-card') as HTMLElement;
    expect(within(pavel).getByText('2.5 ч')).toBeInTheDocument();
    expect(within(pavel).getByText('Тренировок: 2')).toBeInTheDocument();
  });

  it('тренер (только просмотр): те же вкладки и часы, но ни одной кнопки записи', async () => {
    seed([row('l1', 'Павел'), row('l2', 'Соприк')]);
    fake.rpc.match_staff_list = () => [{ match_id: 'm1', played_on: today(), team: 'U9', opponent: 'Динамо', goals_for: 2, goals_against: 1, staff: [{ coach: 'Павел', role: 'Тренер', reg: true }] }];
    fake.rpc.trainer_stats = () => [{ coach: 'Павел', trainings: 3, hours: 4.5, as_coach: 1, as_operator: 0, parts: 1, reg_pct: 100 }];
    render(<TrainerLog readOnly />);
    fireEvent.click(screen.getByRole('tab', { name: 'День' }));
    const card = (await screen.findByText(title('U9 · 17:00–18:30'))).closest('.ks-card') as HTMLElement;
    expect(within(card).getByText('Проведена')).toBeInTheDocument();
    expect(within(card).getByText('Павел · 1.5 ч')).toBeInTheDocument();
    expect(within(card).getByText('Соприк · 1.5 ч')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Проведена|Изменить|Снять|Сохранить/ })).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Заменить тренера|Добавить тренера/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Месяц' }));
    expect(await screen.findAllByText('1.5 ч')).toHaveLength(2);
    expect(screen.queryByText(/Снять/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Игры' }));
    expect(await screen.findByText(/Павел \(Тренер\)/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Изменить' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Статистика' }));
    expect(await screen.findByText('Павел')).toBeInTheDocument();
    expect(fake.calls.filter(c => c.kind !== 'rpc')).toEqual([]);
    expect(['tl_confirm', 'tl_add', 'tl_replace_coach', 'tl_set_held', 'tl_edit_session', 'match_staff_set'].flatMap(n => fake.rpcCalls(n))).toEqual([]);
  });

  it('администратор: кнопки записи на месте', async () => {
    seed();
    fake.rpc.match_staff_list = () => [{ match_id: 'm1', played_on: today(), team: 'U9', opponent: null, goals_for: 2, goals_against: 1, staff: [] }];
    render(<TrainerLog />);
    expect(await screen.findByRole('button', { name: 'Проведена' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Изменить время/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Игры' }));
    expect(await screen.findByRole('button', { name: 'Изменить' })).toBeInTheDocument();
  });

  it('тренер: пустой журнал объясняет возможную причину (миграция 0079 еще не применена)', async () => {
    seed();
    fake.db.weekly_schedule = [];
    render(<TrainerLog readOnly />);
    fireEvent.click(screen.getByRole('tab', { name: 'День' }));
    expect(await screen.findByText(/миграция 0079/)).toBeInTheDocument();
  });
  it('месяцы для выбора начинаются с первого месяца с данными, а не с 14 назад', async () => {
    const d = new Date();
    const first = new Date(d.getFullYear(), d.getMonth() - 2, 10);
    const iso = `${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, '0')}-10`;
    seed([{ ...row('a', 'Павел'), held_on: iso }]);
    render(<TrainerLog />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Месяц' }));
    await waitFor(() => {
      const select = screen.getByRole('combobox', { name: 'Месяц' }) as HTMLSelectElement;
      expect(select.options).toHaveLength(3);
    });
    const select = screen.getByRole('combobox', { name: 'Месяц' }) as HTMLSelectElement;
    expect(select.options[select.options.length - 1].value).toBe(iso.slice(0, 7));
  });
});
