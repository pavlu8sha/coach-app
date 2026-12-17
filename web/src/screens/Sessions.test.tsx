import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { today } from '../lib/coach';
import { setLangForTests } from '../i18n';
import Sessions, { groupExtraRoster, groupRoster } from './Sessions';
import { DirtyGuardHost, dirtyGuard } from '../nav';

const groups = [{ id: 'g1', name: 'U9' }];
beforeEach(() => { localStorage.clear(); dirtyGuard.reset(); });
function seed() {
  fake.db.weekly_schedule = [1, 2, 3, 4, 5, 6, 7].map(w => ({ group_id: 'g1', weekday: w, starts_at: '18:00:00', location: 'Стадион', kind: 'Групповая' }));
  fake.db.players = [
    { id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'active' },
    { id: 'p2', full_name: 'Сидоров Ян', group_id: 'g1', status: 'active' },
  ];
  fake.db.sessions = [];
  fake.db.attendance = [];
  fake.rpc.open_session = () => 'sid-1';
}

describe('«Занятия»', () => {
  it('тренер отмечает всех и сохраняет: сначала открывается занятие, затем уходят отметки', async () => {
    seed();
    render(<Sessions groups={groups} />);
    await screen.findByText('Иванов Петр');
    fireEvent.click(await screen.findByText('Все были'));
    fireEvent.click(screen.getByText('Сохранить отметки'));
    await waitFor(() => expect(fake.rpcCalls('mark_attendance')).toHaveLength(1));
    expect(fake.rpcCalls('open_session')).toEqual([{ g: 'g1', d: today() }]);
    expect(fake.rpcCalls('mark_attendance')[0]).toEqual({
      s: 'sid-1',
      marks: [{ player_id: 'p1', status: 'present' }, { player_id: 'p2', status: 'present' }],
    });
    expect(await screen.findByText(/Отметки сохранены/)).toBeInTheDocument();
  });

  it.each([
    ['ru', 'Был', 'Не был', 'Все были', 'Сбросить'],
    ['en', 'Present', 'Absent', 'All present', 'Reset'],
  ] as const)('group roster keeps text actions and order in %s', async (lang, present, absent, markAll, reset) => {
    setLangForTests(lang);
    try {
      seed();
      render(<Sessions groups={groups} />);
      const row = await screen.findByRole('group', { name: /Иванов Петр/ });
      expect(row).toHaveClass('ks-coach-attendance-mark');
      const actions = within(row).getAllByRole('button');
      expect(actions.map(b => b.textContent)).toEqual([present, absent]);
      expect(actions[0].closest('.ks-coach-attendance-actions')).toContainElement(actions[1]);
      expect(screen.getByRole('button', { name: markAll }).closest('.ks-coach-attendance-summary'))
        .toContainElement(screen.getByRole('button', { name: reset }));
      fireEvent.click(actions[1]);
      expect(actions[1]).toHaveAttribute('aria-pressed', 'true');
      expect(actions[0]).toHaveAttribute('aria-pressed', 'false');
    } finally {
      setLangForTests('ru');
    }
  });

  it('прежние отметки подгружаются, сохранять без изменений нельзя', async () => {
    seed();
    fake.db.sessions = [{ id: 'sid-1', group_id: 'g1', source_key: `ATT|${today()}` }];
    fake.db.attendance = [{ session_id: 'sid-1', player_id: 'p1', status: 'excused' }];
    render(<Sessions groups={groups} />);
    await screen.findByText('Иванов Петр');
    await screen.findByText('Иванов Петр');
    expect(screen.getByText('Сохранить отметки')).toBeDisabled();
    expect(fake.rpcCalls('open_session')).toHaveLength(0); // просмотр занятие не создает
  });

  it('массовые отметки и сброс не перезаписывают историческую причину', async () => {
    seed();
    fake.db.sessions = [{ id: 'sid-1', group_id: 'g1', source_key: `ATT|${today()}` }];
    fake.db.attendance = [{ session_id: 'sid-1', player_id: 'p1', status: 'excused' }];
    render(<Sessions groups={groups} />);
    const historical = await screen.findByRole('group', { name: /Иванов Петр/ });
    expect(within(historical).getByText('Уважительная причина')).toBeInTheDocument();
    expect(within(historical).queryByRole('button')).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Все были'));
    fireEvent.click(screen.getByText('Сбросить'));
    expect(within(historical).getByText('Уважительная причина')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Все были'));
    fireEvent.click(screen.getByText('Сохранить отметки'));
    await waitFor(() => expect(fake.rpcCalls('mark_attendance')).toEqual([{
      s: 'sid-1', marks: [{ player_id: 'p2', status: 'present' }],
    }]));
  });

  it('вернувшийся позже этой даты в список отметок не попадает', async () => {
    seed();
    fake.db.player_status_log = [
      { player_id: 'p2', status: 'inactive', on_date: '2020-01-01' },
      { player_id: 'p2', status: 'active', on_date: '2999-01-01' },
    ];
    render(<Sessions groups={groups} />);
    await screen.findByText('Иванов Петр');
    expect(screen.queryByText('Сидоров Ян')).not.toBeInTheDocument();
    fake.db.player_status_log = [];
  });

  it('если нет занятий в расписании, показывает пустое состояние', async () => {
    fake.db.weekly_schedule = [];
    fake.db.players = [{ id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'active' }];
    fake.db.sessions = [];
    fake.db.attendance = [];
    render(<Sessions groups={groups} />);
    expect(await screen.findByText('Нет занятий в расписании')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Другая группа/ }));
    expect(await screen.findByText('Иванов Петр')).toBeInTheDocument(); // доп. или перенесенная тренировка
  });

  it('сохранить можно, только когда отмечены все дети', async () => {
    seed();
    render(<Sessions groups={groups} />);
    await screen.findByText('Иванов Петр');
    fireEvent.click(within(screen.getByRole('group', { name: 'Посещаемость: Иванов Петр' })).getByRole('button', { name: 'Был' }));
    expect(screen.getByText('Сохранить отметки')).toBeDisabled();
    fireEvent.click(within(screen.getByRole('group', { name: 'Посещаемость: Сидоров Ян' })).getByRole('button', { name: 'Не был' }));
    expect(screen.getByText('Сохранить отметки')).toBeEnabled();
  });

  it('ошибку базы переводит в понятный текст', async () => {
    seed();
    fake.rpc.mark_attendance = () => ({ error: { message: 'player not in group' } });
    render(<Sessions groups={groups} />);
    await screen.findByText('Иванов Петр');
    fireEvent.click(await screen.findByText('Все были'));
    fireEvent.click(screen.getByText('Сохранить отметки'));
    expect(await screen.findByText('Игрок не из этой группы.')).toBeInTheDocument();
  });
});

const markOf = (n: string, label: 'Был' | 'Не был') => fireEvent.click(within(screen.getByRole('group', { name: `Посещаемость: ${n}` })).getByRole('button', { name: label }));

describe('«Отметки»: компактная сводка (UI-016)', () => {
  it('полоса, счетчики и кнопки собраны в закрепленный блок', async () => {
    seed();
    render(<Sessions groups={groups} />);
    await screen.findByText('Иванов Петр');
    const bar = screen.getByRole('button', { name: 'Все были' }).closest('.ks-sumbar') as HTMLElement;
    expect(bar).not.toBeNull();
    expect(within(bar).getByText('осталось')).toBeInTheDocument();
    expect(bar.querySelector('.ks-progress')).not.toBeNull();
    expect(within(bar).getByRole('button', { name: 'Сбросить' })).toBeDisabled();
    markOf('Иванов Петр', 'Был');
    expect(within(bar).getByRole('button', { name: 'Сбросить' })).toBeEnabled();
    expect(within(bar).getByText('были').querySelector('b')?.textContent).toBe('1');
    fireEvent.click(within(bar).getByRole('button', { name: 'Сбросить' }));
    expect(within(bar).getByText('осталось').querySelector('b')?.textContent).toBe('2');
  });

  it('«Другая группа» — кнопка с aria-pressed, доступна и со списком, и без занятий', async () => {
    seed();
    render(<Sessions groups={groups} />);
    await screen.findByText('Иванов Петр');
    const b = screen.getByRole('button', { name: /Другая группа/ });
    expect(b).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(b);
    expect(await screen.findByRole('button', { name: 'Только группы по расписанию' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('пустое состояние ссылается на кнопку «Другая группа»', async () => {
    fake.db.weekly_schedule = [];
    fake.db.players = [];
    render(<Sessions groups={groups} />);
    const t = await screen.findByText(/Другая группа \(доп\. или перенос\)…/, { selector: 'p' });
    expect(t).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Другая группа/ })).toBeInTheDocument();
  });
});

describe('«Отметки»: несохраненные отметки (UI-016)', () => {
  beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); }); // окно подтверждения возвращает прокрутку; в jsdom метода нет

  it('после отметки guard остается включен до подтверждения сохранения', async () => {
    seed();
    let acknowledge!: (result: null) => void;
    const saved = new Promise<null>(resolve => { acknowledge = resolve; });
    fake.rpc.mark_attendance = () => saved;

    render(<Sessions groups={groups} />);
    await screen.findByText('Иванов Петр');
    expect(dirtyGuard.isDirty()).toBe(false);
    markOf('Иванов Петр', 'Был');
    expect(dirtyGuard.isDirty()).toBe(true);
    markOf('Сидоров Ян', 'Был');

    const save = screen.getByRole('button', { name: 'Сохранить отметки' });
    expect(save).toBeEnabled();
    fireEvent.click(save);
    await waitFor(() => expect(fake.rpcCalls('mark_attendance')).toHaveLength(1));
    expect(save).toBeDisabled();
    expect(dirtyGuard.isDirty()).toBe(true);
    expect(screen.queryByText(/Отметки сохранены/)).not.toBeInTheDocument();

    acknowledge(null);
    expect(await screen.findByText(/Отметки сохранены/)).toBeInTheDocument();
    // Success text commits to the DOM before useDirtyGuard's passive effect is guaranteed to run.
    await waitFor(() => expect(dirtyGuard.isDirty()).toBe(false));
  });

  it('смена вкладки при несохраненных отметках: «Отмена» оставляет все, «Уйти» меняет', async () => {
    seed();
    fake.rpc.ind_roster_list = () => [];
    fake.rpc.extra_roster_list = () => [];
    render(<><Sessions groups={groups} /><DirtyGuardHost /></>);
    await screen.findByText('Иванов Петр');
    markOf('Иванов Петр', 'Был');
    fireEvent.click(screen.getByRole('tab', { name: 'Индивидуальные' }));
    expect(await screen.findByRole('dialog', { name: 'Уйти без сохранения?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Отмена' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(screen.getByRole('tab', { name: 'Группы' })).toHaveAttribute('aria-selected', 'true');
    expect(within(screen.getByRole('group', { name: 'Посещаемость: Иванов Петр' })).getByRole('button', { name: 'Был' })).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getByRole('tab', { name: 'Индивидуальные' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Уйти' }));
    expect(await screen.findByText('Индивидуальных занятий нет')).toBeInTheDocument();
    expect(dirtyGuard.isDirty()).toBe(false);
  });

  it('смена группы при несохраненных отметках: «Отмена» оставляет группу и отметки, «Уйти» меняет группу', async () => {
    seed();
    const two = [{ id: 'g1', name: 'U9' }, { id: 'g2', name: 'U11' }];
    fake.db.weekly_schedule = ['g1', 'g2'].flatMap(g => [1, 2, 3, 4, 5, 6, 7].map(w => ({ group_id: g, weekday: w, starts_at: '18:00:00', location: 'Стадион', kind: 'Групповая' })));
    fake.db.players = [
      { id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'active' },
      { id: 'p2', full_name: 'Сидоров Ян', group_id: 'g1', status: 'active' },
      { id: 'p3', full_name: 'Козлов Артем', group_id: 'g2', status: 'active' },
    ];
    render(<><Sessions groups={two} /><DirtyGuardHost /></>);
    await screen.findByText('Иванов Петр');
    const picker = screen.getByRole('combobox', { name: 'Группа' }) as HTMLSelectElement;
    expect(picker.value).toBe('g1');
    markOf('Иванов Петр', 'Был');
    fireEvent.change(picker, { target: { value: 'g2' } });
    expect(await screen.findByRole('dialog', { name: 'Уйти без сохранения?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Отмена' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect((screen.getByRole('combobox', { name: 'Группа' }) as HTMLSelectElement).value).toBe('g1');
    expect(within(screen.getByRole('group', { name: 'Посещаемость: Иванов Петр' })).getByRole('button', { name: 'Был' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByText('Козлов Артем')).not.toBeInTheDocument();
    fireEvent.change(screen.getByRole('combobox', { name: 'Группа' }), { target: { value: 'g2' } });
    fireEvent.click(await screen.findByRole('button', { name: 'Уйти' }));
    expect(await screen.findByText('Козлов Артем')).toBeInTheDocument();
    expect(screen.queryByText('Иванов Петр')).not.toBeInTheDocument();
    expect(dirtyGuard.isDirty()).toBe(false);
  });

  it('смена даты и режима «Другая группа» тоже спрашивают; без правок — без вопроса', async () => {
    seed();
    render(<><Sessions groups={groups} /><DirtyGuardHost /></>);
    await screen.findByText('Иванов Петр');
    fireEvent.click(screen.getByRole('button', { name: /Другая группа/ })); // без правок: сразу
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Только группы по расписанию' })).toBeInTheDocument();
    markOf('Иванов Петр', 'Был');
    fireEvent.change(screen.getByLabelText('Дата'), { target: { value: '2026-01-05' } });
    expect(await screen.findByRole('dialog', { name: 'Уйти без сохранения?' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Отмена' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect((screen.getByLabelText('Дата') as HTMLInputElement).value).toBe(today());
    fireEvent.click(screen.getByRole('button', { name: 'Только группы по расписанию' }));
    expect(await screen.findByRole('dialog', { name: 'Уйти без сохранения?' })).toBeInTheDocument();
  });
});

describe('«Отметки»: вкладка «Индивидуальные»', () => {
  it('показывает занятия выбранной даты, отметка сохраняется одним пакетом', async () => {
    const t = today();
    seed();
    fake.db.individual_sessions = [];
    fake.rpc.ind_roster_list = () => [
      { session_id: 's1', starts_at: `${t}T19:00:00`, topic: 'Дриблинг', goalkeepers: true, player_id: 'p1', full_name: 'Иванов Петр', attended: null },
      { session_id: 's1', starts_at: `${t}T19:00:00`, topic: 'Дриблинг', goalkeepers: true, player_id: 'p2', full_name: 'Сидоров Ян', attended: false },
    ];
    fake.rpc.extra_roster_list = () => [];
    const marks = [
      { player_id: 'p1', full_name: 'Иванов Петр', attended: null, version: 'v1' },
      { player_id: 'p2', full_name: 'Сидоров Ян', attended: false, version: 'v2' },
    ];
    fake.rpc.training_attendance_snapshot = () => marks;
    fake.rpc.training_attendance_save_batch = () => [{ ...marks[0], attended: true, version: 'v3' }, marks[1]];
    render(<Sessions groups={groups} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Индивидуальные' }));
    fireEvent.click(await screen.findByText('Записано: 2'));
    expect(await screen.findByText('Иванов Петр')).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('group', { name: 'Посещаемость: Иванов Петр' })).getByRole('button', { name: 'Был' }));
    fireEvent.click(screen.getByText('Сохранить отметки'));
    await waitFor(() => expect(fake.rpcCalls('training_attendance_save_batch')).toEqual([{ p_kind: 'ind', p_session: 's1', p_updates: [{ player_id: 'p1', version: 'v1', was: true }] }]));
  });

  it('если занятий на дату нет, говорит об этом', async () => {
    seed();
    fake.rpc.ind_roster_list = () => [];
    fake.rpc.extra_roster_list = () => [];
    render(<Sessions groups={groups} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Индивидуальные' }));
    expect(await screen.findByText('Индивидуальных занятий нет')).toBeInTheDocument();
  });

  it('сбой загрузки не выдается за «занятий нет»: показывает ошибку и повтор', async () => {
    seed();
    fake.rpc.ind_roster_list = () => ({ data: null, error: { message: 'boom' } });
    fake.rpc.extra_roster_list = () => [];
    render(<Sessions groups={groups} />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Индивидуальные' }));
    expect(await screen.findByText('Не удалось загрузить занятия')).toBeInTheDocument();
    expect(screen.queryByText('Индивидуальных занятий нет')).toBeNull();
    fake.rpc.ind_roster_list = () => [];
    fireEvent.click(screen.getByRole('button', { name: /Повторить/ }));
    expect(await screen.findByText('Индивидуальных занятий нет')).toBeInTheDocument();
  });
});

// 0248 / #895: игрок, добавленный в приложении, не в списке отметок за дату раньше добавления
describe('«Занятия»: состав на дату добавления', () => {
  it('новый игрок (создан позже этой даты) не в списке, импортный и с сохраненной отметкой в списке', async () => {
    seed();
    fake.db.players = [
      { id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'active', created_at: '2020-01-01T10:00:00Z', external_id: null },
      { id: 'p2', full_name: 'Новый Игрок', group_id: 'g1', status: 'active', created_at: '2999-01-01T10:00:00Z', external_id: null },
      { id: 'p3', full_name: 'Импорт Игрок', group_id: 'g1', status: 'active', created_at: '2999-01-01T10:00:00Z', external_id: 'KS-0001' },
      { id: 'p4', full_name: 'Отмеченный Игрок', group_id: 'g1', status: 'active', created_at: '2999-01-01T10:00:00Z', external_id: null },
    ];
    fake.db.sessions = [{ id: 'sid-1', group_id: 'g1', source_key: `ATT|${today()}` }];
    fake.db.attendance = [{ session_id: 'sid-1', player_id: 'p4', status: 'present' }];
    render(<Sessions groups={groups} />);
    await screen.findByText('Иванов Петр');
    expect(screen.queryByText('Новый Игрок')).not.toBeInTheDocument();
    expect(screen.getByText('Импорт Игрок')).toBeInTheDocument();
    expect(screen.getByText('Отмеченный Игрок')).toBeInTheDocument();
  });
});

// 0253 / #895: состав по истории групп (сервер отдает кандидатов на день)
describe('«Занятия»: состав по истории групп', () => {
  it('берет кандидатов у group_roster_on_date с группой и датой, а не текущую группу игроков', async () => {
    seed();
    fake.db.players = [
      { id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'active' },
      { id: 'p2', full_name: 'Переведенный Игрок', group_id: 'g1', status: 'active' }, // сейчас в g1, но на дату занятия в другой группе
    ];
    fake.rpc.group_roster_on_date = () => [{ id: 'p1', full_name: 'Иванов Петр', status: 'active' }];
    render(<Sessions groups={groups} />);
    await screen.findByText('Иванов Петр');
    expect(screen.queryByText('Переведенный Игрок')).not.toBeInTheDocument();
    expect(fake.rpcCalls('group_roster_on_date')[0]).toEqual({ g: 'g1', d: today() });
  });
  it('ошибка функции (не «функции нет») показывается, список не подменяется текущей группой', async () => {
    seed();
    fake.rpc.group_roster_on_date = () => ({ error: { code: '42501', message: 'forbidden' } });
    render(<Sessions groups={groups} />);
    await screen.findByText(/Не удалось загрузить|forbidden|запрещ/i);
    expect(screen.queryByText('Иванов Петр')).not.toBeInTheDocument();
  });
  it('журнал статусов по-прежнему отсеивает вернувшегося позже среди кандидатов сервера', async () => {
    seed();
    fake.rpc.group_roster_on_date = () => [{ id: 'p1', full_name: 'Иванов Петр', status: 'active' }, { id: 'p2', full_name: 'Сидоров Ян', status: 'active' }];
    fake.db.player_status_log = [{ player_id: 'p2', status: 'inactive', on_date: '2020-01-01' }, { player_id: 'p2', status: 'active', on_date: '2999-01-01' }];
    render(<Sessions groups={groups} />);
    await screen.findByText('Иванов Петр');
    expect(screen.queryByText('Сидоров Ян')).not.toBeInTheDocument();
    fake.db.player_status_log = [];
  });
});
