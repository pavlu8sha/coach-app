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
  it('главная ребенка без баллов и истории; журнал не читается', async () => {
    const row = (id: string, player_id: string, points: number) => ({ id, player_id, points, event_date: '2026-11-03', source_type: 'group_session', reason_code: 'attended', components: { class: 'regular', base: points }, status: 'active' });
    fake.db.points_ledger = [row('l1', 'p1', 3)];
    fake.errors.points_ledger = 'журнал не должен читаться';
    fake.db.match_players = [{ player_id: 'p1', played: true, goals: 1 }];
    render(<ChildHome player={{ id: 'p1', name: 'Иван', group: 'U9' }} />);
    expect(await screen.findByText('Иван')).toBeInTheDocument();
    expect(screen.getByText('Матчей сыграно: 1 · голов: 1')).toBeInTheDocument();
    expect(screen.queryByText(/Всего накоплено/)).toBeNull();
    expect(screen.queryByText(/балл/)).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Мои баллы' })).toBeNull();
  });
});
