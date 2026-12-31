import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { NavProvider, NavRoot, useNav, useSubEntry } from '../nav';
import { backStack } from '../nav/backStack';
import { CONSENT_VERSIONS } from '../lib/consent';
import type { QueueItem } from '../lib/homework';
import { loadRemoteState, type RemoteAdminData, type RemoteMember, type RemoteView } from '../lib/remoteCoach';
import { setClubZone } from '../lib/clubTime';
import { setCurrency } from '../lib/currency';
import About from './About';
import HomeworkFamily from './HomeworkFamily';
import HomeworkStaff from './HomeworkStaff';
import RemoteCoach from './RemoteCoach';

// Условия: docs/REMOTE_COACH_ACCEPTANCE.md. Числа в тестах — примеры, а не решение владельца о цене.
const offer = { price: 77, video_limit: 6, reply_hours: 30 };
const view = (o: Partial<RemoteView> = {}): RemoteView => ({ member_id: 'm1', player_id: 'p1', name: 'Внешний Ваня', requested_at: '2026-12-20T10:00:00Z', state: 'active', videos_used: 2, video_limit: 6, reply_hours: 30, ends_at: '2027-01-20T10:00:00Z', paid_until: '2027-01-20T10:00:00Z', ...o });
const member = (o: Partial<RemoteMember> = {}): RemoteMember => ({ ...view(), birth_year: 2016, about: 'Играет во дворе', coach_id: null, parent_name: 'Мама Вани', parent_username: 'mama', renew_from: '2027-01-20T10:00:00Z', last_period: { id: 'r1', starts_at: '2026-12-20T10:00:00Z', ends_at: '2027-01-20T10:00:00Z', price: 77, method: 'Перевод', paid_on: '2026-12-20' }, overdue: 0, ...o });
const waiting = { state: 'waiting' as const, videos_used: null, video_limit: null, reply_hours: null, ends_at: null, paid_until: null };
const waitingMember = () => member({ ...waiting, renew_from: null, last_period: null });
const admin = (o: Partial<RemoteAdminData> = {}): RemoteAdminData => ({ settings: { enabled: true, ...offer }, coaches: [{ id: 'c1', name: 'Тренер Гио' }], members: [], ...o });
const task = { id: 't1', skill: 'dribbling', level: 1, title: 'Восьмерка', difficulty: 1, points: 0, assigned: false, due_on: null, open: true, archived: false, description: '', criteria: '', video_url: null };

function Host({ children }: { children: (nav: ReturnType<typeof useNav>) => React.ReactNode }) {
  const nav = useNav();
  return <>{useSubEntry('rc.host') ? children(nav) : <button onClick={() => nav.push('rc.host')}>открыть</button>}</>;
}
const open = (children: (nav: ReturnType<typeof useNav>) => React.ReactNode) => {
  render(<NavProvider initial="home"><NavRoot root="home"><Host>{children}</Host></NavRoot></NavProvider>);
  fireEvent.click(screen.getByText('открыть'));
};
const openFamily = () => open(nav => <RemoteCoach onBack={() => nav.back()} />);
const staffRpc = (a: RemoteAdminData | (() => unknown), o: { admin?: boolean; items?: QueueItem[] } = {}) => {
  fake.rpc.homework_state = () => ({ enabled: true, staff: true, admin: o.admin ?? true, pending: 0 });
  fake.rpc.homework_queue = () => ({ total: o.items?.length ?? 0, items: o.items ?? [] });
  fake.rpc.homework_library = () => [{ ...task, status: 'published', can_edit: true, accepted: 0, assignments: [] }];
  fake.rpc.remote_admin = typeof a === 'function' ? a : () => a;
};
const openStaff = () => open(nav => <HomeworkStaff groups={[]} onBack={() => nav.back()} />);
beforeEach(() => { fake.rpc.my_trials = () => []; fake.db.payment_info = []; });

describe('вход «Тренер онлайн» в «О клубе»', () => {
  const about = (role: 'guest' | 'parent' | 'child') => render(<NavProvider initial="home"><NavRoot root="home"><About role={role} onChangeRole={() => {}} /></NavRoot></NavProvider>);
  it('есть, когда подписка продается; системная «Назад» возвращает в «О клубе»', async () => {
    fake.rpc.remote_state = () => ({ offer, members: [] });
    about('guest');
    fireEvent.click(await screen.findByText('Тренер онлайн'));
    expect(await screen.findByText('77 ₾ за месяц')).toBeInTheDocument();
    act(() => { backStack().invoke(); });
    expect(await screen.findByText('FC KickStart Tbilisi')).toBeInTheDocument();
  });
  it('продажа выключена, но ребенок уже в подписке: вход остается', async () => {
    fake.rpc.remote_state = () => ({ offer: null, members: [view()] });
    about('parent');
    expect(await screen.findByText('Тренер онлайн')).toBeInTheDocument();
  });
  it('нет предложения и учеников или сбой: входа нет', async () => {
    fake.rpc.remote_state = () => ({ offer: null, members: [] });
    about('guest');
    await waitFor(() => expect(fake.rpcCalls('remote_state')).toHaveLength(1));
    await act(async () => {});
    expect(screen.queryByText('Тренер онлайн')).toBeNull();
    fake.rpc.remote_state = () => ({ error: { message: 'Could not find the function' } });
    expect(await loadRemoteState()).toBeNull();
  });
  it('аккаунт ребенка подписку не запрашивает', async () => {
    fake.rpc.remote_state = () => ({ offer, members: [] });
    about('child');
    await act(async () => {});
    expect(fake.rpcCalls('remote_state')).toHaveLength(0);
  });
});

describe('родитель', () => {
  it('ошибка загрузки с повтором', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fake.rpc.remote_state = () => ({ error: { message: 'boom' } });
    openFamily();
    expect(await screen.findByText('Не удалось загрузить подписку')).toBeInTheDocument();
    fake.rpc.remote_state = () => ({ offer, members: [] });
    fireEvent.click(screen.getByText('Повторить'));
    expect(await screen.findByText('Видео на проверку за месяц: 6')).toBeInTheDocument();
    expect(screen.getByText('Тренер отвечает на видео в течение 30 ч')).toBeInTheDocument();
  });
  it('заявка: без согласия не уходит; повтор после обрыва с тем же ключом; введенное переживает чтение правил', async () => {
    let sent = false, fail = true;
    fake.rpc.remote_state = () => ({ offer, members: sent ? [view(waiting)] : [] });
    fake.rpc.remote_apply = () => { if (fail) { fail = false; return { error: { message: 'Failed to fetch' } }; } sent = true; return 'p1'; };
    openFamily();
    fireEvent.click(await screen.findByText('Оставить заявку'));
    fireEvent.change(await screen.findByLabelText('Имя и фамилия ребенка'), { target: { value: ' Внешний Ваня ' } });
    fireEvent.change(screen.getByLabelText('Год рождения'), { target: { value: '2016' } });
    fireEvent.click(screen.getByText('Отправить заявку'));
    expect(await screen.findByText('Нужно согласие. Отметьте его ниже.')).toBeInTheDocument();
    expect(fake.rpcCalls('remote_apply')).toHaveLength(0);
    fireEvent.click(screen.getByText('правилами обработки персональных данных'));
    expect(await screen.findByText(/1\. Кто обрабатывает данные/)).toBeInTheDocument();
    act(() => { backStack().invoke(); });
    expect(await screen.findByLabelText('Год рождения')).toHaveValue('2016');
    fireEvent.click(screen.getByLabelText('Согласие на обработку данных ребенка'));
    fireEvent.click(screen.getByText('Отправить заявку'));
    await waitFor(() => expect(fake.rpcCalls('remote_apply')).toHaveLength(1));
    fireEvent.click(await screen.findByText('Отправить заявку'));
    expect(await screen.findByText('Ждет оплаты')).toBeInTheDocument();
    expect(screen.getByText(/Переведите 77 ₾/)).toBeInTheDocument();
    const [a, b] = fake.rpcCalls('remote_apply');
    expect(a).toEqual(b);
    expect(a).toMatchObject({ p_name: 'Внешний Ваня', p_year: 2016, p_about: '', p_consent: CONSENT_VERSIONS.ru });
  });
  it('до оплаты заданий нет, заявку можно удалить с подтверждением', async () => {
    let members = [view(waiting)];
    fake.rpc.remote_state = () => ({ offer, members });
    fake.rpc.remote_leave = () => { members = []; return null; };
    openFamily();
    expect(await screen.findByText('Ждет оплаты')).toBeInTheDocument();
    expect(screen.queryByText('Открыть задания')).toBeNull();
    fireEvent.click(screen.getByText('Удалить заявку'));
    fireEvent.click(within(await screen.findByRole('dialog')).getByText('Удалить'));
    expect(await screen.findByText('Оставить заявку')).toBeInTheDocument();
    expect(fake.rpcCalls('remote_leave')).toEqual([{ p_member: 'm1' }]);
  });
  it('активная подписка: остаток, срок, задания открываются и закрываются системной «Назад»; удалить нельзя', async () => {
    fake.rpc.remote_state = () => ({ offer, members: [view()] });
    fake.rpc.homework_player = () => ({ enabled: true, name: 'Внешний Ваня', active: true, consent: true, can_consent: true, can_submit: true, my_consent: true, tasks: [task], history: [], remote: view() });
    openFamily();
    expect(await screen.findByText('Осталось видео: 4 из 6')).toBeInTheDocument();
    expect(screen.queryByText('Убрать ребенка')).toBeNull();
    fireEvent.click(screen.getByText('Открыть задания'));
    expect(await screen.findByText('Восьмерка')).toBeInTheDocument();
    act(() => { backStack().invoke(); });
    expect(await screen.findByText('Активна')).toBeInTheDocument();
  });
});

describe('задания дистанционного ученика', () => {
  const show = async (remote: RemoteView | null) => {
    fake.rpc.homework_player = () => ({ enabled: true, name: 'Ваня', active: true, consent: true, can_consent: true, can_submit: true, my_consent: true, tasks: [task], history: [], remote });
    open(nav => <HomeworkFamily playerId="p1" onBack={() => nav.back()} />);
    fireEvent.click(await screen.findByText('Восьмерка'));
    await screen.findByRole('heading', { name: 'Восьмерка' });
  };
  it('лимит не исчерпан: отправка есть', async () => { await show(view()); expect(screen.getByLabelText('Снять или выбрать видео')).toBeInTheDocument(); });
  it('лимит исчерпан: отправки нет, причина видна', async () => {
    await show(view({ videos_used: 6 }));
    expect(screen.queryByLabelText('Снять или выбрать видео')).toBeNull();
    expect(screen.getByText('Лимит видео за этот месяц исчерпан.')).toBeInTheDocument();
  });
  it('подписка закончилась: отправки нет, сказано, как продолжить', async () => {
    await show(view({ state: 'ended', videos_used: null, video_limit: null, reply_hours: null, ends_at: null, paid_until: null }));
    expect(screen.queryByLabelText('Снять или выбрать видео')).toBeNull();
    expect(screen.getByText(/оплатите следующий месяц/)).toBeInTheDocument();
  });
  it('разрешение на видео: текст про назначенного тренера и своя версия', async () => {
    fake.rpc.homework_player = () => ({ enabled: true, name: 'Ваня', active: true, consent: false, can_consent: true, can_submit: true, my_consent: null, tasks: [task], history: [], remote: view() });
    fake.rpc.homework_consent_set = () => null;
    open(nav => <HomeworkFamily playerId="p1" onBack={() => nav.back()} />);
    expect(await screen.findByText('Видео видят только вы, тренер, которого назначил клуб, и администратор клуба.')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Разрешаю отправлять видео тренеру'));
    await waitFor(() => expect(fake.rpcCalls('homework_consent_set')).toEqual([{ p: 'p1', p_on: true, p_version: 'remote-v1' }]));
  });
  it('игрока клуба подписка не касается', async () => { await show(null); expect(screen.getByLabelText('Снять или выбрать видео')).toBeInTheDocument(); expect(screen.queryByText(/Осталось видео/)).toBeNull(); });
});

describe('администратор', () => {
  const tab = async () => { openStaff(); fireEvent.click(await screen.findByRole('tab', { name: 'Подписка' })); };
  it('вкладки нет у тренера и до миграции; сбой подписки не закрывает проверку видео', async () => {
    staffRpc(admin(), { admin: false });
    openStaff();
    expect(await screen.findByRole('tab', { name: 'Задания' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Подписка' })).toBeNull();
    expect(fake.rpcCalls('remote_admin')).toHaveLength(0);
  });
  it('функции еще нет в базе: вкладки нет', async () => {
    staffRpc(() => ({ error: { message: 'Could not find the function public.remote_admin' } }));
    openStaff();
    expect(await screen.findByRole('tab', { name: 'Задания' })).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: 'Подписка' })).toBeNull();
  });
  it('другая ошибка: вкладка показывает ее, раздел работает', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    staffRpc(() => ({ error: { message: 'boom' } }));
    openStaff();
    expect(await screen.findByText('Все проверено')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Подписка' }));
    expect(await screen.findByText(/Не удалось загрузить подписку/)).toBeInTheDocument();
  });
  it('О6, О7: цена в валюте клуба с ее границей, дата по часам клуба', async () => {
    setCurrency('USD');
    setClubZone('America/New_York');
    try {
      staffRpc(admin({ members: [member({ paid_until: '2027-01-21T03:30:00Z' })] })); // в Тбилиси уже 21 января
      fake.rpc.remote_settings_save = () => null;
      await tab();
      expect(await screen.findByText(/Оплачено до 20\.01/)).toBeInTheDocument();
      fireEvent.change(screen.getByLabelText('Цена за месяц, $'), { target: { value: '100001' } });
      fireEvent.click(screen.getByText('Сохранить'));
      expect(await screen.findByText(/цена от 1 до 100000 \$/)).toBeInTheDocument();
      expect(fake.rpcCalls('remote_settings_save')).toHaveLength(0);
      fireEvent.change(screen.getByLabelText('Цена за месяц, $'), { target: { value: '78' } });
      fireEvent.click(screen.getByText('Сохранить'));
      expect(within(await screen.findByRole('dialog')).getByText('78 $')).toBeInTheDocument();
    } finally {
      setCurrency('GEL');
      setClubZone('Asia/Tbilisi');
    }
  });
  it('поля пустые, пока владелец их не заполнил; включить без условий нельзя', async () => {
    staffRpc(admin({ settings: { enabled: false, price: null, video_limit: null, reply_hours: null } }));
    fake.rpc.remote_settings_save = () => null;
    await tab();
    expect(await screen.findByLabelText('Цена за месяц, ₾')).toHaveValue('');
    fireEvent.click(screen.getByLabelText('Принимать заявки'));
    fireEvent.click(screen.getByText('Сохранить'));
    expect(await screen.findByText(/заполните цену, число видео и срок ответа/)).toBeInTheDocument();
    expect(fake.rpcCalls('remote_settings_save')).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('Цена за месяц, ₾'), { target: { value: '77,5' } });
    fireEvent.change(screen.getByLabelText('Видео на проверку за месяц'), { target: { value: '6' } });
    fireEvent.change(screen.getByLabelText('Срок ответа тренера, часов'), { target: { value: '30' } });
    fireEvent.click(screen.getByText('Сохранить'));
    fireEvent.click(within(await screen.findByRole('dialog')).getByText('Включить'));
    await waitFor(() => expect(fake.rpcCalls('remote_settings_save')).toEqual([{ p_enabled: true, p_price: 77.5, p_videos: 6, p_reply_hours: 30 }]));
  });
  it('подтверждение оплаты: нужен способ, уходит цена с экрана; после обрыва повтор с тем же ключом', async () => {
    let m = waitingMember(), fail = true;
    staffRpc(() => admin({ members: [m] }));
    fake.rpc.remote_confirm_payment = () => { if (fail) { fail = false; return { error: { message: 'Failed to fetch' } }; } m = member(); return { id: 'r1', ends_at: '2027-01-20T10:00:00Z', duplicate: false }; };
    await tab();
    fireEvent.click(await screen.findByText('Внешний Ваня'));
    const pay = async () => {
      fireEvent.click(await screen.findByText('Подтвердить оплату'));
      const d = await screen.findByRole('dialog');
      return d;
    };
    let d = await pay();
    expect(within(d).getByText('Записать оплату')).toBeDisabled();
    fireEvent.change(within(d).getByLabelText('Способ оплаты'), { target: { value: 'Перевод' } });
    fireEvent.click(within(d).getByText('Записать оплату'));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('Подтвердить оплату')).toBeEnabled());
    d = await pay();
    fireEvent.click(within(d).getByText('Записать оплату'));
    expect(await screen.findByText(/Оплата записана, подписка до/)).toBeInTheDocument();
    const calls = fake.rpcCalls('remote_confirm_payment');
    expect(calls).toHaveLength(2);
    expect(calls[0]).toEqual(calls[1]);
    expect(calls[0]).toMatchObject({ p_member: 'm1', p_price: 77, p_renew_from: null, p_method: 'Перевод' });
  });
  it('ответ потерялся, но месяц записан: следующий месяц уходит с новым ключом', async () => {
    let m = waitingMember(), lost = true;
    staffRpc(() => admin({ members: [m] }));
    fake.rpc.remote_confirm_payment = () => { m = member(); if (lost) { lost = false; return { error: { message: 'Failed to fetch' } }; } return { id: 'r2', ends_at: '2027-02-20T10:00:00Z', duplicate: false }; };
    await tab();
    fireEvent.click(await screen.findByText('Внешний Ваня'));
    for (const label of ['Подтвердить оплату', 'Записать оплату следующего месяца']) {
      await waitFor(() => expect(screen.getByText(label)).toBeEnabled());
      fireEvent.click(screen.getByText(label));
      const d = await screen.findByRole('dialog');
      fireEvent.change(within(d).getByLabelText('Способ оплаты'), { target: { value: 'Наличные' } });
      fireEvent.click(within(d).getByText('Записать оплату'));
    }
    await waitFor(() => expect(fake.rpcCalls('remote_confirm_payment')).toHaveLength(2));
    const [a, b] = fake.rpcCalls('remote_confirm_payment');
    expect(b.p_req).not.toBe(a.p_req);
    expect(b.p_renew_from).toBe('2027-01-20T10:00:00Z');
  });
  it('отмена оплаты требует причину; назначение тренера; активного ученика удалить нельзя', async () => {
    staffRpc(admin({ members: [member({ overdue: 2 })] }));
    fake.rpc.remote_void_payment = () => null;
    fake.rpc.remote_set_coach = () => null;
    await tab();
    expect(await screen.findByText('Просрочено: 2')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Внешний Ваня'));
    fireEvent.change(await screen.findByLabelText('Кто проверяет видео'), { target: { value: 'c1' } });
    expect(await screen.findByText('Тренер назначен.')).toBeInTheDocument();
    expect(fake.rpcCalls('remote_set_coach')).toEqual([{ p_member: 'm1', p_coach: 'c1' }]);
    expect(screen.queryByText('Закрыть подписку')).toBeNull();
    fireEvent.click(screen.getByText('Отменить последнюю оплату'));
    const d = await screen.findByRole('dialog');
    expect(within(d).getByText('Отменить оплату')).toBeDisabled();
    fireEvent.change(within(d).getByLabelText('Причина'), { target: { value: 'Ошибка' } });
    fireEvent.click(within(d).getByText('Отменить оплату'));
    await waitFor(() => expect(fake.rpcCalls('remote_void_payment')).toEqual([{ p_period: 'r1', p_reason: 'Ошибка' }]));
  });
  it('системная «Назад» из карточки ученика возвращает на вкладку «Подписка»', async () => {
    staffRpc(admin({ members: [waitingMember()] }));
    await tab();
    fireEvent.click(await screen.findByText('Внешний Ваня'));
    expect(await screen.findByText('Кто проверяет видео')).toBeInTheDocument();
    act(() => { backStack().invoke(); });
    expect(await screen.findByRole('tab', { name: 'Подписка' })).toHaveAttribute('aria-selected', 'true');
  });
});

describe('тренер', () => {
  it('в очереди видно дистанционного ученика, срок и просрочку', async () => {
    const q = (o: Partial<QueueItem>): QueueItem => ({ id: 's1', player_id: 'p1', full_name: 'Внешний Ваня', group_name: null, title: 'Восьмерка', skill: 'dribbling', level: 1, criteria: null, points: 0, submitted_at: '2026-12-20T10:00:00Z', attempt: 1, remote: true, due_at: '2020-01-01T08:00:00Z', ...o });
    staffRpc(admin(), { admin: false, items: [q({}), q({ id: 's2', full_name: 'Второй Петя', due_at: '2099-01-01T08:00:00Z' }), q({ id: 's3', full_name: 'Клубный Коля', group_name: 'U10-A', remote: false, due_at: null })] });
    openStaff();
    const row = (n: string) => screen.getByText(n).closest('button')!;
    await screen.findByText('Внешний Ваня');
    expect(row('Внешний Ваня')).toHaveTextContent('Дистанционно');
    expect(row('Внешний Ваня')).toHaveTextContent('Просрочено');
    expect(row('Второй Петя')).toHaveTextContent(/Ответить до .*12:00/);
    expect(row('Второй Петя')).not.toHaveTextContent('Просрочено');
    expect(row('Клубный Коля')).not.toHaveTextContent(/Ответить до|Дистанционно/);
  });
  it('задание назначается дистанционному ученику лично', async () => {
    staffRpc(admin(), { admin: false });
    fake.rpc.homework_state = () => ({ enabled: true, groups: ['g1'], staff: true, admin: false, pending: 0 }); // пробный запуск (0413) его не касается
    fake.rpc.remote_students = () => [{ player_id: 'p1', name: 'Внешний Ваня' }];
    fake.rpc.homework_assign = () => 1;
    openStaff();
    fireEvent.click(await screen.findByRole('tab', { name: 'Задания' }));
    fireEvent.click(await screen.findByText('Восьмерка'));
    fireEvent.click(await screen.findByText('Внешний Ваня'));
    await waitFor(() => expect(fake.rpcCalls('homework_assign')).toEqual([{ p_task: 't1', p_groups: [], p_player: 'p1', p_due: null }]));
    expect(await screen.findByText('Задание назначено, родитель получит сообщение.')).toBeInTheDocument();
  });
});
