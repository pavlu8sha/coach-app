import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { inviteDays } from '../lib/familyCompetition0478';
import ParentCalendar from './ParentCalendar';

// Приглашение на соревнование в календаре ребенка (#987)
const invite = (v: Record<string, unknown> = {}) => ({ competition_id: 'c1', player_id: 'p1', player_name: 'Аня', name: 'Кубок весны', state: 'open', starts_on: '2027-01-15', ends_on: '2027-01-16',
  starts_time: '10:00:00', place: 'Стадион Динамо', terms: null, fee: null, deadline: null, cancel_reason: null, terms_token: 't', rev: 1, answer_state: 'waiting', last_answer: null, answered_at: null,
  changed_fields: [], can_answer: true, ...v });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-15T08:00:00Z') });
  fake.reset();
  fake.db.player_guardians = [
    { user_id: 'u', player_id: 'p1', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня', groups: { name: 'U9' } } },
    { user_id: 'u', player_id: 'p2', consent_revoked_at: null, players: { id: 'p2', full_name: 'Боря', groups: { name: 'U9' } } },
  ];
  fake.rpc.parent_calendar = () => [];
  fake.rpc.parent_calendar_additions = () => [];
  fake.rpc.my_competition_invitations = () => [invite()];
});
afterEach(() => { vi.useRealTimers(); });

describe('приглашение на соревнование', () => {
  it('видно в каждый день соревнования с местом и ответом, у другого ребенка его нет', async () => {
    render(<ParentCalendar competitionInvites />);
    const card = await screen.findByRole('button', { name: 'Кубок весны' });
    expect(card).toHaveTextContent('Приглашение на соревнование · 10:00 · Стадион Динамо');
    expect(card).toHaveTextContent('Ждем ответа');
    fireEvent.click(screen.getByRole('button', { name: /^16 января 2027.*1 соревнование/ }));
    expect(screen.getByRole('button', { name: 'Кубок весны' })).not.toHaveTextContent('10:00');
    expect(screen.getByRole('button', { name: /^17 января 2027/ })).not.toHaveAccessibleName(/соревнование/);
    fireEvent.change(screen.getByRole('combobox', { name: 'Ребенок' }), { target: { value: 'p2' } });
    expect(screen.queryByRole('button', { name: 'Кубок весны' })).toBeNull();
    expect(fake.rpcCalls('competition_answer')).toHaveLength(0);
  });

  it.each([
    [{ answer_state: 'yes' }, 'Участвуем'],
    [{ answer_state: 'no' }, 'Не участвуем'],
    [{ answer_state: 'reconfirm' }, 'Ждем ответа'],
    [{ can_answer: false }, 'Срок ответа прошел'],
    [{ state: 'cancelled', can_answer: false }, 'Соревнование отменено'],
    [{ state: 'finished', can_answer: false }, 'Соревнование завершено'],
  ])('ответ %o показан как «%s»', async (v, text) => {
    fake.rpc.my_competition_invitations = () => [invite(v)];
    render(<ParentCalendar competitionInvites />);
    expect(within(await screen.findByRole('button', { name: 'Кубок весны' })).getByText(text)).toBeInTheDocument();
  });

  it('сбой чтения виден и повторяется, остальной календарь работает', async () => {
    fake.rpc.my_competition_invitations = () => ({ error: { message: 'boom' } });
    render(<ParentCalendar competitionInvites />);
    const alert = await screen.findByText(/Не удалось загрузить приглашения на соревнования/);
    fake.rpc.my_competition_invitations = () => [invite()];
    fireEvent.click(within(alert).getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByRole('button', { name: 'Кубок весны' })).toBeInTheDocument();
  });

  it('пока приглашения не пришли, календарь не говорит, что событий нет', async () => {
    let answer: (v: unknown) => void = () => undefined;
    fake.rpc.my_competition_invitations = (() => new Promise(r => { answer = r; })) as never;
    render(<ParentCalendar competitionInvites />);
    await waitFor(() => expect(fake.rpcCalls('my_competition_invitations')).toHaveLength(1));
    await waitFor(() => expect(fake.rpcCalls('parent_calendar_additions').length).toBeGreaterThan(0));
    await act(async () => { await new Promise(r => setTimeout(r, 20)); });
    expect(screen.queryByText('На этот день событий нет')).toBeNull();
    await act(async () => answer([]));
    expect(await screen.findByText('На этот день событий нет')).toBeInTheDocument();
  });

  it('основной календарь не загрузился: приглашение все равно видно вместе с ошибкой', async () => {
    fake.rpc.parent_calendar = () => ({ error: { message: 'boom' } });
    render(<ParentCalendar competitionInvites />);
    expect(await screen.findByText('События не загрузились')).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Кубок весны' })).toBeInTheDocument();
  });

  it('вернулись в приложение: срок ответа перечитан, при сбое прежние приглашения остаются', async () => {
    render(<ParentCalendar competitionInvites />);
    const card = () => screen.getByRole('button', { name: 'Кубок весны' });
    expect(await screen.findByRole('button', { name: 'Кубок весны' })).toHaveTextContent('Ждем ответа');
    fake.rpc.my_competition_invitations = () => [invite({ can_answer: false })];
    fireEvent(document, new Event('visibilitychange'));
    await waitFor(() => expect(card()).toHaveTextContent('Срок ответа прошел'));
    fake.rpc.my_competition_invitations = () => ({ error: { message: 'boom' } });
    fireEvent(document, new Event('visibilitychange'));
    expect(await screen.findByText(/Не удалось загрузить приглашения на соревнования/)).toBeInTheDocument();
    expect(card()).toBeInTheDocument();
  });

  it('вне кабинета родителя приглашения не запрашиваются', async () => {
    render(<ParentCalendar />);
    await screen.findByText('На этот день событий нет');
    expect(fake.rpcCalls('my_competition_invitations')).toHaveLength(0);
    expect(screen.queryByText('Соревнования')).toBeNull();
  });
});

it('дни соревнования: один день, через границу месяца, вне отрезка', () => {
  expect(inviteDays({ starts_on: '2027-01-15', ends_on: null }, '2027-01-01', '2027-01-31')).toEqual(['2027-01-15']);
  expect(inviteDays({ starts_on: '2027-01-30', ends_on: '2027-02-02' }, '2027-01-01', '2027-01-31')).toEqual(['2027-01-30', '2027-01-31']);
  expect(inviteDays({ starts_on: '2027-01-30', ends_on: '2027-02-02' }, '2027-02-01', '2027-02-28')).toEqual(['2027-02-01', '2027-02-02']);
  expect(inviteDays({ starts_on: '2027-03-01', ends_on: '2027-03-02' }, '2027-02-01', '2027-02-28')).toEqual([]);
});
