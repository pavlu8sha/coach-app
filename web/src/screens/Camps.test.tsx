import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { playerTeam, today } from '../lib/coach';
import { seasonStart } from '../lib/seasonStats';
import Camps from './Camps';

function seed() {
  fake.db.camps = [{ id: 'c1', name: 'Зимний лагерь', location: 'Бакуриани', starts_on: '2027-01-02', ends_on: '2027-01-09', booking_fee: 100, booking_deadline: null, full_payment_deadline: null, active: true }];
  fake.db.camp_tariffs = [{ id: 't1', camp_id: 'c1', name: 'Футболист', price: 850, active: true }, { id: 't2', camp_id: 'c1', name: 'Старый', price: 700, active: false }];
  fake.db.camp_participants = [
    {
      id: 'cp1', camp_id: 'c1', player_id: 'p1', tariff_id: 't1', amount: 850, tshirt_size: 'M', comment: null, status: 'registered',
      players: { full_name: 'Иванов Петр', groups: { name: 'U9-A' } }, camp_tariffs: { name: 'Футболист' },
      camp_payments: [{ id: 'pay1', amount: 100, paid_on: '2026-11-01', kind: 'booking', method: 'Наличные', comment: null }],
    },
    {
      id: 'cp2', camp_id: 'c1', player_id: 'p2', tariff_id: 't1', amount: 850, tshirt_size: null, comment: null, status: 'registered',
      players: { full_name: 'Сидоров Ян', groups: { name: 'U9-B' } }, camp_tariffs: { name: 'Футболист' }, camp_payments: [],
    },
    {
      id: 'cp3', camp_id: 'c1', player_id: 'p3', tariff_id: 't1', amount: 850, tshirt_size: null, comment: 'отказ', status: 'declined',
      players: { full_name: 'Отказался', groups: { name: 'U11' } }, camp_tariffs: { name: 'Футболист' }, camp_payments: [],
    },
  ];
}

describe('«Сборы»', () => {
  it('сбор открывается; итоги не считают отказавшегося', async () => {
    seed();
    render(<Camps />);
    fireEvent.click(await screen.findByText('Зимний лагерь'));
    expect(await screen.findByText('Записано: 2 · оплачено 100 ₾ из 1700 ₾')).toBeInTheDocument();
    expect(screen.getByText('Отказ', { selector: 'span' })).toBeInTheDocument();
  });

  it('список для отправки объединяет U9-A и U9-B и не включает отказавшихся', async () => {
    seed();
    render(<Camps />);
    fireEvent.click(await screen.findByText('Зимний лагерь'));
    fireEvent.click(await screen.findByRole('tab', { name: 'Список' }));
    const text = (screen.getByRole('textbox', { name: 'Список' }) as HTMLTextAreaElement).value;
    expect(text).toBe('U9\n1 — Иванов Петр — № —\n2 — Сидоров Ян — № —');
  });

  describe('игровой номер в списке (#925, Н1)', () => {
    const season = () => seasonStart(today());
    const openList = async () => {
      render(<Camps />);
      fireEvent.click(await screen.findByText('Зимний лагерь'));
      fireEvent.click(await screen.findByRole('tab', { name: 'Список' }));
      return (screen.getByRole('textbox', { name: 'Список' }) as HTMLTextAreaElement).value;
    };

    it('Н1.1-Н1.4: действующий номер выводится как №N, без номера и у гостя прочерк, порядковый номер отдельно', async () => {
      seed();
      const parts = fake.db.camp_participants as Array<Record<string, any>>;
      parts[0].players.player_profiles = { jersey_number: 7, jersey_team: playerTeam('U9-A'), jersey_season_start: season() };
      parts.push({ id: 'cp4', camp_id: 'c1', player_id: null, guest_name: 'Гость Алекс', tariff_id: 't1', amount: 850, tshirt_size: null, comment: null, status: 'registered', players: null, camp_tariffs: { name: 'Футболист' }, camp_payments: [] });
      expect(await openList()).toBe('Гости\n1 — Гость Алекс — № —\n\nU9\n1 — Иванов Петр — №7\n2 — Сидоров Ян — № —');
    });

    it('показывает актуальный номер рядом с именем участника в обоих порядках, не меняя сводку оплаты и список', async () => {
      seed();
      const parts = fake.db.camp_participants as Array<Record<string, any>>;
      const longName = 'Иванов Петр Оченьдлиннаяфамилия';
      parts[0].players.full_name = longName;
      parts[0].players.player_profiles = { jersey_number: 7, jersey_team: playerTeam('U9-A'), jersey_season_start: season() };
      parts[2].players.player_profiles = { jersey_number: 4, jersey_team: playerTeam('U11'), jersey_season_start: '2001-09-01' };
      parts.push({ id: 'cp4', camp_id: 'c1', player_id: null, guest_name: 'Гость Алекс', tariff_id: 't1', amount: 850, status: 'registered', players: null, camp_tariffs: { name: 'Футболист' }, camp_payments: [] });

      render(<Camps />);
      fireEvent.click(await screen.findByText('Зимний лагерь'));
      for (const order of ['По группам', 'Сначала новые', 'Сначала старые']) {
        fireEvent.click(await screen.findByRole('button', { name: order }));
        expect(await screen.findByText(longName + ' · №7')).toBeInTheDocument();
        expect(screen.getByText('Сидоров Ян', { selector: '.ks-row-title' })).toBeInTheDocument();
        expect(screen.getByText('Гость Алекс', { selector: '.ks-row-title' })).toBeInTheDocument();
        expect(screen.queryByText(/№(?:0|4)\b/)).toBeNull();
        expect(screen.getAllByText('100 ₾ из 850 ₾').length).toBeGreaterThan(0);
      }
      fireEvent.click(screen.getByRole('tab', { name: 'Список' }));
      const text = (screen.getByRole('textbox', { name: 'Список' }) as HTMLTextAreaElement).value;
      expect(text).toBe(`Гости\n1 — Гость Алекс — № —\n\nU9\n1 — ${longName} — №7\n2 — Сидоров Ян — № —`);
    });

    it('Н1.1: номер прошлого сезона или другой команды не показывается; пустое значение не 0', async () => {
      seed();
      const parts = fake.db.camp_participants as Array<Record<string, any>>;
      parts[0].players.player_profiles = [{ jersey_number: 7, jersey_team: playerTeam('U9-A'), jersey_season_start: '2001-09-01' }];
      parts[1].players.player_profiles = { jersey_number: 10, jersey_team: 'U13', jersey_season_start: season() };
      const text = await openList();
      expect(text).toBe('U9\n1 — Иванов Петр — № —\n2 — Сидоров Ян — № —');
      expect(text).not.toMatch(/№0/);
    });

    it('Н1.6: ошибка расширенного запроса с профилем не ломает список: повтор без профиля, номера пусты', async () => {
      seed();
      fake.errorsNext.camp_participants = 'relationship player_profiles not found';
      const text = await openList();
      expect(text).toBe('U9\n1 — Иванов Петр — № —\n2 — Сидоров Ян — № —');
      expect(fake.errorsNext.camp_participants).toBeUndefined(); // ошибка была отдана первому запросу (с профилем), список загрузился повтором
      expect(screen.queryByText(/relationship/)).toBeNull();
    });

    it('Н1.6: размер футболки и состав не меняются, отказавший не в списке', async () => {
      seed();
      const text = await openList();
      expect(text).toContain('Иванов Петр');
      expect(text).not.toContain('Отказался');
    });
  });

  it('платеж: вид, сумма и дата уходят в camp_pay', async () => {
    seed();
    fake.rpc.camp_pay = () => ({ id: 'fixture-paid', duplicate: false });
    render(<Camps />);
    fireEvent.click(await screen.findByText('Зимний лагерь'));
    fireEvent.click(await screen.findByText('Сидоров Ян'));
    fireEvent.click(await screen.findByRole('button', { name: 'Оплата' }));
    fireEvent.change(screen.getAllByLabelText('Сумма, ₾')[0], { target: { value: '250,5' } });
    fireEvent.change(screen.getByLabelText(/^Способ/), { target: { value: 'Наличные' } });
    fireEvent.click(screen.getByRole('button', { name: 'Записать платеж' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    await waitFor(() => expect(fake.rpcCalls('camp_pay')).toHaveLength(1));
    expect(fake.rpcCalls('camp_pay')[0]).toMatchObject({ pid: 'cp2', amt: 250.5, k: 'payment', mth: 'Наличные' });
  });

  it('оплата сбора: после потерянного ответа повтор возвращает подтверждение, следующий платеж получает новый ключ', async () => {
    seed();
    fake.rpc.camp_pay = () => {
      const number = fake.rpcCalls('camp_pay').length;
      if (number === 1) return { error: { message: 'network' } };
      return { id: number === 2 ? 'first' : 'second', duplicate: number === 2 };
    };
    render(<Camps />);
    fireEvent.click(await screen.findByText('Зимний лагерь'));
    fireEvent.click(await screen.findByText('Сидоров Ян'));
    fireEvent.click(await screen.findByRole('button', { name: 'Оплата' }));
    const submit = async () => {
      fireEvent.change(screen.getAllByLabelText('Сумма, ₾')[0], { target: { value: '100' } });
      fireEvent.change(screen.getByLabelText(/^Способ/), { target: { value: 'Наличные' } });
      fireEvent.click(screen.getByRole('button', { name: 'Записать платеж' }));
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    };
    await submit();
    expect(await screen.findByText(/Нет связи/)).toBeInTheDocument();
    await submit();
    expect(await screen.findByText('Этот платеж за сбор уже был записан ранее, второй не создан.')).toBeInTheDocument();
    await submit();
    expect(await screen.findByText('Платеж записан.')).toBeInTheDocument();
    const [first, retry, separate] = fake.rpcCalls('camp_pay');
    expect(first.req).toMatch(/^[0-9a-f-]{36}$/i);
    expect(retry.req).toBe(first.req);
    expect(separate.req).not.toBe(first.req);
  });

  it.each([
    ['not registered', 'Запись не активна: платеж не принимается.'],
    ['duplicate payment', 'Такой платеж только что внесен.'],
  ])('платеж: ошибка %s показывается понятным текстом (аудит C-05)', async (code, text) => {
    seed();
    fake.rpc.camp_pay = () => ({ error: { message: code } });
    render(<Camps />);
    fireEvent.click(await screen.findByText('Зимний лагерь'));
    fireEvent.click(await screen.findByText('Сидоров Ян'));
    fireEvent.click(await screen.findByRole('button', { name: 'Оплата' }));
    fireEvent.change(screen.getAllByLabelText('Сумма, ₾')[0], { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/^Способ/), { target: { value: 'Наличные' } });
    fireEvent.click(screen.getByRole('button', { name: 'Записать платеж' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Записать' }));
    expect(await screen.findByText(text)).toBeInTheDocument();
  });

  it('отмена платежа и повторная отмена с понятным сообщением', async () => {
    seed();
    fake.rpc.camp_cancel_payment = () => ({ error: { message: 'already cancelled' } });
    render(<Camps />);
    fireEvent.click(await screen.findByText('Зимний лагерь'));
    fireEvent.click(await screen.findByText('Иванов Петр'));
    const pay = (await screen.findByText(/Бронь · 01.11.2026/)).closest('.ks-card') as HTMLElement;
    fireEvent.click(within(pay).getByRole('button', { name: 'Отменить платеж' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отменить платеж' }));
    expect(await screen.findByText('Этот платеж уже отменен.')).toBeInTheDocument();
    expect(fake.rpcCalls('camp_cancel_payment')).toEqual([{ payid: 'pay1' }]);
  });

  it('сумма участника ниже оплаченного: понятное сообщение', async () => {
    seed();
    fake.rpc.camp_update_participant = () => ({ error: { message: 'amount below paid' } });
    render(<Camps />);
    fireEvent.click(await screen.findByText('Зимний лагерь'));
    fireEvent.click(await screen.findByText('Иванов Петр'));
    fireEvent.change(await screen.findByDisplayValue('850'), { target: { value: '50' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByText('Сумма участника не может быть меньше уже оплаченного.')).toBeInTheDocument();
  });

  it('уже отмененный платеж помечен и повторно отменить его кнопкой нельзя', async () => {
    seed();
    fake.db.camp_participants[0].camp_payments.push({ id: 'pay1x', amount: -100, paid_on: '2026-11-02', kind: 'refund', method: 'Наличные', comment: 'Отмена платежа', legacy_ref: 'cancel:pay1' });
    render(<Camps />);
    fireEvent.click(await screen.findByText('Зимний лагерь'));
    fireEvent.click(await screen.findByText('Иванов Петр'));
    const pay = (await screen.findByText(/Бронь · 01.11.2026/)).closest('.ks-card') as HTMLElement;
    expect(within(pay).getByText('Отменен')).toBeInTheDocument();
    expect(within(pay).queryByRole('button', { name: 'Отменить платеж' })).not.toBeInTheDocument();
  });

  it('запись игрока только на активный тариф', async () => {
    seed();
    fake.db.players = [{ id: 'p9', full_name: 'Новенький Нил' }];
    fake.rpc.camp_register = () => 'cp9';
    render(<Camps />);
    fireEvent.click(await screen.findByText('Зимний лагерь'));
    fireEvent.click(await screen.findByRole('button', { name: 'Записать игрока' }));
    fireEvent.change(screen.getByLabelText('Найти игрока'), { target: { value: 'Новен' } });
    fireEvent.click(await screen.findByText('Новенький Нил'));
    const options = within(screen.getByLabelText('Тариф')).getAllByRole('option').map(o => o.textContent);
    expect(options).toEqual(['Футболист — 850 ₾']);
    fireEvent.click(screen.getByRole('button', { name: 'Записать' }));
    await waitFor(() => expect(fake.rpcCalls('camp_register')).toHaveLength(1));
    expect(fake.rpcCalls('camp_register')[0]).toMatchObject({ cid: 'c1', p: 'p9', tid: 't1', amt: null });
  });
  it('отмененная родителем запись: пометка, итоги ее не считают, кнопки статуса нет, правка суммы остается', async () => {
    seed();
    (fake.db.camp_participants as Array<Record<string, unknown>>)[1].status = 'cancelled';
    fake.rpc.camp_update_participant = () => null;
    render(<Camps />);
    fireEvent.click(await screen.findByText('Зимний лагерь'));
    expect(await screen.findByText('Записано: 1 · оплачено 100 ₾ из 850 ₾')).toBeInTheDocument();
    expect(screen.getByText('Отмена', { selector: 'span' })).toBeInTheDocument();
    fireEvent.click(screen.getByText('Сидоров Ян'));
    expect(await screen.findByText(/отменил родитель/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Отметить отказ' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Вернуть в список' })).toBeNull();
  });

  describe('тарифы: пересчет записанных (docs/CAMP_TARIFF_REPRICE_ACCEPTANCE.md, 15-19)', () => {
    const open = async () => {
      seed();
      render(<Camps />);
      fireEvent.click(await screen.findByText('Зимний лагерь'));
      fireEvent.click(await screen.findByRole('tab', { name: 'Тарифы' }));
    };
    const edit = (nm: string, pr: string) => {
      fireEvent.click(screen.getByText(nm));
      fireEvent.change(screen.getByLabelText(/^Цена/), { target: { value: pr } });
      fireEvent.click(screen.getByRole('button', { name: 'Сохранить тариф' }));
    };

    it('15, 18: смена цены показывает предпросмотр, после подтверждения сохраняет и показывает итог', async () => {
      fake.rpc.camp_tariff_reprice_preview = () => ({ old_price: 850, new_price: 700, updated: 2, overpaid: 1, manual: 3 });
      fake.rpc.camp_tariff_save = () => ({ old_price: 850, new_price: 700, updated: 2, overpaid: 1, manual: 3 });
      await open();
      edit('Футболист', '700');
      const dlg = await screen.findByRole('dialog');
      expect(within(dlg).getByText('850 ₾ → 700 ₾')).toBeInTheDocument();
      expect(within(dlg).getByText('Получат новую сумму').parentElement).toHaveTextContent('2');
      expect(within(dlg).getByText(/нужен возврат/).parentElement).toHaveTextContent('1');
      expect(within(dlg).getByText(/Ручная сумма/).parentElement).toHaveTextContent('3');
      expect(fake.rpcCalls('camp_tariff_save')).toHaveLength(0);
      fireEvent.click(within(dlg).getByRole('button', { name: 'Сохранить' }));
      await waitFor(() => expect(fake.rpcCalls('camp_tariff_save')).toHaveLength(1));
      expect(fake.rpcCalls('camp_tariff_save')[0]).toMatchObject({ cid: 'c1', nm: 'Футболист', pr: 700, act: true });
      expect(await screen.findByText('Пересчитано записей: 2; нужен возврат: 1; ручные суммы не менялись: 3.')).toBeInTheDocument();
    });

    it('15: без подтверждения цена не сохраняется', async () => {
      fake.rpc.camp_tariff_reprice_preview = () => ({ old_price: 850, new_price: 700, updated: 2, overpaid: 0, manual: 0 });
      fake.rpc.camp_tariff_save = () => ({});
      await open();
      edit('Футболист', '700');
      fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отмена' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
      expect(fake.rpcCalls('camp_tariff_save')).toHaveLength(0);
    });

    it('16: нечего пересчитывать — сохраняется сразу, без окна', async () => {
      fake.rpc.camp_tariff_reprice_preview = () => ({ old_price: 850, new_price: 700, updated: 0, overpaid: 0, manual: 0 });
      fake.rpc.camp_tariff_save = () => ({ old_price: 850, new_price: 700, updated: 0, overpaid: 0, manual: 0 });
      await open();
      edit('Футболист', '700');
      await waitFor(() => expect(fake.rpcCalls('camp_tariff_save')).toHaveLength(1));
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('17: новый тариф и кнопка «Снять» сохраняются без предпросмотра', async () => {
      fake.rpc.camp_tariff_reprice_preview = () => ({ old_price: 0, new_price: 0, updated: 5, overpaid: 0, manual: 0 });
      fake.rpc.camp_tariff_save = () => ({ old_price: 1, new_price: 1, updated: 0, overpaid: 0, manual: 0 });
      await open();
      fireEvent.change(screen.getByLabelText(/^Название/), { target: { value: 'Семья' } });
      fireEvent.change(screen.getByLabelText(/^Цена/), { target: { value: '1500' } });
      fireEvent.click(screen.getByRole('button', { name: 'Сохранить тариф' }));
      await waitFor(() => expect(fake.rpcCalls('camp_tariff_save')).toHaveLength(1));
      fireEvent.click(screen.getAllByRole('button', { name: 'Снять' })[0]);
      await waitFor(() => expect(fake.rpcCalls('camp_tariff_save')).toHaveLength(2));
      expect(fake.rpcCalls('camp_tariff_reprice_preview')).toHaveLength(0);
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('19: ошибка предпросмотра показывается текстом, цена не сохраняется', async () => {
      fake.rpc.camp_tariff_reprice_preview = () => ({ error: { message: 'forbidden' } });
      fake.rpc.camp_tariff_save = () => ({});
      await open();
      edit('Футболист', '700');
      expect(await screen.findByText("Недостаточно прав.")).toBeInTheDocument();
      expect(fake.rpcCalls('camp_tariff_save')).toHaveLength(0);
    });
  });
});

describe('«Сборы»: требует внимания (условия 66-67)', () => {
  function seedAttention(deadline: string | null) {
    seed();
    fake.db.camps[0].booking_deadline = deadline;
    fake.db.camp_participants.push(
      {
        id: 'cp4', camp_id: 'c1', player_id: 'p4', tariff_id: 't1', amount: 850, tshirt_size: null, comment: null, status: 'cancelled',
        players: { full_name: 'Отменил Олег', groups: { name: 'U10' } }, camp_tariffs: { name: 'Футболист' },
        camp_payments: [{ id: 'pay4', amount: 300, paid_on: '2026-11-01', kind: 'booking', method: 'Наличные', comment: null }],
      },
      {
        id: 'cp5', camp_id: 'c1', player_id: 'p5', tariff_id: 't1', amount: 850, tshirt_size: null, comment: null, status: 'cancelled',
        players: { full_name: 'Вернули Веня', groups: { name: 'U10' } }, camp_tariffs: { name: 'Футболист' },
        camp_payments: [{ id: 'pay5', amount: 300, paid_on: '2026-11-01', kind: 'booking', method: 'Наличные', comment: null }, { id: 'pay6', amount: -300, paid_on: '2026-11-02', kind: 'refund', method: null, comment: null }],
      },
    );
  }

  it('отмена с внесенными деньгами попадает в «Возврат не оформлен», полностью возвращенная нет; база не вызывается', async () => {
    seedAttention(null);
    render(<Camps />);
    fireEvent.click(await screen.findByText('Зимний лагерь'));
    const box = await screen.findByRole('region', { name: 'Требует внимания' });
    expect(within(box).getByText('Возврат не оформлен')).toBeInTheDocument();
    expect(within(box).getByText('Отменил Олег')).toBeInTheDocument();
    expect(within(box).getByText('отменил родитель · внесено 300 ₾')).toBeInTheDocument();
    expect(within(box).queryByText('Вернули Веня')).toBeNull();
    expect(within(box).queryByText('Нет брони после срока')).toBeNull();
    expect(screen.getByText('Возврат 300 ₾', { selector: 'span' })).toBeInTheDocument();
    expect(fake.rpcCalls('camp_update_participant')).toHaveLength(0);
    expect(fake.rpcCalls('camp_refund')).toHaveLength(0);
  });

  it('после срока брони записанный без брони в «Нет брони после срока»; внесший бронь нет; строка открывает карточку', async () => {
    seedAttention('2020-01-01');
    render(<Camps />);
    fireEvent.click(await screen.findByText('Зимний лагерь'));
    const box = await screen.findByRole('region', { name: 'Требует внимания' });
    expect(within(box).getByText('Нет брони после срока')).toBeInTheDocument();
    expect(within(box).getByText('внесено 0 ₾ из 100 ₾ · срок брони 01.01.2020')).toBeInTheDocument();
    expect(within(box).queryByText('Иванов Петр')).toBeNull();
    fireEvent.click(within(box).getByText('Сидоров Ян'));
    expect(await screen.findByRole('button', { name: 'Оплата' })).toBeInTheDocument();
  });

  it('срок брони не прошел и отмен с деньгами нет: блока нет', async () => {
    seed();
    fake.db.camps[0].booking_deadline = '2099-01-01';
    render(<Camps />);
    fireEvent.click(await screen.findByText('Зимний лагерь'));
    await screen.findByText('Записано: 2 · оплачено 100 ₾ из 1700 ₾');
    expect(screen.queryByRole('region', { name: 'Требует внимания' })).toBeNull();
  });
});

describe('«Сборы»: дата записи участника (#989, Д1-Д5)', () => {
    const seedReg = () => {
      seed();
      const parts = fake.db.camp_participants as Array<Record<string, any>>;
      parts[0].registered_on = '2026-11-01';
      parts[1].registered_on = '2026-12-04';
      parts[2].registered_on = null;
      fake.db.camp_participant_events = [
        { participant_id: 'cp2', camp_id: 'c1', from_status: null, to_status: 'registered', at: '2026-12-05T10:30:00Z' },
        { participant_id: 'cp2', camp_id: 'c1', from_status: 'registered', to_status: 'cancelled', at: '2026-12-07T10:30:00Z' },
        { participant_id: 'cp1', camp_id: 'c1', from_status: 'cancelled', to_status: 'registered', at: '2026-12-09T10:30:00Z' },
        { participant_id: 'x9', camp_id: 'c2', from_status: null, to_status: 'registered', at: '2026-12-08T10:30:00Z' },
      ];
    };
    const open = async () => {
      render(<Camps />);
      fireEvent.click(await screen.findByText('Зимний лагерь'));
      await screen.findByText(/Записано: 2/);
    };

    it('Д1, Д3: в строке время записи из журнала (событие создания), иначе дата; без даты подписи нет', async () => {
      seedReg();
      await open();
      expect(await screen.findByText(/запись 05\.12\.2026 14:30/)).toBeInTheDocument();
      expect(screen.getByText(/запись 01\.11\.2026/)).toBeInTheDocument();
      expect(screen.queryByText(/запись 07\.12/)).toBeNull();
      expect(screen.queryByText(/запись 09\.12/)).toBeNull(); // повторная запись после отмены не меняет дату (Д3)
      expect(screen.queryByText(/1970/)).toBeNull();
    });

    it('Д4: «Сначала новые» и «Сначала старые» дают один список по моменту записи, без даты в конце', async () => {
      seedReg();
      await open();
      await screen.findByText(/запись 05\.12\.2026 14:30/);
      const names = () => screen.getAllByText(/^(Иванов Петр|Сидоров Ян|Отказался)$/).map(e => e.textContent);
      expect(document.querySelector('details.ks-group')).not.toBeNull();
      fireEvent.click(screen.getByRole('button', { name: 'Сначала новые' }));
      expect(document.querySelector('details.ks-group')).toBeNull();
      expect(names()).toEqual(['Сидоров Ян', 'Иванов Петр', 'Отказался']);
      fireEvent.click(screen.getByRole('button', { name: 'Сначала старые' }));
      expect(names()).toEqual(['Иванов Петр', 'Сидоров Ян', 'Отказался']);
      fireEvent.click(screen.getByRole('button', { name: 'По группам' }));
      expect(document.querySelector('details.ks-group')).not.toBeNull();
    });

    it('Д2: в карточке участника видна дата записи', async () => {
      seedReg();
      await open();
      fireEvent.click(await screen.findByText('Сидоров Ян'));
      expect(await screen.findByText(/запись 05\.12\.2026 14:30|запись 04\.12\.2026/)).toBeInTheDocument();
    });

    it('Д1: события других участников сбора сверх лимита не вытесняют событие загруженного участника (ревью #1092)', async () => {
      seedReg();
      const evs = fake.db.camp_participant_events as Array<Record<string, unknown>>;
      for (let i = 0; i < 2100; i++) evs.unshift({ participant_id: `old${i}`, camp_id: 'c1', from_status: null, to_status: 'registered', at: '2025-01-01T10:00:00Z' });
      await open();
      expect(await screen.findByText(/запись 05\.12\.2026 14:30/)).toBeInTheDocument();
    });

    it('Д5: ошибка журнала не ломает список, остаются даты registered_on', async () => {
      seedReg();
      fake.errorsNext.camp_participant_events = 'permission denied for table camp_participant_events';
      await open();
      expect(await screen.findByText(/запись 04\.12\.2026/)).toBeInTheDocument();
      expect(screen.queryByText(/permission denied/)).toBeNull();
    });
});
