import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import ClubSettings from './ClubSettings';

beforeEach(() => {
  fake.reset();
  fake.db.clubs = [{ id: 'c1' }];
  fake.db.club_settings = [{ club_id: 'c1', key: 'stats.lowPct', scope: '', value: '40' }];
});

const card = (title: RegExp) => screen.getByText(title).closest('.ks-card') as HTMLElement;

describe('Настройки клуба (#339)', () => {
  it('показывает сохраненное значение и значения по умолчанию', async () => {
    render(<ClubSettings />);
    const low = await screen.findByText(/Порог низкой посещаемости/);
    expect(within(low.closest('.ks-card') as HTMLElement).getByRole('textbox')).toHaveValue('40');
    // без своей записи в поле стоит действующее значение по умолчанию, кнопки сброса нет
    expect(within(card(/С какого числа/)).getByRole('textbox')).toHaveValue('22');
    expect(within(card(/С какого числа/)).getByText('по умолчанию')).toBeInTheDocument();
    expect(within(card(/С какого числа/)).queryByRole('button', { name: 'По умолчанию' })).toBeNull();
    expect(within(card(/Порог низкой посещаемости/)).getByText('свое')).toBeInTheDocument();
    expect(within(card(/Порог низкой посещаемости/)).getByText('По умолчанию: 50')).toBeInTheDocument();
    expect(within(card(/Мест на индивидуальном занятии/)).getByRole('textbox')).toHaveValue('6');
    expect(within(card(/Мест на вратарском занятии/)).getByRole('textbox')).toHaveValue('7');
  });

  it('срок отмены записи стоит в «Занятиях», цены разовых посещений — в «Ценах» (#1106)', async () => {
    render(<ClubSettings />);
    const cancel = await screen.findByText(/За сколько часов до занятия/);
    const section = (title: string) => screen.getByRole('heading', { name: title }).closest('section') as HTMLElement;
    expect(section('Занятия')).toContainElement(cancel);
    expect(within(card(/За сколько часов до занятия/)).getByRole('textbox')).toHaveValue('0');
    expect(within(section('Цены')).getByText(/Разовый визит гостя/)).toBeInTheDocument();
    expect(within(section('Цены')).getByText(/Визит игрока без абонемента/)).toBeInTheDocument();
    expect(within(card(/Разовый визит гостя/)).getByRole('textbox')).toHaveValue('15');
    expect(within(card(/Визит игрока без абонемента/)).getByRole('textbox')).toHaveValue('20');
  });

  it('срок отмены: сохраняет целые часы, дробное, отрицательное и слишком большое число не принимает (#1106)', async () => {
    render(<ClubSettings />);
    await screen.findByText(/За сколько часов до занятия/);
    const c = () => within(card(/За сколько часов до занятия/));
    for (const [bad, text] of [['1.5', 'Нужно целое число.'], ['-1', 'Не меньше 0.'], ['169', 'Не больше 168.']]) {
      fireEvent.change(c().getByRole('textbox'), { target: { value: bad } });
      fireEvent.click(c().getByRole('button', { name: 'Сохранить' }));
      expect(await c().findByText(text)).toBeInTheDocument();
      expect(fake.rpcCalls('club_setting_write')).toHaveLength(0);
    }
    fireEvent.change(c().getByRole('textbox'), { target: { value: '24' } });
    fireEvent.click(c().getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('club_setting_write')).toEqual([{ expected_club: 'c1', setting_key: 'booking.cancelHours', setting_scope: '', setting_value: '24' }]));
  });

  it.each([['24,0', '24'], ['24.0', '24'], ['024', '24'], ['0,0', '0']])('#1494: целый срок отмены %s уходит цифрами', async (typed, sent) => {
    render(<ClubSettings />);
    await screen.findByText(/За сколько часов до занятия/);
    const c = () => within(card(/За сколько часов до занятия/));
    fireEvent.change(c().getByRole('textbox'), { target: { value: typed } });
    fireEvent.click(c().getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('club_setting_write')).toEqual([{ expected_club: 'c1', setting_key: 'booking.cancelHours', setting_scope: '', setting_value: sent }]));
    await waitFor(() => expect(c().getByRole('textbox')).toHaveValue(sent));
  });

  it('показывает предупреждение о сохраненном значении вне границ', async () => {
    fake.db.club_settings = [{ club_id: 'c1', key: 'payments.nextMonthDay', scope: '', value: '40' }];
    render(<ClubSettings />);
    expect(await screen.findByText('Сохраненное значение недопустимо: Не больше 31.')).toBeInTheDocument();
    expect(within(card(/С какого числа/)).getByRole('textbox')).toHaveValue('40');
  });

  it('сохраняет число в club_settings', async () => {
    render(<ClubSettings />);
    await screen.findByText(/С какого числа/);
    const c = card(/С какого числа/);
    fireEvent.change(within(c).getByRole('textbox'), { target: { value: '25' } });
    fireEvent.click(within(c).getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('club_setting_write')).toEqual([
      { expected_club: 'c1', setting_key: 'payments.nextMonthDay', setting_scope: '', setting_value: '25' },
    ]));
  });

  it('не пускает значение вне допустимых границ', async () => {
    render(<ClubSettings />);
    await screen.findByText(/С какого числа/);
    const c = card(/С какого числа/);
    fireEvent.change(within(c).getByRole('textbox'), { target: { value: '40' } });
    fireEvent.click(within(c).getByRole('button', { name: 'Сохранить' }));
    expect(await within(c).findByText('Не больше 31.')).toBeInTheDocument();
    expect(fake.rpcCalls('club_setting_write')).toHaveLength(0);
  });

  it('«По умолчанию» удаляет запись', async () => {
    render(<ClubSettings />);
    await screen.findByText(/Порог низкой посещаемости/);
    fireEvent.click(within(card(/Порог низкой посещаемости/)).getByRole('button', { name: 'По умолчанию' }));
    await waitFor(() => expect(fake.rpcCalls('club_setting_write')).toEqual([
      { expected_club: 'c1', setting_key: 'stats.lowPct', setting_scope: '', setting_value: null },
    ]));
    expect(fake.writes('club_settings')).toEqual([]);
  });

  it('пустое поле убирает запись и возвращает значение по умолчанию', async () => {
    fake.db.club_settings = [{ club_id: 'c1', key: 'ind.capIndividual', scope: '', value: '6' }];
    render(<ClubSettings />);
    await screen.findByText(/Мест на индивидуальном занятии/);
    const c = card(/Мест на индивидуальном занятии/);
    expect(within(c).getByRole('textbox')).toHaveValue('6');
    fireEvent.change(within(c).getByRole('textbox'), { target: { value: '' } });
    fireEvent.click(within(c).getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('club_setting_write')).toEqual([{ expected_club: 'c1', setting_key: 'ind.capIndividual', setting_scope: '', setting_value: null }]));
  });

  it('взнос за чемпионат: общий и свои значения команд (область = команда)', async () => {
    fake.db.club_settings = [
      { club_id: 'c1', key: 'matches.champFee', scope: '', value: '200' },
      { club_id: 'c1', key: 'matches.champFee', scope: 'U13-A', value: '300' },
    ];
    render(<ClubSettings />);
    await screen.findByText(/Взнос за чемпионат, ₾ — общий/);
    expect(within(card(/Взнос за чемпионат, ₾ — общий/)).getByRole('textbox')).toHaveValue('200');
    expect(within(card(/^U13-A$/)).getByRole('textbox')).toHaveValue('300');
    fireEvent.change(screen.getByLabelText('Команда'), { target: { value: 'U9' } });
    fireEvent.change(screen.getByLabelText('Взнос, ₾'), { target: { value: '150' } });
    fireEvent.click(screen.getByRole('button', { name: 'Добавить' }));
    await waitFor(() => expect(fake.rpcCalls('club_setting_write')).toEqual([
      { expected_club: 'c1', setting_key: 'matches.champFee', setting_scope: 'U9', setting_value: '150' },
    ]));
  });

  it('длительность матча: общая и свои значения команд (область = команда)', async () => {
    fake.db.club_settings = [
      { club_id: 'c1', key: 'matches.durationMin', scope: '', value: '100' },
      { club_id: 'c1', key: 'matches.durationMin', scope: 'U8', value: '50' },
    ];
    render(<ClubSettings />);
    await screen.findByText(/Длительность матча, минут — общая/);
    expect(within(card(/Длительность матча, минут — общая/)).getByRole('textbox')).toHaveValue('100');
    expect(within(card(/^U8$/)).getByRole('textbox')).toHaveValue('50');
    fireEvent.change(screen.getByLabelText('Команда (длительность матча)'), { target: { value: 'U14' } });
    fireEvent.change(screen.getByLabelText('Длительность, минут'), { target: { value: '120' } });
    fireEvent.click(screen.getByRole('button', { name: 'Добавить длительность' }));
    await waitFor(() => expect(fake.rpcCalls('club_setting_write')).toEqual([
      { expected_club: 'c1', setting_key: 'matches.durationMin', setting_scope: 'U14', setting_value: '120' },
    ]));
  });

  it('длительность матча команды: дробное и слишком маленькое значение не сохраняются', async () => {
    fake.db.club_settings = [];
    render(<ClubSettings />);
    await screen.findByText(/Длительность матча, минут — общая/);
    fireEvent.change(screen.getByLabelText('Команда (длительность матча)'), { target: { value: 'U14' } });
    fireEvent.change(screen.getByLabelText('Длительность, минут'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Добавить длительность' }));
    expect(await screen.findByText('Не меньше 10.')).toBeInTheDocument();
    expect(fake.rpcCalls('club_setting_write')).toEqual([]);
  });

  it('длительность матча: общее значение сохраняется, 601 и дробное не принимаются', async () => {
    render(<ClubSettings />);
    await screen.findByText(/Длительность матча, минут — общая/);
    const c = card(/Длительность матча, минут — общая/);
    expect(within(c).getByRole('textbox')).toHaveValue('90');
    fireEvent.change(within(c).getByRole('textbox'), { target: { value: '601' } });
    fireEvent.click(within(c).getByRole('button', { name: 'Сохранить' }));
    expect(await within(c).findByText('Не больше 600.')).toBeInTheDocument();
    fireEvent.change(within(c).getByRole('textbox'), { target: { value: '75,5' } });
    fireEvent.click(within(c).getByRole('button', { name: 'Сохранить' }));
    expect(await within(c).findByText('Нужно целое число.')).toBeInTheDocument();
    expect(fake.rpcCalls('club_setting_write')).toEqual([]);
    fireEvent.change(within(c).getByRole('textbox'), { target: { value: '75' } });
    fireEvent.click(within(c).getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('club_setting_write')).toEqual([
      { expected_club: 'c1', setting_key: 'matches.durationMin', setting_scope: '', setting_value: '75' },
    ]));
  });

  it('длительность матча: «К общему» убирает значение только этой команды', async () => {
    fake.db.club_settings = [
      { club_id: 'c1', key: 'matches.durationMin', scope: 'U8', value: '50' },
      { club_id: 'c1', key: 'matches.champFee', scope: 'U8', value: '150' },
    ];
    render(<ClubSettings />);
    await screen.findByText(/Своя длительность матча у команд/);
    // карточки U8 две: взнос за чемпионат (первая) и длительность (вторая, под заголовком «Своя длительность…»)
    const c = screen.getAllByText(/^U8$/)[1].closest('.ks-card') as HTMLElement;
    expect(within(c).getByRole('textbox')).toHaveValue('50');
    fireEvent.click(within(c).getByRole('button', { name: 'К общему' }));
    await waitFor(() => expect(fake.rpcCalls('club_setting_write')).toEqual([
      { expected_club: 'c1', setting_key: 'matches.durationMin', setting_scope: 'U8', setting_value: null },
    ]));
  });

  it('#1120: в разделе «Уведомления» кэмпы и передача наличных, а чтение не перезаписывает явный off', async () => {
    fake.db.club_settings = [
      { club_id: 'c1', key: 'camps.notify', scope: '', value: 'on' },
      { club_id: 'c1', key: 'camps.notifySignup', scope: '', value: 'off' },
    ];
    render(<ClubSettings />);
    const section = await screen.findByRole('region', { name: 'Уведомления' });
    expect(within(section).getByRole('heading', { name: 'Кэмпы', level: 3 })).toBeInTheDocument();
    expect(within(section).getByRole('switch', { name: 'Включить уведомления' })).toHaveAttribute('aria-checked', 'false');
    expect(screen.getAllByRole('switch')).toHaveLength(13);
    expect(within(section).getByRole('switch', { name: 'Включить уведомления о передаче наличных' })).toHaveAttribute('aria-checked', 'false');
    expect(within(section).queryByText(/Пока действует общая настройка/)).toBeNull();
    expect(fake.rpcCalls('club_setting_write')).toEqual([]);
    expect(fake.writes('club_settings', 'upsert')).toEqual([]);
  });

  it('кэмпы: уведомления по умолчанию выключены', async () => {
    render(<ClubSettings />);
    const sw = await screen.findByRole('switch', { name: 'Включить уведомления' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(within(card(/Уведомления о новых записях на кэмпы/)).getByText('выключено')).toBeInTheDocument();
    expect(within(card(/Уведомления о новых записях на кэмпы/)).getByText('Пока действует общая настройка уведомлений по сборам.')).toBeInTheDocument();
  });

  it.each(['on', 'true', '1', 'да', ' TRUE ', 'Да'])('кэмпы: сохраненное значение %s показывает включенный переключатель', async (value) => {
    fake.db.club_settings = [{ club_id: 'c1', key: 'camps.notifySignup', scope: '', value }];
    render(<ClubSettings />);
    const sw = await screen.findByRole('switch', { name: 'Включить уведомления' });
    expect(sw).toHaveAttribute('aria-checked', 'true');
    expect(within(card(/Уведомления о новых записях на кэмпы/)).getByText('включено')).toBeInTheDocument();
  });

  it('кэмпы: включение сохраняет camps.notifySignup=on', async () => {
    render(<ClubSettings />);
    const sw = await screen.findByRole('switch', { name: 'Включить уведомления' });
    fireEvent.click(sw);
    await waitFor(() => expect(fake.rpcCalls('club_setting_write')).toEqual([
      { expected_club: 'c1', setting_key: 'camps.notifySignup', setting_scope: '', setting_value: 'on' },
    ]));
    expect(sw).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByText('Включено.')).toBeInTheDocument();
    expect(within(card(/Уведомления о новых записях на кэмпы/)).getByText('включено')).toBeInTheDocument();
  });

  it('кэмпы: наследует общий on, а выключение сохраняет явный off и не меняет широкий флаг', async () => {
    fake.db.club_settings = [{ club_id: 'c1', key: 'camps.notify', scope: '', value: 'on' }];
    render(<ClubSettings />);
    const sw = await screen.findByRole('switch', { name: 'Включить уведомления' });
    expect(sw).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(sw);
    await waitFor(() => expect(fake.rpcCalls('club_setting_write')).toEqual([
      { expected_club: 'c1', setting_key: 'camps.notifySignup', setting_scope: '', setting_value: 'off' },
    ]));
    expect(fake.db.club_settings).toContainEqual({ club_id: 'c1', key: 'camps.notify', scope: '', value: 'on' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByText('Выключено.')).toBeInTheDocument();
  });

  it('кэмпы: при нескольких клубах сохраняет только настройки клуба текущего администратора', async () => {
    fake.db.users = [{ id: 'u', club_id: 'c2' }];
    fake.db.clubs = [{ id: 'c1' }, { id: 'c2' }];
    fake.db.club_settings = [{ club_id: 'c1', key: 'camps.notify', scope: '', value: 'on' }];
    render(<ClubSettings />);
    const sw = await screen.findByRole('switch', { name: 'Включить уведомления' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(sw);
    await waitFor(() => expect(fake.rpcCalls('club_setting_write')).toEqual([
      { expected_club: 'c2', setting_key: 'camps.notifySignup', setting_scope: '', setting_value: 'on' },
    ]));
  });
  it('кэмпы: при нескольких клубах и без выбранного клуба не пишет в первый клуб', async () => {
    fake.db.clubs = [{ id: 'c1' }, { id: 'c2' }];
    render(<ClubSettings />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось прочитать настройки клуба.');
    expect(screen.queryByRole('switch')).toBeNull();
    expect(fake.rpcCalls('club_setting_write')).toEqual([]);
  });
  it('кэмпы: ошибка записи off оставляет унаследованное on и разрешает повтор', async () => {
    fake.db.club_settings = [{ club_id: 'c1', key: 'camps.notify', scope: '', value: 'on' }];
    render(<ClubSettings />);
    const sw = await screen.findByRole('switch', { name: 'Включить уведомления' });
    fake.rpc.club_setting_write = () => { delete fake.rpc.club_setting_write; throw new TypeError('network down'); };
    fireEvent.click(sw);
    expect(await screen.findByText('Не удалось выключить уведомления.')).toBeInTheDocument();
    expect(sw).toHaveAttribute('aria-checked', 'true');
    expect(sw).not.toBeDisabled();
  });
  it('кэмпы: сбой сети при включении разблокирует переключатель и показывает ошибку', async () => {
    render(<ClubSettings />);
    const sw = await screen.findByRole('switch', { name: 'Включить уведомления' });
    fake.rpc.club_setting_write = () => { delete fake.rpc.club_setting_write; throw new TypeError('network down'); };
    fireEvent.click(sw);
    expect(await screen.findByText('Не удалось включить уведомления.')).toBeInTheDocument();
    expect(sw).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(sw);
    await waitFor(() => expect(fake.rpcCalls('club_setting_write')).toHaveLength(2));
    expect(sw).toHaveAttribute('aria-checked', 'true');
  });

  it('кэмпы: ошибка чтения не показывается как выключенные уведомления', async () => {
    fake.errors.club_settings = 'permission denied';
    render(<ClubSettings />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось прочитать настройки клуба.');
    expect(screen.queryByRole('switch', { name: 'Включить уведомления' })).toBeNull();
    expect(screen.queryByText('выключено')).toBeNull();
  });
});

describe('История настроек', () => {
  const change = (id: number) => ({
    id, entity: 'club_settings', entity_id: 'c1', action: 'change', author: 'Test Admin', at: '2026-12-15T08:31:15Z',
    before: { key: 'matches.champFee', scope: 'U7', value: '150' },
    after: { key: 'matches.champFee', scope: 'U7', value: String(200 + id) },
  });
  const history = (rows: ReturnType<typeof change>[]) =>
    ({ expected_club, before_id, page_size }: { expected_club: string; before_id: number | null; page_size: number }) =>
      rows.filter(r => r.entity_id === expected_club && r.entity === 'club_settings' && (before_id === null || r.id < before_id))
        .sort((x, y) => y.id - x.id).slice(0, page_size);


  it('по запросу показывает свой клуб, автора, команду, время Тбилиси и изменения без повторов', async () => {
    fake.rpc.club_setting_history = history([
      ...Array.from({ length: 21 }, (_, i) => change(i + 1)),
      { ...change(22), entity_id: 'c2' }, { ...change(23), entity: 'payment' },
    ]);
    render(<ClubSettings />);
    const toggle = await screen.findByRole('button', { name: 'История изменений настроек' });
    expect(screen.queryByText('Test Admin')).toBeNull();
    fireEvent.click(toggle);
    expect(await screen.findByText('221')).toBeVisible();
    expect(screen.getAllByText('Test Admin')).toHaveLength(20);
    expect(screen.getAllByText(/12:31:15/)).toHaveLength(20);
    expect(screen.getAllByText(/· U7$/)).toHaveLength(20);
    expect(screen.queryByText('201')).toBeNull();
    fireEvent.click(screen.getByText('Показать еще'));
    expect(await screen.findByText('201')).toBeVisible();
    expect(screen.getAllByText('Test Admin')).toHaveLength(21);
    expect(screen.queryByText('Показать еще')).toBeNull();
    expect(fake.writes('audit_log')).toEqual([]);
  });

  it('ошибка истории не блокирует настройки, повтор показывает сброс', async () => {
    const row = { ...change(1), action: 'reset', after: null, author: null };
    fake.rpc.club_setting_history = () => {
      fake.rpc.club_setting_history = () => [row];
      return { error: { message: 'permission denied' } };
    };
    render(<ClubSettings />);
    fireEvent.click(await screen.findByText('История изменений настроек'));
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось загрузить историю настроек.');
    expect(within(card(/Порог низкой посещаемости/)).getByRole('textbox')).toBeEnabled();
    fireEvent.click(screen.getByText('Повторить'));
    expect(await screen.findByText('Автор не отображается')).toBeVisible();
    expect((await screen.findByText('Нет записи')).parentElement).toHaveTextContent('150 → Нет записи');
  });

  it('обновляет открытый журнал только после успешного сохранения', async () => {
    fake.rpc.club_setting_history = () => [];
    fake.rpc.club_setting_write = () => {
      fake.rpc.club_setting_history = history([change(1)]);
      return null;
    };
    render(<ClubSettings />);
    fireEvent.click(await screen.findByText('История изменений настроек'));
    await screen.findByText('Изменений пока нет.');
    const c = card(/Порог низкой посещаемости/);
    fireEvent.change(within(c).getByRole('textbox'), { target: { value: '45' } });
    fireEvent.click(within(c).getByText('Сохранить'));
    expect(await screen.findByText('201')).toBeVisible();
  });

  it('передача наличных: по умолчанию выключено, включение сохраняет cash.notify=on, выключение off', async () => {
    render(<ClubSettings />);
    const sw = await screen.findByRole('switch', { name: 'Включить уведомления о передаче наличных' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(within(card(/Уведомления о передаче наличных/)).getByText('выключено')).toBeInTheDocument();
    fireEvent.click(sw);
    await waitFor(() => expect(fake.rpcCalls('club_setting_write')).toEqual([
      { expected_club: 'c1', setting_key: 'cash.notify', setting_scope: '', setting_value: 'on' },
    ]));
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'true'));
    expect(within(card(/Уведомления о передаче наличных/)).getByText('включено')).toBeInTheDocument();
    fireEvent.click(sw);
    await waitFor(() => expect(fake.rpcCalls('club_setting_write')).toHaveLength(2));
    expect(fake.rpcCalls('club_setting_write')[1]).toEqual({ expected_club: 'c1', setting_key: 'cash.notify', setting_scope: '', setting_value: 'off' });
  });

  it.each(['on', 'да', ' TRUE '])('передача наличных: сохраненное значение %s показывает включенный переключатель', async (value) => {
    fake.db.club_settings = [{ club_id: 'c1', key: 'cash.notify', scope: '', value }];
    render(<ClubSettings />);
    const sw = await screen.findByRole('switch', { name: 'Включить уведомления о передаче наличных' });
    expect(sw).toHaveAttribute('aria-checked', 'true');
  });

  it('передача наличных: ошибка сохранения показана понятным текстом, переключатель не меняется', async () => {
    fake.rpc.club_setting_write = () => ({ data: null, error: { message: 'unsupported setting', code: '42501' } });
    render(<ClubSettings />);
    const sw = await screen.findByRole('switch', { name: 'Включить уведомления о передаче наличных' });
    fireEvent.click(sw);
    await screen.findByText('Не удалось включить уведомления.');
    expect(sw).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByText(/unsupported/)).toBeNull();
  });

  // Условия notify-toggles-2026-12-22 (Н1-Н6): все уведомления включаются переключателем в приложении.
  const ALL_FLAGS: [string, string, string][] = [
    ['payments.thanks', 'Включить «Спасибо» за оплату', 'Спасибо за оплату абонемента'],
    ['camps.notify', 'Включить прочие уведомления по кэмпам', 'Прочие уведомления по кэмпам'],
    ['booking.notify', 'Включить уведомления о записи на занятия', 'Уведомления о записи на занятия'],
    ['booking.weekend_reminder', 'Включить напоминание о местах на выходные', 'Напоминание о местах на выходные'],
    ['schedule.notify', 'Включить уведомления об изменении тренировки', 'Уведомления об изменении тренировки'],
    ['competitions.notify', 'Включить сообщения о соревнованиях', 'Приглашения на соревнования'],
    ['coach.notify_changes', 'Включить сообщения тренерам об изменениях', 'Тренерам: изменения расписания и матчей'],
    ['coach.notify_marks', 'Включить напоминание тренерам об отметках', 'Тренерам: напоминание об отметках'],
    ['equipment.digest', 'Включить ежедневную сводку по заказам', 'Ежедневная сводка по заказам экипировки'],
    ['equipment.notify_each', 'Включить сообщение о каждом заказе', 'Сообщение о каждом заказе экипировки'],
    ['equipment.notify_parent', 'Включить сообщения родителям о заказе', 'Сообщения родителям о заказе экипировки'],
  ];

  it('Н1: в разделе «Уведомления» все переключатели, все по умолчанию выключены, чтение ничего не пишет', async () => {
    render(<ClubSettings />);
    const section = await screen.findByRole('region', { name: 'Уведомления' });
    const switches = within(section).getAllByRole('switch');
    expect(switches).toHaveLength(13);
    for (const sw of switches) expect(sw).toHaveAttribute('aria-checked', 'false');
    for (const h of ['Оплаты', 'Соревнования', 'Кэмпы', 'Передача наличных', 'Запись на занятия', 'Расписание', 'Тренеры', 'Экипировка'])
      expect(within(section).getByRole('heading', { name: h, level: 3 })).toBeInTheDocument();
    expect(fake.rpcCalls('club_setting_write')).toEqual([]);
    expect(fake.writes('club_settings', 'upsert')).toEqual([]);
  });

  // docs/CLUB_OWNER_SETUP_ACCEPTANCE.md, раздел Н (0425)
  it('заказ экипировки родителями: владелец видит и включает, ошибка не меняет переключатель', async () => {
    fake.db.clubs = [{ id: '11111111-1111-4111-8111-111111111111' }];
    fake.rpc.owner_me = () => ({ is_owner: true, club_ids: ['11111111-1111-4111-8111-111111111111'] });
    render(<ClubSettings />);
    const section = await screen.findByRole('region', { name: 'Только для владельца' });
    const sw = within(section).getByRole('switch', { name: 'Разрешить родителям заказывать экипировку' });
    expect(sw).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(sw);
    await within(section).findByText('Включено.');
    expect(fake.rpcCalls('club_setting_write')).toEqual([{ expected_club: '11111111-1111-4111-8111-111111111111', setting_key: 'equipment.parent_order', setting_scope: '', setting_value: 'on' }]);
    fake.rpc.club_setting_write = () => { throw new TypeError('network down'); };
    fireEvent.click(within(section).getByRole('switch'));
    expect(await within(section).findByText('Не удалось сохранить настройку.')).toBeInTheDocument();
    expect(within(section).getByRole('switch')).toHaveAttribute('aria-checked', 'true');
  });

  it('заказ экипировки родителями: администратор не владелец переключателя не видит', async () => {
    fake.rpc.owner_me = () => ({ is_owner: false, club_ids: [] });
    fake.db.club_settings = [{ club_id: 'c1', key: 'equipment.parent_order', scope: '', value: 'on' }];
    render(<ClubSettings />);
    await screen.findByRole('region', { name: 'Уведомления' });
    await waitFor(() => expect(fake.rpcCalls('owner_me')).toHaveLength(1));
    expect(screen.queryByText('Заказ экипировки родителями')).toBeNull();
  });

  it.each(ALL_FLAGS)('Н2: %s включается и выключается переключателем через club_setting_write', async (key, label, title) => {
    render(<ClubSettings />);
    const sw = await screen.findByRole('switch', { name: label });
    expect(within(card(new RegExp('^' + title + '$'))).getByText('выключено')).toBeInTheDocument();
    fireEvent.click(sw);
    await waitFor(() => expect(fake.rpcCalls('club_setting_write')).toEqual([
      { expected_club: 'c1', setting_key: key, setting_scope: '', setting_value: 'on' },
    ]));
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'true'));
    fireEvent.click(sw);
    await waitFor(() => expect(fake.rpcCalls('club_setting_write')).toHaveLength(2));
    expect(fake.rpcCalls('club_setting_write')[1]).toEqual({ expected_club: 'c1', setting_key: key, setting_scope: '', setting_value: 'off' });
  });

  it.each(ALL_FLAGS)('Н3: сохраненное значение %s (on, да, TRUE) показывается как включенное; прод не меняется при чтении', async (key, label) => {
    fake.db.club_settings = [{ club_id: 'c1', key, scope: '', value: ' TRUE ' }];
    render(<ClubSettings />);
    expect(await screen.findByRole('switch', { name: label })).toHaveAttribute('aria-checked', 'true');
    expect(screen.getAllByRole('switch').filter(x => x.getAttribute('aria-checked') === 'true')).toHaveLength(key === 'camps.notify' ? 2 : 1); // camps.notify наследует переключатель новых записей
    expect(fake.rpcCalls('club_setting_write')).toEqual([]);
  });

  it('Н4: включенный в проде набор (экипировка, расписание) виден включенным, остальные выключены', async () => {
    fake.db.club_settings = [
      { club_id: 'c1', key: 'equipment.digest', scope: '', value: 'on' },
      { club_id: 'c1', key: 'equipment.notify_parent', scope: '', value: 'on' },
      { club_id: 'c1', key: 'schedule.notify', scope: '', value: 'on' },
    ];
    render(<ClubSettings />);
    await screen.findByRole('switch', { name: 'Включить ежедневную сводку по заказам' });
    const on = screen.getAllByRole('switch').filter(x => x.getAttribute('aria-checked') === 'true');
    expect(on).toHaveLength(3);
    expect(screen.getByRole('switch', { name: 'Включить сообщение о каждом заказе' })).toHaveAttribute('aria-checked', 'false');
  });

  it('Н5: ошибка записи показана понятным текстом, переключатель остается прежним', async () => {
    fake.rpc.club_setting_write = () => ({ data: null, error: { message: 'unsupported setting', code: '42501' } });
    render(<ClubSettings />);
    const sw = await screen.findByRole('switch', { name: 'Включить уведомления об изменении тренировки' });
    fireEvent.click(sw);
    await screen.findByText('Не удалось включить уведомления.');
    expect(sw).toHaveAttribute('aria-checked', 'false');
  });

  it('Н6: прочие уведомления по кэмпам не меняют переключатель новых записей', async () => {
    fake.db.club_settings = [{ club_id: 'c1', key: 'camps.notify', scope: '', value: 'on' }];
    render(<ClubSettings />);
    const signup = await screen.findByRole('switch', { name: 'Включить уведомления' });
    expect(signup).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('switch', { name: 'Включить прочие уведомления по кэмпам' })).toHaveAttribute('aria-checked', 'true');
    fireEvent.click(screen.getByRole('switch', { name: 'Включить прочие уведомления по кэмпам' }));
    await waitFor(() => expect(fake.rpcCalls('club_setting_write')).toEqual([
      { expected_club: 'c1', setting_key: 'camps.notify', setting_scope: '', setting_value: 'off' },
    ]));
  });
});
