import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEBT_START, DEBT_START_DEFAULT, setDebtStart } from '../lib/debtSeason';
import { fake } from '../test/fakeSupabase';
import { CashTestScope } from '../test/cashScope';
import { createPlayerCardMemoScope } from '../lib/playerCardMemo';
import PlayerCard from './PlayerCard';
import {setLangForTests,tr} from '../i18n';
import type {ManualContactView} from './PlayerParentTelegram';

const player = { id: 'p1', full_name: 'Иванов Петр', first_name: null, last_name: null, primary_position: null, jersey_number: null, jersey_team: null, jersey_season_start: null, birth_date: '2017-03-10', group_id: 'g1', status: 'active' as const, external_id: 'KS-001', group_name: 'U9-A' };
function seed() {
  fake.rpc.player_manual_telegram_contact = () => ({ state: 'missing', canRevoke: false, source_version: 'a'.repeat(64) });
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

  it('начало долгов сдвинули вперед (#1107): прежний месяц с платежом виден и не красный, без платежа его нет', async () => {
    seed();
    fake.db.payments = [{ player_id: 'p1', amount: 50, paid_on: '2026-10-05', pay_month: '2026-10-01' }];
    setDebtStart('2026-11-01');
    try {
      render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
      expect(await screen.findByText(/Октябрь 2026/)).toBeInTheDocument();
      expect(screen.getByText(/Ноябрь 2026/)).toBeInTheDocument();
      expect(screen.queryByText(/Сентябрь 2026/)).toBeNull();
    } finally {
      setDebtStart(DEBT_START_DEFAULT);
    }
  });

  it('начало долгов было июль, стало ноябрь (#1107, Д7): оплаченный август виден, неоплаченных июля и сентября нет', async () => {
    seed();
    fake.db.payments = [{ player_id: 'p1', amount: 50, paid_on: '2026-08-05', pay_month: '2026-08-01' }];
    try {
      setDebtStart('2026-07-01');
      const { unmount } = render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
      expect(await screen.findByText(/Август 2026/)).toBeInTheDocument();
      unmount();
      setDebtStart('2026-11-01');
      render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
      expect(await screen.findByText(/Август 2026/)).toBeInTheDocument();
      expect(screen.getByText(/Ноябрь 2026/)).toBeInTheDocument();
      expect(screen.queryByText(/Июль 2026|Сентябрь 2026|Октябрь 2026/)).toBeNull();
    } finally {
      setDebtStart(DEBT_START_DEFAULT);
    }
  });

  it('«Занятия»: индивидуальные и допы игрока по датам, чужие записи не попадают', async () => {
    seed();
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
    open('Занятия');
    expect(await screen.findByText(/10.10.2026 · Вратари/)).toBeInTheDocument();
    expect(screen.getByText(/15.10.2026 · Дополнительная тренировка/)).toBeInTheDocument();
    expect(screen.getByText('Оплачено').closest('.ks-player-payment')).toHaveTextContent('Дополнительная тренировка');
    expect(screen.queryByText(/11.10.2026/)).not.toBeInTheDocument();
    expect(screen.getByText('Всего: 2 · не оплачено: 1')).toBeInTheDocument();
  });

  it('«Экипировка»: заказ, оплата и выдача', async () => {
    seed();
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
    open('Экипировка');
    expect(await screen.findByText('Форма + Куртка')).toBeInTheDocument();
    expect(screen.getByText('100 ₾ из 160 ₾').closest('.ks-player-payment')).toHaveTextContent('Форма + Куртка');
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

describe('вкладка «Посещения» в карточке (#924, Т2.1, Т2.11)', () => {
  it('вкладка есть рядом с «Занятия»; ничего не грузится, пока ее не открыли; «Занятия» с оплатами не изменилась', async () => {
    seed();
    fake.rpc.player_training_history = () => [{ day: '2026-11-03', starts_at: '15:00:00', kind: 'group', title: 'Групповая тренировка', group_name: 'U9-A', status: 'present' }];
    render(<PlayerCard player={player} onBack={() => {}} onEdit={() => {}} />);
    const tabs = within(screen.getByRole('tablist', { name: 'Раздел карточки' })).getAllByRole('tab').map(t => t.textContent);
    expect(tabs.indexOf('Посещения')).toBe(tabs.indexOf('Занятия') + 1);
    expect(fake.rpcCalls('player_training_history')).toEqual([]);
    open('Занятия');
    expect(await screen.findByText(/Вратари/)).toBeInTheDocument();
    expect(fake.rpcCalls('player_training_history')).toEqual([]);
    open('Посещения');
    expect(screen.getByRole('tabpanel', { name: 'Посещения' })).toBeVisible();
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
  it.each([
    ['признак «нет» при обычном названии', 'U9-A', false, false],
    ['признак «есть» при индивидуальном названии', 'Индивидуальные / Вратарские', true, true],
    ['признак пуст, обычное название', 'U9-A', null, true],
    ['признак пуст, индивидуальное название', 'Индивидуальные / Вратарские', null, false],
  ])('#1008: %s', async (_name, group_name, group_has_subscription, months) => {
    seed();
    render(<PlayerCard player={{ ...player, group_name, group_has_subscription }} onBack={() => {}} onEdit={() => {}} />);
    if (months) {
      expect(await screen.findByText(/Сентябрь 2026/)).toBeInTheDocument();
      expect(screen.queryByText(/У этой группы нет абонемента/)).toBeNull();
    } else {
      expect(await screen.findByText(/У этой группы нет абонемента/)).toBeInTheDocument();
      expect(screen.queryByText(/Сентябрь 2026/)).toBeNull();
    }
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


// Ordinary synthetic RPC fixtures exercise the actual admin PlayerCard route.
// The injected launcher never opens Telegram or any URL.
describe('Контакт родителя #699 WEB', () => {
  const version = 'a'.repeat(64), version2 = 'b'.repeat(64);
  const contactName = 'synthetic_only_000';
  const btn = (r: ReturnType<typeof within>, label: string) => r.getByRole('button', { name: tr(label) });
  const rpc = 'player_manual_telegram_contact';
  type Options = { lang?: 'ru'|'en'|'ka'; failFirst?: boolean; lostConfirm?: boolean; stale?: boolean; failRefresh?: boolean; inactive?: boolean };
  function mount(initial: ManualContactView['state'] = 'missing', opts: Options = {}) {
    setLangForTests(opts.lang ?? 'ru');
    seed();
    fake.rpc.player_photo_get = () => ({photo:null});
    vi.spyOn(window,'scrollTo').mockImplementation(()=>{});
    const open = vi.fn();
    let state = initial, revision = version, reads = 0;
    const handler = vi.fn(async (args: {p_player: string; p_action: string; p_username?: string}) => {
      if (args.p_action === 'status') {
        reads++;
        if ((opts.failFirst && reads === 1) || (opts.failRefresh && reads === 3)) return {error:{message:'fixture offline'}};
        if (opts.inactive && state === 'revoked') return {error:{message:'fixture no remaining contact',code:'42501'}};
        return state === 'withdraw_only' || state === 'blocked' ? {state,canRevoke:state === 'withdraw_only'}
          : {state,canRevoke:state === 'ready' || state === 'expired',source_version:revision};
      }
      if (args.p_action === 'confirm') {
        if (opts.stale) {revision=version2; return {state:'stale',canRevoke:false};}
        state='ready';revision=version2;
        return opts.lostConfirm ? {error:{message:'fixture lost response'}} : {state:'ready',canRevoke:true};
      }
      if (args.p_action === 'open') return {state,canRevoke:true,username:contactName};
      if (args.p_action === 'revoke') {state='revoked';return {state:'revoked'};}
      throw Error('Unexpected synthetic action');
    });
    fake.rpc[rpc] = handler;
    render(<PlayerCard player={{...player,full_name:'Synthetic Player',...(opts.inactive ? {group_id:null} : {})}} onBack={()=>{}} onEdit={()=>{}} manualContactOpen={open}/>);
    return {open,handler,region:()=>within(screen.getByRole('region',{name:tr('Telegram родителя')})),calls:()=>fake.rpcCalls(rpc)};
  }
  async function edit(r: () => ReturnType<typeof within>) {
    fireEvent.click(btn(r(),'Указать контакт'));
    const input=await r().findByRole('textbox');
    fireEvent.change(input,{target:{value:contactName}});
    fireEvent.click(r().getByRole('checkbox'));
  }
  afterEach(()=>{setLangForTests(null);vi.restoreAllMocks();});
  it('normal card loads status and retains Progress',async()=>{
    const {calls}=mount();
    await screen.findByText(tr('Подтвержденного контакта нет.'));
    expect(calls()).toEqual([{p_player:'p1',p_action:'status'}]);
    expect(screen.getByRole('tab',{name:tr('Прогресс')})).toBeInTheDocument();
  });
  it('cancel, then explicit confirmation with fresh version and read-back',async()=>{
    const {calls,region}=mount();
    await screen.findByText(tr('Подтвержденного контакта нет.'));
    fireEvent.click(btn(region(),'Указать контакт'));
    const input=await region().findByRole('textbox');
    fireEvent.change(input,{target:{value:contactName}});
    expect(btn(region(),'Сохранить контакт')).toBeDisabled();
    fireEvent.click(btn(region(),'Отмена'));
    expect(calls().map(a=>a.p_action)).toEqual(['status','status']);
    await edit(region);
    fireEvent.click(btn(region(),'Сохранить контакт'));
    await screen.findByText(tr('Контакт сохранен.'));
    expect(calls()).toEqual([
      {p_player:'p1',p_action:'status'}, {p_player:'p1',p_action:'status'}, {p_player:'p1',p_action:'status'},
      {p_player:'p1',p_action:'confirm',p_username:contactName,p_confirmed:true,p_source_version:version},
      {p_player:'p1',p_action:'status'}
    ]);
    expect(region().queryByText(contactName)).toBeNull();
    expect(region().queryByRole('textbox')).toBeNull();
  });
  it('write invokes only synthetic launcher and reloads; revoke cancel and confirm',async()=>{
    const {calls,region,open}=mount('ready');
    await screen.findByText(tr('Личное подтверждение действует 90 дней.'));
    fireEvent.click(btn(region(),'Написать в Telegram'));
    await waitFor(()=>expect(calls().map(a=>a.p_action)).toEqual(['status','open','status']));
    expect(open).toHaveBeenCalledExactlyOnceWith(contactName);
    expect(region().queryByRole('link')).toBeNull();
    await waitFor(()=>expect(btn(region(),'Отозвать контакт')).toBeEnabled());
    fireEvent.click(btn(region(),'Отозвать контакт'));
    fireEvent.click(btn(within(screen.getByRole('dialog')),'Отмена'));
    expect(calls().map(a=>a.p_action)).not.toContain('revoke');
    fireEvent.click(btn(region(),'Отозвать контакт'));
    fireEvent.click(btn(within(screen.getByRole('dialog')),'Отозвать контакт'));
    await screen.findByText(tr('Контакт отозван.'));
    expect(calls().map(a=>a.p_action)).toEqual(['status','open','status','revoke','status']);
  });
  it('expired contact requires new explicit confirmation',async()=>{
    const {region,calls}=mount('expired');
    await screen.findByText(tr('Подтвердите актуальность контакта у родителя заново.'));
    await edit(region);
    fireEvent.click(btn(region(),'Сохранить контакт'));
    await screen.findByText(tr('Контакт сохранен.'));
    expect(calls().map(a=>a.p_action)).toEqual(['status','status','confirm','status']);
  });
  it('lost confirmation response refreshes state, no duplicate save or claim',async()=>{
    const {region,calls}=mount('missing',{lostConfirm:true});
    await screen.findByText(tr('Подтвержденного контакта нет.'));
    await edit(region);
    fireEvent.click(btn(region(),'Сохранить контакт'));
    await screen.findByText(tr('Результат сохранения не подтвержден. Проверьте состояние контакта перед повторным подтверждением.'));
    expect(screen.getByText(tr('Личное подтверждение действует 90 дней.'))).toBeInTheDocument();
    expect(screen.queryByText(tr('Контакт сохранен.'))).toBeNull();
    expect(calls().map(a=>a.p_action)).toEqual(['status','status','confirm','status']);
    expect(region().queryByRole('textbox')).toBeNull();
  });
  it('ordinary read failure retries without mutation',async()=>{
    const {region,calls}=mount('missing',{failFirst:true});
    await screen.findByText(tr('Не удалось проверить контакт родителя.'));
    fireEvent.click(btn(region(),'Повторить проверку контакта'));
    await screen.findByText(tr('Подтвержденного контакта нет.'));
    expect(calls().map(a=>a.p_action)).toEqual(['status','status']);
  });
  it('successful confirmation followed by read error retries only status',async()=>{
    const {region,calls}=mount('missing',{failRefresh:true});
    await screen.findByText(tr('Подтвержденного контакта нет.'));
    await edit(region);
    fireEvent.click(btn(region(),'Сохранить контакт'));
    await screen.findByText(tr('Не удалось проверить контакт родителя.'));
    fireEvent.click(btn(region(),'Повторить проверку контакта'));
    await screen.findByText(tr('Личное подтверждение действует 90 дней.'));
    expect(calls().map(a=>a.p_action)).toEqual(['status','status','confirm','status','status']);
  });
  it('changed ordinary contact asks for fresh confirmation',async()=>{
    const {region,calls}=mount('missing',{stale:true});
    await screen.findByText(tr('Подтвержденного контакта нет.'));
    await edit(region);
    fireEvent.click(btn(region(),'Сохранить контакт'));
    await screen.findByText(tr('Контакт или согласие изменились. Проверьте адрес у родителя и подтвердите заново.'));
    expect(region().queryByRole('textbox')).toBeNull();
    await edit(region);
    fireEvent.click(btn(region(),'Сохранить контакт'));
    await screen.findByText(tr('Контакт или согласие изменились. Проверьте адрес у родителя и подтвердите заново.'));
    expect(calls().filter(a=>a.p_action==='confirm').map(a=>a.p_source_version)).toEqual([version,version2]);
  });
  it('blocked status is rendered as a clear ordinary UI state',async()=>{
    const {region}=mount('blocked');
    await screen.findByText(tr('Контакт недоступен: проверьте согласие и данные о родителях.'));
    expect(region().queryByRole('textbox')).toBeNull();
    expect(region().queryByRole('button',{name:tr('Указать контакт')})).toBeNull();
  });
  it('withdraw-only state allows the ordinary explicit revoke action',async()=>{
    const {region,calls}=mount('withdraw_only',{inactive:true});
    await screen.findByText(tr('Доступен только отзыв контакта.'));
    expect(region().queryByRole('button',{name:tr('Указать контакт')})).toBeNull();
    fireEvent.click(btn(region(),'Отозвать контакт'));
    fireEvent.click(btn(within(screen.getByRole('dialog')),'Отозвать контакт'));
    await screen.findByText(tr('Контакт отозван.'));
    expect(region().queryByText(tr('Не удалось проверить контакт родителя.'))).toBeNull();
    expect(region().queryByRole('button',{name:tr('Отозвать контакт')})).toBeNull();
    expect(calls().map(a=>a.p_action)).toEqual(['status','revoke','status']);
  });
  it.each(['ru','en','ka'] as const)('normal localized state %s',async(lang)=>{
    const {region}=mount('ready',{lang});
    await screen.findByText(tr('Личное подтверждение действует 90 дней.'));
    expect(btn(region(),'Написать в Telegram')).toBeEnabled();
    expect(btn(region(),'Указать контакт')).toBeEnabled();
    expect(btn(region(),'Отозвать контакт')).toBeEnabled();
  });
});
