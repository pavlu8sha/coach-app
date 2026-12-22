import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { tbilisiToday as today } from '../lib/campAttention';
import { setLangForTests } from '../i18n';
import Sessions, { groupExtraRoster, groupRoster } from './Sessions';
import { DirtyGuardHost, dirtyGuard } from '../nav';

function openSpecialFixture(id: string) {
  return ({g,d,t,cls,from_day}: {g:string;d:string;t:string;cls:string;from_day:string|null}) => {
    const key = ['ATT',d,cls,t.replace(':',''),...(from_day ? [from_day] : [])].join('|');
    fake.db.sessions.push({id,group_id:g,source_key:key,class:cls,moved_from:from_day,starts_at:d+'T00:00:00Z'});
    return id;
  };
}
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
  it('default date follows Tbilisi rather than browser UTC at midnight', async () => {
    vi.useFakeTimers({toFake:['Date']});
    vi.setSystemTime(new Date('2026-12-21T21:30:00Z'));
    try {
      seed();
      render(<Sessions groups={groups} />);
      expect(await screen.findByLabelText('Дата')).toHaveValue('2026-12-22');
      await screen.findByText('Иванов Петр');
      fireEvent.click(screen.getByText('Все были'));
      fireEvent.click(screen.getByText('Сохранить отметки'));
      await waitFor(() => expect(fake.rpcCalls('open_session')).toEqual([{g:'g1',d:'2026-12-22'}]));
    } finally { vi.useRealTimers(); }
  });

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

// #1020: перенесенное и внеплановое занятие в режиме «Другая группа»
describe('«Отметки»: перенос и внеплановое занятие (#1020)', () => {
  const shift = (n: number) => { const d = new Date(`${today()}T12:00:00`); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); };
  const dow = (d: string) => ((new Date(`${d}T12:00:00`).getDay() + 6) % 7) + 1;
  function seedNoSlot() {
    seed();
    // слот группы только в день недели «позавчера»: сегодня занятия по расписанию нет
    fake.db.weekly_schedule = [{ group_id: 'g1', weekday: dow(shift(-2)), starts_at: '17:00:00', location: 'Стадион', kind: 'Групповая' }];
    fake.rpc.session_move_candidates = () => [
      { day: shift(-9), starts: '17:00:00', state: 'marked', moved_to: null, session_id: null },
      { day: shift(-2), starts: '17:00:00', state: 'free', moved_to: null, session_id: null },
      { day: shift(5), starts: '17:00:00', state: 'moved', moved_to: shift(-1), session_id: 'sx' },
    ];
    fake.rpc.session_special_open = openSpecialFixture('sp-1');
  }
  async function openOther() {
    render(<Sessions groups={groups} />);
    fireEvent.click(await screen.findByRole('button', { name: /Другая группа/ }));
    await screen.findByText('Иванов Петр');
  }

  it('группа без слота: по умолчанию «Перенос» вместо ближайшей свободной тренировки, сохранение через session_special_open', async () => {
    seedNoSlot();
    await openOther();
    const tabs = screen.getByRole('tablist', { name: 'Занятие' });
    expect(within(tabs).queryByRole('tab', { name: 'По расписанию' })).not.toBeInTheDocument();
    expect(within(tabs).getByRole('tab', { name: 'Перенос' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('combobox', { name: 'Вместо тренировки' })).toHaveValue(shift(-2));
    expect(screen.getByLabelText('Время начала')).toHaveValue('17:00');
    fireEvent.click(screen.getByText('Все были'));
    fireEvent.click(screen.getByText('Сохранить отметки'));
    await waitFor(() => expect(fake.rpcCalls('mark_attendance')).toHaveLength(1));
    expect(fake.rpcCalls('open_session')).toHaveLength(0);
    expect(fake.rpcCalls('session_special_open')).toEqual([{ g: 'g1', d: today(), t: '17:00', cls: 'moved', from_day: shift(-2) }]);
    expect(fake.rpcCalls('mark_attendance')[0].s).toBe('sp-1');
  });

  it('отмеченный и уже перенесенный дни выбрать нельзя', async () => {
    seedNoSlot();
    await openOther();
    const sel = screen.getByRole('combobox', { name: 'Вместо тренировки' });
    const opt = (v: string) => within(sel).getAllByRole('option').find(o => (o as HTMLOptionElement).value === v) as HTMLOptionElement;
    expect(opt(shift(-9)).disabled).toBe(true);
    expect(opt(shift(-9)).textContent).toMatch(/уже отмечена/);
    expect(opt(shift(5)).disabled).toBe(true);
    expect(opt(shift(5)).textContent).toMatch(/перенесена на/);
    expect(opt(shift(-2)).disabled).toBe(false);
  });

  it('внеплановая: без времени сохранить нельзя, с временем уходит без исходного дня', async () => {
    seedNoSlot();
    await openOther();
    fireEvent.click(screen.getByRole('tab', { name: 'Внеплановая' }));
    expect(await screen.findByText('Укажите время начала занятия.')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Вместо тренировки' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByText('Все были'));
    expect(screen.getByText('Сохранить отметки')).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Время начала'), { target: { value: '19:30' } });
    // время правится без вопроса и без потери отметок: такого занятия на сервере еще нет
    await waitFor(() => expect(screen.getByText('Сохранить отметки')).toBeEnabled());
    fireEvent.click(screen.getByText('Сохранить отметки'));
    await waitFor(() => expect(fake.rpcCalls('session_special_open')).toEqual([{ g: 'g1', d: today(), t: '19:30', cls: 'unscheduled', from_day: null }]));
  });

  it('группа со слотом в режиме «Другая группа»: по умолчанию обычное занятие через open_session', async () => {
    seed();
    fake.rpc.session_move_candidates = () => [];
    await openOther();
    expect(screen.getByRole('tab', { name: 'По расписанию' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByText('Все были'));
    fireEvent.click(screen.getByText('Сохранить отметки'));
    await waitFor(() => expect(fake.rpcCalls('mark_attendance')).toHaveLength(1));
    expect(fake.rpcCalls('open_session')).toEqual([{ g: 'g1', d: today() }]);
    expect(fake.rpcCalls('session_special_open')).toHaveLength(0);
  });

  it('уже созданное особое занятие дня открывается со своими отметками', async () => {
    seedNoSlot();
    const key = `ATT|${today()}|unscheduled|1930`;
    fake.db.sessions = [{ id: 'sp-9', group_id: 'g1', class: 'unscheduled', starts_at: `${today()}T15:30:00+00:00`, moved_from: null, source_key: key }];
    fake.db.attendance = [{ session_id: 'sp-9', player_id: 'p1', status: 'present' }, { session_id: 'sp-9', player_id: 'p2', status: 'absent' }];
    await openOther();
    fireEvent.click(await screen.findByRole('button', { name: 'Внеплановая · 19:30' }));
    await waitFor(() => expect(within(screen.getByRole('group', { name: 'Посещаемость: Иванов Петр' })).getByRole('button', { name: 'Был' })).toHaveAttribute('aria-pressed', 'true'));
    expect(screen.getByRole('button', { name: 'Внеплановая · 19:30' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByText('Сохранить отметки')).toBeDisabled();
  });

  it.each(['removed','replaced','relinked'])('does not write to stale existing special (%s)', async (kind) => {
    seedNoSlot();
    const key = `ATT|${today()}|unscheduled|1930`;
    const row = { id: 'sp-9', group_id: 'g1', class: 'unscheduled', starts_at: `${today()}T15:30:00+00:00`, moved_from: null, source_key: key };
    fake.db.sessions = [row];
    await openOther();
    fireEvent.click(await screen.findByRole('button', { name: 'Внеплановая · 19:30' }));
    fireEvent.click(await screen.findByText('Все были'));
    await waitFor(() => expect(screen.getByText('Сохранить отметки')).toBeEnabled());
    fake.db.sessions = kind === 'removed' ? [] : kind === 'replaced' ? [{...row,id:'different-id'}] : [{...row,source_key:key.replace('1930','2000')}];
    fireEvent.click(screen.getByText('Сохранить отметки'));
    expect(await screen.findByText('Занятие изменилось или больше недоступно')).toBeVisible();
    expect(fake.rpcCalls('mark_attendance')).toEqual([]);
    expect(fake.rpcCalls('session_special_open')).toEqual([]);
    expect(fake.rpcCalls('open_session')).toEqual([]);
  });
  it('existing source-less legacy move remains markable without relink or recreation', async () => {
    seedNoSlot();
    const key = `ATT|${today()}|moved|1800`;
    fake.db.sessions = [{id:'legacy-move',group_id:'g1',source_key:key,class:'moved',moved_from:null,starts_at:`${today()}T14:00:00Z`}];
    await openOther();
    fireEvent.click(await screen.findByRole('button', {name:/Перенос.*18:00/}));
    const card = await screen.findByRole('group', {name:'Выбранное занятие'});
    expect(within(card).queryByRole('button',{name:'Другой день'})).toBeNull();
    fireEvent.click(await screen.findByText('Все были'));
    await waitFor(() => expect(screen.getByText('Сохранить отметки')).toBeEnabled());
    fireEvent.click(screen.getByText('Сохранить отметки'));
    await waitFor(() => expect(fake.rpcCalls('mark_attendance')[0]?.s).toBe('legacy-move'));
    expect(fake.rpcCalls('session_special_open')).toEqual([]);
    expect(fake.rpcCalls('open_session')).toEqual([]);
  });

  it('сбой загрузки кандидатов показывается ошибкой с повтором, а не пустым выбором', async () => {
    seedNoSlot();
    fake.rpc.session_move_candidates = () => ({ error: { message: 'forbidden' } });
    render(<Sessions groups={groups} />);
    fireEvent.click(await screen.findByRole('button', { name: /Другая группа/ }));
    expect(await screen.findByText('Не удалось загрузить занятия группы')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Вместо тренировки' })).not.toBeInTheDocument();
  });

  it('отказ сервера (исходное занятие уже отмечено) переводится в понятный текст', async () => {
    seedNoSlot();
    fake.rpc.session_special_open = () => ({ error: { message: 'original already marked' } });
    await openOther();
    fireEvent.click(screen.getByText('Все были'));
    fireEvent.click(screen.getByText('Сохранить отметки'));
    expect(await screen.findByText(/уже есть отметки: перенести ее нельзя/)).toBeInTheDocument();
    expect(fake.rpcCalls('mark_attendance')).toHaveLength(0);
  });
});

describe('sessionKey и defaultFrom (#1020)', () => {
  it('ключ совпадает с серверным (0352)', async () => {
    const { sessionKey } = await import('./SessionPick');
    expect(sessionKey('2026-12-17', { cls: 'regular', time: '', from: null })).toBe('ATT|2026-12-17');
    expect(sessionKey('2026-12-17', { cls: 'unscheduled', time: '19:30', from: null })).toBe('ATT|2026-12-17|unscheduled|1930');
    expect(sessionKey('2026-12-17', { cls: 'moved', time: '09:05', from: '2026-12-15' })).toBe('ATT|2026-12-17|moved|0905|2026-12-15');
    expect(sessionKey('2026-12-17', { cls: 'moved', time: '09:05', from: null })).toBeNull();
    expect(sessionKey('2026-12-17', { cls: 'unscheduled', time: '', from: null })).toBeNull();
  });
  it('по умолчанию ближайший прошедший свободный день, иначе ближайший будущий', async () => {
    const { defaultFrom } = await import('./SessionPick');
    const c = (day: string, state: 'free' | 'cancelled' | 'marked' | 'moved') => ({ day, starts: '17:00:00', state, moved_to: null, session_id: null });
    expect(defaultFrom([c('2026-12-08', 'free'), c('2026-12-15', 'cancelled'), c('2026-12-16', 'marked'), c('2026-12-22', 'free')], '2026-12-17')?.day).toBe('2026-12-15');
    expect(defaultFrom([c('2026-12-16', 'marked'), c('2026-12-24', 'free'), c('2026-12-22', 'free')], '2026-12-17')?.day).toBe('2026-12-22');
    expect(defaultFrom([c('2026-12-16', 'moved')], '2026-12-17')).toBeUndefined();
  });
});

// #1020, доработка 17.12: перенос заранее с сообщением родителям, удаление и перепривязка, гости особого занятия
describe('«Отметки»: управление переносом (#1020)', () => {
  beforeEach(() => { vi.spyOn(window, 'scrollTo').mockImplementation(() => {}); });
  const shift = (n: number) => { const d = new Date(`${today()}T12:00:00`); d.setDate(d.getDate() + n); return d.toLocaleDateString('en-CA'); };
  const dow = (d: string) => ((new Date(`${d}T12:00:00`).getDay() + 6) % 7) + 1;
  function seedMove() {
    seed();
    fake.db.weekly_schedule = [{ group_id: 'g1', weekday: dow(shift(-2)), starts_at: '17:00:00', location: 'Стадион', kind: 'Групповая' }];
    fake.rpc.session_move_candidates = () => [
      { day: shift(-2), starts: '17:00:00', state: 'free', moved_to: null, session_id: null },
      { day: shift(5), starts: '17:00:00', state: 'free', moved_to: null, session_id: null },
    ];
  }
  async function openOther(date?: string) {
    render(<><Sessions groups={groups} /><DirtyGuardHost /></>);
    fireEvent.click(await screen.findByRole('button', { name: /Другая группа/ }));
    if (date) fireEvent.change(screen.getByLabelText('Дата'), { target: { value: date } });
  }

  it('будущая дата: отметок нет, «Запланировать перенос» уходит с галочкой «Оповестить родителей»', async () => {
    seedMove();
    fake.rpc.session_move_plan = () => ({ id: 'sp-1', created: true, queued: 2, notify_enabled: true });
    await openOther(shift(4));
    const notify = await screen.findByRole('checkbox', { name: 'Оповестить родителей' });
    expect(notify).not.toBeChecked();
    fireEvent.click(notify);
    fireEvent.click(await screen.findByRole('button', { name: 'Запланировать перенос' }));
    await waitFor(() => expect(fake.rpcCalls('session_move_plan')).toEqual([{ g: 'g1', d: shift(4), t: '17:00', from_day: shift(-2), notify: true }]));
    expect(await screen.findByText(/Перенос сохранен\. Сообщение получат семей: 2\./)).toBeInTheDocument();
    expect(screen.queryByText('Сохранить отметки')).not.toBeInTheDocument();
  });

  it('выбранное уведомление не отправляется при выключенной рассылке клуба', async () => {
    seedMove();
    fake.rpc.session_move_plan = () => ({ id: 'sp-1', created: true, queued: 0, notify_enabled: false });
    await openOther(shift(4));
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Оповестить родителей' }));
    fireEvent.click(screen.getByRole('button', { name: 'Запланировать перенос' }));
    expect(await screen.findByText(/Рассылка о расписании выключена/)).toBeInTheDocument();
  });

  it('созданный перенос: «Удалить» спрашивает подтверждение и вызывает session_special_delete', async () => {
    seedMove();
    const key = `ATT|${today()}|moved|1800|${shift(-2)}`;
    fake.db.sessions = [{ id: 'sp-7', group_id: 'g1', class: 'moved', starts_at: `${today()}T14:00:00+00:00`, moved_from: shift(-2), source_key: key }];
    fake.rpc.session_special_delete = ({s}) => { fake.db.sessions = fake.db.sessions.filter(x=>x.id!==s); return {deleted:true,queued:0,notify_enabled:true}; };
    await openOther();
    fireEvent.click(await screen.findByRole('button', { name: /^Перенос вместо .* · 18:00$/ }));
    const card = await screen.findByRole('group', { name: 'Выбранное занятие' });
    fireEvent.click(within(card).getByRole('button', { name: 'Удалить' }));
    expect(await screen.findByRole('dialog', { name: 'Удалить занятие?' })).toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Удалить' }));
    await waitFor(() => expect(fake.rpcCalls('session_special_delete')).toEqual([{ s: 'sp-7', g: 'g1', expected_source_key: key, notify: false }]));
    expect(await screen.findByText(/Занятие удалено/)).toBeInTheDocument();
  });

  it('отказ «есть отметки» показывается понятным текстом', async () => {
    seedMove();
    const key = `ATT|${today()}|unscheduled|1930`;
    fake.db.sessions = [{ id: 'sp-8', group_id: 'g1', class: 'unscheduled', starts_at: `${today()}T15:30:00+00:00`, moved_from: null, source_key: key }];
    fake.rpc.session_special_delete = () => ({ error: { message: 'session has marks' } });
    await openOther();
    fireEvent.click(await screen.findByRole('button', { name: 'Внеплановая · 19:30' }));
    const card = await screen.findByRole('group', { name: 'Выбранное занятие' });
    expect(within(card).queryByRole('button', { name: 'Другой день' })).not.toBeInTheDocument();
    fireEvent.click(within(card).getByRole('button', { name: 'Удалить' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Удалить' }));
    expect(await screen.findByText(/удалить его нельзя/)).toBeInTheDocument();
  });

  it('«Другой день» привязывает перенос к выбранной тренировке', async () => {
    seedMove();
    const key = `ATT|${today()}|moved|1800|${shift(-2)}`;
    fake.db.sessions = [{ id: 'sp-7', group_id: 'g1', class: 'moved', starts_at: `${today()}T14:00:00+00:00`, moved_from: shift(-2), source_key: key }];
    fake.rpc.session_move_relink = ({s,from_day}) => { fake.db.sessions = fake.db.sessions.map(x=>x.id===s ? {...x,moved_from:from_day,source_key:x.source_key.replace(shift(-2),from_day)} : x); return {id:'sp-7',changed:true,queued:0,notify_enabled:true}; };
    await openOther();
    fireEvent.click(await screen.findByRole('button', { name: /^Перенос вместо .* · 18:00$/ }));
    fireEvent.click(within(await screen.findByRole('group', { name: 'Выбранное занятие' })).getByRole('button', { name: 'Другой день' }));
    fireEvent.change(screen.getByRole('combobox', { name: 'Другой исходный день' }), { target: { value: shift(5) } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('session_move_relink')).toEqual([{ s: 'sp-7', g: 'g1', expected_source_key: key, from_day: shift(5), notify: false }]));
    expect(await screen.findByText(/Перенос привязан к другой тренировке/)).toBeInTheDocument();
  });

  it('stale server key refuses removal, refreshes selection without silently reopening or recreating it', async () => {
    seedMove();
    const key = `ATT|${today()}|moved|1800|${shift(-2)}`;
    fake.db.sessions = [{ id: 'sp-7', group_id: 'g1', class: 'moved', starts_at: `${today()}T14:00:00+00:00`, moved_from: shift(-2), source_key: key }];
    fake.rpc.session_special_delete = () => {
      fake.db.sessions[0] = { ...fake.db.sessions[0], moved_from: shift(5), source_key: key.replace(shift(-2), shift(5)) };
      return { error: { code: '22023', message: 'session changed' } };
    };
    await openOther();
    fireEvent.click(await screen.findByRole('button', { name: /^Перенос вместо .* · 18:00$/ }));
    fireEvent.click(within(await screen.findByRole('group', { name: 'Выбранное занятие' })).getByRole('button', { name: 'Удалить' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Удалить' }));
    await waitFor(() => expect(fake.rpcCalls('session_special_delete')).toEqual([{ s: 'sp-7', g: 'g1', expected_source_key: key, notify: false }]));
    expect(await within(screen.getByRole('group', { name: 'Выбранное занятие' })).findByRole('alert')).toHaveTextContent('Занятие изменилось или больше недоступно');
    expect(within(screen.getByRole('group', { name: 'Выбранное занятие' })).queryByRole('button', { name: 'Удалить' })).toBeNull();
    expect(fake.rpcCalls('session_special_open')).toEqual([]);
  });

  it('гость на особом занятии: занятие открывается session_special_open, не open_session', async () => {
    seedMove();
    fake.rpc.session_special_open = openSpecialFixture('sp-9');
    fake.db.players.push({ id: 'p9', full_name: 'Гостев Олег', group_id: 'g2', status: 'active', groups: { name: 'U11' } });
    await openOther();
    fireEvent.click(await screen.findByRole('tab', { name: 'Внеплановая' }));
    fireEvent.change(screen.getByLabelText('Время начала'), { target: { value: '19:30' } });
    fireEvent.change(await screen.findByPlaceholderText('Имя игрока другой группы'), { target: { value: 'Гостев' } });
    await screen.findByText(/Гостев Олег/);
    fireEvent.click(await screen.findByRole('button', { name: 'Добавить' }));
    await waitFor(() => expect(fake.rpcCalls('session_guest_add')).toEqual([{ s: 'sp-9', p: 'p9' }]));
    expect(fake.rpcCalls('session_special_open')).toEqual([{ g: 'g1', d: today(), t: '19:30', cls: 'unscheduled', from_day: null }]);
    expect(fake.rpcCalls('open_session')).toHaveLength(0);
  });
});
