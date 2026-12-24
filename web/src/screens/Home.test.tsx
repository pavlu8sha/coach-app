import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useNavStore } from '../nav';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { supabase } from '../lib/supabase';
import { fake } from '../test/fakeSupabase';
import Home from './Home';

const kid = (id: string, name: string, group: string | null) => ({ player_id: id, user_id: 'u', consent_revoked_at: null, players: { id, full_name: name, groups: group ? { name: group } : null } });
const led = (player_id: string, points: number, day: number, status = 'active') => ({ id: `l${player_id}${day}${points}${status}`, player_id, points, event_date: `2026-11-${String(day).padStart(2, '0')}`, source_type: 'group_session', reason_code: 'attended', components: { class: 'regular', base: points }, status });

const metric = (card: HTMLElement, label: string) => within(card).getByText(label, { selector: 'dt' }).nextElementSibling;

describe('главная родителя', () => {
  it('карточка ребенка: имя, группа, свои матчи и голы; нет общей суммы баллов и истории', async () => {
    fake.db.player_guardians = [kid('p1', 'Алексей Петров', 'U10-A')];
    fake.db.points_ledger = [led('p1', 2, 3), led('p1', 1, 2)];
    fake.errors.points_ledger = 'журнал не должен читаться'; // сбой журнала не мешает главной
    fake.db.match_players = [{ player_id: 'p1', played: true, goals: 2 }, { player_id: 'p1', played: true, goals: 1 }, { player_id: 'p1', played: false, goals: 0 }];
    render(<Home />);
    expect(await screen.findByText('Алексей Петров', { selector: '.ks-kid *' })).toBeInTheDocument();
    expect(screen.getByText('U10-A')).toBeInTheDocument();
    const card = screen.getByRole('region', { name: 'Алексей Петров' });
    expect(metric(card, 'Сыгранные матчи')).toHaveTextContent(/^2$/);
    expect(metric(card, 'Голы')).toHaveTextContent(/^3$/);
    expect(screen.queryByLabelText(/балл/)).toBeNull();
    expect(screen.queryByText(/Всего накоплено/)).toBeNull();
    expect(screen.queryByText('Баллов пока нет')).toBeNull();
  });

  it('#1111: серия на главной своя у каждого ребенка, ошибка серии не скрывает его карточку', async () => {
    fake.db.player_guardians = [kid('p1', 'Алексей Петров', 'U10-A'), kid('p2', 'Мария Петрова', null)];
    fake.db.players = [{ id: 'p1', full_name: 'Алексей Петров' }, { id: 'p2', full_name: 'Мария Петрова' }];
    fake.rpc.parent_match_totals = () => [{ player_id: 'p1', played: 2, goals: 1 }, { player_id: 'p2', played: 0, goals: 0 }];
    fake.rpc.points_series_info = ({ p }: { p: string }) => p === 'p1'
      ? { current: 4, record: 8, next_threshold: '6', next_bonus: '1', remaining: 2 }
      : { error: { message: 'offline' } };
    render(<Home />);
    const alex = await screen.findByRole('region', { name: 'Алексей Петров' });
    const maria = screen.getByRole('region', { name: 'Мария Петрова' });
    const a = within(alex).getByRole('region', { name: 'Серия тренировок' });
    const b = within(maria).getByRole('region', { name: 'Серия тренировок' });
    expect(await within(a).findByText('Еще 2 до бонуса')).toBeInTheDocument();
    expect(await within(b).findByText('Не удалось загрузить серию посещений.')).toBeInTheDocument();
    expect(within(b).queryByText(/^\d+$/, { selector: '.ks-series-count' })).toBeNull();
    expect(metric(maria, 'Голы')).toHaveTextContent(/^0$/);
    fake.rpc.points_series_info = ({ p }: { p: string }) => p === 'p1'
      ? { current: 4, record: 8, next_threshold: '6', next_bonus: '1', remaining: 2 }
      : { current: 11, record: 12, next_threshold: '12', next_bonus: '2', remaining: 1 };
    fireEvent.click(within(b).getByRole('button', { name: 'Повторить загрузку серии' }));
    expect(await within(b).findByText('Еще 1 до бонуса')).toBeInTheDocument();
    expect(within(a).getByText('Еще 2 до бонуса')).toBeInTheDocument();
    const calls = fake.rpcCalls('points_series_info');
    expect(calls).toHaveLength(3);
    expect(calls.filter(a => a.p === 'p1')).toHaveLength(1);
    expect(calls.filter(a => a.p === 'p2')).toHaveLength(2);
  });
  it('#1111: поздравление на главной относится только к ребенку с подтвержденным бонусом', async () => {
    fake.db.player_guardians = [kid('p1', 'Алексей Петров', 'U10-A'), kid('p2', 'Мария Петрова', null)];
    fake.rpc.parent_match_totals = () => [{ player_id: 'p1', played: 0, goals: 0 }, { player_id: 'p2', played: 0, goals: 0 }];
    fake.rpc.points_series_info = () => ({ current: 6, record: 6, current_from: '2026-12-01', next_threshold: '12', next_bonus: '2', remaining: 6 });
    fake.db.points_ledger = [{ id: 'a', player_id: 'p1', status: 'active', event_date: '2026-12-08', source_type: 'series_bonus', points: 1, components: { threshold: 6 } }];
    render(<Home />);
    const alex = await screen.findByRole('region', { name: 'Алексей Петров' });
    const maria = screen.getByRole('region', { name: 'Мария Петрова' });
    expect(await within(alex).findByText('Поздравляем! Бонус +1')).toBeInTheDocument();
    expect(within(maria).queryByText(/Поздравляем!/)).toBeNull();
    expect(within(maria).getByText('тренировок подряд')).toBeInTheDocument();
  });

  it('статистика из серверного агрегата: >1000 строк не обрезаются, match_players на клиенте не читается', async () => {
    fake.db.player_guardians = [kid('p1', 'Алексей Петров', 'U10-A')];
    fake.errors.match_players = 'клиент не должен читать match_players';
    fake.rpc.parent_match_totals = () => [{ player_id: 'p1', played: 801, goals: 1501 }];
    render(<Home />);
    const card = await screen.findByRole('region', { name: 'Алексей Петров' });
    expect(metric(card, 'Сыгранные матчи')).toHaveTextContent(/^801$/);
    expect(metric(card, 'Голы')).toHaveTextContent(/^1501$/);
    expect(screen.queryByText('клиент не должен читать match_players')).toBeNull();
    expect(fake.rpcCalls('parent_match_totals')).toHaveLength(1);
  });

  it('ошибка статистики не превращается в 0 матчей и голов', async () => {
    fake.db.player_guardians = [kid('p1', 'Алексей Петров', 'U10-A')];
    fake.rpc.parent_match_totals = () => ({ error: { message: 'stats failed' } });
    render(<Home />);
    expect(await screen.findByText('Не удалось загрузить данные')).toBeInTheDocument();
    expect(screen.queryByText('Сыгранные матчи')).toBeNull();
    expect(screen.queryByText('Голы')).toBeNull();
  });

  it('несколько детей: показатели не смешиваются, нули видны, строка открывает профиль своего ребенка', async () => {
    fake.db.player_guardians = [kid('p1', 'Алексей Петров', 'U10-A'), kid('p2', 'Мария Петрова', null)];
    fake.db.players = [{ id: 'p1', full_name: 'Алексей Петров' }, { id: 'p2', full_name: 'Мария Петрова' }];
    fake.db.points_ledger = [led('p1', 2, 3), led('p2', 1, 2)];
    fake.rpc.parent_match_totals = () => [{ player_id: 'p1', played: 2, goals: 1 }, { player_id: 'p2', played: 0, goals: 0 }];
    render(<Home />);
    expect(await screen.findByRole('heading', { name: 'Мои дети' })).toBeInTheDocument();
    const alex = screen.getByRole('region', { name: 'Алексей Петров' });
    const maria = screen.getByRole('region', { name: 'Мария Петрова' });
    expect(await within(alex).findByRole('button', { name: 'Профиль игрока: Алексей Петров' })).toHaveAccessibleDescription('U10-A');
    expect(await within(maria).findByRole('button', { name: 'Профиль игрока: Мария Петрова' })).not.toHaveAccessibleDescription();
    expect(metric(alex, 'Сыгранные матчи')).toHaveTextContent(/^2$/);
    expect(metric(maria, 'Сыгранные матчи')).toHaveTextContent(/^0$/);
    expect(metric(maria, 'Голы')).toHaveTextContent(/^0$/);
    expect(screen.queryByLabelText(/балл/)).toBeNull();
    fireEvent.click(within(maria).getByRole('button', { name: 'Профиль игрока: Мария Петрова' }));
    expect(await screen.findByRole('heading', { name: 'Мария Петрова' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Алексей Петров' })).toBeNull();
  });

  it('на главной родителя есть строка «Сборы» (решение владельца 05.12, #652 этап 9; заменяет решение 11.11): вход в сборы не только из «О клубе»', async () => {
    fake.db.player_guardians = [{ ...kid('p1', 'Алексей Петров', 'U10-A'), players: { id: 'p1', full_name: 'Алексей Петров', club_id: 'club1', status: 'active', groups: { name: 'U10-A' } } }];
    render(<Home />);
    expect(await screen.findByRole('heading', { name: 'Мой ребенок' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /^Сборы/ })).toBeInTheDocument();
  });

  it('«Добавить еще ребенка»: политика открывается без списка детей над ней', async () => {
    fake.db.player_guardians = [kid('p1', 'Алексей Петров', 'U10-A')];
    render(<Home />);
    fireEvent.click(await screen.findByRole('button', { name: /Добавить еще одного ребенка/ }));
    fake.rpc.search_players_for_link = () => [{ player_id: 'p2', full_name: 'Мария Иванова', group_name: 'U9' }];
    fireEvent.change(await screen.findByLabelText('Фамилия или имя ребенка'), { target: { value: 'Мар' } });
    fireEvent.click(screen.getByRole('button', { name: 'Найти' }));
    fireEvent.click(await screen.findByRole('button', { name: /Мария Иванова/ }));
    expect(await screen.findByText('Алексей Петров', { selector: '.ks-kid *' })).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: /правилами обработки персональных данных/ }));
    expect(await screen.findByRole('heading', { name: 'Политика конфиденциальности' })).toBeVisible();
    expect(screen.getByText('Алексей Петров', { selector: '.ks-kid *' })).not.toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    expect(await screen.findByLabelText('Фамилия или имя ребенка')).toHaveValue('Мар');
    expect(await screen.findByText('Алексей Петров', { selector: '.ks-kid *' })).toBeVisible();
  });

  it('«Добавить еще одного ребенка» — запись стека: «Назад» возвращает к карточкам, поиск открывается снова (#732)', async () => {
    fake.db.player_guardians = [kid('p1', 'Алексей Петров', 'U10-A')];
    render(<Home />);
    const add = await screen.findByRole('button', { name: /Добавить еще одного ребенка/ });
    expect(screen.queryByRole('button', { name: 'Назад' })).toBeNull();
    fireEvent.click(add);
    expect(await screen.findByLabelText('Фамилия или имя ребенка')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    expect(screen.queryByLabelText('Фамилия или имя ребенка')).toBeNull();
    expect(await screen.findByText('Алексей Петров', { selector: '.ks-kid *' })).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Назад' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: /Добавить еще одного ребенка/ }));
    expect(await screen.findByLabelText('Фамилия или имя ребенка')).toHaveValue('');
  });

  it('первый ребенок подтвержден при открытом поиске: запись закрывается, видны карточки (#732)', async () => {
    fake.db.link_requests = [{ id: 'r1', user_id: 'u', status: 'approved', players: { full_name: 'Алексей Петров' } }];
    render(<Home />);
    const open = await screen.findByRole('button', { name: 'Найти другого ребенка' });
    fake.db.player_guardians = [kid('p1', 'Алексей Петров', 'U10-A')]; // доступ появился, пока родитель в поиске
    fireEvent.click(open);
    expect(await screen.findByRole('heading', { name: 'Мой ребенок' })).toBeInTheDocument();
    await screen.findByRole('region', { name: 'Ближайшие события' });
    expect(screen.queryByLabelText('Фамилия или имя ребенка')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Назад' })).toBeNull();
  });

  it('одобрение пришло, пока открыт поиск: после «Назад» главная обновляется и показывает ребенка (#732)', async () => {
    fake.db.link_requests = [{ id: 'r1', user_id: 'u', status: 'pending', players: { full_name: 'Алексей Петров' } }];
    render(<Home />);
    fireEvent.click(await screen.findByRole('button', { name: 'Добавить другого ребенка' }));
    expect(await screen.findByLabelText('Фамилия или имя ребенка')).toBeInTheDocument();
    // администратор одобряет уже после открытия поиска
    fake.db.link_requests = [{ id: 'r1', user_id: 'u', status: 'approved', players: { full_name: 'Алексей Петров' } }];
    fake.db.player_guardians = [kid('p1', 'Алексей Петров', 'U10-A')];
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    expect(await screen.findByText('Алексей Петров', { selector: '.ks-kid *' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Мой ребенок' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Фамилия или имя ребенка')).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Запрос отправлен' })).toBeNull();
  });

  it('первый ребенок появился при открытой политике поверх поиска: закрывается вся запись поиска, а не только политика (#732)', async () => {
    let store!: ReturnType<typeof useNavStore>;
    const Probe = () => {
      store = useNavStore();
      return null;
    };
    fake.db.link_requests = [{ id: 'r1', user_id: 'u', status: 'pending', players: { full_name: 'Алексей Петров' } }];
    render(<><Probe /><Home /></>);
    await screen.findByRole('heading', { name: 'Запрос отправлен' });
    act(() => {
      store.push('detached', { screen: 'hm.link' });
      store.push('detached', { screen: 'policy' });
      store.push('detached', { screen: 'hm.status' });
    });
    expect(store.entries('detached').map(e => e.screen)).toEqual(['detached', 'hm.link', 'policy', 'hm.status']);
    fake.db.player_guardians = [kid('p1', 'Алексей Петров', 'U10-A')];
    act(() => void store.back('detached')); // закрыли статусы: главная перезагружается и видит ребенка
    expect(await screen.findByRole('heading', { name: 'Мой ребенок' })).toBeInTheDocument();
    await waitFor(() => expect(store.entries('detached')).toHaveLength(1)); // сняты и политика, и поиск
  });

  it('нет детей, запрос ждет подтверждения: поясняет и ведет к статусу', async () => {
    fake.db.link_requests = [{ id: 'r1', user_id: 'u', status: 'pending', players: { full_name: 'Алексей Петров' } }];
    render(<Home />);
    expect(await screen.findByText(/Запрос отправлен/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: /Статус запросов/ }));
    expect(await screen.findByText('Статус привязки')).toBeInTheDocument();
  });

  it('нет детей и запросов: шаги и «Найти ребенка», затем форма поиска', async () => {
    render(<Home />);
    expect(await screen.findByRole('heading', { name: 'Подключите профиль ребенка' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Найти ребенка' }));
    expect(await screen.findByText('Добавить ребенка')).toBeInTheDocument();
  });

  it('ошибка загрузки: «Повторить»', async () => {
    fake.rpc.my_children = () => ({ error: { message: 'TypeError: Failed to fetch' } });
    render(<Home />);
    expect(await screen.findByText(/Нет связи/)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('Failed to fetch');
    delete fake.rpc.my_children;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Найти ребенка' })).toBeInTheDocument());
  });
});

describe('главная родителя: вход в профиль игрока (#266, П1.1, П1.3)', () => {
  it('у каждого ребенка своя кнопка; профиль открывается для выбранного, «Назад» возвращает к детям', async () => {
    fake.db.player_guardians = [kid('p1', 'Алексей Петров', 'U10-A'), kid('p2', 'Мария Петрова', 'U8')];
    fake.db.players = [{ id: 'p1', full_name: 'Алексей Петров', birth_date: null, groups: { name: 'U10-A' } }, { id: 'p2', full_name: 'Мария Петрова', birth_date: '2018-01-01', groups: { name: 'U8' } }];
    fake.rpc.player_training_history = () => [];
    render(<Home />);
    fireEvent.click(await screen.findByRole('button', { name: 'Профиль игрока: Мария Петрова' }));
    expect(await screen.findByRole('heading', { name: 'Мария Петрова' })).toBeInTheDocument();
    expect(screen.getByText('Дата рождения: 01.01.2018')).toBeInTheDocument();
    expect(screen.queryByText('Алексей Петров')).toBeNull();
    expect(fake.rpcCalls('player_training_history')[0].p).toBe('p2');
    fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
    expect(await screen.findByRole('heading', { name: 'Мои дети' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Профиль игрока: Алексей Петров' })).toBeInTheDocument();
  });
});

// Условия приемки: docs/acceptance/link-sync-761-2026-11-28.md
describe('главная родителя: синхронизация привязки (#761)', () => {
  const approved = () => [{ id: 'r1', user_id: 'u', status: 'approved', player_id: 'p1', players: { full_name: 'Алексей Петров' } }];

  it('условие 1: заполненный старый consent_revoked_at не скрывает ребенка, которого отдает сервер', async () => {
    fake.db.player_guardians = [{ ...kid('p1', 'Алексей Петров', 'U10-A'), consent_revoked_at: '2026-10-01T00:00:00Z' }];
    render(<Home />);
    expect(await screen.findByText('Алексей Петров', { selector: '.ks-kid *' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Подключите профиль ребенка' })).toBeNull();
  });

  it('условие 2: ребенок, которого сервер не отдает, не показывается, даже если старое поле пустое', async () => {
    fake.db.player_guardians = [kid('p1', 'Алексей Петров', 'U10-A')];
    fake.rpc.my_children = () => [];
    render(<Home />);
    expect(await screen.findByRole('heading', { name: 'Подключите профиль ребенка' })).toBeInTheDocument();
    expect(screen.queryByText('Алексей Петров')).toBeNull();
  });

  it('условие 3: сбой запросов при загруженных детях: дети на месте, предупреждение и «Повторить загрузку»', async () => {
    fake.db.player_guardians = [kid('p1', 'Алексей Петров', 'U10-A')];
    fake.db.link_requests = [{ id: 'r1', user_id: 'u', status: 'pending', players: { full_name: 'Мария Иванова' } }];
    fake.errors.link_requests = 'boom';
    render(<Home />);
    expect(await screen.findByText('Алексей Петров', { selector: '.ks-kid *' })).toBeInTheDocument();
    const warn = await screen.findByRole('alert');
    expect(warn).toHaveTextContent('Не удалось загрузить запросы на привязку');
    expect(document.body.textContent).not.toMatch(/boom/);
    expect(screen.queryByRole('button', { name: /Запросы на привязку/ })).toBeNull();
    expect(screen.queryByText('Не удалось загрузить данные')).toBeNull();
    // условие 5: повтор после успеха снимает предупреждение и показывает запросы
    delete fake.errors.link_requests;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить загрузку' }));
    expect(await screen.findByText(/Запросы на привязку/)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(await screen.findByText('Алексей Петров', { selector: '.ks-kid *' })).toBeInTheDocument();
  });

  it('условие 3: отклоненный запрос (сеть) при детях ведет себя так же', async () => {
    fake.db.player_guardians = [kid('p1', 'Алексей Петров', 'U10-A')];
    fake.rejects.link_requests = 'Failed to fetch';
    render(<Home />);
    expect(await screen.findByText('Алексей Петров', { selector: '.ks-kid *' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Повторить загрузку' })).toBeInTheDocument();
  });

  it('условие 4: сбой запросов без детей: ошибка с повтором, не онбординг', async () => {
    fake.errors.link_requests = 'boom';
    render(<Home />);
    expect(await screen.findByText('Не удалось загрузить данные')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Подключите профиль ребенка' })).toBeNull();
    delete fake.errors.link_requests;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByRole('heading', { name: 'Подключите профиль ребенка' })).toBeInTheDocument();
  });

  it('условие 9: гонка (связи прочитаны до одобрения, запросы после): один повтор чтения связей, ребенок появляется сам', async () => {
    fake.db.link_requests = approved();
    let calls = 0;
    fake.rpc.my_children = () => (++calls === 1 ? [] : [{ player_id: 'p1', full_name: 'Алексей Петров', group_id: null, group_name: 'U10-A' }]);
    render(<Home />);
    expect(await screen.findByRole('heading', { name: 'Мой ребенок' })).toBeInTheDocument();
    expect(await screen.findByText('Алексей Петров', { selector: '.ks-kid *' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Ребенок пока не отображается' })).toBeNull();
    expect(calls).toBe(2);
  });

  it('условие 9: запросы читаются раньше связей', async () => {
    fake.db.link_requests = approved();
    fake.db.player_guardians = [kid('p1', 'Алексей Петров', 'U10-A')];
    render(<Home />);
    await screen.findByText('Алексей Петров', { selector: '.ks-kid *' });
    const order = fake.calls.filter(c => c.kind === 'rpc' && (c.name === 'my_link_requests' || c.name === 'my_children')).map(c => c.name);
    expect(order[0]).toBe('my_link_requests');
    expect(order).not.toContain('auth.signOut');
    expect(order.filter(n => n === 'my_children')).toHaveLength(1); // ребенок найден с первого раза: повтор не нужен
  });

  it('условие 10 и 11: ребенка все еще нет: «Проверить снова», затем ребенок появляется без перезапуска', async () => {
    fake.db.link_requests = approved();
    let visible = false;
    fake.rpc.my_children = () => (visible ? [{ player_id: 'p1', full_name: 'Алексей Петров', group_id: null, group_name: null }] : []);
    render(<Home />);
    expect(await screen.findByRole('heading', { name: 'Ребенок пока не отображается' })).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Закройте приложение/);
    fireEvent.click(screen.getByRole('button', { name: 'Проверить снова' }));
    expect(await screen.findByText('Проверили: ребенок пока не отображается.')).toBeInTheDocument();
    visible = true;
    fireEvent.click(screen.getByRole('button', { name: 'Проверить снова' }));
    expect(await screen.findByRole('heading', { name: 'Мой ребенок' })).toBeInTheDocument();
    expect(await screen.findByText('Алексей Петров', { selector: '.ks-kid *' })).toBeInTheDocument();
  });
});

// docs/SESSION_RELOGIN_ACCEPTANCE.md, условия 6 и 7
describe('главная родителя: сессия пропала', () => {
  const tg = () => { (window as unknown as { Telegram?: unknown }).Telegram = { WebApp: { initData: 'q=1&hash=x' } }; };
  afterEach(() => { delete (window as unknown as { Telegram?: unknown }).Telegram; });
  const tgAuth = (status: number) => vi.fn(async () => ({ ok: status < 300, status, json: async () => (status < 300 ? { token_hash: 'th' } : { error: 'unauthorized' }) }) as Response);

  it('условие 7: сессии нет, initData есть — тихий вход, ребенок виден, «Нет сессии» не показывается', async () => {
    fake.db.player_guardians = [kid('p1', 'Алексей Петров', 'U10-A')];
    fake.user = null;
    vi.stubGlobal('fetch', tgAuth(200));
    vi.spyOn(supabase.auth, 'verifyOtp').mockImplementation(async () => { fake.user = { id: 'u' }; return { data: {}, error: null } as never; });
    tg();
    render(<Home />);
    expect(await screen.findByText('Алексей Петров', { selector: '.ks-kid *' })).toBeInTheDocument();
    expect(screen.queryByText('Нет сессии')).toBeNull();
  });

  it('условие 7: вход не удался — понятный текст; «Повторить» входит еще раз и загружает экран', async () => {
    fake.db.player_guardians = [kid('p1', 'Алексей Петров', 'U10-A')];
    fake.user = null;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const f = tgAuth(401);
    vi.stubGlobal('fetch', f);
    tg();
    render(<Home />);
    expect(await screen.findByText('Сессия закончилась. Закройте приложение и откройте снова.')).toBeInTheDocument();
    vi.stubGlobal('fetch', tgAuth(200));
    vi.spyOn(supabase.auth, 'verifyOtp').mockImplementation(async () => { fake.user = { id: 'u' }; return { data: {}, error: null } as never; });
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Алексей Петров', { selector: '.ks-kid *' })).toBeInTheDocument();
  });
});

it('события загружаются только для детей из my_children, не из чужих строк связей (#1262)', async () => {
  fake.db.player_guardians = [kid('foreign', 'Другой ребенок', 'U11')];
  fake.rpc.my_children = () => [{ player_id: 'p1', full_name: 'Мой ребенок', group_id: 'g1', group_name: 'U10-A' }];
  fake.rpc.parent_calendar = ({ p_player, p_from }) => [{ event_id: 'schedule:' + p_player, event_type: 'training', event_date: p_from, event_time: '23:59:59', event_status: 'upcoming', title: 'Личное событие', location: null }];
  render(<Home />);
  expect(await screen.findByText('Личное событие')).toBeVisible();
  expect(screen.queryByText('Другой ребенок')).toBeNull();
  expect(fake.rpcCalls('parent_calendar')).toEqual([expect.objectContaining({ p_player: 'p1' })]);
  expect(fake.rpcCalls('parent_calendar_additions')).toEqual([expect.objectContaining({ p_player: 'p1' })]);
});

it('администратор на домашнем экране не открывает родительский блок событий (#1262)', async () => {
  fake.rpc.my_children = () => [{ player_id: 'p1', full_name: 'Демо ребенок', group_id: 'g1', group_name: 'U10-A' }];
  render(<Home isAdmin />);
  await screen.findByRole('region', { name: 'Демо ребенок' });
  expect(screen.queryByRole('region', { name: 'Ближайшие события' })).toBeNull();
  expect(fake.rpcCalls('parent_calendar')).toEqual([]);
});
