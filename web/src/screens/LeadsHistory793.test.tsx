import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import Leads from './Leads';

// Условия: docs/acceptance/leads-793.md
const lead = (id: string, name: string, status: string, extra = {}) => ({
  id, stage: 'initial', revision: 3, full_name: name, phone: '+995 555 12 34 56', parent_name: 'Анна', username: 'anna', birth_year: 2017, status,
  note: null, created_at: '2026-10-20T10:00:00Z', source: 'bot', telegram_id: 99102, consent_at: '2026-10-20', club_id: 'c', ...extra,
});
const verifiedScope = () => ({ uid: 'u', clubId: 'c', current: () => true, signal: new AbortController().signal });
const click = (name: string) => fireEvent.click(screen.getByRole('button', { name }));
const openHistory = () => {
  const d = screen.getByText('История').closest('details')!;
  d.open = true;
  fireEvent(d, new Event('toggle'));
};

describe('«Заявки»: отказ, история, повторы (#793)', () => {
  beforeEach(() => { fake.db.groups = [{ id: 'g', name: 'U9', club_id: 'c' }]; fake.rpc.trial_move = () => null; });

  it('З1: без причины отказ не отправляется, с причиной уходит она сама', async () => {
    fake.db.trials = [lead('a', 'Лео', 'contacted')];
    render(<Leads />);
    await screen.findByText('Лео, 2017 г.р.');
    fireEvent.click(screen.getByText('Другие действия'));
    click('Отклонить заявку');
    expect(screen.getByRole('button', { name: 'Подтвердить закрытие заявки' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Причина отказа'), { target: { value: '   ' } });
    expect(screen.getByRole('button', { name: 'Подтвердить закрытие заявки' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Причина отказа'), { target: { value: ' Далеко ' } });
    click('Подтвердить закрытие заявки');
    await waitFor(() => expect(fake.rpcCalls('trial_move')).toEqual([{ i: 'a', rev: 3, action: 'reject', details: { reason: 'Далеко' } }]));
  });

  it('З2: история загружается при раскрытии и показывает причину, время и автора', async () => {
    fake.db.trials = [lead('a', 'Лео', 'contacted')];
    fake.rpc.trial_history = () => [
      { at: '2026-12-02T10:00:00Z', action: 'reject', by_family: false, actor_name: 'Павел', starts_at: null, group_name: null, reason: 'Далеко' },
      { at: '2026-12-01T10:00:00Z', action: 'reschedule', by_family: true, actor_name: 'Анна', starts_at: '2026-12-05T10:00:00Z', group_name: null, reason: null },
    ];
    render(<Leads historyScope={verifiedScope()} />);
    await screen.findByText('Лео, 2017 г.р.');
    expect(fake.rpcCalls('trial_history')).toEqual([]);
    openHistory();
    const first = (await screen.findByText('Отказ клуба')).closest('li')!;
    expect(first).toHaveTextContent('Причина: Далеко');
    expect(first).toHaveTextContent('Павел');
    expect(screen.getByText('Семья попросила другое время').closest('li')).toHaveTextContent('05.12.2026');
    expect(screen.getByText('Семья попросила другое время').closest('li')).toHaveTextContent('семья');
  });

  it('З2: до миграции история объясняет причину, сбой не выглядит пустой историей', async () => {
    fake.db.trials = [lead('a', 'Лео', 'contacted')];
    fake.rpc.trial_history = () => ({ error: { code: 'PGRST202', message: 'Could not find the function public.trial_history(p_trial) in the schema cache' } });
    render(<Leads historyScope={verifiedScope()} />);
    await screen.findByText('Лео, 2017 г.р.');
    openHistory();
    expect(await screen.findByText(/миграция 0481/)).toBeInTheDocument();
    expect(screen.queryByText(/Записей пока нет/)).toBeNull();
    fake.rpc.trial_history = () => [];
    click('Повторить');
    expect(await screen.findByText(/Записей пока нет/)).toBeInTheDocument();
  });

  it('З3: отказ можно открыть снова, запрет сервера виден на той же карточке', async () => {
    fake.db.trials = [lead('a', 'Лео', 'declined', { stage: 'closed' })];
    fake.rpc.trial_move = () => ({ error: { message: 'closed by family' } });
    render(<Leads />);
    fireEvent.click(await screen.findByRole('button', { name: 'Все' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Открыть заявку снова' }));
    const card = screen.getByText('Лео, 2017 г.р.').closest('article')!;
    expect(await within(card).findByRole('alert')).toHaveTextContent('Попросите семью отправить новую');
    expect(fake.rpcCalls('trial_move')).toEqual([{ i: 'a', rev: 3, action: 'reopen', details: {} }]);
  });

  it('З4: после состоявшейся пробной можно позвать еще раз, главный шаг прежний', async () => {
    fake.db.trials = [lead('a', 'Лео', 'trial', { stage: 'present', starts_at: '2026-12-01T10:00:00Z' })];
    render(<Leads />);
    await screen.findByText('Лео, 2017 г.р.');
    expect(screen.getByRole('button', { name: 'Берем!' }).closest('details')).toBeNull();
    expect(screen.getByText('Пригласить еще на одну пробную').closest('details')).not.toBeNull();
  });

  it('З5: прием без пробной требует группу и доступен только после контакта', async () => {
    fake.db.trials = [lead('a', 'Лео', 'contacted'), lead('b', 'Ника', 'new')];
    render(<Leads />);
    const card = within((await screen.findByText('Лео, 2017 г.р.')).closest('article')!);
    expect(within(screen.getByText('Ника, 2017 г.р.').closest('article')!).queryByText('Принять без пробной')).toBeNull();
    fireEvent.click(card.getByText('Другие действия'));
    fireEvent.click(card.getByRole('button', { name: 'Принять без пробной' }));
    expect(card.getByRole('button', { name: 'Открыть анкету семье' })).toBeDisabled();
    await card.findByRole('option', { name: 'U9' });
    fireEvent.change(card.getByLabelText('Группа для зачисления'), { target: { value: 'g' } });
    fireEvent.click(card.getByRole('button', { name: 'Открыть анкету семье' }));
    await waitFor(() => expect(fake.rpcCalls('trial_move')).toEqual([{ i: 'a', rev: 3, action: 'accept', details: { group: 'g' } }]));
  });

  it('З5: игрок другой группы виден с группой, экран предупреждает, что она не изменится', async () => {
    fake.db.trials = [lead('a', 'Лео', 'contacted', { stage: 'ready', trial_group: 'g', applicant_name: 'Leo Test', applicant_birth: '2017-01-01' })];
    fake.db.players = [{ id: 'p', full_name: 'Leo Test', club_id: 'c', group_id: 'g2', groups: { name: 'U10' }, status: 'active', birth_date: '2017-01-01' }];
    render(<Leads />);
    await screen.findByRole('option', { name: 'Leo Test · U10' });
    fireEvent.change(screen.getByLabelText('Сверьте игрока по имени и дате рождения'), { target: { value: 'p' } });
    expect(screen.getByText('Ребенок уже занимается: U10. Заявка не изменит его группу.')).toBeInTheDocument();
  });

  it('З6: поиск по имени, нику и телефону, фильтр по статусу и разные пустые экраны', async () => {
    fake.db.trials = [lead('a', 'Лео', 'new'), lead('b', 'Ника', 'contacted', { username: 'olga', parent_name: 'Ольга', phone: '+995 599 00 11 22' }), lead('d', 'Отказ', 'declined')];
    render(<Leads />);
    await screen.findByText('Лео, 2017 г.р.');
    const find = (v: string) => fireEvent.change(screen.getByLabelText('Найти заявку'), { target: { value: v } });
    for (const v of ['ника', 'Ольга', '@olga', '599 00-11']) {
      find(v);
      expect(screen.getByText('Ника, 2017 г.р.')).toBeInTheDocument();
      expect(screen.queryByText('Лео, 2017 г.р.')).toBeNull();
    }
    find('нет такого');
    expect(screen.getByText('Ничего не найдено')).toBeInTheDocument();
    expect(screen.queryByText('Заявок нет')).toBeNull();
    find('');
    click('Все');
    fireEvent.change(screen.getByLabelText('Статус'), { target: { value: 'declined' } });
    expect(screen.getByText('Отказ, 2017 г.р.')).toBeInTheDocument();
    expect(screen.queryByText('Лео, 2017 г.р.')).toBeNull();
  });
});
