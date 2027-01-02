import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import { DiaryActorScope, type DiaryActor } from '../lib/diaryAuthorization';
import { createShellActor } from '../lib/shellActor';
import { setLangForTests, tr } from '../i18n';
import { NavProvider, NavRoot, useNavStore } from '../nav';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { supabase } from '../lib/supabase';
import Booking from './Booking';

// Подписка на смену пользователя: заглушка Supabase ее не содержит, подставляем на время теста (#765, п. 8)
const captured: { cb?: (ev: string, s: unknown) => void } = {};
const auth = (supabase as any).auth;
beforeEach(() => {
  captured.cb = undefined;
  auth.onAuthStateChange = (cb: (ev: string, s: unknown) => void) => { captured.cb = cb; return { data: { subscription: { unsubscribe() { captured.cb = undefined; } } } }; };
});
afterEach(() => { delete auth.onAuthStateChange; });

const start = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 16);
const board = (mine: unknown[] = [], booked: string[] = []) => [{ kind: 'individual', session_id: 's1', starts_at: start, title: 'Индивидуальная тренировка', place: null, capacity: 3, amount: 50, booked, mine }];

const bannerScope = (uid = 'u'): DiaryActor => {
  fake.db.users ??= [];
  if (!fake.db.users.some(u => u.id === uid)) fake.db.users.push({id:uid,club_id:null});
  const actor = createShellActor();
  actor.confirm(uid, 0);
  return { actor, epoch: 0, enabled: true };
};
const scopedBooking = (scope: DiaryActor) =>
  <DiaryActorScope.Provider value={scope}><Booking key={scope.epoch} /></DiaryActorScope.Provider>;

describe('Запись на занятия', () => {
  it('родитель видит места и записавшихся и записывает ребенка', async () => {
    fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня Первая' } }];
    fake.rpc.booking_board = () => board([], ['Боря Второй']);
    fake.rpc.booking_signup = () => null;
    render(<Booking />);
    expect(await screen.findByText('Мест: 2')).toBeInTheDocument();
    expect(screen.getByText('Записаны:')).toBeInTheDocument();
    expect(screen.getByText('Боря Второй').tagName).toBe('LI');
    fireEvent.click(screen.getByRole('button', { name: 'Записать: Аня Первая' }));
    await waitFor(() => expect(fake.rpcCalls('booking_signup')).toEqual([{ k: 'individual', s: 's1', p: 'p1' }]));
  });

  it.each(['success', 'error'] as const)('M2: один отклик %s после явной записи, не после загрузки', async result => {
    const notify = vi.fn();
    vi.stubGlobal('Telegram', { WebApp: { initData: 'fixture', isVersionAtLeast: () => true, HapticFeedback: { notificationOccurred: notify } } });
    fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня Первая' } }];
    fake.rpc.booking_board = () => board();
    let finish!: (value: unknown) => void;
    fake.rpc.booking_signup = () => new Promise(resolve => { finish = resolve; });
    render(<Booking />);
    const button = await screen.findByRole('button', { name: 'Записать: Аня Первая' });
    expect(notify).not.toHaveBeenCalled();
    fireEvent.click(button);
    await waitFor(() => expect(finish).toBeTypeOf('function'));
    expect(notify).not.toHaveBeenCalled();
    finish(result === 'success' ? null : { error: { message: 'session full' } });
    await waitFor(() => expect(notify).toHaveBeenCalledExactlyOnceWith(result));
    if (result === 'error') expect(screen.getByText(/Мест уже нет/)).toBeInTheDocument();
  });

  it('записанный ребенок: видна оплата, запись можно отменить', async () => {
    fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня Первая' } }];
    fake.rpc.booking_board = () => board([{ player_id: 'p1', name: 'Аня Первая', paid: false, amount: 50 }], ['Аня Первая']);
    fake.rpc.booking_cancel = () => null;
    render(<Booking />);
    expect(await screen.findByText('Не оплачено 50 ₾')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Отменить запись: Аня Первая' }));
    await waitFor(() => expect(fake.rpcCalls('booking_cancel')).toEqual([{ k: 'individual', s: 's1', p: 'p1' }]));
  });

  it('оплаченную запись можно отменить: оплата сохранится, решит администратор', async () => {
    fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня Первая' } }];
    fake.rpc.booking_board = () => board([{ player_id: 'p1', name: 'Аня Первая', paid: true, amount: 50 }], ['Аня Первая']);
    fake.rpc.booking_cancel = () => null;
    render(<Booking />);
    expect(await screen.findByText('Оплачено')).toBeInTheDocument();
    expect(screen.getByText(/Оплата сохранится: администратор решит/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Отменить запись: Аня Первая' }));
    await waitFor(() => expect(fake.rpcCalls('booking_cancel')).toEqual([{ k: 'individual', s: 's1', p: 'p1' }]));
  });

  it('начавшееся занятие и отмеченная запись: родитель видит понятный отказ', async () => {
    fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня Первая' } }];
    fake.rpc.booking_board = () => board([{ player_id: 'p1', name: 'Аня Первая', paid: false, amount: 50 }], ['Аня Первая']);
    fake.rpc.booking_cancel = () => ({ error: { message: 'session already started' } });
    render(<Booking />);
    fireEvent.click(await screen.findByRole('button', { name: 'Отменить запись: Аня Первая' }));
    expect(await screen.findByText(/Занятие уже началось/)).toBeInTheDocument();
    fake.rpc.booking_cancel = () => ({ error: { message: 'attendance marked' } });
    fireEvent.click(screen.getByRole('button', { name: 'Отменить запись: Аня Первая' }));
    expect(await screen.findByText(/На занятии уже отмечена посещаемость/)).toBeInTheDocument();
  });

  it('дополнительная тренировка со временем: в карточке видно время начала', async () => {
    fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня Первая' } }];
    const day = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    fake.rpc.booking_board = () => [{ kind: 'extra', session_id: 'x1', starts_at: `${day}T19:00:00`, title: 'Дополнительная тренировка', place: 'Зал', capacity: null, amount: 20, booked: [], mine: [] }];
    render(<Booking />);
    expect(await screen.findByText(/Дополнительная: .*19:00/)).toBeInTheDocument();
  });

  it('дополнительная тренировка с окончанием: в карточке «19:00–20:30»', async () => {
    fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня Первая' } }];
    const day = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    fake.rpc.booking_board = () => [{ kind: 'extra', session_id: 'x1', starts_at: `${day}T19:00:00`, ends_at: `${day}T20:30:00`, title: 'Дополнительная тренировка', place: 'Зал', capacity: null, amount: 20, booked: [], mine: [] }];
    render(<Booking />);
    expect(await screen.findByText(/Дополнительная: .*19:00–20:30/)).toBeInTheDocument();
  });

  it('мест нет: вместо записи кнопка очереди, вставание в очередь уходит в функцию', async () => {
    fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня Первая' } }];
    fake.rpc.booking_board = () => [{ ...board([], ['А', 'Б', 'В'])[0] }];
    fake.rpc.waitlist_board = () => [];
    fake.rpc.waitlist_join = () => null;
    render(<Booking />);
    const card = (await screen.findByText('Мест нет')).closest('section') as HTMLElement;
    expect(within(card).queryByRole('button', { name: 'Записать: Аня Первая' })).toBeNull();
    fireEvent.click(within(card).getByRole('button', { name: 'Встать в очередь: Аня Первая' }));
    await waitFor(() => expect(fake.rpcCalls('waitlist_join')).toEqual([{ k: 'individual', s: 's1', p: 'p1' }]));
  });

  it('в очереди: позиция; при свободном месте можно занять, выйти можно всегда', async () => {
    fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня Первая' } }];
    fake.rpc.booking_board = () => [{ ...board([], ['А', 'Б', 'В'])[0] }];
    fake.rpc.waitlist_board = () => [{ kind: 'individual', session_id: 's1', player_id: 'p1', pos: 2, total: 3, offer: false }];
    fake.rpc.waitlist_leave = () => null;
    render(<Booking />);
    expect(await screen.findByText('В очереди: 2 из 3')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Занять место: Аня Первая' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Выйти из очереди: Аня Первая' }));
    await waitFor(() => expect(fake.rpcCalls('waitlist_leave')).toHaveLength(1));
  });

  it('M2: отклик при подтверждении предложенного места, а не при вступлении в очередь', async () => {
    const notify = vi.fn();
    vi.stubGlobal('Telegram', { WebApp: { initData: 'fixture', HapticFeedback: { notificationOccurred: notify } } });
    fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня Первая' } }];
    let canClaim = false;
    fake.rpc.booking_board = () => board([], canClaim ? ['А', 'Б'] : ['А', 'Б', 'В']);
    fake.rpc.waitlist_board = () => canClaim ? [{ kind: 'individual', session_id: 's1', player_id: 'p1', pos: 1, total: 1, offer: true }] : [];
    fake.rpc.waitlist_join = () => { canClaim = true; return null; };
    fake.rpc.waitlist_claim = () => null;
    render(<Booking />);
    fireEvent.click(await screen.findByRole('button', { name: 'Встать в очередь: Аня Первая' }));
    const claim = await screen.findByRole('button', { name: 'Занять место: Аня Первая' });
    expect(notify).not.toHaveBeenCalled();
    fireEvent.click(claim);
    await waitFor(() => expect(notify).toHaveBeenCalledExactlyOnceWith('success'));
  });

  it('есть предложение: кнопка «Занять место»; проигравшему гонку понятный текст', async () => {
    fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня Первая' } }];
    fake.rpc.booking_board = () => board([], ['А', 'Б']);
    fake.rpc.waitlist_board = () => [{ kind: 'individual', session_id: 's1', player_id: 'p1', pos: 1, total: 1, offer: true }];
    fake.rpc.waitlist_claim = () => ({ error: { message: 'session full' } });
    render(<Booking />);
    fireEvent.click(await screen.findByRole('button', { name: 'Занять место: Аня Первая' }));
    expect(await screen.findByText(/место успел занять другой родитель/)).toBeInTheDocument();
    expect(fake.rpcCalls('waitlist_claim')).toEqual([{ k: 'individual', s: 's1', p: 'p1' }]);
  });

  it('пустая доска: понятное пустое состояние', async () => {
    fake.db.player_guardians = [];
    fake.rpc.booking_board = () => [];
    render(<Booking />);
    expect(await screen.findByText('Занятий для записи пока нет')).toBeInTheDocument();
  });

  it('ребенок не в статусе «Активный»: понятное сообщение', async () => {
    fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня Первая' } }];
    fake.rpc.booking_board = () => board([], []);
    fake.rpc.booking_signup = () => ({ error: { message: 'player not active' } });
    render(<Booking />);
    fireEvent.click(await screen.findByRole('button', { name: 'Записать: Аня Первая' }));
    expect(await screen.findByText(/ребенок сейчас не в статусе «Активный»/)).toBeInTheDocument();
  });

  it('дополнительная для целевых групп: кнопка записи только у допущенных детей', async () => {
    fake.db.player_guardians = [
      { user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня Первая' } },
      { user_id: 'u', consent_revoked_at: null, players: { id: 'p2', full_name: 'Боря Второй' } },
    ];
    fake.rpc.booking_board = () => [{ kind: 'extra', session_id: 'e1', starts_at: start, title: 'Дополнительная тренировка', place: 'Зал', capacity: 5, amount: 20, booked: [], mine: [], eligible: ['p1'] }];
    render(<Booking />);
    expect(await screen.findByRole('button', { name: 'Записать: Аня Первая' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Записать: Боря Второй' })).toBeNull();
  });

  it('«not eligible» объясняется понятным текстом', async () => {
    fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня Первая' } }];
    fake.rpc.booking_board = () => board([], []);
    fake.rpc.booking_signup = () => ({ error: { message: 'not eligible' } });
    render(<Booking />);
    fireEvent.click(await screen.findByRole('button', { name: 'Записать: Аня Первая' }));
    expect(await screen.findByText(/не для группы ребенка/)).toBeInTheDocument();
  });

  it('пересечение: предупреждение перед записью, запись по подтверждению', async () => {
    fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня Первая' } }];
    fake.rpc.booking_board = () => board();
    fake.rpc.waitlist_board = () => [];
    fake.rpc.booking_conflicts = () => [{ kind: 'training', label: 'Тренировка группы', starts_at: '2099-01-01T18:30:00', ends_at: null }];
    fake.rpc.booking_signup = () => null;
    render(<Booking />);
    fireEvent.click(await screen.findByRole('button', { name: 'Записать: Аня Первая' }));
    expect(await screen.findByText(/уже есть: Тренировка группы \(18:30\)/)).toBeInTheDocument();
    expect(fake.rpcCalls('booking_signup')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Все равно записать: Аня Первая' }));
    await waitFor(() => expect(fake.rpcCalls('booking_signup')).toHaveLength(1));
  });

  it('информационный баннер при первом входе: «Понятно» отмечает показанным', async () => {
    fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня Первая' } }];
    fake.rpc.booking_board = () => board();
    let saved = false;
    fake.rpc.booking_info_pending = () => !saved;
    fake.rpc.booking_info_seen = () => { saved = true; return null; };
    const scope = bannerScope();
    const app = render(scopedBooking(scope));
    expect(await screen.findByText('Запись на тренировки теперь здесь')).toBeInTheDocument();
    expect(fake.rpcCalls('booking_info_seen')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Понятно' }));
    await waitFor(() => expect(screen.queryByText('Запись на тренировки теперь здесь')).toBeNull());
    expect(fake.rpcCalls('booking_info_seen')).toHaveLength(1);
    app.unmount();
    render(scopedBooking(scope));
    await screen.findByRole('button', { name: 'Записать: Аня Первая' });
    expect(screen.queryByText('Запись на тренировки теперь здесь')).toBeNull();
    expect(fake.rpcCalls('booking_info_seen')).toHaveLength(1);
  });
});

const ANYA = { user_id: 'u', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня Первая' } };
const signupBtn = 'Записать: Аня Первая';
const deferred = <T,>() => { let ok!: (v: T) => void; const promise = new Promise<T>(r => { ok = r; }); return { promise, ok }; };
const noActions = () => {
  for (const n of ['Записать: Аня Первая', 'Встать в очередь: Аня Первая', 'Отменить запись: Аня Первая', 'Выйти из очереди: Аня Первая', 'Занять место: Аня Первая']) expect(screen.queryByRole('button', { name: n })).toBeNull();
};

describe('#765: загрузка связанных детей', () => {
  it('1: непустой список: кнопка записи, блока ошибки нет', async () => {
    fake.db.player_guardians = [ANYA];
    fake.rpc.booking_board = () => board();
    render(<Booking />);
    expect(await screen.findByRole('button', { name: signupBtn })).toBeInTheDocument();
    expect(screen.queryByText('Не удалось загрузить список детей')).toBeNull();
    expect(screen.queryByText(/не привязан ни один ребенок/)).toBeNull();
  });

  it('2: успешный пустой список: нейтральная строка, без ошибки и кнопок', async () => {
    fake.db.player_guardians = [];
    fake.rpc.booking_board = () => board();
    render(<Booking />);
    expect(await screen.findByText(/К профилю не привязан ни один ребенок/)).toBeInTheDocument();
    expect(screen.queryByText('Не удалось загрузить список детей')).toBeNull();
    expect(screen.queryByRole('button', { name: /Записать:/ })).toBeNull();
  });

  it('3: ошибка Supabase: ошибка видна, ложного «нет детей» нет, действий нет, занятия видны', async () => {
    fake.rpc.my_children = () => ({ error: { message: 'relation "player_guardians" does not exist (42P01)' } });
    fake.rpc.booking_board = () => board([{ player_id: 'p1', name: 'Аня Первая', paid: false, amount: 50 }], ['Аня Первая']);
    render(<Booking />);
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('Не удалось загрузить список детей')).toBeInTheDocument();
    expect(alert.textContent).not.toMatch(/42P01|player_guardians/);
    expect(within(alert).getByRole('button', { name: 'Повторить' })).toBeInTheDocument();
    expect(screen.queryByText(/не привязан ни один ребенок/)).toBeNull();
    expect(screen.getByText(/Индивидуальная: /)).toBeInTheDocument();
    noActions();
  });

  it('4: rejected promise: то же состояние, «Нет связи»', async () => {
    fake.rpc.my_children = () => Promise.reject(new Error('Failed to fetch'));
    fake.rpc.booking_board = () => board();
    render(<Booking />);
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('Не удалось загрузить список детей')).toBeInTheDocument();
    expect(alert.textContent).toMatch(/Нет связи/);
    expect(screen.queryByText(/не привязан ни один ребенок/)).toBeNull();
    noActions();
  });

  it('5: повтор после ошибки восстанавливает экран', async () => {
    fake.rpc.my_children = () => ({ error: { message: 'boom' } });
    fake.rpc.booking_board = () => board();
    render(<Booking />);
    const retry = within(await screen.findByRole('alert')).getByRole('button', { name: 'Повторить' });
    delete fake.rpc.my_children;
    fake.db.player_guardians = [ANYA];
    fireEvent.click(retry);
    expect(await screen.findByRole('button', { name: signupBtn })).toBeInTheDocument();
    expect(screen.queryByText('Не удалось загрузить список детей')).toBeNull();
    expect(fake.rpcCalls('booking_board')).toHaveLength(2);
  });

  it('6: нет пользователя: как на сервере (booking_board → forbidden) полноэкранная ошибка, детей не читаем', async () => {
    fake.user = null;
    fake.rpc.booking_board = () => ({ error: { message: 'forbidden', code: '42501' } }); // контракт миграции 0045: без пользователя forbidden
    render(<Booking />);
    expect(await screen.findByText('Не удалось загрузить занятия')).toBeInTheDocument();
    expect(fake.rpcCalls('booking_board')).toHaveLength(0); // без пользователя запросы не уходят
    expect(fake.rpcCalls('my_children')).toHaveLength(0);
    noActions();
  });

  it('7: устаревший ответ не применяется: поздний успех прежней загрузки не затирает ошибку последней', async () => {
    fake.db.player_guardians = [ANYA];
    const first = deferred<unknown>();
    let n = 0;
    fake.rpc.booking_board = () => (++n === 1 ? first.promise : board());
    render(<Booking />);
    await waitFor(() => expect(n).toBe(1));
    // вторая загрузка (смена пользователя) завершается ошибкой детей
    fake.user = { id: 'u2' };
    fake.rpc.my_children = () => ({ error: { message: 'boom' } });
    captured.cb?.('SIGNED_IN', { user: { id: 'u2' } });
    expect(await screen.findByText('Не удалось загрузить список детей')).toBeInTheDocument();
    first.ok(board());
    await new Promise(r => setTimeout(r, 20));
    expect(screen.getByText('Не удалось загрузить список детей')).toBeInTheDocument();
    noActions();
  });

  it('8: смена пользователя перезагружает; тот же пользователь (токен) не перезагружает; ответ прежнего не применяется', async () => {
    fake.db.player_guardians = [ANYA];
    const old = deferred<unknown>();
    let n = 0;
    fake.rpc.booking_board = () => (++n === 1 ? old.promise : [{ ...board()[0], title: 'Занятие нового пользователя' }]);
    render(<Booking />);
    await waitFor(() => expect(n).toBe(1));
    captured.cb?.('TOKEN_REFRESHED', { user: { id: 'u' } }); // тот же пользователь
    await new Promise(r => setTimeout(r, 10));
    expect(n).toBe(1);
    fake.user = { id: 'u2' };
    fake.db.player_guardians = [{ user_id: 'u2', consent_revoked_at: null, players: { id: 'p9', full_name: 'Новый Ребенок' } }];
    captured.cb?.('SIGNED_IN', { user: { id: 'u2' } });
    expect(await screen.findByRole('button', { name: 'Записать: Новый Ребенок' })).toBeInTheDocument();
    old.ok([{ ...board()[0], title: 'Занятие прежнего пользователя' }]);
    await new Promise(r => setTimeout(r, 20));
    expect(screen.queryByText(/прежнего пользователя/)).toBeNull();
    expect(screen.getByText(/нового пользователя/)).toBeInTheDocument();
  });

  it('9: booking_board: ошибка и rejected promise дают полноэкранную ошибку с повтором', async () => {
    fake.db.player_guardians = [ANYA];
    fake.rpc.booking_board = () => ({ error: { message: 'boom' } });
    const { unmount } = render(<Booking />);
    expect(await screen.findByText('Не удалось загрузить занятия')).toBeInTheDocument();
    unmount();
    fake.rpc.booking_board = () => Promise.reject(new TypeError('Failed to fetch'));
    render(<Booking />);
    expect(await screen.findByText('Не удалось загрузить занятия')).toBeInTheDocument();
    expect(screen.getByText(/Нет связи/)).toBeInTheDocument();
  });

  it('11: список детей берется из my_children() сервера: режим all, consent_revoked_at не участвует', async () => {
    // сервер (parent_access_ok) допускает ребенка, хотя старое поле отзыва не пустое: прежний клиентский фильтр скрыл бы его
    fake.db.player_guardians = [{ user_id: 'u', consent_revoked_at: '2026-11-01T00:00:00Z', players: { id: 'p9', full_name: 'Не из таблицы' } }];
    fake.rpc.my_children = () => [{ player_id: 'p1', full_name: 'Аня Первая', group_id: null, group_name: null }];
    fake.rpc.booking_board = () => board();
    render(<Booking />);
    expect(await screen.findByRole('button', { name: signupBtn })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Не из таблицы/ })).toBeNull();
    expect(fake.calls.filter(c => c.name === 'player_guardians')).toHaveLength(0); // таблицу связей экран не читает
  });

  it('10: ребенок, которого сервер не вернул (отзыв согласия), в список не попадает (доступ не расширен)', async () => {
    fake.rpc.my_children = () => [{ player_id: 'p1', full_name: 'Аня Первая', group_id: null, group_name: null }]; // p2 сервер отфильтровал по parent_access_ok
    fake.rpc.booking_board = () => board();
    render(<Booking />);
    expect(await screen.findByRole('button', { name: signupBtn })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Записать: Боря Второй' })).toBeNull();
  });
});

describe('#1295: семья с бывшим игроком', () => {
  const kid = (id: string, name: string, status: string) => ({ player_id: id, full_name: name, group_id: null, group_name: null, status });

  it('Б1: привязан только бывший игрок: «нет активных детей», а не «не привязан ни один»; записать некого', async () => {
    fake.rpc.my_children = () => [kid('p1', 'Аня Первая', 'inactive')];
    fake.rpc.booking_board = () => board();
    render(<Booking />);
    expect(await screen.findByText(/Нет активных детей для записи/)).toBeInTheDocument();
    expect(screen.queryByText(/не привязан ни один ребенок/)).toBeNull();
    expect(screen.queryByRole('button', { name: /Записать:/ })).toBeNull();
  });

  it('Б2: активный и бывший: активного можно записать, бывшего нет, пустой подсказки нет', async () => {
    fake.rpc.my_children = () => [kid('p1', 'Аня Первая', 'active'), kid('p2', 'Боря Второй', 'inactive')];
    fake.rpc.booking_board = () => board();
    render(<Booking />);
    expect(await screen.findByRole('button', { name: 'Записать: Аня Первая' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Записать: Боря Второй' })).toBeNull();
    expect(screen.queryByText(/Нет активных детей для записи/)).toBeNull();
    expect(screen.queryByText(/не привязан ни один ребенок/)).toBeNull();
  });

  it('Б3: EN: подсказка про бывших переведена', async () => {
    const { setLangForTests } = await import('../i18n');
    setLangForTests('en');
    try {
      fake.rpc.my_children = () => [kid('p1', 'Аня Первая', 'inactive')];
      fake.rpc.booking_board = () => board();
      render(<Booking />);
      expect(await screen.findByText(/No active children to book/)).toBeInTheDocument();
    } finally { setLangForTests(null); }
  });
});

describe('#766: очередь ожидания', () => {
  const full = () => [{ ...board([], ['А', 'Б', 'В'])[0] }];
  const wl = (offer: boolean) => [{ kind: 'individual', session_id: 's1', player_id: 'p1', pos: 2, total: 3, offer }];

  it('11: успешная пустая очередь: «Встать в очередь» при отсутствии мест, «Записать» при местах', async () => {
    fake.db.player_guardians = [ANYA];
    fake.rpc.waitlist_board = () => [];
    fake.rpc.booking_board = full;
    const { unmount } = render(<Booking />);
    expect(await screen.findByRole('button', { name: 'Встать в очередь: Аня Первая' })).toBeInTheDocument();
    unmount();
    fake.rpc.booking_board = () => board();
    render(<Booking />);
    expect(await screen.findByRole('button', { name: signupBtn })).toBeInTheDocument();
    expect(screen.queryByText('Не удалось загрузить очередь ожидания')).toBeNull();
  });

  it('12-13: позиция и активное предложение при успехе', async () => {
    fake.db.player_guardians = [ANYA];
    fake.rpc.booking_board = full;
    fake.rpc.waitlist_board = () => wl(false);
    const { unmount } = render(<Booking />);
    expect(await screen.findByText('В очереди: 2 из 3')).toBeInTheDocument();
    unmount();
    fake.rpc.waitlist_board = () => wl(true);
    render(<Booking />);
    expect(await screen.findByRole('button', { name: 'Занять место: Аня Первая' })).toBeInTheDocument();
  });

  it('14: ошибка waitlist_board: ошибка и повтор, нет «Встать в очередь»/«Записать», join/signup не вызываются', async () => {
    fake.db.player_guardians = [ANYA];
    fake.rpc.booking_board = full;
    fake.rpc.waitlist_board = () => ({ error: { message: 'permission denied for function waitlist_board' } });
    const { unmount } = render(<Booking />);
    const alert = await screen.findByRole('alert');
    expect(within(alert).getByText('Не удалось загрузить очередь ожидания')).toBeInTheDocument();
    expect(alert.textContent).not.toMatch(/permission denied|waitlist_board/);
    expect(within(alert).getByRole('button', { name: 'Повторить' })).toBeInTheDocument();
    noActions();
    unmount();
    // rejected promise и свободные места: «Записать» тоже скрыта
    fake.rpc.booking_board = () => board();
    fake.rpc.waitlist_board = () => Promise.reject(new TypeError('Failed to fetch'));
    render(<Booking />);
    expect(await screen.findByText('Не удалось загрузить очередь ожидания')).toBeInTheDocument();
    noActions();
    expect(fake.rpcCalls('waitlist_join')).toHaveLength(0);
    expect(fake.rpcCalls('booking_signup')).toHaveLength(0);
  });

  it('14: при ошибке очереди уже записанному ребенку отмена записи остается', async () => {
    fake.db.player_guardians = [ANYA];
    fake.rpc.booking_board = () => board([{ player_id: 'p1', name: 'Аня Первая', paid: false, amount: 50 }], ['Аня Первая']);
    fake.rpc.waitlist_board = () => ({ error: { message: 'boom' } });
    render(<Booking />);
    expect(await screen.findByText('Не удалось загрузить очередь ожидания')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Отменить запись: Аня Первая' })).toBeInTheDocument();
  });

  it('15: повтор восстанавливает позицию, «Встать в очередь» не появляется', async () => {
    fake.db.player_guardians = [ANYA];
    fake.rpc.booking_board = full;
    let fail = true;
    fake.rpc.waitlist_board = () => (fail ? { error: { message: 'boom' } } : wl(false));
    render(<Booking />);
    const retry = within(await screen.findByRole('alert')).getByRole('button', { name: 'Повторить' });
    fail = false;
    fireEvent.click(retry);
    expect(await screen.findByText('В очереди: 2 из 3')).toBeInTheDocument();
    expect(screen.queryByText('Не удалось загрузить очередь ожидания')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Встать в очередь: Аня Первая' })).toBeNull();
  });

  it('15: повтор после ошибки показывает активное предложение места', async () => {
    fake.db.player_guardians = [ANYA];
    fake.rpc.booking_board = full;
    let fail = true;
    fake.rpc.waitlist_board = () => (fail ? { error: { message: 'boom' } } : wl(true));
    render(<Booking />);
    const retry = within(await screen.findByRole('alert')).getByRole('button', { name: 'Повторить' });
    fail = false;
    fireEvent.click(retry);
    expect(await screen.findByRole('button', { name: 'Занять место: Аня Первая' })).toBeInTheDocument();
    expect(screen.getByText('Есть место')).toBeInTheDocument();
  });

  it('16: функция очереди не установлена: ошибка с повтором, а не «очереди нет»', async () => {
    fake.db.player_guardians = [ANYA];
    fake.rpc.booking_board = full;
    fake.rpc.waitlist_board = () => ({ error: { message: 'Could not find the function public.waitlist_board in the schema cache' } });
    render(<Booking />);
    expect(await screen.findByText('Не удалось загрузить очередь ожидания')).toBeInTheDocument();
    noActions();
  });
});

describe('#767: проверка пересечений', () => {
  const clash = [{ kind: 'training', label: 'Тренировка группы', starts_at: '2099-01-01T18:30:00', ends_at: null }];
  const setup = () => {
    fake.db.player_guardians = [ANYA];
    fake.rpc.booking_board = () => board();
    fake.rpc.waitlist_board = () => [];
    fake.rpc.booking_signup = () => null;
  };
  const failures: [string, () => unknown][] = [
    ['ошибка RPC', () => ({ error: { message: 'boom' } })],
    ['отказ доступа', () => ({ error: { message: 'forbidden', code: '42501' } })],
    ['функция не найдена', () => ({ error: { message: 'Could not find the function public.booking_conflicts' } })],
    ['rejected promise', () => Promise.reject(new TypeError('Failed to fetch'))],
  ];

  it('18: нет пересечений: обычная запись, один вызов', async () => {
    setup();
    fake.rpc.booking_conflicts = () => [];
    render(<Booking />);
    fireEvent.click(await screen.findByRole('button', { name: signupBtn }));
    await waitFor(() => expect(fake.rpcCalls('booking_signup')).toEqual([{ k: 'individual', s: 's1', p: 'p1' }]));
  });

  it('19: есть пересечение: без подтверждения записи нет, «Не записывать» закрывает, подтверждение дает один вызов', async () => {
    setup();
    fake.rpc.booking_conflicts = () => clash;
    render(<Booking />);
    fireEvent.click(await screen.findByRole('button', { name: signupBtn }));
    expect(await screen.findByText(/уже есть: Тренировка группы \(18:30\)/)).toBeInTheDocument();
    expect(fake.rpcCalls('booking_signup')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Не записывать' }));
    expect(screen.queryByText(/уже есть:/)).toBeNull();
    expect(fake.rpcCalls('booking_signup')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: signupBtn }));
    fireEvent.click(await screen.findByRole('button', { name: 'Все равно записать: Аня Первая' }));
    await waitFor(() => expect(fake.rpcCalls('booking_signup')).toHaveLength(1));
  });

  for (const [name, fail] of failures) {
    it(`20: ${name}: записи нет, три действия, технического текста нет`, async () => {
      setup();
      fake.rpc.booking_conflicts = fail;
      render(<Booking />);
      fireEvent.click(await screen.findByRole('button', { name: signupBtn }));
      const alert = await screen.findByRole('alert');
      expect(alert.textContent).toMatch(/Не удалось проверить, есть ли у Аня Первая другие занятия в это время/);
      expect(alert.textContent).not.toMatch(/boom|42501|booking_conflicts/);
      expect(within(alert).getByRole('button', { name: 'Повторить проверку: Аня Первая' })).toBeInTheDocument();
      expect(within(alert).getByRole('button', { name: 'Продолжить без проверки: Аня Первая' })).toBeInTheDocument();
      expect(within(alert).getByRole('button', { name: 'Не записывать' })).toBeInTheDocument();
      await new Promise(r => setTimeout(r, 20));
      expect(fake.rpcCalls('booking_signup')).toHaveLength(0);
    });
  }

  it('21: «Продолжить без проверки»: ровно один вызов записи, повторные нажатия не дублируют', async () => {
    setup();
    fake.rpc.booking_conflicts = () => ({ error: { message: 'boom' } });
    const gate = deferred<null>();
    fake.rpc.booking_signup = () => gate.promise;
    render(<Booking />);
    fireEvent.click(await screen.findByRole('button', { name: signupBtn }));
    const go = await screen.findByRole('button', { name: 'Продолжить без проверки: Аня Первая' });
    fireEvent.click(go);
    fireEvent.click(go);
    fireEvent.click(go);
    gate.ok(null);
    await waitFor(() => expect(fake.rpcCalls('booking_signup')).toEqual([{ k: 'individual', s: 's1', p: 'p1' }]));
    await new Promise(r => setTimeout(r, 20));
    expect(fake.rpcCalls('booking_signup')).toHaveLength(1);
  });

  it('22: «Не записывать» после ошибки проверки: записи нет', async () => {
    setup();
    fake.rpc.booking_conflicts = () => ({ error: { message: 'boom' } });
    render(<Booking />);
    fireEvent.click(await screen.findByRole('button', { name: signupBtn }));
    fireEvent.click(await screen.findByRole('button', { name: 'Не записывать' }));
    expect(screen.queryByText(/Не удалось проверить/)).toBeNull();
    expect(fake.rpcCalls('booking_signup')).toHaveLength(0);
    expect(screen.getByRole('button', { name: signupBtn })).toBeInTheDocument();
  });

  it('23: повтор проверки: ошибка → снова три действия; затем без пересечений → запись; с пересечением → предупреждение', async () => {
    setup();
    let mode: 'fail' | 'ok' | 'clash' = 'fail';
    fake.rpc.booking_conflicts = () => (mode === 'fail' ? { error: { message: 'boom' } } : mode === 'ok' ? [] : clash);
    render(<Booking />);
    fireEvent.click(await screen.findByRole('button', { name: signupBtn }));
    fireEvent.click(await screen.findByRole('button', { name: 'Повторить проверку: Аня Первая' }));
    await waitFor(() => expect(fake.rpcCalls('booking_conflicts')).toHaveLength(2));
    expect(await screen.findByText(/Не удалось проверить/)).toBeInTheDocument();
    expect(fake.rpcCalls('booking_signup')).toHaveLength(0);
    mode = 'clash';
    fireEvent.click(screen.getByRole('button', { name: 'Повторить проверку: Аня Первая' }));
    expect(await screen.findByText(/уже есть: Тренировка группы/)).toBeInTheDocument();
    expect(screen.queryByText(/Не удалось проверить/)).toBeNull();
    expect(fake.rpcCalls('booking_signup')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Не записывать' }));
    mode = 'fail';
    fireEvent.click(screen.getByRole('button', { name: signupBtn }));
    await screen.findByText(/Не удалось проверить/);
    mode = 'ok';
    fireEvent.click(screen.getByRole('button', { name: 'Повторить проверку: Аня Первая' }));
    await waitFor(() => expect(fake.rpcCalls('booking_signup')).toHaveLength(1));
  });

  it('24: двойное нажатие «Записать» во время проверки: одна проверка и одна запись', async () => {
    setup();
    const gate = deferred<unknown>();
    fake.rpc.booking_conflicts = () => gate.promise;
    render(<Booking />);
    const btn = await screen.findByRole('button', { name: signupBtn });
    fireEvent.click(btn);
    fireEvent.click(btn);
    gate.ok([]);
    await waitFor(() => expect(fake.rpcCalls('booking_signup')).toHaveLength(1));
    await new Promise(r => setTimeout(r, 20));
    expect(fake.rpcCalls('booking_conflicts')).toHaveLength(1);
    expect(fake.rpcCalls('booking_signup')).toHaveLength(1);
  });

  it('25: ошибка записи после «Продолжить без проверки»: понятный текст', async () => {
    setup();
    fake.rpc.booking_conflicts = () => ({ error: { message: 'boom' } });
    fake.rpc.booking_signup = () => ({ error: { message: 'session in the past' } });
    render(<Booking />);
    fireEvent.click(await screen.findByRole('button', { name: signupBtn }));
    fireEvent.click(await screen.findByRole('button', { name: 'Продолжить без проверки: Аня Первая' }));
    expect(await screen.findByText('Занятие уже прошло.')).toBeInTheDocument();
    expect(fake.rpcCalls('booking_signup')).toHaveLength(1);
  });
});

describe('Выбор занятия #1264', () => {
  beforeEach(() => {
    fake.rpc.my_children = () => [{ player_id: 'p1', full_name: 'Аня' }, { player_id: 'p2', full_name: 'Боря' }];
    fake.rpc.booking_board = () => board();
  });

  it('сохраняет ребенка и занятие при потере последнего места и предлагает очередь без автоматической записи', async () => {
    fake.rpc.booking_signup = () => {
      fake.rpc.booking_board = () => board([], ['А', 'Б', 'В']);
      return { error: { message: 'session full' } };
    };
    render(<Booking />);
    fireEvent.click(await screen.findByRole('button', { name: 'Боря' }));
    expect(screen.queryByRole('button', { name: 'Записать: Аня' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Записать: Боря' }));
    expect(await screen.findByRole('button', { name: 'Встать в очередь: Боря' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Боря', pressed: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Индивидуальная:/, pressed: true })).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent('Мест уже нет');
    expect(fake.rpcCalls('booking_signup')).toEqual([{ k: 'individual', s: 's1', p: 'p2' }]);
    expect(fake.rpcCalls('waitlist_join')).toEqual([]);
  });

  it('выбор карточки не записывает ребенка, смена выбора не переносит предупреждение', async () => {
    fake.rpc.booking_board = () => [...board(), { ...board()[0], session_id: 's2', title: 'Другая группа' }];
    fake.rpc.booking_conflicts = () => [{ kind: 'training', label: 'Группа', starts_at: start }];
    render(<Booking />);
    const cards = await screen.findAllByRole('button', { name: /Индивидуальная:/ });
    fireEvent.click(cards[0]);
    expect(cards[0]).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(screen.getAllByText('Записать: Аня')[0]);
    await screen.findByRole('alert');
    fireEvent.click(cards[1]);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(cards[0]).toHaveAttribute('aria-pressed', 'false');
    expect(fake.rpcCalls('booking_signup')).toEqual([]);
  });
});

it('после отмены можно заново записать того же ребенка на выбранное занятие (#1264)', async () => {
  fake.rpc.my_children = () => [{ player_id: 'p1', full_name: 'Анна' }];
  let booked = false;
  fake.rpc.booking_board = () => booked
    ? board([{ player_id: 'p1', name: 'Анна', paid: false, amount: 50 }], ['Анна']) : board();
  fake.rpc.booking_signup = () => { booked = true; return null; };
  fake.rpc.booking_cancel = () => { booked = false; return null; };
  render(<Booking />);
  for (const name of ['Записать: Анна', 'Отменить запись: Анна', 'Записать: Анна']) {
    fireEvent.click(await screen.findByRole('button', { name }));
  }
  expect(await screen.findByText('Не оплачено 50 ₾')).toBeInTheDocument();
  expect(fake.rpcCalls('booking_signup')).toHaveLength(2);
  expect(fake.rpcCalls('booking_cancel')).toHaveLength(1);
});

it('при исчезновении последнего занятия после отказа сохраняет сообщение о неудачной записи', async () => {
  fake.rpc.my_children = () => [{ player_id: 'p1', full_name: 'Анна' }];
  fake.rpc.booking_board = () => board();
  fake.rpc.booking_signup = () => {
    fake.rpc.booking_board = () => [];
    return { error: { message: 'session full' } };
  };
  render(<Booking />);
  fireEvent.click(await screen.findByRole('button', { name: 'Записать: Анна' }));
  await screen.findByText('Занятий для записи пока нет');
  expect(screen.getByRole('alert')).toHaveTextContent('Запись не состоялась');
  expect(fake.rpcCalls('waitlist_join')).toHaveLength(0);
});

it('переход из главной использует выбранного ребенка, только если его вернул my_children (#1264)', async () => {
  fake.rpc.my_children = () => [{ player_id: 'p1', full_name: 'Аня' }, { player_id: 'p2', full_name: 'Боря' }];
  fake.rpc.booking_board = () => board();
  function Entry() {
    const [open, setOpen] = useState(false);
    const store = useNavStore();
    return open ? <NavRoot root="schedule"><Booking /></NavRoot> : <button onClick={() => {
      store.setUi('schedule', 0, 'booking.child', 'p2');
      setOpen(true);
    }}>Открыть запись Бори</button>;
  }
  render(<NavProvider initial="schedule"><Entry /></NavProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Открыть запись Бори' }));
  expect(await screen.findByRole('button', { name: 'Записать: Боря' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: 'Записать: Аня' })).toBeNull();
  expect(screen.getByRole('button', { name: 'Боря', pressed: true })).toBeInTheDocument();
  expect(fake.rpcCalls('booking_signup')).toEqual([]);
});

it('устаревший выбор не создает действие для ребенка без текущего доступа (#1264)', async () => {
  fake.rpc.my_children = () => [{ player_id: 'p1', full_name: 'Аня' }];
  fake.rpc.booking_board = () => board();
  function Entry() {
    const [open, setOpen] = useState(false);
    const store = useNavStore();
    return open ? <NavRoot root="schedule"><Booking /></NavRoot> : <button onClick={() => {
      store.setUi('schedule', 0, 'booking.child', 'foreign');
      setOpen(true);
    }}>Открыть запись</button>;
  }
  render(<NavProvider initial="schedule"><Entry /></NavProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Открыть запись' }));
  expect(await screen.findByRole('button', { name: 'Записать: Аня' })).toBeEnabled();
  expect(screen.getAllByRole('button', { name: /Записать:/ })).toHaveLength(1);
  expect(fake.rpcCalls('booking_signup')).toEqual([]);
});

it('после смены аккаунта запоздалый ответ проверки не делает запись от старого ребенка (#1264)', async () => {
  const old = deferred<unknown[]>();
  fake.rpc.my_children = () => [{ player_id: 'p1', full_name: 'Аня' }];
  fake.rpc.booking_board = () => board();
  fake.rpc.booking_conflicts = () => old.promise;
  render(<Booking />);
  fireEvent.click(await screen.findByRole('button', { name: 'Записать: Аня' }));
  await waitFor(() => expect(fake.rpcCalls('booking_conflicts')).toHaveLength(1));
  fake.user = { id: 'new' };
  fake.rpc.my_children = () => [{ player_id: 'p2', full_name: 'Боря' }];
  fake.rpc.booking_conflicts = () => [];
  fake.rpc.booking_signup = () => null;
  act(() => captured.cb?.('SIGNED_IN', { user: { id: 'new' } }));
  expect(await screen.findByRole('button', { name: 'Записать: Боря' })).toBeEnabled();
  await act(async () => old.ok([]));
  expect(fake.rpcCalls('booking_signup')).toEqual([]);
  fireEvent.click(screen.getByRole('button', { name: 'Записать: Боря' }));
  await waitFor(() => expect(fake.rpcCalls('booking_signup')).toEqual([{ k: 'individual', s: 's1', p: 'p2' }]));
});


it('сохраняет очередь после смены группы выбранного ребенка, разрешает только выход (#1264)', async () => {
  fake.rpc.my_children = () => [{ player_id: 'p1', full_name: 'Аня' }, { player_id: 'p2', full_name: 'Боря' }];
  const target = { ...board()[0], kind: 'extra', eligible: ['p1'] };
  fake.rpc.booking_board = () => [target];
  let waiting = true;
  fake.rpc.waitlist_board = () => waiting ? [{ kind: 'extra', session_id: 's1', player_id: 'p2', pos: 1, total: 1, offer: true }] : [];
  fake.rpc.waitlist_leave = () => { waiting = false; return null; };
  render(<Booking />);
  fireEvent.click(await screen.findByRole('button', { name: 'Боря' }));
  expect(screen.getByText('В очереди: 1 из 1')).toBeInTheDocument();
  expect(screen.queryByText('Есть место')).toBeNull();
  expect(screen.queryByRole('button', { name: /Занять место|Записать:|Встать в очередь/ })).toBeNull();
  expect(screen.getByText(/Эта тренировка не для группы ребенка/)).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'Выйти из очереди: Боря' }));
  expect(await screen.findByText('Для этого ребенка пока нет доступных занятий.')).toBeInTheDocument();
  expect(fake.rpcCalls('waitlist_leave')).toEqual([{ k: 'extra', s: 's1', p: 'p2' }]);
  expect(fake.rpcCalls('waitlist_claim')).toEqual([]);
  expect(fake.rpcCalls('booking_signup')).toEqual([]);
  expect(fake.rpcCalls('waitlist_join')).toEqual([]);
});

describe('#1516: параллельная начальная загрузка без частичного состояния', () => {
  const reads = ['my_children', 'booking_board', 'booking_info_pending', 'waitlist_board'];
  const kids = [{ player_id: 'p1', full_name: 'Аня Первая' }];

  it('четыре чтения начинаются вместе после получения пользователя, позиция очереди появляется без ложных действий', async () => {
    const me = deferred<{ data: { user: { id: string } } }>();
    vi.spyOn(auth, 'getUser').mockReturnValueOnce(me.promise);
    const children = deferred<unknown>();
    const slots = deferred<unknown>();
    const banner = deferred<unknown>();
    const waitlist = deferred<unknown>();
    fake.rpc.my_children = () => children.promise;
    fake.rpc.booking_board = () => slots.promise;
    fake.rpc.booking_info_pending = () => banner.promise;
    fake.rpc.waitlist_board = () => waitlist.promise;
    render(scopedBooking(bannerScope()));
    expect(fake.calls).toEqual([]);
    await act(async () => me.ok({ data: { user: { id: 'u' } } }));
    await waitFor(() => { for (const name of reads) expect(fake.rpcCalls(name)).toHaveLength(1); });
    await act(async () => {
      children.ok(kids);
      slots.ok(board([], ['А', 'Б', 'В']));
    });
    expect(screen.getByRole('status', { name: 'Загрузка' })).toBeInTheDocument();
    noActions();
    expect(screen.queryByText('Занятий для записи пока нет')).toBeNull();
    await act(async () => waitlist.ok([{ kind: 'individual', session_id: 's1', player_id: 'p1', pos: 2, total: 3, offer: false }]));
    expect(screen.getByText('В очереди: 2 из 3')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Выйти из очереди: Аня Первая' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Встать в очередь: Аня Первая' })).toBeNull();
    expect(screen.queryByText('Запись на тренировки теперь здесь')).toBeNull();
    await act(async()=>banner.ok(true));
    expect(await screen.findByText('Запись на тренировки теперь здесь')).toBeInTheDocument();
  });

  it('ошибка доски показана даже если другие чтения еще ожидаются; их поздние ответы не меняют результат повтора', async () => {
    const children = deferred<unknown>();
    const banner = deferred<unknown>();
    const waitlist = deferred<unknown>();
    fake.rpc.my_children = () => children.promise;
    fake.rpc.booking_board = () => ({ error: { message: 'boom' } });
    fake.rpc.booking_info_pending = () => banner.promise;
    fake.rpc.waitlist_board = () => waitlist.promise;
    render(<Booking />);
    expect(await screen.findByText('Не удалось загрузить занятия')).toBeInTheDocument();
    fake.rpc.my_children = () => kids;
    fake.rpc.booking_board = () => board();
    fake.rpc.booking_info_pending = () => false;
    fake.rpc.waitlist_board = () => [];
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByRole('button', { name: signupBtn })).toBeEnabled();
    await act(async () => {
      children.ok([]);
      banner.ok(true);
      waitlist.ok([{ kind: 'individual', session_id: 's1', player_id: 'p1', pos: 2, total: 3, offer: false }]);
    });
    expect(screen.getByRole('button', { name: signupBtn })).toBeEnabled();
    expect(screen.queryByText('В очереди: 2 из 3')).toBeNull();
    expect(screen.queryByText('Запись на тренировки теперь здесь')).toBeNull();
    expect(fake.rpcCalls('booking_info_seen')).toEqual([]);
  });

  it.each(['error', 'reject'] as const)('ошибка баннера (%s) не мешает записи; пустая доска не показана до окончания остальных чтений', async fail => {
    const waitlist = deferred<unknown>();
    fake.rpc.my_children = () => kids;
    fake.rpc.booking_board = () => [];
    fake.rpc.booking_info_pending = () => fail === 'error' ? { error: { message: 'boom' } } : Promise.reject(new Error('Failed to fetch'));
    fake.rpc.waitlist_board = () => waitlist.promise;
    render(<Booking />);
    await waitFor(() => expect(fake.rpcCalls('waitlist_board')).toHaveLength(1));
    expect(screen.getByRole('status', { name: 'Загрузка' })).toBeInTheDocument();
    expect(screen.queryByText('Занятий для записи пока нет')).toBeNull();
    await act(async () => waitlist.ok([]));
    expect(screen.getByText('Занятий для записи пока нет')).toBeInTheDocument();
    expect(screen.queryByText('Запись на тренировки теперь здесь')).toBeNull();
    expect(fake.rpcCalls('booking_info_seen')).toEqual([]);
  });
});


describe('#1727 acknowledgement reliability', () => {
  beforeEach(() => {
    fake.db.player_guardians = [ANYA];
    fake.rpc.booking_board = () => board();
    fake.rpc.booking_info_pending = () => true;
    fake.rpc.booking_info_seen = () => null;
  });
  afterEach(() => setLangForTests(null));

  const note = () => screen.queryByText(tr('Запись на тренировки теперь здесь'));
  const clickAck = async () => fireEvent.click(await screen.findByRole('button', { name: tr('Понятно') }));
  const retry = () => fireEvent.click(within(screen.getByRole('note')).getByRole('button', { name: tr('Повторить') }));

  it.each(['ru','en','ka'] as const)('keeps booking usable, blocks duplicate click, waits for result and retries an error in %s', async language => {
    setLangForTests(language);
    const reply = deferred<unknown>();
    fake.rpc.booking_info_seen = () => reply.promise;
    render(scopedBooking(bannerScope()));
    const ack = await screen.findByRole('button', { name: tr('Понятно') });
    fireEvent.click(ack); fireEvent.click(ack);
    await waitFor(() => expect(fake.rpcCalls('booking_info_seen')).toHaveLength(1));
    expect(within(screen.getByRole('note')).getByRole('button')).toBeDisabled();
    expect(note()).toBeVisible();
    expect(screen.getByRole('button', { name: tr('Записать: {name}', { name:'Аня Первая' }) })).toBeEnabled();
    await act(async () => reply.ok({ error: { message: 'raw-private-marker' } }));
    expect(within(screen.getByRole('note')).getByRole('alert')).toHaveTextContent(tr('Не удалось сохранить изменения. Повторите попытку.'));
    expect(screen.queryByText('raw-private-marker')).toBeNull();
    expect(fake.rpcCalls('booking_info_seen')).toHaveLength(1);
    fake.rpc.booking_info_seen = () => null;
    retry();
    await waitFor(() => expect(note()).toBeNull());
    expect(fake.rpcCalls('booking_info_seen')).toHaveLength(2);
    expect(fake.calls.filter(c => c.kind !== 'rpc' || !['my_children','booking_board','booking_info_pending','waitlist_board','booking_info_seen'].includes(c.name))).toEqual([]);
  });

  it.each([false,true])('lost answer after %s committed: explicit retry rechecks the server without automatic or duplicate write', async committed => {
    let saved = false;
    fake.rpc.booking_info_pending = () => !saved;
    fake.rpc.booking_info_seen = () => {
      if (committed) saved = true;
      return Promise.reject(new Error('lost response'));
    };
    const scope = bannerScope();
    render(scopedBooking(scope));
    await clickAck();
    expect(await screen.findByRole('alert')).toHaveTextContent(tr('Не удалось сохранить изменения. Повторите попытку.'));
    expect(note()).toBeVisible();
    expect(fake.rpcCalls('booking_info_seen')).toHaveLength(1);
    fake.rpc.booking_info_seen = () => { saved = true; return null; };
    retry();
    await waitFor(() => expect(note()).toBeNull());
    expect(fake.rpcCalls('booking_info_seen')).toHaveLength(committed ? 1 : 2);
  });

  it.each(['error','reject','unknown'] as const)('fresh pending %s prevents acknowledgement and leaves explicit retry', async mode => {
    render(scopedBooking(bannerScope()));
    await screen.findByRole('button', { name:'Понятно' });
    fake.rpc.booking_info_pending = () => mode === 'error' ? {error:{message:'boom'}} :
      mode === 'reject' ? Promise.reject(new Error('offline')) : null;
    await clickAck();
    await screen.findByRole('alert');
    expect(fake.rpcCalls('booking_info_seen')).toHaveLength(0);
    fake.rpc.booking_info_pending = () => true;
    retry();
    await waitFor(() => expect(note()).toBeNull());
    expect(fake.rpcCalls('booking_info_seen')).toHaveLength(1);
  });

  it('no action in preview; normal booking board still renders', async () => {
    render(scopedBooking({...bannerScope(),enabled:false}));
    await screen.findByRole('button', { name:signupBtn });
    expect(note()).toBeNull();
    expect(fake.rpcCalls('booking_info_pending')).toHaveLength(0);
    expect(fake.rpcCalls('booking_info_seen')).toHaveLength(0);
  });

  it('a different verified token is not allowed to acknowledge this account', async () => {
    render(scopedBooking(bannerScope()));
    await screen.findByRole('button', { name:'Понятно' });
    vi.spyOn(auth,'getUser').mockResolvedValueOnce({data:{user:{id:'foreign'}}});
    await clickAck();
    await screen.findByRole('alert');
    expect(fake.rpcCalls('booking_info_seen')).toHaveLength(0);
    expect(fake.rpcCalls('booking_info_pending')).toHaveLength(2);
  });

  it.each(['unmount','account','same-account club'] as const)('retirement during fresh pending check (%s) prevents the write', async mode => {
    const scope = bannerScope();
    const app = render(scopedBooking(scope));
    await screen.findByRole('button', { name:'Понятно' });
    const pending = deferred<unknown>();
    fake.rpc.booking_info_pending = () => pending.promise;
    await clickAck();
    await waitFor(() => expect(fake.rpcCalls('booking_info_pending')).toHaveLength(3));
    if (mode === 'unmount') app.unmount();
    else {
      if (mode === 'same-account club') scope.actor.renew(scope.epoch);
      else { scope.actor.observe('SIGNED_IN',{user:{id:'other'}}); scope.actor.observe('SIGNED_IN',{user:{id:'u'}}); }
      fake.rpc.booking_info_pending = () => true;
      app.rerender(scopedBooking({...scope,epoch:scope.actor.version()}));
      await screen.findByRole('button', { name:'Понятно' });
    }
    await act(async () => pending.ok(true));
    expect(fake.rpcCalls('booking_info_seen')).toHaveLength(0);
    if (mode !== 'unmount') expect(note()).toBeVisible();
  });

  it('a late successful acknowledgement from a prior account epoch cannot close the new banner', async () => {
    const scope = bannerScope();
    const app = render(scopedBooking(scope));
    const reply = deferred<unknown>();
    fake.rpc.booking_info_seen = () => reply.promise;
    await clickAck();
    await waitFor(() => expect(fake.rpcCalls('booking_info_seen')).toHaveLength(1));
    scope.actor.observe('SIGNED_IN',{user:{id:'other'}});
    scope.actor.observe('SIGNED_IN',{user:{id:'u'}});
    app.rerender(scopedBooking({...scope,epoch:scope.actor.version()}));
    await screen.findByRole('button', { name:'Понятно' });
    await act(async () => reply.ok(null));
    expect(note()).toBeVisible();
    expect(fake.rpcCalls('booking_info_seen')).toHaveLength(1);
  });

  it('stale pending=true from an ordinary reload cannot restore a confirmed banner', async () => {
    const ack = deferred<unknown>(), oldRead = deferred<unknown>();
    fake.rpc.booking_info_seen = () => ack.promise;
    const scope = bannerScope();
    render(scopedBooking(scope));
    await clickAck();
    await waitFor(() => expect(fake.rpcCalls('booking_info_seen')).toHaveLength(1));
    fake.rpc.booking_info_pending = () => oldRead.promise;
    // Synthetic ordinary booking reload while the separate banner write waits.
    fireEvent.click(screen.getByRole('button', { name:signupBtn }));
    await waitFor(() => expect(fake.rpcCalls('booking_info_pending')).toHaveLength(4));
    await act(async () => ack.ok(null));
    expect(note()).toBeNull();
    await act(async () => oldRead.ok(true));
    expect(note()).toBeNull();
    expect(fake.rpcCalls('booking_info_seen')).toHaveLength(1);
    expect(fake.rpcCalls('booking_signup')).toHaveLength(1);
  });

  const clubA = '00000000-0000-4000-8000-000000000001';
  const clubB = '00000000-0000-4000-8000-000000000002';

  it('optional authoritative club check never holds normal booking rendering', async () => {
    const held = fake.hold('users');
    render(scopedBooking(bannerScope()));
    expect(await screen.findByRole('button',{name:signupBtn})).toBeEnabled();
    expect(note()).toBeNull();
    await act(async () => held.release());
    expect(await screen.findByRole('button',{name:'Понятно'})).toBeEnabled();
    expect(fake.rpcCalls('booking_info_seen')).toHaveLength(0);
  });

  it.each([null,clubA])('known current club %s is compared before ACK; a new club cannot inherit the old acknowledgement', async original => {
    fake.db.users=[{id:'u',club_id:original}];
    render(scopedBooking(bannerScope()));
    await screen.findByRole('button',{name:'Понятно'});
    fake.db.users=[{id:'u',club_id:clubB}];
    await clickAck();
    expect(await screen.findByRole('alert')).toHaveTextContent(tr('Не удалось подтвердить вход. Закройте приложение и откройте его заново.'));
    expect(fake.rpcCalls('booking_info_seen')).toHaveLength(0);
    expect(screen.queryByRole('button',{name:'Понятно'})).toBeNull();
  });

  it('club change while the fresh pinned pending check waits cannot write new club timestamp', async () => {
    fake.db.users=[{id:'u',club_id:clubA}];
    render(scopedBooking(bannerScope()));
    await screen.findByRole('button',{name:'Понятно'});
    const fresh=deferred<unknown>();
    fake.rpc.booking_info_pending=()=>fresh.promise;
    await clickAck();
    await waitFor(()=>expect(fake.rpcCalls('booking_info_pending')).toHaveLength(3));
    fake.db.users=[{id:'u',club_id:clubB}];
    await act(async()=>fresh.ok(true));
    expect(await screen.findByRole('alert')).toHaveTextContent(tr('Не удалось подтвердить вход. Закройте приложение и откройте его заново.'));
    expect(fake.rpcCalls('booking_info_seen')).toHaveLength(0);
  });

  it('club changed during already-sent ACK keeps result unconfirmed and requires reopening', async () => {
    fake.db.users=[{id:'u',club_id:clubA}];
    render(scopedBooking(bannerScope()));
    const ack=deferred<unknown>();
    fake.rpc.booking_info_seen=()=>ack.promise;
    await clickAck();
    await waitFor(()=>expect(fake.rpcCalls('booking_info_seen')).toHaveLength(1));
    fake.db.users=[{id:'u',club_id:clubB}];
    await act(async()=>ack.ok(null));
    expect(await screen.findByRole('alert')).toHaveTextContent(tr('Не удалось подтвердить вход. Закройте приложение и откройте его заново.'));
    expect(fake.rpcCalls('booking_info_seen')).toHaveLength(1);
    expect(note()).toBeNull();
  });

  it.each([{id:'u'}, {id:'u',club_id:'malformed'}, {id:'different',club_id:clubA}])('unknown/malformed own club is not a legacy null and cannot acknowledge', async row => {
    const scope=bannerScope();
    fake.db.users=[row];
    render(scopedBooking(scope));
    expect(await screen.findByRole('alert')).toHaveTextContent(tr('Не удалось загрузить данные'));
    expect(note()).toBeNull();
    expect(fake.rpcCalls('booking_info_seen')).toHaveLength(0);
    fake.db.users=[{id:'u',club_id:null}];
    fireEvent.click(screen.getByRole('button',{name:'Повторить'}));
    expect(await screen.findByRole('button',{name:'Понятно'})).toBeEnabled();
    expect(fake.rpcCalls('booking_info_seen')).toHaveLength(0);
  });


  it('all new scope/ack requests use the verified token and only the own minimal club projection', async () => {
    const readLog: string[][] = [], headers: string[][] = [], signals: AbortSignal[] = [];
    // The test alias is the in-memory builder, not the SDK overloads.
    const transport = supabase as any;
    const fromReal = transport.from.bind(transport), rpcReal = transport.rpc.bind(transport);
    vi.spyOn(transport,'from').mockImplementation((table: unknown) => {
      const q=fromReal(table);
      if (table==='users') {
        const select=q.select.bind(q), header=q.setHeader.bind(q), signal=q.abortSignal.bind(q);
        q.select=(columns:string)=>{readLog.push([String(table),columns]);return select(columns);};
        q.setHeader=(name:string,value:string)=>{headers.push([String(table),name,value]);return header(name,value);};
        q.abortSignal=(s:AbortSignal)=>{signals.push(s);return signal(s);};
      }
      return q;
    });
    vi.spyOn(transport,'rpc').mockImplementation((name:unknown,args?:unknown)=>{
      const q=rpcReal(name,args);
      if (name==='booking_info_pending'||name==='booking_info_seen') {
        const header=q.setHeader.bind(q), signal=q.abortSignal.bind(q);
        q.setHeader=(n:string,v:string)=>{headers.push([String(name),n,v]);return header(n,v);};
        q.abortSignal=(s:AbortSignal)=>{signals.push(s);return signal(s);};
      }
      return q;
    });
    fake.db.users=[{id:'u',club_id:clubA,private_field:'not read'}];
    render(scopedBooking(bannerScope()));
    await clickAck();
    await waitFor(()=>expect(note()).toBeNull());
    expect(readLog).toEqual(Array.from({length:5},()=>['users','id, club_id']));
    expect(headers.filter(h=>h[0]==='booking_info_seen')).toEqual([['booking_info_seen','Authorization','Bearer test-token']]);
    expect(headers.filter(h=>h[0]==='booking_info_pending')).toHaveLength(2);
    expect(headers.every(h=>h[1]==='Authorization'&&h[2]==='Bearer test-token')).toBeTruthy();
    expect(signals).toHaveLength(8);
    expect(signals.every(s=>s instanceof AbortSignal)).toBeTruthy();
    expect(fake.calls.filter(c=>c.kind!=='rpc')).toEqual([]);
  });


  it('pending banner may never answer but ordinary booking controls are already usable', async () => {
    const held=deferred<unknown>();
    fake.rpc.booking_info_pending=()=>held.promise;
    render(scopedBooking(bannerScope()));
    expect(await screen.findByRole('button',{name:signupBtn})).toBeEnabled();
    expect(screen.queryByRole('status',{name:'Загрузка'})).toBeNull();
    expect(note()).toBeNull();
    expect(fake.rpcCalls('booking_info_seen')).toHaveLength(0);
    await act(async()=>held.ok({error:{message:'offline'}}));
    expect(screen.getByRole('button',{name:signupBtn})).toBeEnabled();
    expect(note()).toBeNull();
    expect(screen.queryByText('offline')).toBeNull();
  });

  it('initial optional read from a retired account cannot expose the notice after A→B→A', async () => {
    const held=deferred<unknown>();
    fake.rpc.booking_info_pending=()=>held.promise;
    const scope=bannerScope();
    const app=render(scopedBooking(scope));
    await screen.findByRole('button',{name:signupBtn});
    expect(fake.rpcCalls('booking_info_pending')).toHaveLength(1);
    scope.actor.observe('SIGNED_IN',{user:{id:'other'}});
    scope.actor.observe('SIGNED_IN',{user:{id:'u'}});
    fake.rpc.booking_info_pending=()=>false;
    app.rerender(scopedBooking({...scope,epoch:scope.actor.version()}));
    await screen.findByRole('button',{name:signupBtn});
    await act(async()=>held.ok(true));
    expect(note()).toBeNull();
    expect(fake.rpcCalls('booking_info_seen')).toHaveLength(0);
    expect(fake.rpcCalls('booking_info_pending')).toHaveLength(2);
  });

});
