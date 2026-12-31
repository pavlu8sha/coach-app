import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import ChildHome, { ChildCode } from './ChildHome';

describe('ввод кода ребенком', () => {
  const type = (code: string) => {
    fireEvent.change(screen.getByLabelText('Код от родителя'), { target: { value: code } });
    fireEvent.click(screen.getByRole('button', { name: 'Привязать' }));
  };
  it('кнопка недоступна, пока введено меньше 8 символов', () => {
    render(<ChildCode onLinked={() => {}} />);
    fireEvent.change(screen.getByLabelText('Код от родителя'), { target: { value: 'abc12' } });
    expect(screen.getByRole('button', { name: 'Привязать' })).toBeDisabled();
  });
  it('верный код: переходит дальше, код уходит заглавными', async () => {
    fake.rpc.redeem_child_code = () => 'player-1';
    let linked = 0;
    render(<ChildCode onLinked={() => linked++} />);
    type('abcd2345');
    await waitFor(() => expect(linked).toBe(1));
    expect(fake.rpcCalls('redeem_child_code')).toEqual([{ c: 'ABCD2345' }]);
  });
  it('пустой ответ — «Код не подошел»; переход не происходит', async () => {
    fake.rpc.redeem_child_code = () => null;
    let linked = 0;
    render(<ChildCode onLinked={() => linked++} />);
    type('ABCD2345');
    expect(await screen.findByText(/Код не подошел или устарел/)).toBeInTheDocument();
    expect(linked).toBe(0);
  });
  it('лимит попыток и занятый игрок объясняются', async () => {
    fake.rpc.redeem_child_code = () => ({ error: { message: 'too many attempts' } });
    const { unmount } = render(<ChildCode onLinked={() => {}} />);
    type('ABCD2345');
    expect(await screen.findByText(/Подождите 10 минут/)).toBeInTheDocument();
    unmount();
    fake.rpc.redeem_child_code = () => ({ error: { message: 'already linked' } });
    render(<ChildCode onLinked={() => {}} />);
    type('ABCD2345');
    expect(await screen.findByText('К этому игроку уже привязан другой аккаунт.')).toBeInTheDocument();
  });
  it('#1111: ребенок видит серию своей карточки на главной', async () => {
    fake.db.match_players = [];
    fake.rpc.points_series_info = () => ({ current: 4, record: 8, next_threshold: '6', next_bonus: '1', remaining: 2 });
    render(<ChildHome player={{ id: 'p1', name: 'Иван', group: 'U9' }} />);
    expect(await screen.findByText('Еще 2 до бонуса')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Серия тренировок' })).toBeInTheDocument();
    expect(fake.rpcCalls('points_series_info')).toEqual([{ p: 'p1' }]);
  });
  it('#1111: ребенок видит подтвержденный бонус своей серии', async () => {
    fake.rpc.points_series_info = () => ({ current: 6, record: 7, current_from: '2026-12-01', next_threshold: '12', next_bonus: '2', remaining: 6 });
    fake.db.points_ledger = [
      { id: 'a', player_id: 'p1', status: 'active', event_date: '2026-12-08', source_type: 'series_bonus', points: 1, components: { threshold: 6 } },
      { id: 'b', player_id: 'p2', status: 'active', event_date: '2026-12-09', source_type: 'series_bonus', points: 5, components: { threshold: 6 } },
    ];
    render(<ChildHome player={{ id: 'p1', name: 'Иван', group: 'U9' }} />);
    expect(await screen.findByText('Поздравляем! Бонус +1')).toBeInTheDocument();
    expect(screen.queryByText('Поздравляем! Бонус +5')).toBeNull();
  });

  it('главная ребенка без общей суммы баллов и истории', async () => {
    const row = (id: string, player_id: string, points: number) => ({ id, player_id, points, event_date: '2026-11-03', source_type: 'group_session', reason_code: 'attended', components: { class: 'regular', base: points }, status: 'active' });
    fake.db.points_ledger = [row('l1', 'p1', 3)];
    fake.errors.points_ledger = 'журнал не должен читаться';
    fake.db.match_players = [{ player_id: 'p1', played: true, goals: 1 }];
    render(<ChildHome player={{ id: 'p1', name: 'Иван', group: 'U9' }} />);
    expect(await screen.findByText('Иван')).toBeInTheDocument();
    expect(screen.getByText('Сыгранные матчи').nextElementSibling).toHaveTextContent(/^1$/);
    expect(screen.getByText('Голы').nextElementSibling).toHaveTextContent(/^1$/);
    expect(screen.queryByText(/Всего накоплено/)).toBeNull();
    expect(screen.queryByText(/балл/)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Мои баллы' })).toBeNull();
  });
});
