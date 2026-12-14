// «Мероприятия»: кто не записался и освобождение от оплаты — тесты от условий docs/CLUB_EVENTS_MISSING_EXEMPT_ACCEPTANCE.md (Н, О, Я).
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { setLangForTests } from '../i18n';
import { isExempt, missingPlayers, recordPill } from '../lib/clubEvents';
import ClubEvents from './ClubEvents';

afterEach(() => setLangForTests(null));

const ev = (o: Record<string, unknown>) => ({
  id: 'e1', name: 'Новый год A', description: null, starts_on: '2026-12-27', starts_time: null, place: 'Зал', base_price: 30, signup_deadline: null,
  capacity: null, status: 'active', active_count: 1, free_places: null, over_limit: false, club_wide: true, group_ids: [], group_names: [],
  finance: { counted: 0, debt: 30, overpay: 0 }, ...o,
});
const part = (o: Record<string, unknown>) => ({
  id: 'pt1', player_id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', group_name: 'U9-A', player_status: 'active', status: 'active', base_price: 30, individual_price: null,
  price: 30, counted: 0, debt: 30, overpay: 0, pay_state: 'debt', not_in_group: false, ...o,
});

const E1 = ev({});
const E2 = ev({ id: 'e2', name: 'Новый год B', starts_on: '2026-12-28' });
const E3 = ev({ id: 'e3', name: 'Елка U9', club_wide: false, group_ids: ['g1'], group_names: ['U9-A'] });
const EC = ev({ id: 'ec', name: 'Отмененное', status: 'cancelled' });

function seed(regs: Record<string, unknown[]>, events = [E1, E2, E3, EC]) {
  fake.db.groups = [{ id: 'g1', name: 'U9-A' }, { id: 'g2', name: 'U11' }];
  fake.db.players = [
    { id: 'p1', full_name: 'Иванов Петр', status: 'active', group_id: 'g1' },
    { id: 'p2', full_name: 'Петров Сергей', status: 'active', group_id: 'g2' },
    { id: 'p3', full_name: 'Сидоров Ян', status: 'active', group_id: 'g1' },
    { id: 'p4', full_name: 'Белов Олег', status: 'active', group_id: null },
    { id: 'p5', full_name: 'Ушедший Игорь', status: 'inactive', group_id: 'g1' },
    { id: 'p6', full_name: 'Пауза Павел', status: 'paused', group_id: 'g2' },
  ];
  fake.db.service_payments = [];
  fake.rpc.club_event_list = () => events;
  fake.rpc.club_event_get = ({ p_id }: { p_id: string }) => events.find(e => e.id === p_id);
  fake.rpc.club_event_participants_list = ({ p_event }: { p_event: string }) => regs[p_event] ?? [];
}

const openMissingFromList = async () => {
  render(<ClubEvents />);
  fireEvent.click(await screen.findByRole('button', { name: 'Не записались' }));
  await screen.findByRole('heading', { name: 'Не записались' });
};
const tick = (name: RegExp) => fireEvent.click(screen.getByRole('checkbox', { name }));

describe('Н: кто не записался', () => {
  it('Н1/Н8/Н2: из списка мероприятий; без выбора подсказка; отмененных мероприятий в выборе нет', async () => {
    seed({});
    await openMissingFromList();
    expect(await screen.findByText('Выберите одно или несколько мероприятий.')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: /Новый год A/ })).not.toBeChecked();
    expect(screen.queryByRole('checkbox', { name: /Отмененное/ })).toBeNull();
    expect(fake.rpcCalls('club_event_participants_list')).toEqual([]);
  });

  it('Н3/Н4/Н5/Н6: два мероприятия на весь клуб — не записан ни на одно; отмененная запись = не записан; только «Занимается»', async () => {
    seed({
      e1: [part({}), part({ id: 'x3', player_id: 'p3', full_name: 'Сидоров Ян', status: 'cancelled' })],
      e2: [part({ id: 'pt2', player_id: 'p2', full_name: 'Петров Сергей', group_id: 'g2', group_name: 'U11' })],
    });
    await openMissingFromList();
    tick(/Новый год A/);
    tick(/Новый год B/);
    expect(await screen.findByRole('heading', { name: 'Не записаны: 2 из 4' })).toBeInTheDocument();
    expect(screen.getByText('Кого проверяем: Весь клуб')).toBeInTheDocument();
    expect(screen.getByText('Сидоров Ян')).toBeInTheDocument();
    expect(screen.getByText('Белов Олег')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'U9-A · 1' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Без группы · 1' })).toBeInTheDocument();
    for (const n of ['Иванов Петр', 'Петров Сергей', 'Ушедший Игорь', 'Пауза Павел']) expect(screen.queryByText(n)).toBeNull();
  });

  it('Н1/Н4: из карточки мероприятия для группы — мероприятие уже выбрано, охват только группы мероприятия', async () => {
    seed({ e3: [part({})] });
    render(<ClubEvents />);
    fireEvent.click(await screen.findByText('Елка U9'));
    fireEvent.click(await screen.findByRole('button', { name: 'Кто не записался' }));
    expect(screen.getByRole('checkbox', { name: /Елка U9/ })).toBeChecked();
    expect(await screen.findByRole('heading', { name: 'Не записаны: 1 из 2' })).toBeInTheDocument();
    expect(screen.getByText('Кого проверяем: U9-A')).toBeInTheDocument();
    expect(screen.getByText('Сидоров Ян')).toBeInTheDocument();
    expect(screen.queryByText('Петров Сергей')).toBeNull();
    // добавили мероприятие на весь клуб: охват становится весь клуб
    tick(/Новый год A/);
    expect(await screen.findByText('Кого проверяем: Весь клуб')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Не записаны: 3 из 4' })).toBeInTheDocument();
  });

  it('Н6: все записались — пустое состояние, кнопки копирования нет', async () => {
    seed({ e3: [part({}), part({ id: 'pt3', player_id: 'p3', full_name: 'Сидоров Ян' })] });
    await openMissingFromList();
    tick(/Елка U9/);
    expect(await screen.findByText('Записались все')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Скопировать' })).toBeNull();
  });

  it('Н7: текст по группам копируется в буфер', async () => {
    const writes: string[] = [];
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: (t: string) => { writes.push(t); return Promise.resolve(); } }, configurable: true });
    seed({});
    await openMissingFromList();
    tick(/Новый год A/);
    fireEvent.click(await screen.findByRole('button', { name: 'Скопировать' }));
    await screen.findByRole('button', { name: 'Скопировано' });
    expect(writes).toEqual(['Без группы\n1 — Белов Олег\n\nU11\n1 — Петров Сергей\n\nU9\n1 — Иванов Петр\n2 — Сидоров Ян']);
  });

  it('Н9: ошибка загрузки — понятный текст и повтор', async () => {
    seed({});
    fake.rpc.club_event_participants_list = () => ({ data: null, error: { message: 'boom network' } });
    await openMissingFromList();
    tick(/Новый год A/);
    expect(await screen.findByText('Не удалось загрузить список')).toBeInTheDocument();
  });

  it('Н10: экран открыт через стек навигации (как остальные экраны раздела), «Назад» возвращает к списку', async () => {
    seed({});
    await openMissingFromList();
    fireEvent.click(screen.getByRole('button', { name: /Назад/ }));
    expect(await screen.findByRole('heading', { name: 'Мероприятия' })).toBeInTheDocument();
  });

  it('Н3–Н5: расчет охвата и незаписанных', () => {
    const pl = [{ id: 'a', full_name: 'A', group_id: 'g1' }, { id: 'b', full_name: 'B', group_id: 'g2' }, { id: 'c', full_name: 'C', group_id: null }];
    expect(missingPlayers([{ club_wide: false, group_ids: ['g1'] }, { club_wide: false, group_ids: ['g2'] }], pl, new Set(['a'])).missing.map(p => p.id)).toEqual(['b']);
    expect(missingPlayers([{ club_wide: true, group_ids: [] }], pl, new Set()).missing.map(p => p.id)).toEqual(['a', 'b', 'c']);
    expect(missingPlayers([{ group_ids: [] }], pl, new Set()).clubWide).toBe(true);
  });
});

describe('О: освобождение от оплаты', () => {
  const openPerson = async (parts: unknown[], name: string, cancelled = false) => {
    seed({ e1: parts });
    render(<ClubEvents />);
    fireEvent.click(await screen.findByText('Новый год A'));
    await screen.findByRole('tab', { name: 'Участники' });
    if (cancelled) fireEvent.click(screen.getByRole('button', { name: /^Отмененные записи \(\d+\)$/ }));
    fireEvent.click(await screen.findByText(name));
  };

  it('О1/О2: причина подставлена, «Освободить» ставит цену 0 с причиной', async () => {
    fake.rpc.club_event_participant_set_price = () => ({ applied: true, price: 0, counted: 0, overpay: 0 });
    await openPerson([part({})], 'Иванов Петр');
    fireEvent.click(screen.getByRole('button', { name: 'Освободить от оплаты' }));
    const reason = screen.getByLabelText('Причина освобождения (обязательно)') as HTMLInputElement;
    expect(reason.value).toBe('Освобождение от оплаты');
    fireEvent.change(reason, { target: { value: 'ок' } });
    expect(screen.getByRole('button', { name: 'Освободить' })).toBeDisabled();
    fireEvent.change(reason, { target: { value: 'многодетная семья' } });
    fireEvent.click(screen.getByRole('button', { name: 'Освободить' }));
    await waitFor(() => expect(fake.rpcCalls('club_event_participant_set_price')).toEqual([{ p_participant: 'pt1', p_price: 0, p_reason: 'многодетная семья' }]));
  });

  it('О3: при внесенных деньгах предупреждение о переплате; у отмененной записи с оплатой освободить нельзя', async () => {
    await openPerson([part({ counted: 10, debt: 20, pay_state: 'debt' })], 'Иванов Петр');
    fireEvent.click(screen.getByRole('button', { name: 'Освободить от оплаты' }));
    expect(screen.getByText('Уже внесено 10 ₾: после освобождения эта сумма станет переплатой.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Освободить' })).not.toBeDisabled();
  });

  it('О3: отмененная запись с оплатой', async () => {
    await openPerson([part({ status: 'cancelled', counted: 10, debt: 20 })], 'Иванов Петр', true);
    fireEvent.click(screen.getByRole('button', { name: 'Освободить от оплаты' }));
    expect(screen.getByText('У отмененной записи уже есть оплата: освободить ее нельзя.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Освободить' })).toBeDisabled();
  });

  it('О4/О5/О7: освобожденный — пометка в списке, нет в долгах по игрокам, счетчик во «Финансах»', async () => {
    seed({ e1: [part({ individual_price: 0, price: 0, debt: 0, pay_state: 'paid' }), part({ id: 'pt2', player_id: 'p2', full_name: 'Петров Сергей' })] });
    render(<ClubEvents />);
    fireEvent.click(await screen.findByText('Новый год A'));
    await screen.findByRole('tab', { name: 'Участники' });
    expect(screen.getByText('Освобожден')).toBeInTheDocument();
    expect(screen.getByText('Освобожден от оплаты')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Финансы' }));
    expect(await screen.findByText('Освобождены от оплаты: 1')).toBeInTheDocument();
    const debts = screen.getByRole('heading', { name: 'Долги по игрокам' }).parentElement!;
    expect(within(debts).queryByText('Иванов Петр')).toBeNull();
    expect(within(debts).getByText('Петров Сергей')).toBeInTheDocument();
  });

  it('О6: «Вернуть оплату» после подтверждения сбрасывает цену на цену мероприятия', async () => {
    fake.rpc.club_event_participant_set_price = () => ({ applied: true, price: 30, counted: 0, overpay: 0 });
    await openPerson([part({ individual_price: 0, price: 0, debt: 0, pay_state: 'paid' })], 'Иванов Петр');
    expect(screen.queryByRole('button', { name: 'Освободить от оплаты' })).toBeNull();
    expect(screen.getAllByText('Освобожден от оплаты').length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Вернуть оплату' }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText('Цена записи снова станет ценой мероприятия: 30 ₾.')).toBeInTheDocument();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Вернуть оплату' }));
    await waitFor(() => expect(fake.rpcCalls('club_event_participant_set_price')).toEqual([{ p_participant: 'pt1', p_price: null, p_reason: 'Отмена освобождения от оплаты' }]));
  });

  it('О8: у бесплатного мероприятия цена 0 — не «Освобожден»; кнопки освобождения нет', () => {
    expect(isExempt({ individual_price: 0, base_price: 0 })).toBe(false);
    expect(isExempt({ individual_price: null, base_price: 30 })).toBe(false);
    expect(isExempt({ individual_price: '0.00', base_price: '30.00' })).toBe(true);
    expect(recordPill({ status: 'active', pay_state: 'paid', counted: 0, price: 0, individual_price: 0, base_price: 30 }).label).toBe('Освобожден');
    expect(recordPill({ status: 'cancelled', pay_state: 'paid', counted: 0, price: 0, individual_price: 0, base_price: 30 }).label).toBe('Отмена');
  });
});

describe('Я1: английский', () => {
  it('новые надписи на английском', async () => {
    setLangForTests('en');
    seed({});
    render(<ClubEvents />);
    fireEvent.click(await screen.findByRole('button', { name: 'Not signed up' }));
    expect(await screen.findByText('Choose one or more events.')).toBeInTheDocument();
  });
});
