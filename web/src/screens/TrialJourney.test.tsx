import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { TrialInbox, TrialJourney, type Trial } from './TrialJourney';

const row: Trial = {
  id: 'lead', stage: 'offered', revision: 2, full_name: 'Test Player', birth_year: 2017,
  group_name: 'U10', starts_at: '2099-01-02T06:00:00Z', instructions: 'Stadium', club_id: 'club', telegram_id: 99102, consent_at: '2026-01-01',
};
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));

describe('Пробная тренировка', () => {
  it('семья подтверждает конкретную версию приглашения и видит новое состояние', async () => {
    fake.rpc.my_trials = () => [row];
    fake.rpc.trial_move = () => {
      fake.rpc.my_trials = () => [{ ...row, stage: 'confirmed', revision: 3 }];
      return null;
    };
    render(<TrialInbox />);
    await screen.findByText('Stadium');
    expect(screen.getByText(/U10/)).toHaveTextContent('10:00');
    click('Подтвердить время');
    await screen.findByText('Время подтверждено');
    expect(fake.rpcCalls('trial_move')).toEqual([{ i: 'lead', rev: 2, action: 'confirm', details: {} }]);
    expect(screen.queryByText('Берем!')).toBeNull();
  });

  it('устаревшее приглашение можно обновить, подтверждение не имитируется', async () => {
    fake.rpc.trial_move = () => ({ error: { message: 'refresh trial' } });
    const reload = vi.fn();
    render(<TrialJourney row={row} reload={reload} />);
    click('Подтвердить время');
    await screen.findByRole('alert');
    expect(reload).not.toHaveBeenCalled();
    click('Обновить');
    expect(reload).toHaveBeenCalledOnce();
  });

  it('для доступа к профилю нужно отдельное согласие', async () => {
    fake.rpc.trial_move = () => null;
    render(<TrialJourney row={{ ...row, stage: 'enrolled' }} reload={() => undefined} />);
    expect(screen.getByText('Запросить доступ к профилю')).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox'));
    click('Запросить доступ к профилю');
    await waitFor(() => expect(fake.rpcCalls('trial_move')).toEqual([
      expect.objectContaining({ action: 'link', details: { consent: expect.any(String) } }),
    ]));
  });

  it('администратор приглашает в группу своего клуба', async () => {
    fake.db.groups = [{ id: 'g', name: 'Team', club_id: 'club' }];
    fake.rpc.trial_move = () => null;
    render(<TrialJourney admin row={{ ...row, stage: 'initial', starts_at: null, instructions: null }} reload={() => undefined} />);
    click('Пригласить на пробную');
    await screen.findByText('Team');
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'g' } });
    fireEvent.change(screen.getByLabelText('Дата и время в Тбилиси'), { target: { value: '2099-01-02T10:00' } });
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'Stadium' } });
    click('Отправить приглашение');
    await waitFor(() => expect(fake.rpcCalls('trial_move')).toEqual([
      { action: 'invite', i: 'lead', rev: 2, details: { group: 'g', time: '2099-01-02T10:00', instructions: 'Stadium' } },
    ]));
  });

  it('действующая карточка выбирается явно, без создания игрока в браузере', async () => {
    fake.db.groups = [];
    fake.db.players = [
      { id: 'p', full_name: 'Test Player', club_id: 'club', group_id: 'g', status: 'active', birth_date: '2017-01-01' },
      { id: 'other', full_name: 'Same Birthday', club_id: 'club', group_id: 'g', status: 'active', birth_date: '2017-01-01' },
    ];
    fake.rpc.trial_move = () => null;
    render(<TrialJourney admin row={{ ...row, stage: 'ready', trial_group: 'g', applicant_name: 'Test Player', applicant_birth: '2017-01-01' }} reload={() => undefined} />);
    expect(screen.getByText('Оформить в группу')).toBeDisabled();
    await screen.findByRole('option', { name: 'Test Player' });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'p' } });
    expect(screen.getByRole('option', { name: 'Same Birthday' })).toBeDisabled();
    expect(screen.getByText('Оформить в группу')).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox'));
    click('Оформить в группу');
    await waitFor(() => expect(fake.rpcCalls('trial_move')).toEqual([
      expect.objectContaining({ action: 'enroll', details: expect.objectContaining({ player: 'p' }) }),
    ]));
    expect(fake.rpcCalls('player_save')).toHaveLength(0);
  });

  it('старая заявка без согласия не предлагает отправку приглашения', () => {
    render(<TrialJourney admin row={{ ...row, stage: 'initial', telegram_id: null, consent_at: null }} reload={() => undefined} />);
    expect(screen.queryByRole('button', { name: 'Пригласить на пробную' })).toBeNull();
    expect(screen.getByText(/Попросите взрослого войти в KicksApp/)).toBeInTheDocument();
    expect(fake.rpcCalls('trial_move')).toEqual([]);
  });
});

describe('#1220 список своих заявок', () => {
  it('пустой список предлагает основную запись, непустой — одну вторичную', async () => {
    fake.rpc.my_trials = () => [];
    const { unmount } = render(<TrialInbox />);
    expect(await screen.findByText('Заявок нет')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Мои заявки' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Записаться на пробную' })).toHaveClass('ks-btn');
    expect(screen.getByRole('button', { name: 'Записаться на пробную' })).not.toHaveClass('secondary');
    unmount();
    fake.rpc.my_trials = () => [row];
    render(<TrialInbox />);
    await screen.findByText('Stadium');
    expect(screen.queryByRole('button', { name: 'Записаться на пробную' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Записать еще одного ребенка' })).toHaveClass('secondary');
  });
});
