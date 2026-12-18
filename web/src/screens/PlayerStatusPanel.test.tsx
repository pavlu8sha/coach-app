import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import PlayerStatusPanel from './PlayerStatusPanel';

describe('статус игрока в карточке', () => {
  it('пауза с датой возвращения уходит в базу, статус обновляется', async () => {
    fake.db.player_status_log = [];
    fake.rpc.player_set_status = () => null;
    const onChanged = vi.fn();
    render(<PlayerStatusPanel playerId="p1" status="active" externalId="KS-001" onChanged={onChanged} />);
    expect(screen.getByText('Активный')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Поставить на паузу' }));
    fireEvent.change(screen.getByLabelText('Пауза с'), { target: { value: '2026-11-02' } });
    fireEvent.change(screen.getByLabelText('Вернется (необязательно)'), { target: { value: '2026-12-01' } });
    fireEvent.change(screen.getByLabelText('Комментарий (необязательно)'), { target: { value: 'болеет' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('player_set_status')).toEqual([{ p: 'p1', s: 'paused', d: '2026-11-02', until: '2026-12-01', note: 'болеет' }]));
    expect(onChanged).toHaveBeenCalledWith('paused');
  });

  it('дата возвращения раньше начала паузы отклоняется до обращения к базе', async () => {
    fake.db.player_status_log = [];
    fake.rpc.player_set_status = () => null;
    render(<PlayerStatusPanel playerId="p1" status="active" externalId="KS-001" onChanged={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Поставить на паузу' }));
    fireEvent.change(screen.getByLabelText('Пауза с'), { target: { value: '2026-11-10' } });
    fireEvent.change(screen.getByLabelText('Вернется (необязательно)'), { target: { value: '2026-11-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByText('Дата возвращения раньше даты начала паузы.')).toBeInTheDocument();
    expect(fake.rpcCalls('player_set_status')).toHaveLength(0);
  });

  it('игрок на паузе: срок из журнала, можно вернуть в группу или отметить уход', async () => {
    fake.db.player_status_log = [{ player_id: 'p1', status: 'paused', on_date: '2026-11-02', until_on: '2026-12-01', comment: 'болеет', created_at: '2026-11-02T10:00:00Z' }];
    fake.rpc.player_set_status = () => null;
    render(<PlayerStatusPanel playerId="p1" status="paused" externalId="KS-001" onChanged={() => {}} />);
    expect(screen.getByText('Пауза')).toBeInTheDocument();
    expect(await screen.findByText('с 02.11.2026, вернется 01.12.2026')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Перевести в бывшие' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Поставить на паузу' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Вернуть в клуб' }));
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('player_set_status')).toHaveLength(1));
    expect(fake.rpcCalls('player_set_status')[0]).toMatchObject({ p: 'p1', s: 'active', until: null, note: null });
  });

  it('С1/С3: бывшему доступно только возвращение, в том числе импортному GUEST-; слова «Гость» и «Ушел» не используются', () => {
    fake.db.player_status_log = [];
    const { unmount } = render(<PlayerStatusPanel playerId="p1" status="inactive" externalId="KS-001" onChanged={() => {}} />);
    expect(screen.getByText('Бывший')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Вернуть в клуб' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Перевести в бывшие' })).not.toBeInTheDocument();
    unmount();
    render(<PlayerStatusPanel playerId="p9" status="inactive" externalId="GUEST-12" onChanged={() => {}} />);
    expect(screen.getByText('Бывший')).toBeInTheDocument();
    expect(screen.queryByText('Гость')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Вернуть в клуб' })).toBeInTheDocument();
  });

  it('С2.2: без причины ухода форма не отправляется', async () => {
    fake.db.player_status_log = [];
    fake.rpc.player_set_status = () => null;
    fake.rpc.player_exit_preview = () => ({ individual: 0, extra: 0, waitlist: 0, regular_slots: 0, matches: 0, camps: 0, events: 0 });
    render(<PlayerStatusPanel playerId="p1" status="active" externalId={null} onChanged={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Перевести в бывшие' }));
    expect(screen.getByLabelText('Причина ухода')).toBeRequired();
    fireEvent.change(screen.getByLabelText('Причина ухода'), { target: { value: ' a ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByText('Укажите причину ухода: от 3 до 200 символов.')).toBeInTheDocument();
    expect(fake.rpcCalls('player_set_status')).toHaveLength(0);
    fireEvent.change(screen.getByLabelText('Причина ухода'), { target: { value: 'переехали' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('player_set_status')).toHaveLength(1));
    expect(fake.rpcCalls('player_set_status')[0]).toMatchObject({ p: 'p1', s: 'inactive', note: 'переехали' });
  });

  it('С5.5: форма ухода показывает, что осталось в будущем; переход ничего не отменяет сам', async () => {
    fake.db.player_status_log = [];
    fake.rpc.player_exit_preview = () => ({ individual: 2, extra: 0, waitlist: 0, regular_slots: 1, matches: 1, camps: 0, events: 0 });
    render(<PlayerStatusPanel playerId="p1" status="active" externalId={null} onChanged={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Перевести в бывшие' }));
    expect(await screen.findByText('Осталось в будущем: индивидуальные 2, регулярный слот 1, матчи 1. Перевод их не отменяет: снимите вручную, если нужно.')).toBeInTheDocument();
    expect(fake.rpcCalls('player_exit_preview')).toEqual([{ p: 'p1' }]);
  });

  it('С5.5: ошибка предпросмотра не выдается за «ничего не осталось»', async () => {
    fake.db.player_status_log = [];
    fake.rpc.player_exit_preview = () => ({ error: { message: 'boom' } });
    render(<PlayerStatusPanel playerId="p1" status="active" externalId={null} onChanged={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Перевести в бывшие' }));
    expect(await screen.findByText('Не удалось проверить будущие записи игрока.')).toBeInTheDocument();
    expect(screen.queryByText(/Будущих записей нет/)).not.toBeInTheDocument();
  });

  it('С5.5: если ничего не осталось, так и написано', async () => {
    fake.db.player_status_log = [];
    fake.rpc.player_exit_preview = () => ({ individual: 0, extra: 0, waitlist: 0, regular_slots: 0, matches: 0, camps: 0, events: 0 });
    render(<PlayerStatusPanel playerId="p1" status="active" externalId={null} onChanged={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Перевести в бывшие' }));
    expect(await screen.findByText('Будущих записей нет.')).toBeInTheDocument();
  });

  it('даты из старого приложения показываются, пока журнал пуст', async () => {
    fake.db.player_status_log = [];
    fake.db.players = [{ id: 'p1', starts_on: '2025-09-01', ends_on: '2026-05-20' }];
    render(<PlayerStatusPanel playerId="p1" status="inactive" externalId="KS-001" onChanged={() => {}} />);
    expect(await screen.findByText(/занимался с 01\.09\.2025, ушел 20\.05\.2026/)).toBeInTheDocument();
  });

  it('дата начала 01.09.2026 (по умолчанию в старой таблице) и начало позже ухода не показываются', async () => {
    fake.db.player_status_log = [];
    fake.db.players = [{ id: 'p1', starts_on: '2026-09-01', ends_on: '2026-07-31' }];
    render(<PlayerStatusPanel playerId="p1" status="inactive" externalId="KS-001" onChanged={() => {}} />);
    expect(await screen.findByText('ушел 31.07.2026')).toBeInTheDocument();
    expect(screen.queryByText(/занимался с/)).not.toBeInTheDocument();
  });

  it('ошибка базы показывается по-русски, форма остается открытой', async () => {
    fake.db.player_status_log = [];
    fake.rpc.player_set_status = () => ({ error: { message: 'reason required' } });
    fake.rpc.player_exit_preview = () => ({ individual: 0, extra: 0, waitlist: 0, regular_slots: 0, matches: 0, camps: 0, events: 0 });
    render(<PlayerStatusPanel playerId="p1" status="active" externalId="KS-001" onChanged={() => {}} />);
    fireEvent.click(screen.getByRole('button', { name: 'Перевести в бывшие' }));
    fireEvent.change(screen.getByLabelText('Причина ухода'), { target: { value: 'переехали' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByText('Укажите причину ухода: от 3 до 200 символов.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Сохранить' })).toBeInTheDocument();
  });
});
