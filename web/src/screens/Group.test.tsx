import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { supabase } from '../lib/supabase';
import { fake, supabase as fakeClient } from '../test/fakeSupabase';
import Group, { competitionPlaces } from './Group';

const groups = [{ id: 'g1', name: 'U9' }];
function seed() {
  fake.db.players = [{ id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'active' }];
  fake.db.points_ledger = [
    { id: 'l1', player_id: 'p1', points: 1, event_date: '2026-11-03', source_type: 'group_session', reason_code: 'attended', components: { class: 'regular', base: 1 }, status: 'active', created_at: '2026-11-03T10:00:00Z' },
    { id: 'l2', player_id: 'p1', points: 3, event_date: '2026-11-04', source_type: 'manual', reason_code: 'manual', components: { note: 'Отлично играл' }, status: 'active', created_at: '2026-11-04T10:00:00Z' },
  ];
  fake.rpc.group_parents = () => [{ player_id: 'p1', parent_name: 'Мама Пети', telegram_id: 4242 }];
  fake.rpc.points_manual_status = () => ({ active: true, remaining: { '1': 3, '2': 2, '3': 1 }, month_total: 3, month_cap: 10 });
  fake.rpc.points_manual_award = () => 'l9';
}
const open = async () => {
  render(<Group groups={groups} />);
  fireEvent.click(await screen.findByText('Иванов Петр'));
  await screen.findByText('Ручные баллы');
};

// запрос баллов отвечает позже запроса игроков, как по сети: иначе оба ответа попадают в один рендер и мигание не видно
const slow = <T extends object>(o: T): T => new Proxy(o, {
  get(t: any, k) {
    if (k === 'then') return (res: any, rej: any) => new Promise(r => setTimeout(r, 40)).then(() => t.then(res, rej));
    const v = t[k];
    return typeof v === 'function' ? (...a: unknown[]) => { const r = v.apply(t, a); return r && typeof r === 'object' ? slow(r) : r; } : v;
  },
});

describe('список группы', () => {
  it('сначала не показывает список по алфавиту: имена появляются сразу с местом по баллам', async () => {
    seed();
    const real = supabase.from.bind(supabase);
    vi.spyOn(supabase, 'from').mockImplementation(((t: string) => (t === 'points_ledger' ? slow(real(t)) : real(t))) as never);
    let alphabetical = false;
    const watch = new MutationObserver(() => { if (screen.queryByText('Иванов Петр') && !screen.queryByText(/Место \d+ по баллам/)) alphabetical = true; });
    watch.observe(document.body, { subtree: true, childList: true, characterData: true });
    render(<Group groups={groups} />);
    expect(await screen.findByText('Место 1 по баллам')).toBeInTheDocument();
    watch.disconnect();
    vi.restoreAllMocks();
    expect(alphabetical).toBe(false);
  });

  it('если баллы не загрузились, список показывается по алфавиту без мест', async () => {
    seed();
    fake.db.points_ledger = [];
    fake.errors.points_ledger = 'boom';
    render(<Group groups={groups} />);
    expect(await screen.findByText('Иванов Петр')).toBeInTheDocument();
    expect(screen.queryByText(/Место/)).not.toBeInTheDocument();
  });
});

describe('ошибки загрузки баллов (#504, D2, D3)', () => {
  it('D3: если баллы не загрузились, есть предупреждение и повтор; после повтора появляются баллы и места', async () => {
    seed();
    fake.errorsNext.points_ledger = 'сбой связи';
    render(<Group groups={groups} />);
    expect(await screen.findByText('Иванов Петр')).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить баллы');
    expect(screen.queryByText(/Место/)).not.toBeInTheDocument();
    expect(screen.queryByText('0')).not.toBeInTheDocument(); // не выдается за достоверный нулевой результат
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Место 1 по баллам')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('D3: при успешной загрузке предупреждения нет', async () => {
    seed();
    render(<Group groups={groups} />);
    expect(await screen.findByText('Место 1 по баллам')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  // Ручная и общая история читают одну таблицу; сбой привязываем к самому
  // запросу, а не к моменту ответа статуса. Суммы карточки и группы не затрагиваем.
  function mockLedgerReadErrors(shouldFail: (source: 'manual' | 'history') => boolean) {
    const from = fakeClient.from;
    vi.spyOn(fakeClient, 'from').mockImplementation((table: unknown) => {
      const q = from(table);
      if (table !== 'points_ledger') return q;
      const { select, eq, then } = q;
      let source: 'manual' | 'history' | undefined;
      q.select = (columns: string) => {
        if (columns.split(',').some(column => column.trim() === 'reason_code')) source = 'history';
        return select(columns);
      };
      q.eq = (column: string, value: unknown) => {
        if (column === 'source_type' && value === 'manual') source = 'manual';
        return eq(column, value);
      };
      q.then = (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) =>
        source && shouldFail(source)
          ? Promise.resolve({ data: null, error: { message: 'сбой связи' } }).then(resolve, reject)
          : then(resolve, reject);
      return q;
    });
  }

  it('D2: ошибка чтения ручных начислений не выдается за «начислений нет»; повтор показывает историю и отмену', async () => {
    seed();
    fake.db.points_ledger = [
      { id: 'l1', player_id: 'p1', source_type: 'manual', points: 1, event_date: '2026-12-02', status: 'active', cancel_reason: null, created_at: '2026-12-02T10:00:00Z', components: { note: 'Старание' } },
    ];
    let manualReadFails = true;
    mockLedgerReadErrors(source => source === 'history' || manualReadFails);
    render(<Group groups={groups} />);
    fireEvent.click(await screen.findByText('Иванов Петр'));
    const manualAlert = await screen.findByText(/^Не удалось загрузить ручные начисления:/, { selector: '[role=alert]' });
    expect(screen.getByRole('heading', { name: 'Ручные начисления' })).toBeInTheDocument();
    expect(screen.queryByText('Старание')).not.toBeInTheDocument();
    expect(screen.queryByText('Начислений пока нет.')).not.toBeInTheDocument();
    // Второй «Повторить» относится к общей истории и не должен срабатывать.
    const historyFailure = await screen.findByText('Не удалось загрузить баллы');
    expect(screen.getAllByRole('button', { name: 'Повторить' })).toHaveLength(2);
    manualReadFails = false;
    fireEvent.click(within(manualAlert).getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Старание')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(historyFailure).toBeVisible();
    expect(screen.getByRole('button', { name: 'Отменить' })).toBeInTheDocument();
  });

  it('D2: при ошибке повтора уже загруженная история остается на экране вместе с предупреждением', async () => {
    seed();
    fake.db.points_ledger = [
      { id: 'l1', player_id: 'p1', source_type: 'manual', points: 1, event_date: '2026-12-02', status: 'active', cancel_reason: null, created_at: '2026-12-02T10:00:00Z', components: { note: 'Старание' } },
    ];
    let failNow = false;
    mockLedgerReadErrors(source => source === 'manual' && failNow);
    render(<Group groups={groups} />);
    fireEvent.click(await screen.findByText('Иванов Петр'));
    expect(await screen.findByText('Старание')).toBeInTheDocument();
    failNow = true;
    fireEvent.change(screen.getByLabelText(/За что/), { target: { value: 'Еще одно' } });
    fireEvent.click(screen.getByRole('button', { name: 'Начислить' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Не удалось загрузить ручные начисления, показаны ранее загруженные/);
    expect(screen.getByText('Старание')).toBeInTheDocument();
  });
});

describe('ошибка статуса ручных баллов (#504, TECH-01)', () => {
  it('ошибка points_manual_status не выглядит как «ручных баллов нет»: предупреждение и повтор, после повтора форма и история', async () => {
    seed();
    fake.db.points_ledger = [
      { id: 'l1', player_id: 'p1', source_type: 'manual', points: 1, event_date: '2026-12-02', status: 'active', cancel_reason: null, created_at: '2026-12-02T10:00:00Z', components: { note: 'Старание' } },
    ];
    let broken = true;
    fake.rpc.points_manual_status = () => (broken ? { data: null, error: { message: 'сбой связи' } } : { active: true, remaining: { '1': 3, '2': 2, '3': 1 }, month_total: 0, month_cap: 10 });
    render(<Group groups={groups} />);
    fireEvent.click(await screen.findByText('Иванов Петр'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось проверить, доступны ли ручные баллы');
    expect(screen.queryByText('Ручные баллы доступны, когда действуют правила баллов.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Начислить' })).not.toBeInTheDocument();
    broken = false;
    fireEvent.click(screen.getByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Старание')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Начислить' })).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('при ошибке повторной проверки статуса уже загруженные ручные баллы и история остаются, есть предупреждение', async () => {
    seed();
    fake.db.points_ledger = [
      { id: 'l1', player_id: 'p1', source_type: 'manual', points: 1, event_date: '2026-12-02', status: 'active', cancel_reason: null, created_at: '2026-12-02T10:00:00Z', components: { note: 'Старание' } },
    ];
    let broken = false;
    fake.rpc.points_manual_status = () => (broken ? { data: null, error: { message: 'сбой связи' } } : { active: true, remaining: { '1': 3, '2': 2, '3': 1 }, month_total: 0, month_cap: 10 });
    render(<Group groups={groups} />);
    fireEvent.click(await screen.findByText('Иванов Петр'));
    expect(await screen.findByText('Старание')).toBeInTheDocument();
    broken = true;
    fireEvent.change(screen.getByLabelText(/За что/), { target: { value: 'Еще одно' } });
    fireEvent.click(screen.getByRole('button', { name: 'Начислить' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Не удалось загрузить ручные начисления/);
    expect(screen.getByText('Старание')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Начислить' })).toBeInTheDocument();
  });

  it('успешный ответ active: false: блока истории и ошибки нет, показан прежний текст', async () => {
    seed();
    fake.rpc.points_manual_status = () => ({ active: false });
    render(<Group groups={groups} />);
    fireEvent.click(await screen.findByText('Иванов Петр'));
    expect(await screen.findByText('Ручные баллы доступны, когда действуют правила баллов.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Ручные начисления' })).not.toBeInTheDocument();
  });
});

describe('карточка игрока', () => {
  it('показывает сумму баллов и контакт родителя со ссылкой на Telegram', async () => {
    seed();
    await open();
    expect(screen.getByText(/Всего: 4 балла · начислений: 2/)).toBeInTheDocument();
    expect(await screen.findByText('Мама Пети')).toBeInTheDocument();
    // без ника ссылки tg://user?id= нет (у тренера она не открывается), вместо нее подсказка
    expect(screen.queryByRole('link', { name: 'Написать в Telegram' })).toBeNull();
    expect(screen.getByText(/Ника в Telegram нет/)).toBeInTheDocument();
  });

  it('если функции контактов нет или нет прав, контакты не показываются', async () => {
    seed();
    fake.rpc.group_parents = () => ({ error: { message: 'forbidden' } });
    await open();
    expect(await screen.findByText('Контакты недоступны.')).toBeInTheDocument();
  });

  it('ручные баллы: без комментария нельзя, с комментарием уходит выбранное число', async () => {
    seed();
    await open();
    expect(screen.getByRole('button', { name: 'Начислить' })).toBeDisabled();
    fireEvent.click(screen.getByRole('tab', { name: '+3' }));
    fireEvent.change(screen.getByLabelText(/За что/), { target: { value: ' Отлично в защите ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Начислить' }));
    await waitFor(() => expect(fake.rpcCalls('points_manual_award')).toHaveLength(1));
    expect(fake.rpcCalls('points_manual_award')[0]).toMatchObject({ p: 'p1', pts: 3, note: ' Отлично в защите ' });
    expect(await screen.findByText('Баллы начислены.')).toBeInTheDocument();
  });

  it('ошибку функции показывает по-русски', async () => {
    seed();
    fake.rpc.points_manual_award = () => ({ error: { message: 'note required' } });
    await open();
    fireEvent.change(screen.getByLabelText(/За что/), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Начислить' }));
    expect(await screen.findByText('Напишите, за что баллы.')).toBeInTheDocument();
  });
});

describe('ручные баллы по новым правилам', () => {
  const activate = () => {
    fake.rpc.points_manual_status = () => ({ active: true, remaining: { '1': 3, '2': 2, '3': 1 }, month_total: 0, month_cap: 10 });
    fake.db.points_ledger = [
      { id: 'l1', player_id: 'p1', source_type: 'manual', points: 1, event_date: '2026-12-02', status: 'active', cancel_reason: null, created_at: '2026-12-02T10:00:00Z', components: { note: 'Старание' } },
      { id: 'l2', player_id: 'p1', source_type: 'manual', points: 2, event_date: '2026-12-01', status: 'cancelled', cancel_reason: 'Ошибся', created_at: '2026-12-01T10:00:00Z', components: { note: 'Помощь' } },
    ];
  };

  it('пока правила не действуют, формы ручных баллов нет', async () => {
    seed();
    fake.rpc.points_manual_status = () => ({ active: false });
    render(<Group groups={groups} />);
    fireEvent.click(await screen.findByText('Иванов Петр'));
    expect(await screen.findByText('Ручные баллы доступны, когда действуют правила баллов.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Начислить' })).toBeNull();
  });

  it('показывает +1/+2/+3 и остаток лимитов, начисляет с идентификатором заявки', async () => {
    seed();
    activate();
    fake.rpc.points_manual_award = () => 'l9';
    await open();
    expect(await screen.findByText(/Осталось в этом месяце: \+1 — 3, \+2 — 2, \+3 — 1/)).toBeInTheDocument();
    expect(screen.queryByRole('tab', { name: '+5' })).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: '+2' }));
    fireEvent.change(screen.getByLabelText(/За что/), { target: { value: 'Лидер' } });
    fireEvent.click(screen.getByRole('button', { name: 'Начислить' }));
    await waitFor(() => expect(fake.rpcCalls('points_manual_award')).toHaveLength(1));
    const a = fake.rpcCalls('points_manual_award')[0];
    expect(a).toMatchObject({ p: 'p1', pts: 2, note: 'Лидер' });
    expect(typeof a.req).toBe('string');
  });

  it('отмена требует причину и уходит в базу; отмененное показано с причиной', async () => {
    seed();
    activate();
    fake.rpc.points_manual_cancel = () => null;
    await open();
    expect(await screen.findByText(/отменено: Ошибся/)).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Отменить' })[0]);
    const confirm = await screen.findByRole('button', { name: 'Подтвердить отмену' });
    expect(confirm).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Причина отмены'), { target: { value: 'Не тот ребенок' } });
    fireEvent.click(confirm);
    await waitFor(() => expect(fake.rpcCalls('points_manual_cancel')).toEqual([{ entry: 'l1', reason: 'Не тот ребенок' }]));
  });

  it('ошибку лимита показывает по-русски', async () => {
    seed();
    activate();
    fake.rpc.points_manual_award = () => ({ error: { message: 'monthly limit reached for this value' } });
    await open();
    fireEvent.change(await screen.findByLabelText(/За что/), { target: { value: 'x' } });
    fireEvent.click(screen.getByRole('button', { name: 'Начислить' }));
    expect(await screen.findByText(/уже использовано максимальное число раз/)).toBeInTheDocument();
  });
});

describe('рейтинг по группе', () => {
  it('старые баллы point_events в итогах не участвуют', async () => {
    seed();
    fake.db.point_events = [{ id: 'old', player_id: 'p1', points: 50, explanation: 'старое', occurred_on: '2026-10-01', source_type: 'coach' }];
    render(<Group groups={groups} />);
    expect(await screen.findByText('4')).toBeInTheDocument();
    expect(screen.queryByText('54')).toBeNull();
  });

  it('игроки идут по убыванию баллов с местом и суммой', async () => {
    seed();
    fake.db.players = [
      { id: 'p1', full_name: 'Иванов Петр', group_id: 'g1', status: 'active' },
      { id: 'p2', full_name: 'Сидоров Ян', group_id: 'g1', status: 'active' },
    ];
    fake.db.points_ledger.push({ id: 'l9', player_id: 'p2', points: 10, event_date: '2026-11-04', source_type: 'manual', reason_code: 'manual', components: {}, status: 'active', created_at: '2026-11-04T10:00:00Z' });
    render(<Group groups={groups} />);
    expect(await screen.findByText('Место 1 по баллам')).toBeInTheDocument();
    const names = screen.getAllByText(/Сидоров Ян|Иванов Петр/).map(n => n.textContent);
    expect(names).toEqual(['Сидоров Ян', 'Иванов Петр']);
    expect(screen.getByText('10')).toBeInTheDocument();
  });

  it('при равных баллах место одинаковое, следующее пропускается (1, 1, 1, 4)', async () => {
    expect(competitionPlaces([5, 5, 5, 4, 3, 3])).toEqual([1, 1, 1, 4, 5, 5]);
    seed();
    fake.db.players = ['A', 'B', 'C', 'D'].map((n, k) => ({ id: 'q' + k, full_name: n + ' Игрок', group_id: 'g1', status: 'active' }));
    fake.db.points_ledger = [5, 5, 5, 4].map((pt, k) => ({ id: 'z' + k, player_id: 'q' + k, points: pt, event_date: '2026-11-04', source_type: 'manual', reason_code: 'manual', components: {}, status: 'active', created_at: '2026-11-04T10:00:00Z' }));
    render(<Group groups={groups} />);
    expect(await screen.findAllByText('Место 1 по баллам')).toHaveLength(3);
    expect(screen.getByText('Место 4 по баллам')).toBeInTheDocument();
  });

  // #764: чтение журнала по ключу, без лимита 1000 и без дублей
  const bulk = (n: number, pid: string) => Array.from({ length: n }, (_, i) => ({ id: `${pid}-${String(i).padStart(5, '0')}`, player_id: pid, points: 1, event_date: '2026-11-04', source_type: 'manual', reason_code: 'manual', components: {}, status: 'active', created_at: '2026-11-04T10:00:00Z' }));

  it.each([999, 1000, 1001, 2001])('в списке итог игрока из %i начислений полный', async n => {
    seed();
    fake.db.points_ledger = bulk(n, 'p1');
    render(<Group groups={groups} />);
    expect(await screen.findByText(String(n))).toBeInTheDocument();
  });

  it.each([1000, 1001, 2001])('в карточке «Всего» и число начислений полные при %i записях', async n => {
    seed();
    fake.db.points_ledger = bulk(n, 'p1');
    render(<Group groups={groups} />);
    fireEvent.click(await screen.findByText('Иванов Петр'));
    expect(await screen.findByText(new RegExp(`Всего: ${n} .*начислений: ${n}`))).toBeInTheDocument();
  });
});
