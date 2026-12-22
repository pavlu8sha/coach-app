// #864: пол игрока и подписи «Играла / Не играла» у девочек. Условия П1-П8 в docs/PARENT_MATCHES_VISUAL_ACCEPTANCE.md.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { dirtyGuard } from '../nav';
import MatchResultRow from '../ui/MatchResultRow';
import ChildMatches from '../screens/ChildMatches';
import Matches from '../screens/Matches';
import PlayerProfile from '../screens/PlayerProfile';
import PlayerEdit, { type PlayerForm } from '../screens/PlayerEdit';
import { loadPlayerSex } from './playerSex';

const row = (kids: Parameters<typeof MatchResultRow>[0]['kids']) =>
  render(<MatchResultRow title="Соперник" meta="01.12.2026" gf={2} ga={1} kids={kids} />).container.firstElementChild as HTMLElement;

describe('П3, П4: строка матча по полу', () => {
  it('девочка: «Играла», «Не играла», «★ Лучшая»', () => {
    expect(row([{ status: 'played', goals: 1, best: true, sex: 'f' }])).toHaveTextContent('Играла · голы: 1');
    expect(row([{ status: 'played', best: true, sex: 'f' }])).toHaveTextContent('★ Лучшая');
    expect(row([{ status: 'not', sex: 'f' }])).toHaveTextContent('Не играла');
  });
  it('мальчик и пол не указан: как было', () => {
    for (const sex of ['m', null, undefined] as const) {
      const el = row([{ status: 'played', best: true, sex }]);
      expect(el).toHaveTextContent('Играл');
      expect(el).not.toHaveTextContent('Играла');
      expect(el).toHaveTextContent('★ Лучший');
      expect(row([{ status: 'not', sex }])).toHaveTextContent('Не играл');
    }
  });
  it('у двух детей подписи у каждого свои', () => {
    const el = row([{ name: 'Аня', status: 'played', sex: 'f' }, { name: 'Петя', status: 'not', sex: 'm' }]);
    expect(el).toHaveTextContent('Аня: Играла');
    expect(el).toHaveTextContent('Петя: Не играл');
  });
});

describe('П7: пол не загрузился', () => {
  it('ошибка запроса: пустая карта, подписи как раньше', async () => {
    fake.errors.players = 'column players.sex does not exist';
    expect((await loadPlayerSex(['p1'])).size).toBe(0);
  });
  it('экран ребенка при ошибке пола работает с прежними подписями', async () => {
    fake.errors.players = 'column players.sex does not exist';
    fake.db.matches = [{ id: 'm1', team: 'U10', played_on: '2026-10-01', opponent: 'Олимп', goals_for: 3, goals_against: 1 }];
    fake.db.match_players = [{ match_id: 'm1', player_id: 'p1', played: true, goals: 0, best: false, performance_rating: null }];
    render(<ChildMatches player={{ id: 'p1', group: 'U10' } as any} />);
    fireEvent.click(await screen.findByText('Результаты'));
    const o = (await screen.findByText('Олимп', { selector: '.ks-row-title' })).closest('.ks-mres') as HTMLElement;
    expect(o).toHaveTextContent('Играл');
  });
});

describe('П3: экраны родителя у девочки', () => {
  it('экран ребенка «Матчи»: «Играла» и «Не играла»', async () => {
    fake.db.players = [{ id: 'p1', sex: 'f' }];
    fake.db.matches = [
      { id: 'm1', team: 'U10', played_on: '2026-10-01', opponent: 'Олимп', goals_for: 3, goals_against: 1 },
      { id: 'm2', team: 'U10', played_on: '2026-10-05', opponent: 'Динамо', goals_for: 0, goals_against: 2 },
    ];
    fake.db.match_players = [
      { match_id: 'm1', player_id: 'p1', played: true, goals: 1, best: true, performance_rating: null },
      { match_id: 'm2', player_id: 'p1', played: false, goals: 0, best: false, performance_rating: null },
    ];
    render(<ChildMatches player={{ id: 'p1', group: 'U10' } as any} />);
    fireEvent.click(await screen.findByText('Результаты'));
    const r = async (t: string) => (await screen.findByText(t, { selector: '.ks-row-title' })).closest('.ks-mres') as HTMLElement;
    await waitFor(async () => expect(await r('Олимп')).toHaveTextContent('Играла · голы: 1'));
    expect(await r('Олимп')).toHaveTextContent('★ Лучшая');
    expect(await r('Динамо')).toHaveTextContent('Не играла');
  });

  it('П6: «Матчи» родителя: строки результата и «играла» в строке участия', async () => {
    fake.user = { id: 'u1' } as any;
    fake.db.player_guardians = [{ user_id: 'u1', consent_revoked_at: null, players: { id: 'p1', full_name: 'Петрова Аня', groups: { name: 'U9' } } }];
    fake.db.players = [{ id: 'p1', sex: 'f' }];
    fake.db.matches = [
      { id: 'm1', team: 'U9', played_on: '2026-10-01', opponent: 'Олимп', goals_for: 3, goals_against: 1 },
      { id: 'm2', team: 'U9', played_on: '2026-10-05', opponent: 'Динамо', goals_for: 0, goals_against: 2 },
    ];
    fake.db.match_players = [
      { match_id: 'm1', player_id: 'p1', played: true, goals: 2, best: false, performance_rating: null },
      { match_id: 'm2', player_id: 'p1', played: false, goals: 0, best: false, performance_rating: null },
    ];
    fake.rpc.match_tournaments = () => [];
    fake.rpc.my_tournaments = () => [];
    render(<Matches />);
    await screen.findByLabelText('Итоги команды');
    fireEvent.click(screen.getByText('10.2026'));
    const rowOf = (t: string) => screen.getByText(t, { selector: '.ks-row-title' }).closest('.ks-mres') as HTMLElement;
    expect(rowOf('Олимп')).toHaveTextContent('Играла · голы: 2');
    expect(rowOf('Динамо')).toHaveTextContent('Не играла');
    expect(document.body.textContent).not.toMatch(/играл(?!а)/i);
  });

  it('П5: профиль игрока: фильтр «Играла / Не играла» и плитка «играла»', async () => {
    fake.db.players = [{ id: 'p1', full_name: 'Аня Петрова', birth_date: null, groups: { name: 'U10-A' }, sex: 'f' }];
    fake.db.match_players = [
      { match_id: 'm1', player_id: 'p1', played: true, goals: 2, matches: { team: 'U10', played_on: '2026-10-10', opponent: 'А', goals_for: 3, goals_against: 1 } },
    ];
    render(<PlayerProfile playerId="p1" onBack={() => {}} />);
    expect(await screen.findByRole('heading', { name: 'Аня Петрова' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Матчи' }));
    const list = screen.getByRole('region', { name: 'Матчи' });
    expect(await within(list).findByRole('button', { name: 'Играла' })).toBeInTheDocument();
    expect(within(list).getByRole('button', { name: 'Не играла' })).toBeInTheDocument();
    expect(within(within(list).getByLabelText('Итоги ребенка')).getByText('играла')).toBeInTheDocument();
  });
});

const groups = [{ id: 'g1', name: 'U13-C' }];
const initial: PlayerForm = {
  id: 'p1', full_name: 'Петрова Аня', first_name: null, last_name: null, primary_position: null,
  jersey_number: null, jersey_team: null, jersey_season_start: null, birth_date: null, group_id: 'g1', status: 'active',
};
const edit = (init: PlayerForm = initial) => {
  if (init.id) fake.rpc.player_save_group_checked = () => init.id;
  const onDone = vi.fn();
  render(<PlayerEdit initial={init} groups={groups} clubId="c1" onDone={onDone} onCancel={() => {}} />);
  return onDone;
};

describe('П2: поле «Пол» в форме ребенка', () => {
  it('выбор «Девочка» сохраняет пол', async () => {
    fake.db.players = [{ id: 'p1', sex: null }];
    const onDone = edit();
    fireEvent.change(await screen.findByLabelText('Пол'), { target: { value: 'f' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect((fake.db.players as any[]).find(p => p.id === 'p1').sex).toBe('f');
  });
  it('пол показан из базы; без изменения не пишется', async () => {
    fake.db.players = [{ id: 'p1', sex: 'f' }];
    const onDone = edit();
    await waitFor(() => expect(screen.getByLabelText('Пол')).toHaveValue('f'));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(fake.writes('players')).toEqual([]);
  });
  it('«Не указан» сбрасывает пол', async () => {
    fake.db.players = [{ id: 'p1', sex: 'f' }];
    const onDone = edit();
    await waitFor(() => expect(screen.getByLabelText('Пол')).toHaveValue('f'));
    fireEvent.change(screen.getByLabelText('Пол'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect((fake.db.players as any[]).find(p => p.id === 'p1').sex).toBeNull();
  });
  it('П7: колонки еще нет — поле скрыто, форма сохраняется', async () => {
    fake.errors.players = 'column players.sex does not exist';
    const onDone = edit();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(screen.queryByLabelText('Пол')).toBeNull();
  });
  it('ошибка записи пола у существующего игрока: сообщение, форма остается', async () => {
    fake.db.players = [{ id: 'p1', sex: null }];
    const onDone = edit();
    fireEvent.change(await screen.findByLabelText('Пол'), { target: { value: 'f' } });
    fake.errors.players = 'boom';
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByText('Данные сохранены, но пол не сохранился. Попробуйте еще раз.')).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
  });
  it.each(['error', 'throw', 'zero rows'])('после создания сбой записи пола (%s): повтор обновляет только нового игрока', async failure => {
    fake.db.players = [];
    const player = { id: 'new-player', sex: null };
    const other = { id: 'other-player', sex: null };
    const createPlayer = vi.fn(() => {
      fake.db.players = failure === 'zero rows' ? [other] : [player, other];
      if (failure === 'error') fake.errors.players = 'temporary failure';
      if (failure === 'throw') fake.rejects.players = 'network';
      return player.id;
    });
    fake.rpc.player_save = createPlayer;
    const onDone = edit({ ...initial, id: undefined, first_name: 'Анна', last_name: 'Пример' });
    fireEvent.change(await screen.findByLabelText('Пол'), { target: { value: 'f' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Данные сохранены, но пол не сохранился.');
    expect(screen.getByLabelText('Фамилия')).toBeDisabled();
    expect(screen.getByLabelText('Пол')).not.toBeDisabled();
    expect(dirtyGuard.isDirty()).toBe(true);
    expect(onDone).not.toHaveBeenCalled();
    expect(createPlayer).toHaveBeenCalledOnce();

    delete fake.errors.players;
    delete fake.rejects.players;
    fake.db.players = [player, other];
    fireEvent.click(screen.getByRole('button', { name: 'Повторить сохранение пола' }));

    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    expect(createPlayer).toHaveBeenCalledOnce();
    expect(fake.db.players).toEqual([{ id: player.id, sex: 'f' }, other]);
  });

  it('если создание подтверждено без ID, не предлагает повторить создание', async () => {
    fake.db.players = [];
    const createPlayer = vi.fn(() => null);
    fake.rpc.player_save = createPlayer;
    const onDone = edit({ ...initial, id: undefined, first_name: 'Анна', last_name: 'Пример' });
    fireEvent.change(await screen.findByLabelText('Пол'), { target: { value: 'f' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Игрок сохранен, но пол не сохранился.');
    expect(screen.queryByRole('button', { name: /Сохранить|Повторить сохранение/ })).not.toBeInTheDocument();
    expect(fake.writes('players')).toEqual([]);
    expect(createPlayer).toHaveBeenCalledOnce();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('сбой поля после изменения игрока: отказ от оставшейся правки запрашивает подтверждение', async () => {
    fake.db.players = [{ id: 'p1', sex: null }];
    const onDone = edit();
    fireEvent.change(await screen.findByLabelText('Пол'), { target: { value: 'f' } });
    fake.errors.players = 'temporary failure';
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    const close = await screen.findByRole('button', { name: 'Закрыть' });
    const ask = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    dirtyGuard.setAsker(ask);
    await act(async () => { fireEvent.click(close); });
    expect(ask).toHaveBeenCalledOnce();
    expect(onDone).not.toHaveBeenCalled();

    fireEvent.click(close);
    await waitFor(() => expect(onDone).toHaveBeenCalledOnce());
    dirtyGuard.setAsker(null);
  });

  it.each([false, true])('после ухода с формы завершение записи не меняет новый экран (повтор: %s)', async retry => {
    fake.db.players = [{ id: 'p1', sex: null }];
    const onDone = vi.fn();
    let finishSave!: (value: string) => void;
    fake.rpc.player_save_group_checked = () => retry ? 'p1' : new Promise<string>(resolve => { finishSave = resolve; });
    const view = render(<PlayerEdit initial={initial} groups={groups} clubId="c1" onDone={onDone} onCancel={() => {}} />);
    fireEvent.change(await screen.findByLabelText('Пол'), { target: { value: 'f' } });
    if (retry) fake.errors.players = 'temporary failure';
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));

    if (retry) {
      const retryButton = await screen.findByRole('button', { name: 'Повторить сохранение пола' });
      delete fake.errors.players;
      await act(async () => { fireEvent.click(retryButton); view.unmount(); });
    } else {
      await waitFor(() => expect(fake.rpcCalls('player_save_group_checked')).toHaveLength(1));
      view.unmount();
      await act(async () => { finishSave('p1'); });
    }
    expect(fake.db.players[0].sex).toBe(retry ? 'f' : null);
    expect(onDone).not.toHaveBeenCalled();
  });

});
