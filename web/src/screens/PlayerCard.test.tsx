import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEBT_START } from '../lib/debtSeason';
import { fake, supabase } from '../test/fakeSupabase';
import { mockShellAuth } from '../test/shellAuth';
import { CashTestScope } from '../test/cashScope';
import { createPlayerCardMemoScope } from '../lib/playerCardMemo';
import PlayerCard from './PlayerCard';
import App from '../App';

const player = { id: 'p1', full_name: 'Иванов Петр', first_name: null, last_name: null, primary_position: null, jersey_number: null, jersey_team: null, jersey_season_start: null, birth_date: '2017-03-10', group_id: 'g1', status: 'active' as const, external_id: 'KS-001', group_name: 'U9-A' };
function seed() {
  fake.db.players = [{ id: 'p1', created_at: '2026-09-01T00:00:00Z', ends_on: null, external_id: 'KS-0001' }]; // строка игрока обязательна: без нее карточка показывает ошибку (0248)
  fake.db.prices = [{ group_id: null, kind: 'subscription', amount: 165, valid_from: '2026-09-01', valid_to: null }];
  fake.db.payments = [];
  fake.db.subscriptions = [];
  fake.db.individual_bookings = [
    { session_id: 'i1', player_id: 'p1', amount: 50, paid: false, attended: true, individual_sessions: { starts_at: '2026-10-10T12:00:00', goalkeepers: true, topic: 'Ловля' } },
    { session_id: 'i2', player_id: 'p2', amount: 50, paid: false, attended: null, individual_sessions: { starts_at: '2026-10-11T12:00:00', goalkeepers: false, topic: null } },
  ];
  fake.db.extra_bookings = [{ session_id: 'e1', player_id: 'p1', paid: true, paid_amount: 20, attended: null, extra_sessions: { starts_on: '2026-10-15', amount: 20, place: 'Зал' } }];
  fake.db.equipment_orders = [{ id: 'o1', player_id: 'p1', ordered_on: '2026-09-10', total: 160, paid: 100, installment: true, number: '7', equipment_order_lines: [{ kit: 'Форма', size: '128', quantity: 1 }, { kit: 'Куртка', size: '128', quantity: 1 }], equipment_issues: [{ kit: 'Форма', issued_on: '2026-09-20' }] }];
  fake.db.match_players = [
    { match_id: 'm1', player_id: 'p1', played: true, goals: 2, matches: { played_on: '2026-10-05', team: 'U9-A', opponent: 'Динамо', goals_for: 3, goals_against: 1 } },
    { match_id: 'm2', player_id: 'p1', played: false, goals: 0, matches: { played_on: '2026-10-12', team: 'U9-A', opponent: 'Другие', goals_for: 0, goals_against: 0 } },
  ];
  fake.db.points_ledger = [
    { id: 'l1', player_id: 'p1', points: 2, event_date: '2026-10-05', source_type: 'match', reason_code: 'match', components: { result: 'win', base: 2, goals: 0, best: 0 }, status: 'active' },
    { id: 'l2', player_id: 'p1', points: 3, event_date: '2026-10-06', source_type: 'group_session', reason_code: 'attended', components: { class: 'regular', base: 3 }, status: 'active' },
  ];
}
const open = (name: string) => fireEvent.click(screen.getByRole('tab', { name }));

describe('карточка игрока: фото (К2, Ф2.9)', () => {
  it('есть фото: вместо кружка с инициалами показано фото', async () => {
    seed();
    fake.rpc.player_photo_get = () => ({ photo: 'AAAA', can_edit: false });
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
    const img = await screen.findByAltText('Фото игрока');
    expect(img.getAttribute('src')).toBe('data:image/jpeg;base64,AAAA');
  });

  it('нет фото или ошибка чтения: прежний кружок, экран работает', async () => {
    seed();
    fake.rpc.player_photo_get = () => ({ error: { message: 'сбой' } });
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
    expect(await screen.findByText(/Сентябрь 2026/)).toBeInTheDocument();
    expect(screen.queryByAltText('Фото игрока')).toBeNull();
    expect(screen.getByText('ИП')).toBeInTheDocument();
  });
});

describe('карточка игрока: вкладки', () => {
  it('абонемент начинается с DEBT_START; августа нет', async () => {
    seed();
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
    expect(await screen.findByText(/Сентябрь 2026/)).toBeInTheDocument();
    expect(screen.queryByText(/Август 2026/)).toBeNull();
  });

  it('«Занятия»: индивидуальные и допы игрока по датам, чужие записи не попадают', async () => {
    seed();
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
    open('Занятия');
    expect(await screen.findByText(/10.10.2026 · Вратари/)).toBeInTheDocument();
    expect(screen.getByText(/15.10.2026 · Дополнительная тренировка/)).toBeInTheDocument();
    expect(screen.queryByText(/11.10.2026/)).not.toBeInTheDocument();
    expect(screen.getByText('Всего: 2 · не оплачено: 1')).toBeInTheDocument();
  });

  it('«Экипировка»: заказ, оплата и выдача', async () => {
    seed();
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
    open('Экипировка');
    expect(await screen.findByText('Форма + Куртка')).toBeInTheDocument();
    expect(screen.getByText('100 ₾ из 160 ₾')).toBeInTheDocument();
    expect(screen.getByText('Выдано: 1 из 2')).toBeInTheDocument();
  });

  it('#471 Ф9: отмененный заказ подписан «Отменен», долгом не считается', async () => {
    seed();
    (fake.db.equipment_orders as Record<string, unknown>[]).push({ id: 'o9', player_id: 'p1', ordered_on: '2026-09-12', total: 300, paid: 50, installment: false, number: '9', status: 'cancelled', equipment_order_lines: [{ kit: 'Дождевик', size: '140', quantity: 1 }], equipment_issues: [] });
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
    open('Экипировка');
    expect(await screen.findByText('Отменен, оплачено 50 ₾')).toBeInTheDocument();
    expect(screen.getByText('Номер игрока:')).toHaveTextContent('7'); // номер отмененного заказа не берется
    expect(screen.getByText('100 ₾ из 160 ₾')).toBeInTheDocument();
  });

  it('«Матчи»: сыгранные матчи, счет и голы', async () => {
    seed();
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
    open('Матчи');
    expect(await screen.findByText(/05.10.2026 · U9-A — Динамо/)).toBeInTheDocument();
    expect(screen.getByText('3:1')).toBeInTheDocument();
    expect(screen.getByText('Матчей: 1 · голов: 2')).toBeInTheDocument();
    expect(screen.queryByText(/Другие/)).not.toBeInTheDocument(); // не играл и без голов
  });

  it('«Баллы»: только новый журнал, сумма накопленных баллов', async () => {
    seed();
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
    open('Баллы');
    expect(await screen.findByText('Всего накоплено: 5 баллов')).toBeInTheDocument();
  });

  it('«К оплате» встроен в карточку: долг по абонементу и экипировке', async () => {
    seed();
    Object.assign(fake.db.players[0], { pay_mode: 'subscription', pay_mode_from: null, pay_mode_until: null, status: 'active' });
    fake.db.groups = [{ id: 'g1', name: 'U9-A', has_subscription: null }];
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />, { wrapper: CashTestScope });
    open('К оплате');
    expect(await screen.findByText(/к оплате:/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Экипировка' })).toBeInTheDocument();
    expect(screen.getByText(/Внесено 100 ₾ из 160 ₾/)).toBeInTheDocument();
  });

  it('«К оплате»: форма оплаты вратарской занимает всю ширину, способ не прижат к краю', async () => {
    seed();
    Object.assign(fake.db.players[0], { pay_mode: 'subscription', pay_mode_from: null, pay_mode_until: null, status: 'active' });
    fake.db.groups = [{ id: 'g1', name: 'U9-A', has_subscription: null }];
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />, { wrapper: CashTestScope });
    open('К оплате');
    const card = (await screen.findByText(/Вратари/)).closest('.ks-card') as HTMLElement;
    fireEvent.click(within(card).getByRole('button', { name: 'Принять оплату' }));
    const field = within(card).getByLabelText('Способ').closest('.field') as HTMLElement;
    expect(field.parentElement?.querySelector('span:empty')).toBeNull();
  });

  it('«Баллы»: без начислений в новом журнале показывает «Баллов пока нет»', async () => {
    seed();
    fake.db.points_ledger = [];
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
    open('Баллы');
    expect(await screen.findByText('Баллов пока нет')).toBeInTheDocument();
  });
});

describe('вкладка «Посещаемость» в карточке (#924, Т2.1, Т2.11)', () => {
  it('вкладка есть рядом с «Занятия»; ничего не грузится, пока ее не открыли; «Занятия» с оплатами не изменилась', async () => {
    seed();
    fake.rpc.player_training_history = () => [{ day: '2026-11-03', starts_at: '15:00:00', kind: 'group', title: 'Групповая тренировка', group_name: 'U9-A', status: 'present' }];
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
    const tabs = within(screen.getByRole('tablist', { name: 'Раздел карточки' })).getAllByRole('tab').map(t => t.textContent);
    expect(tabs.indexOf('Посещаемость')).toBe(tabs.indexOf('Занятия') + 1);
    expect(fake.rpcCalls('player_training_history')).toEqual([]);
    open('Занятия');
    expect(await screen.findByText(/Вратари/)).toBeInTheDocument();
    expect(fake.rpcCalls('player_training_history')).toEqual([]);
    open('Посещаемость');
    expect(await screen.findByRole('list', { name: 'Тренировки' })).toBeInTheDocument();
    expect((fake.rpcCalls('player_training_history')[0] as { p: string }).p).toBe(player.id);
  });
});

describe('правка 7: группа без абонемента', () => {
  it('«Индивидуальные / Вратарские»: вкладка «Абонемент» без долга и кнопок оплаты, с пояснением', async () => {
    seed();
    render(<PlayerCard player={{ ...player, group_name: ' Индивидуальные / вратарские ' }} onBack={() => {}} onEdit={() => {}} />);
    expect(await screen.findByText(/У этой группы нет абонемента/)).toBeInTheDocument();
    expect(screen.queryByText(/Сентябрь 2026/)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Внести платеж' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Закрыть без оплаты' })).toBeNull();
  });
  it('обычная группа: абонемент как раньше', async () => {
    seed();
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
    expect(await screen.findByText(/Сентябрь 2026/)).toBeInTheDocument();
    expect(screen.queryByText(/У этой группы нет абонемента/)).toBeNull();
  });
});

describe('visibleMonths', () => {
  it('история начинается с месяца прихода игрока', async () => {
    const { visibleMonths } = await import('./PlayerCard');
    const ms = ['2027-01-01', '2026-12-01', '2026-11-01', '2026-10-01', '2026-09-01'];
    expect(visibleMonths(ms, '2026-12-01')).toEqual(['2027-01-01', '2026-12-01']);
    expect(visibleMonths(ms, '2026-09-01')).toEqual(ms);
  });
});

describe('месяцы ушедшего игрока', () => {
  it('после последнего абонемента или платежа месяцы не показываются', async () => {
    const { visibleMonths, lastMonth } = await import('./PlayerCard');
    const ms = ['2026-12-01', '2026-11-01', '2026-10-01', '2026-09-01'];
    const end = lastMonth(['2026-09-01'], [{ month: '2026-09-01' }], '2026-09-01');
    expect(end).toBe('2026-09-01');
    expect(visibleMonths(ms, '2026-09-01', end)).toEqual(['2026-09-01']);
    expect(visibleMonths(ms, '2026-09-01', null)).toEqual(ms);
  });
});

describe('карточка игрока на паузе', () => {
  it('месяцы после начала паузы без платежей не рисуются', async () => {
    seed();
    fake.db.payments = [{ amount: 165, paid_on: '2026-09-05', pay_month: '2026-09-01' }];
    fake.db.player_status_log = [{ player_id: 'p1', status: 'paused', on_date: '2026-09-30', created_at: '2026-11-02T17:00:00Z' }];
    render(<PlayerCard player={{ ...player, status: 'paused' }} onBack={() => {}} onEdit={() => {}} />);
    expect(await screen.findByText(/Сентябрь 2026/)).toBeInTheDocument();
    expect(screen.queryByText(/Октябрь 2026/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Ноябрь 2026/)).not.toBeInTheDocument();
  });
});

describe('карточка ушедшего игрока', () => {
  it('месяцы после ухода без платежей не рисуются, даже если строка абонемента есть', async () => {
    seed();
    fake.db.players = [{ id: 'p1', created_at: '2026-09-01T00:00:00Z', ends_on: '2026-09-30' }];
    fake.db.payments = [{ amount: 165, paid_on: '2026-09-05', pay_month: '2026-09-01' }];
    fake.db.subscriptions = [{ player_id: 'p1', month: '2026-10-01', group_id: 'g1', discount: false, written_off: false }];
    render(<PlayerCard player={{ ...player, status: 'inactive' }} onBack={() => {}} onEdit={() => {}} />);
    expect(await screen.findByText(/Сентябрь 2026/)).toBeInTheDocument();
    expect(screen.queryByText(/Октябрь 2026/)).not.toBeInTheDocument();
  });
});

describe('firstMonth', () => {
  it('платеж и его отмена не открывают месяц', async () => {
    const { firstMonth } = await import('./PlayerCard');
    const pays = [{ amount: 130, month: '2026-10-01' }, { amount: -130, month: '2026-10-01' }, { amount: 130, month: '2026-11-01' }];
    expect(firstMonth([], pays, '2026-11-01', DEBT_START)).toBe('2026-11-01');
    expect(firstMonth([], [{ amount: 130, month: '2026-10-01' }], '2026-11-01', DEBT_START)).toBe('2026-10-01');
    expect(firstMonth([], [], null, DEBT_START)).toBe(DEBT_START);
  });
});

// Условия приемки: docs/PAY_PER_VISIT_ACCEPTANCE.md, п. 14
describe('карточка игрока «Платит за визит»', () => {
  it('вкладка «Абонемент»: месяцы с месяца начала скрыты, есть пояснение; месяцы до начала остаются', async () => {
    seed();
    fake.db.players = [{ id: 'p1', pay_mode: 'per_visit', pay_mode_from: '2026-10-05' }];
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
    expect(await screen.findByText(/Сентябрь 2026/)).toBeInTheDocument();
    expect(screen.getByText(/игрок платит за визит: абонемент не начисляется/)).toBeInTheDocument();
    expect(screen.queryByText(/Октябрь 2026/)).toBeNull();
    expect(screen.queryByText(/Декабрь 2026/)).toBeNull();
    expect(screen.getAllByRole('button', { name: 'Закрыть без оплаты' })).toHaveLength(1); // только сентябрь (до начала)
  });
});

// 0248: новый игрок не считается до даты добавления (docs/PLAYER_ADDED_DATE_ACCEPTANCE.md, п. 4)
describe('карточка нового игрока (добавлен в приложении)', () => {
  it('ложные строки абонементов за месяцы до добавления не рисуются; месяц с платежом и месяц добавления рисуются', async () => {
    seed();
    fake.db.players = [{ id: 'p1', created_at: '2026-11-15T10:00:00Z', ends_on: null, external_id: null }];
    fake.db.subscriptions = [
      { player_id: 'p1', month: '2026-10-01', group_id: 'g1', discount: false, written_off: false },
      { player_id: 'p1', month: '2026-11-01', group_id: 'g1', discount: false, written_off: false },
    ];
    fake.db.payments = [];
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
    expect(await screen.findByText(/Ноябрь 2026/)).toBeInTheDocument();
    expect(screen.queryByText(/Октябрь 2026/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Сентябрь 2026/)).not.toBeInTheDocument();
  });
  it('игрок из импорта (external_id): строки абонементов задают начало истории, как раньше', async () => {
    seed();
    fake.db.players = [{ id: 'p1', created_at: '2026-11-15T10:00:00Z', ends_on: null, external_id: 'KS-0001' }];
    fake.db.subscriptions = [{ player_id: 'p1', month: '2026-10-01', group_id: 'g1', discount: false, written_off: false }];
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
    expect(await screen.findByText(/Октябрь 2026/)).toBeInTheDocument();
  });
  it('новый игрок: месяц до добавления с платежом остается', async () => {
    seed();
    fake.db.players = [{ id: 'p1', created_at: '2026-11-15T10:00:00Z', ends_on: null, external_id: null }];
    fake.db.payments = [{ player_id: 'p1', amount: 165, paid_on: '2026-10-05', pay_month: '2026-10-01' }];
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
    expect(await screen.findByText(/Октябрь 2026/)).toBeInTheDocument();
  });
});

describe('карточка нового игрока: ошибка загрузки даты добавления', () => {
  it('при ошибке запроса players карточка показывает ошибку и не рисует старые месяцы по строкам абонементов', async () => {
    seed();
    fake.db.players = [{ id: 'p1', created_at: '2026-11-15T10:00:00Z', ends_on: null, external_id: null }];
    fake.db.subscriptions = [{ player_id: 'p1', month: '2026-10-01', group_id: 'g1', discount: false, written_off: false }];
    fake.errors.players = 'players недоступны';
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
    expect(await screen.findByText('Не удалось загрузить игрока')).toBeInTheDocument();
    expect(screen.queryByText(/Октябрь 2026/)).not.toBeInTheDocument();
    fake.errors = {};
  });
});

describe('карточка: нет строки игрока', () => {
  it('maybeSingle дает data: null без ошибки: карточка показывает ошибку и не рисует старые месяцы по абонементам', async () => {
    seed();
    fake.db.players = [];
    fake.db.subscriptions = [{ player_id: 'p1', month: '2026-10-01', group_id: 'g1', discount: false, written_off: false }];
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
    expect(await screen.findByText('Не удалось загрузить игрока')).toBeInTheDocument();
    expect(screen.queryByText(/Октябрь 2026/)).not.toBeInTheDocument();
  });
});

describe('карточка гостя с датой вступления (0255)', () => {
  it('гость с joined_on: месяцы раньше месяца вступления без платежей не рисуются, месяц вступления и платеж остаются', async () => {
    seed();
    fake.db.players = [{ id: 'p1', created_at: '2026-10-26T12:00:00Z', ends_on: null, external_id: 'GUEST-RAK-DORIAN', joined_on: '2026-12-03' }];
    fake.db.subscriptions = [];
    fake.db.payments = [{ player_id: 'p1', amount: 165, paid_on: '2026-12-05', pay_month: '2026-12-01' }];
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
    expect(await screen.findByText(/Декабрь 2026/)).toBeInTheDocument();
    expect(screen.queryByText(/Ноябрь 2026/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Октябрь 2026/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Сентябрь 2026/)).not.toBeInTheDocument();
  });
  it('гость без joined_on: ограничения нет, как раньше (история с сентября)', async () => {
    seed();
    fake.db.players = [{ id: 'p1', created_at: '2026-10-26T12:00:00Z', ends_on: null, external_id: 'GUEST-RAK-DORIAN', joined_on: null }];
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
    expect(await screen.findByText(/Сентябрь 2026/)).toBeInTheDocument();
  });
});

describe('импортный игрок с датой начала из старого приложения (starts_on)', () => {
  const card = (row: object, subs: string[] = [], pays: object[] = []) => {
    seed();
    fake.db.players = [{ id: 'p1', created_at: '2026-09-20T12:00:00Z', ends_on: null, external_id: 'KS-0001', joined_on: null, ...row }];
    fake.db.subscriptions = subs.map(month => ({ player_id: 'p1', month, group_id: 'g1', discount: false, written_off: false }));
    fake.db.payments = pays;
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
  };
  it('занимался с 07.10: сентябрь без строки и платежа долгом не рисуется, октябрь остается', async () => {
    card({ starts_on: '2026-10-07' }, ['2026-10-01', '2026-11-01']);
    expect(await screen.findByText(/Октябрь 2026/)).toBeInTheDocument();
    expect(screen.queryByText(/Сентябрь 2026/)).toBeNull();
  });
  it('строка абонемента за более ранний месяц остается видна', async () => {
    card({ starts_on: '2026-10-07' }, ['2026-09-01', '2026-10-01']);
    expect(await screen.findByText(/Сентябрь 2026/)).toBeInTheDocument();
  });
  it('платеж за более ранний месяц остается виден', async () => {
    card({ starts_on: '2026-10-07' }, ['2026-10-01'], [{ player_id: 'p1', amount: 100, paid_on: '2026-09-10', pay_month: '2026-09-01' }]);
    expect(await screen.findByText(/Сентябрь 2026/)).toBeInTheDocument();
  });
  it('дата вступления из формы важнее starts_on', async () => {
    card({ starts_on: '2026-10-07', joined_on: '2026-11-02' });
    expect(await screen.findByText(/Ноябрь 2026/)).toBeInTheDocument();
    expect(screen.queryByText(/Октябрь 2026/)).toBeNull();
  });
  it('дата по умолчанию 01.09 и начало позже ухода не ограничивают историю', async () => {
    card({ starts_on: '2026-09-01' });
    expect(await screen.findByText(/Сентябрь 2026/)).toBeInTheDocument();
    const { importedStartDay } = await import('../lib/playerStatus');
    expect(importedStartDay('2026-09-01')).toBeNull();
    expect(importedStartDay('2026-11-01', '2026-10-01')).toBeNull();
    expect(importedStartDay('2026-10-07', '2026-12-01')).toBe('2026-10-07');
    expect(importedStartDay(null)).toBeNull();
  });
});

describe('следующий месяц на карточке: красный только с 22 числа', () => {
  afterEach(() => vi.useRealTimers());
  const pillOf = async (title: RegExp) => (await screen.findByText(title)).closest('.ks-card')!.querySelector('.ks-pill')!;
  it('до 22 числа «Январь 2027» без долга — нейтральная метка, текущий месяц красный', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 5, 12, 0, 0));
    seed();
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
    expect((await pillOf(/Январь 2027/)).className).not.toContain('danger');
    expect((await pillOf(/Декабрь 2026/)).className).toContain('danger');
  });
  it('с 22 числа следующий месяц красный как обычный долг', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date(2026, 11, 22, 12, 0, 0));
    seed();
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
    expect((await pillOf(/Январь 2027/)).className).toContain('danger');
  });
});

// docs/UI_PLAYER_CARD_BLINK_2026-12-18_ACCEPTANCE.md, п. 3-5
describe('карточка игрока: повторное открытие без заглушки', () => {
  it('первое открытие с заглушкой; возврат к тому же игроку показывает месяцы, тип оплаты и номер в первом кадре', async () => {
    seed();
    const scope = createPlayerCardMemoScope('u', 'fixture-club');
    fake.db.players = [{ id: 'p1', created_at: '2026-09-01T00:00:00Z', ends_on: null, external_id: 'KS-0001', pay_mode: 'subscription', pay_mode_from: null }];
    const first = render(<PlayerCard memoScope={scope} playerClubId="fixture-club" player={player} onBack={() => {}} onEdit={() => {}} />);
    expect(screen.getByRole('status', { name: 'Загрузка' })).toBeInTheDocument();
    expect(await screen.findByText(/Сентябрь 2026/)).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Сменить на «Платит за визит»' })).toBeInTheDocument();
    expect(await screen.findByText('Номер: 7')).toBeInTheDocument();
    first.unmount();

    render(<PlayerCard memoScope={scope} playerClubId="fixture-club" player={player} onBack={() => {}} onEdit={() => {}} />);
    // первый кадр, до ответа базы: заглушки нет, страница уже полной высоты
    expect(screen.queryByRole('status', { name: 'Загрузка' })).toBeNull();
    expect(screen.getByText(/Сентябрь 2026/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Сменить на «Платит за визит»' })).toBeInTheDocument();
    expect(screen.getByText('Номер: 7')).toBeInTheDocument();
    expect(document.querySelector('main.page')).toHaveClass('ks-calm');
  });

  it('свежие данные заменяют запомненные тихо', async () => {
    seed();
    const scope = createPlayerCardMemoScope('u', 'fixture-club');
    const first = render(<PlayerCard memoScope={scope} playerClubId="fixture-club" player={player} onBack={() => {}} onEdit={() => {}} />);
    expect(await screen.findByText(/Сентябрь 2026/)).toBeInTheDocument();
    first.unmount();
    fake.db.equipment_orders = [{ id: 'o2', player_id: 'p1', ordered_on: '2026-11-10', total: 160, paid: 160, installment: false, number: '9', equipment_order_lines: [], equipment_issues: [] }];
    render(<PlayerCard memoScope={scope} playerClubId="fixture-club" player={player} onBack={() => {}} onEdit={() => {}} />);
    expect(screen.getByText('Номер: 7')).toBeInTheDocument();
    expect(await screen.findByText('Номер: 9')).toBeInTheDocument();
  });

  it('другой игрок не берет запомненное чужой карточки: заглушка', async () => {
    seed();
    const scope = createPlayerCardMemoScope('u', 'fixture-club');
    const first = render(<PlayerCard memoScope={scope} playerClubId="fixture-club" player={player} onBack={() => {}} onEdit={() => {}} />);
    expect(await screen.findByText(/Сентябрь 2026/)).toBeInTheDocument();
    first.unmount();
    render(<PlayerCard memoScope={scope} playerClubId="fixture-club" player={{ ...player, id: 'p2', full_name: 'Другой Игрок' }} onBack={() => {}} onEdit={() => {}} />);
    expect(screen.getByRole('status', { name: 'Загрузка' })).toBeInTheDocument();
    expect(screen.queryByText('Номер: 7')).toBeNull();
  });

  it('ошибка обновления при запомненных данных показывает экран ошибки с повтором, как раньше', async () => {
    seed();
    const scope = createPlayerCardMemoScope('u', 'fixture-club');
    const first = render(<PlayerCard memoScope={scope} playerClubId="fixture-club" player={player} onBack={() => {}} onEdit={() => {}} />);
    expect(await screen.findByText(/Сентябрь 2026/)).toBeInTheDocument();
    first.unmount();
    fake.db.players = [];
    render(<PlayerCard memoScope={scope} playerClubId="fixture-club" player={player} onBack={() => {}} onEdit={() => {}} />);
    expect(await screen.findByText('Не удалось загрузить игрока')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Повторить' })).toBeInTheDocument();
  });
});

it('не публикует карточку, если отложенная загрузка завершилась после ухода с экрана', async () => {
  seed();
  const scope = createPlayerCardMemoScope('u', 'fixture-club');
  const write = vi.spyOn(scope, 'write');
  const held = fake.hold('prices');
  const first = render(<PlayerCard player={player} memoScope={scope} playerClubId="fixture-club" onBack={() => {}} onEdit={() => {}} />);
  await waitFor(() => expect(fake.holds.prices).toHaveLength(0));
  write.mockClear();
  first.unmount();
  await act(async () => { held.release(); });
  expect(write).not.toHaveBeenCalled();
});

function seedContact() {
  seed();
  fake.user = { id: 'u' };
  fake.db.users = [{ id: 'u', club_id: 'fixture-club', is_admin: true, chosen_role: null }];
  fake.db.players[0].club_id = 'fixture-club';
}

describe('ручной Telegram родителя в реестре (#699)', () => {
  it('создает ручной контакт после явного подтверждения; актуальный адрес запрашивает при открытии', async () => {
    seedContact();
    const telegramOpen = vi.fn();
    vi.stubGlobal('Telegram', { WebApp: { openTelegramLink: telegramOpen } });
    try {
      fake.rpc.player_manual_telegram_contact = (a: { p_action: string }) => a.p_action === 'status' ? { club_id: 'fixture-club', state: 'missing', source_version: '0'.repeat(64) }
        : a.p_action === 'confirm' ? { club_id: 'fixture-club', state: 'ready', canRevoke: true } : { club_id: 'fixture-club', state: 'ready', canRevoke: true, username: 'SyntheticParent' };
      render(<PlayerCard memoScope={createPlayerCardMemoScope('u', 'fixture-club')} playerClubId="fixture-club" player={player} onBack={() => {}} onEdit={() => {}} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Указать контакт' }));
      fireEvent.change(await screen.findByLabelText('Имя пользователя личного Telegram'), { target: { value: '@SyntheticParent' } });
      const save = screen.getByRole('button', { name: 'Сохранить контакт' });
      expect(save).toBeDisabled();
      fireEvent.click(screen.getByRole('checkbox'));
      fireEvent.click(save);
      fireEvent.click(await screen.findByRole('button', { name: 'Написать в Telegram' }));
      await screen.findByText(/внесен администратором/);
      expect(fake.rpcCalls('player_manual_telegram_contact')).toEqual([
        { p_player: 'p1', p_club: 'fixture-club', p_action: 'status' },
        { p_player: 'p1', p_club: 'fixture-club', p_action: 'status' },
        { p_player: 'p1', p_club: 'fixture-club', p_action: 'confirm', p_username: '@SyntheticParent', p_confirmed: true, p_source_version: '0'.repeat(64) },
        { p_player: 'p1', p_club: 'fixture-club', p_action: 'open' },
      ]);
      expect(telegramOpen).toHaveBeenCalledExactlyOnceWith('https://t.me/SyntheticParent');
    } finally { vi.unstubAllGlobals(); }
  });

  it('не открывает Telegram, если согласие отозвали между показом кнопки и нажатием', async () => {
    seedContact();
    const telegramOpen = vi.fn();
    vi.stubGlobal('Telegram', { WebApp: { openTelegramLink: telegramOpen } });
    try {
      fake.rpc.player_manual_telegram_contact = (a: { p_action: string }) => a.p_action === 'status'
        ? { club_id: 'fixture-club', state: 'ready', canRevoke: true } : { club_id: 'fixture-club', state: 'blocked', canRevoke: true };
      render(<PlayerCard memoScope={createPlayerCardMemoScope('u', 'fixture-club')} playerClubId="fixture-club" player={player} onBack={() => {}} onEdit={() => {}} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Написать в Telegram' }));
      expect(await screen.findByText(/проверьте согласие/)).toBeVisible();
      expect(telegramOpen).not.toHaveBeenCalled();
      expect(screen.queryByRole('button', { name: 'Написать в Telegram' })).not.toBeInTheDocument();
    } finally { vi.unstubAllGlobals(); }
  });

  it('без группы не открывает диалог и позволяет только отозвать ранее сохраненный контакт', async () => {
    seedContact();
    fake.rpc.player_manual_telegram_contact = (a: { p_action: string }) => a.p_action === 'status'
      ? { club_id: 'fixture-club', state: 'withdraw_only', canRevoke: true } : { club_id: 'fixture-club', state: 'revoked' };
    render(<PlayerCard memoScope={createPlayerCardMemoScope('u', 'fixture-club')} playerClubId="fixture-club" player={{ ...player, group_id: null, group_name: null }} onBack={() => {}} onEdit={() => {}} />);
    const revoke = await screen.findByRole('button', { name: 'Отозвать контакт' });
    expect(screen.queryByRole('button', { name: 'Написать в Telegram' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Указать контакт' })).not.toBeInTheDocument();
    fireEvent.click(revoke);
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Telegram родителя' })).not.toBeInTheDocument());
    expect(fake.rpcCalls('player_manual_telegram_contact')).toEqual([
      { p_player: 'p1', p_club: 'fixture-club', p_action: 'status' }, { p_player: 'p1', p_club: 'fixture-club', p_action: 'revoke' },
    ]);
  });

  it('при изменении источника сбрасывает старую форму и не открывает Telegram', async () => {
    seedContact();
    const telegramOpen = vi.fn();
    vi.stubGlobal('Telegram', { WebApp: { openTelegramLink: telegramOpen } });
    try {
      fake.rpc.player_manual_telegram_contact = (a: { p_action: string }) => a.p_action === 'status'
        ? { club_id: 'fixture-club', state: 'missing', source_version: '0'.repeat(64) } : { club_id: 'fixture-club', state: 'stale' };
      render(<PlayerCard memoScope={createPlayerCardMemoScope('u', 'fixture-club')} playerClubId="fixture-club" player={player} onBack={() => {}} onEdit={() => {}} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Указать контакт' }));
      fireEvent.change(await screen.findByLabelText('Имя пользователя личного Telegram'), { target: { value: 'SyntheticParent' } });
      fireEvent.click(screen.getByRole('checkbox'));
      fireEvent.click(screen.getByRole('button', { name: 'Сохранить контакт' }));
      expect(await screen.findByRole('alert')).toHaveTextContent('Контакт или согласие изменились');
      fireEvent.click(screen.getByRole('button', { name: 'Указать контакт' }));
      expect(await screen.findByLabelText('Имя пользователя личного Telegram')).toHaveValue('');
      expect(screen.getByRole('checkbox')).not.toBeChecked();
      expect(telegramOpen).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });

  it('при сетевой ошибке не использует адрес из предыдущего ответа', async () => {
    seedContact();
    const telegramOpen = vi.fn();
    vi.stubGlobal('Telegram', { WebApp: { openTelegramLink: telegramOpen } });
    try {
      fake.rpc.player_manual_telegram_contact = (a: { p_action: string }) => a.p_action === 'status'
        ? { club_id: 'fixture-club', state: 'ready', username: 'SyntheticParent' } : { error: { message: 'network' } };
      render(<PlayerCard memoScope={createPlayerCardMemoScope('u', 'fixture-club')} playerClubId="fixture-club" player={player} onBack={() => {}} onEdit={() => {}} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Написать в Telegram' }));
      expect(await screen.findByText('Не удалось проверить или сохранить контакт родителя.')).toBeVisible();
      expect(telegramOpen).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });
});

describe('ручной Telegram: защита текущего аккаунта и адреса', () => {
  it('не открывает зарезервированный Telegram путь даже при ошибочном ответе', async () => {
    seedContact();
    const openLink = vi.fn();
    vi.stubGlobal('Telegram', { WebApp: { openTelegramLink: openLink } });
    fake.rpc.player_manual_telegram_contact = (a: { p_action: string }) => a.p_action === 'status'
      ? { club_id: 'fixture-club', state: 'ready', canRevoke: true, source_version: '0'.repeat(64) }
      : { club_id: 'fixture-club', state: 'ready', canRevoke: true, username: 'share' };
    render(<PlayerCard memoScope={createPlayerCardMemoScope('u', 'fixture-club')} playerClubId="fixture-club" player={player} onBack={() => {}} onEdit={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Написать в Telegram' }));
    expect(await screen.findByText('Не удалось проверить контакт родителя. Telegram не открыт.')).toBeVisible();
    expect(openLink).not.toHaveBeenCalled();
  });

  it('не выполняет открытие с сессией другого аккаунта', async () => {
    seedContact();
    const openLink = vi.fn();
    vi.stubGlobal('Telegram', { WebApp: { openTelegramLink: openLink } });
    fake.rpc.player_manual_telegram_contact = (a: { p_action: string }) => a.p_action === 'status'
      ? { club_id: 'fixture-club', state: 'ready', canRevoke: true, source_version: '0'.repeat(64) }
      : { club_id: 'fixture-club', state: 'ready', username: 'SyntheticParent' };
    render(<PlayerCard memoScope={createPlayerCardMemoScope('u', 'fixture-club')} playerClubId="fixture-club" player={player} onBack={() => {}} onEdit={() => {}} />);
    const btn = await screen.findByRole('button', { name: 'Написать в Telegram' });
    vi.spyOn(supabase.auth, 'getSession').mockResolvedValueOnce({ data: { session: { user: { id: 'other' }, access_token: 'other-token' } }, error: null });
    fireEvent.click(btn);
    expect(await screen.findByText('Не удалось проверить или сохранить контакт родителя.')).toBeVisible();
    expect(fake.rpcCalls('player_manual_telegram_contact')).toEqual([{ p_player: 'p1', p_club: 'fixture-club', p_action: 'status' }]);
    expect(openLink).not.toHaveBeenCalled();
  });

  it('не открывает отложенный адрес после смены аккаунта A → B → A', async () => {
    seedContact();
    const auth = mockShellAuth();
    try {
      const openLink = vi.fn();
      vi.stubGlobal('Telegram', { WebApp: { openTelegramLink: openLink } });
      let release!: (v: {club_id: string; state: string; username: string}) => void;
      const pending = new Promise<{club_id: string; state: string; username: string}>(resolve => { release = resolve; });
      fake.rpc.player_manual_telegram_contact = (a: { p_action: string }) => a.p_action === 'status'
        ? { club_id: 'fixture-club', state: 'ready', canRevoke: true, source_version: '0'.repeat(64) } : pending;
      render(<PlayerCard memoScope={createPlayerCardMemoScope('u', 'fixture-club')} playerClubId="fixture-club" player={player} onBack={() => {}} onEdit={() => {}} />);
      fireEvent.click(await screen.findByRole('button', { name: 'Написать в Telegram' }));
      await waitFor(() => expect(fake.rpcCalls('player_manual_telegram_contact')).toHaveLength(2));
      await auth.change('SIGNED_IN', 'other');
      await auth.change('SIGNED_IN', 'u');
      await act(async () => release({ club_id: 'fixture-club', state: 'ready', username: 'SyntheticParent' }));
      expect(openLink).not.toHaveBeenCalled();
      expect(screen.queryByRole('button', { name: 'Написать в Telegram' })).not.toBeInTheDocument();
    } finally { auth.restore(); }
  });
});

it('actual App player route refuses a held Telegram open across A → B → A before dispatch', async () => {
  seedContact();
  fake.user = { id: 'u' };
  fake.db.clubs = [{ id: 'fixture-club', name: 'Synthetic A' }, { id: 'other-club', name: 'Synthetic B' }];
  fake.db.users = [
    { id: 'u', is_admin: true, club_id: 'fixture-club', chosen_role: null },
    { id: 'other', is_admin: true, club_id: 'other-club', chosen_role: null },
  ];
  fake.db.groups = [{ id: 'g1', name: 'U9-A', club_id: 'fixture-club' }];
  fake.db.players = [{ ...fake.db.players[0], ...player, club_id: 'fixture-club', pay_mode: 'subscription' }];
  fake.rpc.player_manual_telegram_contact = (a: { p_action: string }) => a.p_action === 'status'
    ? { club_id: 'fixture-club', state: 'ready', canRevoke: true, source_version: '0'.repeat(64) }
    : { club_id: 'fixture-club', state: 'ready', username: 'SyntheticParent' };
  const auth = mockShellAuth();
  const openLink = vi.fn();
  vi.stubGlobal('Telegram', { WebApp: { initData: '', themeParams: {}, ready: vi.fn(), expand: vi.fn(), openTelegramLink: openLink } });
  try {
    render(<App />);
    fireEvent.click(within(await screen.findByRole('navigation', { name: 'Разделы' })).getByRole('button', { name: 'Игроки' }));
    fireEvent.click(await screen.findByText(player.full_name));
    const button = await screen.findByRole('button', { name: 'Написать в Telegram' });
    let release!: (v: { data: { user: { id: string } }; error: null }) => void;
    const pending = new Promise<{ data: { user: { id: string } }; error: null }>(resolve => { release = resolve; });
    let started = false;
    const original = supabase.auth.getUser.bind(supabase);
    vi.spyOn(supabase.auth,'getUser').mockImplementation((token?: unknown) => {
      if (typeof token === 'string' && token && !started) { started = true; return pending; }
      return original(token);
    });
    fireEvent.click(button);
    await waitFor(() => expect(started).toBe(true));
    await auth.change('SIGNED_IN', 'other');
    await auth.change('SIGNED_IN', 'u');
    await act(async () => release({ data: { user: { id: 'u' } }, error: null }));
    expect(fake.rpcCalls('player_manual_telegram_contact').filter((a: { p_action: string })=>a.p_action==='open')).toHaveLength(0);
    expect(openLink).not.toHaveBeenCalled();
  } finally { auth.restore(); vi.unstubAllGlobals(); }
});

it('не запрашивает ручной контакт без подтвержденного клуба', async () => {
  seedContact();
  fake.rpc.player_manual_telegram_contact = () => ({ club_id: 'fixture-club', state: 'ready', canRevoke: true });
  render(<PlayerCard memoScope={createPlayerCardMemoScope('u', null)} playerClubId="fixture-club" player={player} onBack={() => {}} onEdit={() => {}} />);
  expect(await screen.findByText(/Сентябрь 2026/)).toBeInTheDocument();
  expect(fake.rpcCalls('player_manual_telegram_contact')).toHaveLength(0);
  expect(screen.queryByRole('button', { name: 'Написать в Telegram' })).not.toBeInTheDocument();
});

it('отклоняет открытие при той же сессии, если профиль уже в другом клубе', async () => {
  seedContact();
  const openLink = vi.fn();
  vi.stubGlobal('Telegram', { WebApp: { openTelegramLink: openLink } });
  try {
    fake.rpc.player_manual_telegram_contact = () => ({ club_id: 'fixture-club', state: 'ready', canRevoke: true, username: 'SyntheticParent' });
    render(<PlayerCard memoScope={createPlayerCardMemoScope('u','fixture-club')} playerClubId="fixture-club" player={player} onBack={() => {}} onEdit={() => {}} />);
    const btn = await screen.findByRole('button', { name: 'Написать в Telegram' });
    fake.db.users[0].club_id = 'other-club';
    fireEvent.click(btn);
    expect(await screen.findByText('Не удалось проверить или сохранить контакт родителя.')).toBeVisible();
    expect(fake.rpcCalls('player_manual_telegram_contact')).toEqual([{ p_player: 'p1', p_club: 'fixture-club', p_action: 'status' }]);
    expect(openLink).not.toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); }
});

it('actual App: same UID A → B → A cannot use contact from B returned while old route was active', async () => {
  seedContact();
  fake.db.clubs = [{ id: 'fixture-club', name: 'Synthetic A' }, { id: 'other-club', name: 'Synthetic B' }];
  fake.db.groups = [{ id: 'g1', name: 'U9-A', club_id: 'fixture-club' }];
  fake.db.players = [{ ...fake.db.players[0], ...player, club_id: 'fixture-club', pay_mode: 'subscription' }];
  const auth = mockShellAuth();
  let release!: (v: { club_id: string; state: string; username: string }) => void;
  const held = new Promise<{ club_id: string; state: string; username: string }>(resolve => { release = resolve; });
  fake.rpc.player_manual_telegram_contact = (a: { p_action: string }) => a.p_action === 'status'
    ? { club_id: 'fixture-club', state: 'ready', canRevoke: true }
    : held;
  const openLink = vi.fn();
  vi.stubGlobal('Telegram', { WebApp: { initData: '', themeParams: {}, ready: vi.fn(), expand: vi.fn(), openTelegramLink: openLink } });
  try {
    render(<App />);
    fireEvent.click(within(await screen.findByRole('navigation', { name: 'Разделы' })).getByRole('button', { name: 'Игроки' }));
    fireEvent.click(await screen.findByText(player.full_name));
    fireEvent.click(await screen.findByRole('button', { name: 'Написать в Telegram' }));
    await waitFor(() => expect(fake.rpcCalls('player_manual_telegram_contact').filter((x: { p_action: string }) => x.p_action === 'open')).toHaveLength(1));
    fake.db.users[0].club_id = 'other-club';
    fake.db.users[0].club_id = 'fixture-club';
    await act(async () => release({ club_id: 'other-club', state: 'ready', username: 'SyntheticOtherClubParent' }));
    expect(await screen.findByText('Не удалось проверить или сохранить контакт родителя.')).toBeVisible();
    expect(openLink).not.toHaveBeenCalled();
    expect(screen.queryByText('SyntheticOtherClubParent')).toBeNull();
  } finally { auth.restore(); vi.unstubAllGlobals(); }
});
