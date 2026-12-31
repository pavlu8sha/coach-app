import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLangForTests } from '../i18n';
import { fake } from '../test/fakeSupabase';
import IndTemplates from './IndTemplates';

const active = { id: 't1', club_id: 'c1', isodow: 6, start_time: '19:00:00', end_time: '20:00:00', goalkeepers: false, active: true };
const inactive = { id: 't2', club_id: 'c1', isodow: 7, start_time: '18:00:00', end_time: null, goalkeepers: true, active: false };

function seed(rows = [active, inactive]) {
  fake.db.individual_templates = rows;
  fake.db.clubs = [{ id: 'c1' }];
}

describe('Шаблоны индивидуальных тренировок', () => {
  it('показывает активные и отключенные шаблоны', async () => {
    seed();
    render(<IndTemplates />);
    expect(await screen.findByText('Суббота 19:00–20:00 · Индивидуальные')).toBeInTheDocument();
    expect(screen.getByText('Воскресенье 18:00 · Вратари')).toBeInTheDocument();
    expect(screen.getByText('Активен')).toBeInTheDocument();
    expect(screen.getByText('Отключен')).toBeInTheDocument();
  });

  it('создает шаблон с днем, временем, типом и клубом', async () => {
    seed([]);
    render(<IndTemplates />);
    fireEvent.click(await screen.findByRole('button', { name: 'Новый шаблон' }));
    fireEvent.change(screen.getByLabelText('День недели'), { target: { value: '7' } });
    fireEvent.change(screen.getByLabelText('Начало'), { target: { value: '10:00' } });
    if (screen.queryByRole('button', { name: 'Добавить окончание' })) fireEvent.click(screen.getByRole('button', { name: 'Добавить окончание' }));
    fireEvent.change(screen.getByLabelText('Окончание'), { target: { value: '11:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Вратари' }));
    fireEvent.click(screen.getByRole('button', { name: 'Создать' }));
    await waitFor(() => expect(fake.writes('individual_templates', 'insert')).toEqual([{ club_id: 'c1', isodow: 7, start_time: '10:00', end_time: '11:00', goalkeepers: true, active: true }]));
    expect(await screen.findByText('Шаблон создан.')).toBeInTheDocument();
  });

  it('не сохраняет окончание раньше начала', async () => {
    seed([]);
    render(<IndTemplates />);
    fireEvent.click(await screen.findByRole('button', { name: 'Новый шаблон' }));
    fireEvent.change(screen.getByLabelText('Начало'), { target: { value: '20:00' } });
    if (screen.queryByRole('button', { name: 'Добавить окончание' })) fireEvent.click(screen.getByRole('button', { name: 'Добавить окончание' }));
    fireEvent.change(screen.getByLabelText('Окончание'), { target: { value: '19:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Создать' }));
    expect(await screen.findByText('Окончание должно быть позже начала.')).toBeInTheDocument();
    expect(fake.writes('individual_templates')).toEqual([]);
  });

  it('не сохраняет пустое время начала', async () => {
    seed([]);
    render(<IndTemplates />);
    fireEvent.click(await screen.findByRole('button', { name: 'Новый шаблон' }));
    fireEvent.change(screen.getByLabelText('Начало'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Создать' }));
    expect(await screen.findByText('Укажите время начала.')).toBeInTheDocument();
    expect(fake.writes('individual_templates')).toEqual([]);
  });

  it('меняет день, время, окончание и тип шаблона', async () => {
    seed([active]);
    render(<IndTemplates />);
    fireEvent.click(await screen.findByRole('button', { name: 'Изменить' }));
    fireEvent.change(screen.getByLabelText('День недели'), { target: { value: '7' } });
    fireEvent.change(screen.getByLabelText('Начало'), { target: { value: '20:00' } });
    if (screen.queryByRole('button', { name: 'Добавить окончание' })) fireEvent.click(screen.getByRole('button', { name: 'Добавить окончание' }));
    fireEvent.change(screen.getByLabelText('Окончание'), { target: { value: '21:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Вратари' }));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.writes('individual_templates', 'update')).toEqual([{ isodow: 7, start_time: '20:00', end_time: '21:00', goalkeepers: true, active: true }]));
    expect(await screen.findByText('Шаблон сохранен.')).toBeInTheDocument();
    expect(screen.getByText('Воскресенье 20:00–21:00 · Вратари')).toBeInTheDocument();
  });

  it('снимает окончание в редактировании и после открытия снова показывает только начало', async () => {
    seed([active]);
    render(<IndTemplates />);
    const edit = await screen.findByRole('button', { name: 'Изменить' });
    fireEvent.click(edit);
    fireEvent.click(screen.getByRole('button', { name: 'Убрать окончание' }));
    expect(screen.getByRole('button', { name: 'Добавить окончание' })).toHaveFocus();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByText('Суббота 19:00 · Индивидуальные')).toBeVisible();
    expect(fake.writes('individual_templates', 'update')[0].end_time).toBeNull();
    expect(edit).toHaveFocus();
    fireEvent.click(edit);
    expect(screen.queryByLabelText('Окончание')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Добавить окончание' }));
    expect(screen.getByLabelText('Окончание')).toHaveFocus();
  });

  it('создает вратарский шаблон без окончания; отмена редактирования не записывает изменения', async () => {
    seed([]);
    render(<IndTemplates />);
    fireEvent.click(await screen.findByRole('button', { name: 'Новый шаблон' }));
    expect(screen.queryByLabelText('Окончание')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Вратари' }));
    fireEvent.click(screen.getByRole('button', { name: 'Создать' }));
    expect(await screen.findByText('Шаблон создан.')).toBeVisible();
    expect(fake.writes('individual_templates', 'insert')[0]).toMatchObject({ end_time: null, goalkeepers: true });
    fireEvent.click(await screen.findByRole('button', { name: 'Изменить' }));
    fireEvent.click(screen.getByRole('button', { name: 'Добавить окончание' }));
    fireEvent.change(screen.getByLabelText('Окончание'), { target: { value: '21:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Отмена' }));
    expect(fake.writes('individual_templates', 'update')).toEqual([]);
  });
  it('отключает шаблон только после подтверждения', async () => {
    seed([active]);
    render(<IndTemplates />);
    fireEvent.click(await screen.findByRole('button', { name: 'Отключить' }));
    const dialog = await screen.findByRole('dialog');
    expect(fake.writes('individual_templates')).toEqual([]);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Отключить' }));
    await waitFor(() => expect(fake.writes('individual_templates', 'update')).toEqual([{ active: false }]));
    expect(await screen.findByText('Шаблон отключен. История и постоянные сохранены.')).toBeInTheDocument();
    expect(screen.getByText('Отключен')).toBeInTheDocument();
  });

  it('включает отключенный шаблон', async () => {
    seed([inactive]);
    render(<IndTemplates />);
    fireEvent.click(await screen.findByRole('button', { name: 'Включить' }));
    await waitFor(() => expect(fake.writes('individual_templates', 'update')).toEqual([{ active: true }]));
    expect(await screen.findByText('Шаблон включен.')).toBeInTheDocument();
    expect(screen.getByText('Активен')).toBeInTheDocument();
  });

  it('показывает понятную ошибку дубликата', async () => {
    seed([active]);
    render(<IndTemplates />);
    await screen.findByText('Суббота 19:00–20:00 · Индивидуальные');
    fireEvent.click(screen.getByRole('button', { name: 'Новый шаблон' }));
    if (screen.queryByRole('button', { name: 'Добавить окончание' })) fireEvent.click(screen.getByRole('button', { name: 'Добавить окончание' }));
    fireEvent.change(screen.getByLabelText('Окончание'), { target: { value: '20:00' } });
    fake.errors.individual_templates = 'duplicate key value violates unique constraint "individual_templates_club_id_isodow_start_time_goalkeepers_key"';
    fireEvent.click(screen.getByRole('button', { name: 'Создать' }));
    expect(await screen.findByText(/Шаблон с таким днем, временем и типом уже есть/)).toBeInTheDocument();
    expect(fake.writes('individual_templates')).toEqual([]);
  });

  it('показывает понятную ошибку прав', async () => {
    seed([active]);
    render(<IndTemplates />);
    await screen.findByText('Суббота 19:00–20:00 · Индивидуальные');
    fireEvent.click(screen.getByRole('button', { name: 'Новый шаблон' }));
    fake.errors.individual_templates = 'new row violates row-level security policy for table "individual_templates"';
    fireEvent.click(screen.getByRole('button', { name: 'Создать' }));
    expect(await screen.findByText('Недостаточно прав: изменять шаблоны может только администратор.')).toBeInTheDocument();
    expect(fake.writes('individual_templates')).toEqual([]);
  });
});

// #1105: docs/acceptance/ind-template-topics.md. Четверг 31.12.2026, 20:00 по Тбилиси; круг считает сервер, на экране первой идет ближайшая тема
describe('темы шаблона по кругу', () => {
  const themed = { ...active, topics: ['А', 'Б', 'В', 'Г'] };
  const seedTopics = (rows: object[] = [themed], sessions: object[] = [], skips: object[] = []) => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date('2026-12-31T16:00:00Z') });
    seed(rows as (typeof active)[]);
    fake.db.individual_sessions = sessions;
    fake.db.individual_skips = skips;
  };
  afterEach(() => { vi.useRealTimers(); setLangForTests(null); });
  const values = () => screen.getAllByLabelText(/^Тема \d+$/).map(x => (x as HTMLInputElement).value);
  const edit = async () => fireEvent.click(await screen.findByRole('button', { name: 'Изменить' }));
  const save = () => fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));

  it('ИТ3: карточка и форма показывают темы с ближайшего занятия, созданная и отмененная даты пропущены', async () => {
    // 02.01.2027: неделя 156 от 01.01.2024, место (156 + 2) % 4 = 2, то есть «В»
    seedTopics();
    const { unmount } = render(<IndTemplates />);
    expect(await screen.findByText('Темы с 02.01.2027: В, Г, А, Б')).toBeInTheDocument();
    unmount();
    seedTopics([themed], [{ external_id: 'IND-2027-01-02-1900', starts_at: '2027-01-02T19:00:00' }], [{ external_id: 'IND-2027-01-09-1900' }]);
    render(<IndTemplates />);
    expect(await screen.findByText('Темы с 16.01.2027: А, Б, В, Г')).toBeInTheDocument();
    await edit();
    expect(values()).toEqual(['А', 'Б', 'В', 'Г']);
    expect(screen.getByText(/16.01.2027 будет тема «А»/)).toBeInTheDocument();
  });

  it('ИТ4: порядок, правка, удаление и добавление; в базу уходит список на месте круга', async () => {
    seedTopics();
    render(<IndTemplates />);
    await edit();
    fireEvent.click(screen.getByRole('button', { name: 'Тема 2: выше' })); // Г, В, А, Б
    fireEvent.click(screen.getByRole('button', { name: 'Тема 4: удалить' })); // Г, В, А
    fireEvent.click(screen.getByRole('button', { name: 'Добавить тему' }));
    fireEvent.change(screen.getByLabelText('Тема 4'), { target: { value: '  Удары   левой ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Добавить тему' })); // пустая строка не сохраняется
    expect(screen.getByRole('button', { name: 'Тема 1: выше' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Тема 5: ниже' })).toBeDisabled();
    save();
    await waitFor(() => expect(fake.writes('individual_templates', 'update')).toHaveLength(1));
    expect(fake.writes('individual_templates', 'update')[0]).toMatchObject({ topics: ['А', 'Удары левой', 'Г', 'В'] });
    expect(await screen.findByText('Шаблон сохранен. 02.01.2027 будет тема «Г».')).toBeInTheDocument();
    expect(screen.getByText('Темы с 02.01.2027: Г, В, А, Удары левой')).toBeInTheDocument();
  });

  it('ИТ4: число тем меняется, а первая все равно идет на ближайшее занятие', async () => {
    seedTopics();
    render(<IndTemplates />);
    await edit();
    fireEvent.click(screen.getByRole('button', { name: 'Тема 4: удалить' })); // В, Г, А; место (156 + 2) % 3 = 2
    save();
    await waitFor(() => expect(fake.writes('individual_templates', 'update')[0]).toMatchObject({ topics: ['Г', 'А', 'В'] }));
  });

  it('ИТ5: темы не трогали: в запросе их нет; убрали все: уходит пустой список', async () => {
    seedTopics();
    render(<IndTemplates />);
    await edit();
    save();
    await screen.findByText('Шаблон сохранен.');
    expect(fake.writes('individual_templates', 'update')[0]).not.toHaveProperty('topics');
    await edit();
    for (let n = 4; n > 0; n--) fireEvent.click(screen.getByRole('button', { name: `Тема ${n}: удалить` }));
    expect(screen.getByText('Тем нет: занятия создаются без темы.')).toBeInTheDocument();
    save();
    await waitFor(() => expect(fake.writes('individual_templates', 'update')).toHaveLength(2));
    expect(fake.writes('individual_templates', 'update')[1]).toMatchObject({ topics: [] });
  });

  it('ИТ6: пока форма открыта, занятие создалось: первая тема идет на следующую дату', async () => {
    seedTopics();
    render(<IndTemplates />);
    await edit();
    fireEvent.change(screen.getByLabelText('Тема 1'), { target: { value: 'Новая' } });
    fake.db.individual_sessions = [{ external_id: 'IND-2027-01-02-1900', starts_at: '2027-01-02T19:00:00' }];
    save();
    expect(await screen.findByText('Шаблон сохранен. 09.01.2027 будет тема «Новая».')).toBeInTheDocument();
  });

  it('ИТ5: темы не трогали, а занятие создалось при открытой форме: меняется только окончание, круг на сервере прежний', async () => {
    seedTopics();
    render(<IndTemplates />);
    await edit();
    fake.db.individual_sessions = [{ external_id: 'IND-2027-01-02-1900', starts_at: '2027-01-02T19:00:00' }];
    fireEvent.change(screen.getByLabelText('Окончание'), { target: { value: '20:30' } });
    save();
    await screen.findByText('Шаблон сохранен.');
    expect(fake.writes('individual_templates', 'update')).toEqual([{ isodow: 6, start_time: '19:00', end_time: '20:30', goalkeepers: false, active: true }]);
    expect((fake.db.individual_templates[0] as { topics: string[] }).topics).toEqual(['А', 'Б', 'В', 'Г']);
  });

  it('ИТ5: сменили день недели, темы не трогали: форма называет тему круга на новую дату, список не пишется', async () => {
    seedTopics();
    render(<IndTemplates />);
    await edit();
    expect(screen.getByText(/02.01.2027 будет тема «В»/)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('День недели'), { target: { value: '1' } });
    expect(screen.getByText(/04.01.2027 будет тема «Г»/)).toBeInTheDocument();
    save();
    await waitFor(() => expect(fake.writes('individual_templates', 'update')).toHaveLength(1));
    expect(fake.writes('individual_templates', 'update')[0]).not.toHaveProperty('topics');
  });

  it('ИТ8: занятых дней больше 1000: дочитываем все, а не первую тысячу', async () => {
    const day = (n: number) => new Date(Date.UTC(2027, 0, 2 + n * 7)).toISOString().slice(0, 10);
    // 12 субботних занятий стоят в самом конце, перед ними больше 1000 чужих строк на те же даты
    const ids = Array.from({ length: 12 }, (_, n) => [...Array.from({ length: 95 }, (_, k) => `IND-${day(n)}-${String(k).padStart(4, '0')}`), `IND-${day(n)}-1900`]).flat();
    expect(ids.length).toBeGreaterThan(1000);
    seedTopics([themed], ids.map(external_id => ({ external_id })));
    render(<IndTemplates />);
    expect(await screen.findByText(/^Темы с 27\.03\.2027/)).toBeInTheDocument();
  });

  it('ИТ8: занятые дни не прочитались: вместо даты ошибка и «Повторить»', async () => {
    seedTopics();
    fake.errorsNext.individual_skips = 'boom';
    render(<IndTemplates />);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(screen.queryByText(/Темы с/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText(/^Темы с 02\.01\.2027/)).toBeInTheDocument();
  });

  it('ИТ7: на английском и грузинском подписи без русского текста', async () => {
    for (const l of ['en', 'ka'] as const) {
      setLangForTests(l);
      seedTopics([{ ...themed, topics: ['A', 'B'] }]);
      const { container, unmount } = render(<IndTemplates />);
      await screen.findByText(/02\.01\.2027/);
      fireEvent.click(container.querySelectorAll<HTMLElement>('.ks-card button')[0]);
      expect(container.querySelector('[role="group"][aria-labelledby="tpl-topics"]')!.textContent).not.toMatch(/[\u0400-\u04FF]/);
      unmount();
    }
  });
});
