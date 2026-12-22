import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import Camps from './Camps';
import { seedClubProfile } from '../lib/clubProfile';
import { KICKSTART_PROFILE } from '../test/clubProfileFixture';

// Админский экран сборов, самозапись (Issue #470, docs/CAMP_SELF_SIGNUP_ACCEPTANCE.md, условия 43-48)
function seed(extra: Record<string, unknown> = {}) {
  fake.db.camps = [{ id: 'c1', club_id: 'club1', name: 'Зимний лагерь', location: 'Бакуриани', starts_on: '2027-01-02', ends_on: '2027-01-09', booking_fee: 0, booking_deadline: null, full_payment_deadline: '2026-12-20', active: true, capacity: 20, slug: 'zima', ...extra }];
  fake.db.camp_tariffs = [{ id: 't1', camp_id: 'c1', name: 'Футболист', price: 850, active: true }];
  fake.db.camp_participants = [
    { id: 'cp1', camp_id: 'c1', player_id: 'p1', tariff_id: 't1', amount: 850, tshirt_size: null, comment: null, status: 'registered', players: { full_name: 'Иванов Петр', groups: { name: 'U9-A' } }, camp_tariffs: { name: 'Футболист' }, camp_payments: [{ id: 'pay1', amount: 500, paid_on: '2026-11-01', kind: 'payment', method: 'Наличные', comment: null }] },
    { id: 'cp2', camp_id: 'c1', player_id: 'p2', tariff_id: 't1', amount: 850, tshirt_size: null, comment: null, status: 'cancelled', players: { full_name: 'Сидоров Ян', groups: { name: 'U9-B' } }, camp_tariffs: { name: 'Футболист' }, camp_payments: [{ id: 'pay2', amount: 300, paid_on: '2026-11-02', kind: 'payment', method: 'Наличные', comment: null }] },
  ];
  fake.db.camp_applications = [
    { id: 'a1', camp_id: 'c1', child_name: 'Гость Новый', child_birth: '2015-03-04', parent_name: 'Мама Гостя', parent_phone: '555 11 22 33', tariff_id: 't1', comment: 'Вратарь', status: 'new', created_at: '2026-11-10T08:00:00Z', decision_note: null, camp_tariffs: { name: 'Футболист' } },
    { id: 'a2', camp_id: 'c1', child_name: 'Гость Принятый', child_birth: '2014-01-01', parent_name: 'Папа', parent_phone: '555 00 00 00', tariff_id: 't1', comment: null, status: 'approved', created_at: '2026-11-09T08:00:00Z', decision_note: 'Ждем', camp_tariffs: { name: 'Футболист' } },
  ];
  fake.db.camp_cancel_terms = [{ id: 'k1', camp_id: 'c1', version: 2, periods: [{ from: null, to: '2026-12-01', text: 'Возврат полный' }, { from: '2026-12-02', to: null, text: 'Возврат 50%' }], created_at: '2026-11-01T00:00:00Z' }];
  fake.rpc.camp_seats = () => 18;
}

async function openCamp(tab?: string) {
  render(<Camps />);
  fireEvent.click(await screen.findByText('Зимний лагерь'));
  if (tab) fireEvent.click(await screen.findByRole('tab', { name: tab }));
}

describe('Админ: заявки (условие 43)', () => {
  it('показывает заявки: новая сверху, у решенной нет кнопок', async () => {
    seed();
    await openCamp('Заявки');
    expect(await screen.findByText('Гость Новый')).toBeInTheDocument();
    expect(screen.getByText(/555 11 22 33/)).toBeInTheDocument();
    expect(screen.getByText(/Вратарь/)).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Принять' })).toHaveLength(1);
    expect(screen.getAllByRole('button', { name: 'Отклонить' })).toHaveLength(1);
    const names = screen.getAllByTestId('application').map(e => e.textContent ?? '');
    expect(names[0]).toContain('Гость Новый');
    expect(names[1]).toContain('Гость Принятый');
  });
  it('принятие: комментарий и подтверждение, вызывается camp_application_decide', async () => {
    seed();
    fake.rpc.camp_application_decide = () => 'p-new';
    await openCamp('Заявки');
    fireEvent.change(await screen.findByLabelText('Комментарий к решению'), { target: { value: 'Добро пожаловать' } });
    fireEvent.click(screen.getByRole('button', { name: 'Принять' }));
    expect(fake.rpcCalls('camp_application_decide')).toHaveLength(0);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Принять заявку' }));
    await waitFor(() => expect(fake.rpcCalls('camp_application_decide')).toHaveLength(1));
    expect(fake.rpcCalls('camp_application_decide')[0]).toEqual({ aid: 'a1', approve: true, note: 'Добро пожаловать' });
  });
  it('отклонение без комментария передает null; ошибка базы показывается текстом', async () => {
    seed();
    fake.rpc.camp_application_decide = () => ({ error: { message: 'already decided' } });
    await openCamp('Заявки');
    fireEvent.click(await screen.findByRole('button', { name: 'Отклонить' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отклонить заявку' }));
    await waitFor(() => expect(fake.rpcCalls('camp_application_decide')[0]).toEqual({ aid: 'a1', approve: false, note: null }));
    expect(await screen.findByText('Заявка уже решена.')).toBeInTheDocument();
  });
  it('нехватка мест при принятии показывается понятным текстом', async () => {
    seed();
    fake.rpc.camp_application_decide = () => ({ error: { message: 'camp full' } });
    await openCamp('Заявки');
    fireEvent.click(await screen.findByRole('button', { name: 'Принять' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Принять заявку' }));
    expect(await screen.findByText('На сборе нет свободных мест.')).toBeInTheDocument();
  });
});

describe('Админ: настройки и условия отмены (условия 44-45)', () => {
  it('показывает лимит, ссылку и свободные места', async () => {
    seed();
    await openCamp('Настройки');
    expect(await screen.findByLabelText('Лимит мест')).toHaveValue(20);
    expect(screen.getByLabelText('Адрес публичной ссылки')).toHaveValue('zima');
    expect(screen.getByText('https://t.me/kicksapp?startapp=camp_zima')).toBeInTheDocument();
    expect(await screen.findByText('Свободно мест: 18')).toBeInTheDocument();
    expect(fake.rpcCalls('camp_seats')[0]).toEqual({ cid: 'c1' });
  });
  it('Д7: ссылка ведет в бота клуба из паспорта; без бота ссылки нет, есть подсказка', async () => {
    seedClubProfile({ ...KICKSTART_PROFILE, botUsername: 'club_b_bot' });
    seed();
    const view = render(<Camps />);
    fireEvent.click(await screen.findByText('Зимний лагерь'));
    fireEvent.click(await screen.findByRole('tab', { name: 'Настройки' }));
    expect(await screen.findByText('https://t.me/club_b_bot?startapp=camp_zima')).toBeInTheDocument();
    view.unmount();
    seedClubProfile({ ...KICKSTART_PROFILE, botUsername: null });
    await openCamp('Настройки');
    await screen.findByLabelText('Лимит мест');
    expect(screen.queryByText(/t\.me\//)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Скопировать ссылку' })).toBeNull();
    expect(screen.getByText('Ссылка появится, когда в «Настройки клуба» → «Паспорт клуба» указан бот Telegram.')).toBeInTheDocument();
  });
  it('кнопка «Скопировать» копирует показанную ссылку; подсказка без чужого примера (условия 99-100)', async () => {
    seed();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    await openCamp('Настройки');
    await screen.findByLabelText('Лимит мест');
    expect(screen.queryByText(/zima-2027 получится/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Скопировать ссылку' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('https://t.me/kicksapp?startapp=camp_zima'));
    expect(await screen.findByRole('button', { name: 'Скопировано' })).toBeInTheDocument();
  });
  it('отказ буфера: подпись об ошибке и ссылка выделена (условие 99)', async () => {
    seed();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) }, configurable: true });
    await openCamp('Настройки');
    await screen.findByLabelText('Лимит мест');
    fireEvent.click(screen.getByRole('button', { name: 'Скопировать ссылку' }));
    expect(await screen.findByText('Не удалось скопировать, ссылка выделена')).toBeInTheDocument();
  });
  it('сохранение: лимит и имя ссылки уходят в camp_set_public; пустой лимит значит без лимита', async () => {
    seed();
    fake.rpc.camp_set_public = () => null;
    await openCamp('Настройки');
    fireEvent.change(await screen.findByLabelText('Лимит мест'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Адрес публичной ссылки'), { target: { value: ' Zima-2027 ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить настройки' }));
    await waitFor(() => expect(fake.rpcCalls('camp_set_public')).toHaveLength(1));
    expect(fake.rpcCalls('camp_set_public')[0]).toEqual({ cid: 'c1', sl: 'zima-2027', cap: null });
  });
  it('пустое имя убирает ссылку (передается пустая строка); ссылка не показывается', async () => {
    seed();
    fake.rpc.camp_set_public = () => null;
    await openCamp('Настройки');
    fireEvent.change(await screen.findByLabelText('Адрес публичной ссылки'), { target: { value: '' } });
    expect(screen.queryByText(/startapp=camp_/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить настройки' }));
    await waitFor(() => expect(fake.rpcCalls('camp_set_public')[0]).toEqual({ cid: 'c1', sl: '', cap: 20 }));
  });
  it('лимит ниже числа записанных и неверное имя показываются текстом; неверное число не отправляется', async () => {
    seed();
    fake.rpc.camp_set_public = () => ({ error: { message: 'capacity below registered' } });
    await openCamp('Настройки');
    fireEvent.change(await screen.findByLabelText('Лимит мест'), { target: { value: '1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить настройки' }));
    expect(await screen.findByText('Лимит не может быть меньше числа подтвержденных участников.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Лимит мест'), { target: { value: '0' } });
    expect(screen.getByRole('button', { name: 'Сохранить настройки' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Лимит мест'), { target: { value: '2.5' } });
    expect(screen.getByRole('button', { name: 'Сохранить настройки' })).toBeDisabled();
  });
  it('условия отмены: текущая версия показана, новая версия сохраняется через camp_terms_save', async () => {
    seed();
    fake.rpc.camp_terms_save = () => 3;
    await openCamp('Настройки');
    expect(await screen.findByText('Версия условий: 2')).toBeInTheDocument();
    expect(screen.getAllByLabelText('Текст периода')).toHaveLength(2);
    fireEvent.change(screen.getAllByLabelText('Текст периода')[1], { target: { value: 'Возврат 30%' } });
    fireEvent.click(screen.getByRole('button', { name: 'Добавить период' }));
    expect(screen.getAllByLabelText('Текст периода')).toHaveLength(3);
    fireEvent.change(screen.getAllByLabelText('Текст периода')[2], { target: { value: 'Возврата нет' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить условия' }));
    expect(await screen.findByText('Условия сохранены, версия 3.')).toBeInTheDocument();
    expect(fake.rpcCalls('camp_terms_save')[0]).toEqual({
      cid: 'c1',
      periods: [{ from: null, to: '2026-12-01', text: 'Возврат полный' }, { from: '2026-12-02', to: null, text: 'Возврат 30%' }, { from: null, to: null, text: 'Возврата нет' }],
    });
  });
  it('период с пустым текстом не сохраняется', async () => {
    seed();
    await openCamp('Настройки');
    fireEvent.click(await screen.findByRole('button', { name: 'Добавить период' }));
    expect(screen.getByRole('button', { name: 'Сохранить условия' })).toBeDisabled();
    fireEvent.click(screen.getAllByRole('button', { name: 'Убрать период' })[2]);
    expect(screen.getByRole('button', { name: 'Сохранить условия' })).not.toBeDisabled();
  });
  it('настройки: предупреждает, что уведомления о записях на кэмпы выключены', async () => {
    seed();
    fake.db.clubs = [{ id: 'club1' }];
    fake.db.club_settings = [{ club_id: 'club1', key: 'camps.notifySignup', scope: '', value: 'off' }];
    await openCamp('Настройки');
    const status = await screen.findByTestId('camp-notify-status');
    expect(status).toHaveTextContent('«Настройки клуба» → «Уведомления» → «Кэмпы»');
    expect(status).toHaveTextContent(/выключены/);
    expect(status).toHaveAttribute('role', 'alert');
  });
  it('настройки: предупреждает, когда настройка уведомлений отсутствует (default off)', async () => {
    seed();
    fake.db.clubs = [{ id: 'club1' }];
    await openCamp('Настройки');
    const status = await screen.findByTestId('camp-notify-status');
    expect(status).toHaveTextContent(/выключены/);
  });
  it('настройки: наследует общий флаг именно своего сбора', async () => {
    seed({ club_id: 'club2' });
    fake.db.clubs = [{ id: 'club1' }, { id: 'club2' }];
    fake.db.club_settings = [
      { club_id: 'club1', key: 'camps.notify', scope: '', value: 'off' },
      { club_id: 'club2', key: 'camps.notify', scope: '', value: 'on' },
    ];
    await openCamp('Настройки');
    const status = await screen.findByTestId('camp-notify-status');
    expect(status).toHaveTextContent(/включены/);
    expect(status).not.toHaveAttribute('role', 'alert');
  });
  it('настройки: не предупреждает, когда уведомления о новых записях включены', async () => {
    seed();
    fake.db.clubs = [{ id: 'club1' }];
    fake.db.club_settings = [{ club_id: 'club1', key: 'camps.notifySignup', scope: '', value: ' TRUE ' }];
    await openCamp('Настройки');
    const status = await screen.findByTestId('camp-notify-status');
    expect(status).toHaveTextContent(/включены/);
    expect(status).not.toHaveAttribute('role', 'alert');
  });
  it('настройки: ошибка чтения уведомлений не выдается за выключенные', async () => {
    seed();
    fake.db.clubs = [{ id: 'club1' }];
    fake.errors.club_settings = 'permission denied';
    await openCamp('Настройки');
    const status = await screen.findByTestId('camp-notify-status');
    expect(status).toHaveTextContent('Не удалось проверить настройки уведомлений.');
    expect(status).not.toHaveTextContent(/выключены/);
    expect(status).toHaveAttribute('role', 'alert');
  });
});

describe('Админ: документы (условие 46)', () => {
  const docs = [
    { id: 'd2', doc_id: 'g1', title: 'Программа', version: 2, status: 'ready', size_bytes: 2048, uploaded_by: 'u', created_at: '2026-11-10T08:00:00Z', ready_at: '2026-11-10T08:00:05Z', removed_at: null },
    { id: 'd1', doc_id: 'g1', title: 'Программа', version: 1, status: 'ready', size_bytes: 1024, uploaded_by: 'u', created_at: '2026-11-09T08:00:00Z', ready_at: '2026-11-09T08:00:05Z', removed_at: null },
    { id: 'd3', doc_id: 'g2', title: 'Сорвалась', version: 1, status: 'failed', size_bytes: 1000, uploaded_by: 'u', created_at: '2026-11-08T08:00:00Z', ready_at: null, removed_at: null },
  ];
  const pdf = (name = 'prog.pdf', size = 1000, type = 'application/pdf') => {
    const f = new File([new Uint8Array(8)], name, { type });
    Object.defineProperty(f, 'size', { value: size });
    return f;
  };
  it('список версий с состоянием', async () => {
    seed();
    fake.rpc.camp_document_admin_list = () => docs;
    await openCamp('Документы');
    expect(await screen.findAllByText(/Программа/)).toHaveLength(2);
    expect(fake.rpcCalls('camp_document_admin_list')[0]).toEqual({ cid: 'c1' });
    expect(screen.getByText(/версия 2/)).toBeInTheDocument();
    expect(screen.getByText(/не загружен/)).toBeInTheDocument();
  });
  it('загрузка PDF: запрос в функцию camp-docs с токеном, названием и сбором', async () => {
    seed();
    fake.rpc.camp_document_admin_list = () => [];
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ id: 'new' }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await openCamp('Документы');
    fireEvent.change(await screen.findByLabelText('Название документа'), { target: { value: ' Памятка ' } });
    fireEvent.change(screen.getByLabelText('Файл PDF'), { target: { files: [pdf()] } });
    fireEvent.click(screen.getByRole('button', { name: 'Загрузить' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://fake.supabase/functions/v1/camp-docs?action=upload&camp=c1&title=%D0%9F%D0%B0%D0%BC%D1%8F%D1%82%D0%BA%D0%B0');
    expect(init.method).toBe('POST');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer test-token');
    expect(await screen.findByText('Документ загружен.')).toBeInTheDocument();
  });
  it('не PDF и слишком большой файл отклоняются до отправки', async () => {
    seed();
    fake.rpc.camp_document_admin_list = () => [];
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await openCamp('Документы');
    fireEvent.change(await screen.findByLabelText('Название документа'), { target: { value: 'Файл' } });
    fireEvent.change(screen.getByLabelText('Файл PDF'), { target: { files: [pdf('a.png', 1000, 'image/png')] } });
    expect(await screen.findByText('Нужен файл PDF.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Загрузить' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Файл PDF'), { target: { files: [pdf('big.pdf', 10 * 1024 * 1024 + 1)] } });
    expect(await screen.findByText('Файл больше 10 МБ.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Загрузить' })).toBeDisabled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
  it('замена: в запрос добавляется replaces; отказ функции показывается текстом', async () => {
    seed();
    fake.rpc.camp_document_admin_list = () => docs;
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: 'too many documents' }), { status: 400 }));
    vi.stubGlobal('fetch', fetchMock);
    await openCamp('Документы');
    fireEvent.click((await screen.findAllByRole('button', { name: 'Заменить' }))[0]);
    fireEvent.change(screen.getByLabelText('Файл PDF'), { target: { files: [pdf()] } });
    fireEvent.click(screen.getByRole('button', { name: 'Загрузить новую версию' }));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    const [url] = fetchMock.mock.calls[0] as unknown as [string];
    expect(url).toContain('replaces=d2');
    expect(url).toContain('title=%D0%9F%D1%80%D0%BE%D0%B3%D1%80%D0%B0%D0%BC%D0%BC%D0%B0');
    expect(await screen.findByText('На сборе уже слишком много документов.')).toBeInTheDocument();
  });
  it('снятие: подтверждение, затем camp_document_remove', async () => {
    seed();
    fake.rpc.camp_document_admin_list = () => docs;
    fake.rpc.camp_document_remove = () => null;
    await openCamp('Документы');
    fireEvent.click((await screen.findAllByRole('button', { name: 'Снять' }))[0]);
    expect(fake.rpcCalls('camp_document_remove')).toHaveLength(0);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Снять документ' }));
    await waitFor(() => expect(fake.rpcCalls('camp_document_remove')[0]).toEqual({ did: 'd2' }));
  });
  it('открытие: запрашивается короткоживущая ссылка у camp-docs', async () => {
    seed();
    fake.rpc.camp_document_admin_list = () => docs;
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ url: 'https://files.test/x?token=1', expires_in: 60 }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const win = { location: { href: '' }, opener: 'x', close: vi.fn() };
    const open = vi.fn(() => win);
    vi.stubGlobal('open', open);
    await openCamp('Документы');
    fireEvent.click((await screen.findAllByRole('button', { name: 'Открыть' }))[0]);
    await waitFor(() => expect(win.location.href).toBe('https://files.test/x?token=1'));
    expect(open).toHaveBeenCalledWith('', '_blank');
    expect(win.opener).toBeNull();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('http://fake.supabase/functions/v1/camp-docs');
    expect(JSON.parse(String(init.body))).toEqual({ action: 'link', id: 'd2' });
  });
});

describe('Админ: рассылки (условие 47)', () => {
  const preview = { recipients: 12, messages: 12, list: [{ name: 'Мама Анна' }, { name: 'Папа Анны' }], blocked: [] as { name: string; reason: string }[], sample: 'Сбор «Зимний лагерь»:\nВыезд в 9:00', token: 'tok1', unreachable: null, enabled: true };
  it('отправить нельзя без предпросмотра; предпросмотр показывает число и пример', async () => {
    seed();
    fake.rpc.camp_broadcast_list = () => [];
    fake.rpc.camp_broadcast_preview = () => preview;
    await openCamp('Рассылки');
    fireEvent.change(await screen.findByLabelText('Текст рассылки'), { target: { value: 'Выезд в 9:00' } });
    expect(screen.queryByRole('button', { name: /Отправить/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Предпросмотр' }));
    expect(await screen.findByText('Получателей: 12')).toBeInTheDocument();
    expect(screen.getByText(/Выезд в 9:00/, { selector: 'pre' })).toBeInTheDocument();
    expect(fake.rpcCalls('camp_broadcast_preview')[0]).toEqual({ cid: 'c1', k: 'participants', b: 'Выезд в 9:00' });
    expect(screen.getByRole('button', { name: 'Отправить 12 получателям' })).toBeInTheDocument();
  });
  it('правка текста или вида сбрасывает предпросмотр', async () => {
    seed();
    fake.rpc.camp_broadcast_list = () => [];
    fake.rpc.camp_broadcast_preview = () => preview;
    await openCamp('Рассылки');
    fireEvent.change(await screen.findByLabelText('Текст рассылки'), { target: { value: 'Текст' } });
    fireEvent.click(screen.getByRole('button', { name: 'Предпросмотр' }));
    await screen.findByText('Получателей: 12');
    fireEvent.change(screen.getByLabelText('Текст рассылки'), { target: { value: 'Текст 2' } });
    expect(screen.queryByText('Получателей: 12')).toBeNull();
    expect(screen.queryByRole('button', { name: /Отправить/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Предпросмотр' }));
    await screen.findByText('Получателей: 12');
    fireEvent.click(screen.getByRole('button', { name: 'Напоминание об оплате' }));
    expect(screen.queryByText('Получателей: 12')).toBeNull();
  });
  it('поздний предпросмотр не показывает образец и не разрешает отправить предыдущий текст', async () => {
    seed();
    let release!: (v: typeof preview) => void;
    fake.rpc.camp_broadcast_list = () => [];
    fake.rpc.camp_broadcast_preview = () => new Promise(resolve => { release = resolve; });
    await openCamp('Рассылки');
    const input = await screen.findByLabelText('Текст рассылки');
    fireEvent.change(input, { target: { value: 'Первая версия' } });
    fireEvent.click(screen.getByRole('button', { name: 'Предпросмотр' }));
    fireEvent.change(input, { target: { value: 'Вторая версия' } });
    await waitFor(() => expect(typeof release).toBe('function'));
    release(preview);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Предпросмотр' })).toBeEnabled());
    expect(screen.queryByText('Получателей: 12')).toBeNull();
    expect(fake.rpcCalls('camp_broadcast_send')).toHaveLength(0);
  });
  it('отправка: подтверждение с числом, метка состава и число уходят в camp_broadcast_send', async () => {
    seed();
    fake.rpc.camp_broadcast_list = () => [];
    fake.rpc.camp_broadcast_preview = () => preview;
    fake.rpc.camp_broadcast_send = () => ({ id: 'b1', recipients: 12 });
    await openCamp('Рассылки');
    fireEvent.change(await screen.findByLabelText('Текст рассылки'), { target: { value: 'Выезд в 9:00' } });
    fireEvent.click(screen.getByRole('button', { name: 'Предпросмотр' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Отправить 12 получателям' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('12')).toBeInTheDocument();
    expect(fake.rpcCalls('camp_broadcast_send')).toHaveLength(0);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Отправить' }));
    await waitFor(() => expect(fake.rpcCalls('camp_broadcast_send')).toHaveLength(1));
    expect(fake.rpcCalls('camp_broadcast_send')[0]).toEqual({ cid: 'c1', k: 'participants', b: 'Выезд в 9:00', expected: 12, tok: 'tok1' });
    expect(await screen.findByText('Рассылка поставлена в очередь: 12.')).toBeInTheDocument();
    expect(screen.queryByText('Получателей: 12')).toBeNull();
  });
  it('изменение текста во время подтверждения отменяет отправку старого предпросмотра', async () => {
    seed();
    fake.rpc.camp_broadcast_list = () => [];
    fake.rpc.camp_broadcast_preview = () => preview;
    fake.rpc.camp_broadcast_send = () => ({ id: 'b1', recipients: 12 });
    await openCamp('Рассылки');
    const input = await screen.findByLabelText('Текст рассылки');
    fireEvent.change(input, { target: { value: 'Первая версия' } });
    fireEvent.click(screen.getByRole('button', { name: 'Предпросмотр' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Отправить 12 получателям' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(input, { target: { value: 'Вторая версия' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Отправить' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByText('Получателей: 12')).toBeNull();
    expect(fake.rpcCalls('camp_broadcast_send')).toHaveLength(0);
    expect(input).toHaveValue('Вторая версия');
  });
  it('результат отправки прежнего текста обновляет журнал, но не новый черновик', async () => {
    seed();
    let release!: (v: { id: string; recipients: number }) => void;
    fake.rpc.camp_broadcast_list = () => [];
    fake.rpc.camp_broadcast_preview = () => preview;
    fake.rpc.camp_broadcast_send = () => new Promise(resolve => { release = resolve; });
    await openCamp('Рассылки');
    const input = await screen.findByLabelText('Текст рассылки');
    fireEvent.change(input, { target: { value: 'Первая версия' } });
    fireEvent.click(screen.getByRole('button', { name: 'Предпросмотр' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Отправить 12 получателям' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Отправить' }));
    await waitFor(() => expect(typeof release).toBe('function'));
    fireEvent.change(input, { target: { value: 'Вторая версия' } });
    release({ id: 'b1', recipients: 12 });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Предпросмотр' })).toBeEnabled());
    await waitFor(() => expect(fake.rpcCalls('camp_broadcast_list')).toHaveLength(2));
    expect(screen.queryByText('Рассылка поставлена в очередь: 12.')).toBeNull();
    expect(screen.queryByText('Получателей: 12')).toBeNull();
    expect(input).toHaveValue('Вторая версия');
    expect(fake.rpcCalls('camp_broadcast_send')).toHaveLength(1);
  });
  it('напоминание: текст необязателен, показывается число недостижимых должников', async () => {
    seed();
    fake.rpc.camp_broadcast_list = () => [];
    fake.rpc.camp_broadcast_preview = () => ({ ...preview, recipients: 3, unreachable: 2 });
    await openCamp('Рассылки');
    fireEvent.click(await screen.findByRole('button', { name: 'Напоминание об оплате' }));
    fireEvent.click(screen.getByRole('button', { name: 'Предпросмотр' }));
    expect(await screen.findByText('Получателей: 3')).toBeInTheDocument();
    expect(screen.getByText('Должников, до которых рассылка не дойдет: 2')).toBeInTheDocument();
    expect(fake.rpcCalls('camp_broadcast_preview')[0]).toEqual({ cid: 'c1', k: 'reminder', b: null });
  });
  it('отделяет личный пример от авторского текста и не отправляет при просмотре', async () => {
    seed();
    fake.rpc.camp_broadcast_list = () => [];
    fake.rpc.camp_broadcast_preview = () => ({ ...preview, sample: 'Игрок А: 10 ₾\n\nПожалуйста, внесите оплату.' });
    await openCamp('Рассылки');
    fireEvent.click(await screen.findByRole('button', { name: 'Напоминание об оплате' }));
    const input = screen.getByLabelText('Текст рассылки');
    fireEvent.change(input, { target: { value: 'Пожалуйста, внесите оплату.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Предпросмотр' }));
    const summary = await screen.findByText('Пример сообщения для одной семьи');
    expect(summary.closest('details')).not.toHaveAttribute('open');
    fireEvent.click(summary);
    expect(screen.getByText(/Игрок А: 10 ₾/, { selector: 'pre' })).toBeVisible();
    expect(input).toHaveValue('Пожалуйста, внесите оплату.');
    expect(fake.rpcCalls('camp_broadcast_preview')[0].b).toBe('Пожалуйста, внесите оплату.');
    expect(fake.rpcCalls('camp_broadcast_send')).toHaveLength(0);
  });
  it('при выключенных уведомлениях по сборам отправка недоступна, виден запрет', async () => {
    seed();
    fake.rpc.camp_broadcast_list = () => [];
    fake.rpc.camp_broadcast_preview = () => ({ ...preview, enabled: false });
    await openCamp('Рассылки');
    fireEvent.change(await screen.findByLabelText('Текст рассылки'), { target: { value: 'Текст' } });
    fireEvent.click(screen.getByRole('button', { name: 'Предпросмотр' }));
    expect(await screen.findByText(/Уведомления по сборам выключены/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Отправить/ })).toBeNull();
  });
  it('отказ базы при отправке (состав изменился) показывается, предпросмотр сбрасывается', async () => {
    seed();
    fake.rpc.camp_broadcast_list = () => [];
    fake.rpc.camp_broadcast_preview = () => preview;
    fake.rpc.camp_broadcast_send = () => ({ error: { message: 'recipients changed' } });
    await openCamp('Рассылки');
    fireEvent.change(await screen.findByLabelText('Текст рассылки'), { target: { value: 'Текст' } });
    fireEvent.click(screen.getByRole('button', { name: 'Предпросмотр' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Отправить 12 получателям' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отправить' }));
    expect(await screen.findByText('Список получателей изменился. Сделайте предпросмотр заново.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Отправить/ })).toBeNull();
  });
  it('предпросмотр: список получателей (каждый родитель отдельно) и недоступные с причиной', async () => {
    seed();
    fake.rpc.camp_broadcast_list = () => [];
    fake.rpc.camp_broadcast_preview = () => ({ ...preview, blocked: [{ name: 'Папа Борис', reason: 'notifications_off' }, { name: 'Мама Вера', reason: 'daily_limit' }] });
    await openCamp('Рассылки');
    fireEvent.change(await screen.findByLabelText('Текст рассылки'), { target: { value: 'Текст' } });
    fireEvent.click(screen.getByRole('button', { name: 'Предпросмотр' }));
    await screen.findByText('Получателей: 12');
    const list = screen.getByRole('list', { name: 'Получатели' });
    expect(within(list).getAllByRole('listitem').map(e => e.textContent)).toEqual(['Мама Анна', 'Папа Анны']);
    const blocked = screen.getByRole('list', { name: 'Не получат сообщение' });
    expect(within(blocked).getAllByRole('listitem').map(e => e.textContent)).toEqual([
      'Папа Борис: выключены уведомления бота',
      'Мама Вера: уже три сообщения рассылок за сутки',
    ]);
    expect(screen.getByText(/другим членом семьи не заменяются/)).toBeInTheDocument();
  });
  it('результат рассылки по получателям: отправлено, не доставлено с причиной, очищено, ждет', async () => {
    seed();
    fake.rpc.camp_broadcast_list = () => [{ id: 'b1', kind: 'info', body: 'Выезд', recipients: 4, author_name: 'Админ', created_at: '2026-11-10T08:00:00Z', pending: 1, sent: 1, failed: 1, cleared: 1 }];
    fake.rpc.camp_broadcast_recipients = () => [
      { name: 'Мама Анна', state: 'sent', error: null },
      { name: 'Папа Борис', state: 'failed', error: 'Forbidden: bot was blocked by the user' },
      { name: 'Мама Вера', state: 'pending', error: null },
      { name: 'Папа Глеб', state: 'cleared', error: null },
    ];
    await openCamp('Рассылки');
    fireEvent.click(await screen.findByRole('button', { name: 'Результат' }));
    const list = await screen.findByRole('list', { name: 'Результат по получателям' });
    expect(fake.rpcCalls('camp_broadcast_recipients')[0]).toEqual({ bid: 'b1' });
    expect(within(list).getAllByRole('listitem').map(e => e.textContent)).toEqual([
      'Мама Анна: отправлено',
      'Папа Борис: не доставлено (Forbidden: bot was blocked by the user)',
      'Мама Вера: ждет отправки',
      'Папа Глеб: очищено из очереди',
    ]);
    expect(list.style.overflowWrap).toBe('anywhere'); // длинный текст ошибки не выходит за край экрана (113)
  });
  it('результат рассылки: рядом с родителем его дети, одноименные родители различимы (#969)', async () => {
    seed();
    fake.rpc.camp_broadcast_list = () => [{ id: 'b2', kind: 'info', body: 'Выезд', recipients: 3, author_name: 'Админ', created_at: '2026-11-10T08:00:00Z', pending: 0, sent: 2, failed: 1, cleared: 0 }];
    fake.rpc.camp_broadcast_recipients = () => [
      { name: 'Мама Анна', state: 'sent', error: null, children: 'Аня, Боря' },
      { name: 'Мама Анна', state: 'failed', error: 'Bad Request: chat not found', children: 'Вася' },
      { name: 'Папа Глеб', state: 'sent', error: null, children: null },
    ];
    await openCamp('Рассылки');
    fireEvent.click(await screen.findByRole('button', { name: 'Результат' }));
    const list = await screen.findByRole('list', { name: 'Результат по получателям' });
    expect(within(list).getAllByRole('listitem').map(e => e.textContent)).toEqual([
      'Мама Анна (Аня, Боря): отправлено',
      'Мама Анна (Вася): не доставлено (Bad Request: chat not found)',
      'Папа Глеб: отправлено',
    ]);
  });
  it('подавленные по согласию (skipped): отдельный счетчик журнала и строка результата', async () => {
    seed();
    fake.rpc.camp_broadcast_list = () => [{ id: 'b3', kind: 'reminder', body: 'Напоминание', recipients: 3, author_name: 'Админ', created_at: '2026-11-10T08:00:00Z', pending: 0, sent: 1, failed: 0, skipped: 1, cleared: 1 }];
    fake.rpc.camp_broadcast_recipients = () => [
      { name: 'Мама Анна', state: 'sent', error: null },
      { name: 'Папа Борис', state: 'skipped', error: 'consent' },
      { name: 'Мама Вера', state: 'cleared', error: null },
    ];
    await openCamp('Рассылки');
    expect(await screen.findByText('Получателей 3: ждет 0, отправлено 1, не доставлено 0, не отправлено из-за согласия 1, очищено 1')).toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Результат' }));
    const list = await screen.findByRole('list', { name: 'Результат по получателям' });
    expect(within(list).getAllByRole('listitem').map(e => e.textContent)).toEqual([
      'Мама Анна: отправлено',
      'Папа Борис: не отправлено: нет согласия',
      'Мама Вера: очищено из очереди',
    ]);
  });
  it('повторная отправка той же рассылки отклоняется базой: показан понятный текст и предпросмотр сброшен', async () => {
    seed();
    fake.rpc.camp_broadcast_list = () => [];
    fake.rpc.camp_broadcast_preview = () => preview;
    fake.rpc.camp_broadcast_send = () => ({ error: { message: 'duplicate broadcast' } });
    await openCamp('Рассылки');
    fireEvent.change(await screen.findByLabelText('Текст рассылки'), { target: { value: 'Текст' } });
    fireEvent.click(screen.getByRole('button', { name: 'Предпросмотр' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Отправить 12 получателям' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отправить' }));
    expect(await screen.findByText('Такая рассылка уже отправлена. Повторить можно позже.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Отправить/ })).toBeNull();
  });
  it('журнал: вид, автор, текст и итоги отправки', async () => {
    seed();
    fake.rpc.camp_broadcast_list = () => [
      { id: 'b1', kind: 'info', body: 'Выезд в 9:00', recipients: 12, author_name: 'Админ', created_at: '2026-11-10T08:00:00Z', pending: 2, sent: 8, failed: 1, cleared: 1 },
      { id: 'b2', kind: 'reminder', body: 'Напоминание об оплате (остаток каждой семьи подставлен автоматически)', recipients: 3, author_name: 'Админ', created_at: '2026-11-09T08:00:00Z', pending: 0, sent: 3, failed: 0, cleared: 0 },
    ];
    await openCamp('Рассылки');
    expect(await screen.findByText(/Выезд в 9:00/)).toBeInTheDocument();
    expect(screen.getByText('Получателей 12: ждет 2, отправлено 8, не доставлено 1, очищено 1')).toBeInTheDocument();
    expect(screen.getByText('Получателей 3: ждет 0, отправлено 3, не доставлено 0, очищено 0')).toBeInTheDocument();
  });
});

describe('Админ: возврат и замена (условие 48)', () => {
  async function openPart(name: string) {
    await openCamp();
    // отмененная запись с деньгами есть и в блоке «Требует внимания» (условие 66), открываем строку общего списка
    const rows = await screen.findAllByText(name);
    fireEvent.click(rows[rows.length - 1]);
  }
  it('возврат: сумма, дата, комментарий, подтверждение, camp_refund', async () => {
    seed();
    fake.rpc.camp_refund = () => 'r1';
    await openPart('Сидоров Ян');
    fireEvent.change(await screen.findByLabelText('Сумма возврата, ₾'), { target: { value: '150' } });
    fireEvent.change(screen.getByLabelText('Комментарий к возврату'), { target: { value: 'По условиям отмены' } });
    // #719: без способа возврата кнопка недоступна
    expect(screen.getByRole('button', { name: 'Оформить возврат' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Способ возврата'), { target: { value: 'Наличные' } });
    fireEvent.click(screen.getByRole('button', { name: 'Оформить возврат' }));
    expect(fake.rpcCalls('camp_refund')).toHaveLength(0);
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByText('Способ')).toBeInTheDocument();
    expect(within(dlg).getByText('Наличные')).toBeInTheDocument();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Вернуть деньги' }));
    await waitFor(() => expect(fake.rpcCalls('camp_refund')).toHaveLength(1));
    const a = fake.rpcCalls('camp_refund')[0];
    expect(a).toMatchObject({ pid: 'cp2', amt: 150, cmt: 'По условиям отмены', mth: 'Наличные' });
    expect(a.d).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(a.req).toMatch(/^[0-9a-f-]{36}$/);
  });
  const doRefund = async (amount: string, method = 'Наличные') => {
    fireEvent.change(await screen.findByLabelText('Сумма возврата, ₾'), { target: { value: amount } });
    fireEvent.change(screen.getByLabelText('Способ возврата'), { target: { value: method } });
    fireEvent.click(screen.getByRole('button', { name: 'Оформить возврат' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Вернуть деньги' }));
  };
  it('возврат #721: после ошибки связи повтор тех же данных уходит с тем же ключом, другие данные получают новый', async () => {
    seed();
    let n = 0;
    fake.rpc.camp_refund = () => (++n === 1 ? { error: { message: 'Failed to fetch' } } : { id: 'r1', duplicate: false });
    await openPart('Сидоров Ян');
    await doRefund('150');
    await waitFor(() => expect(fake.rpcCalls('camp_refund')).toHaveLength(1));
    await doRefund('150');
    await waitFor(() => expect(fake.rpcCalls('camp_refund')).toHaveLength(2));
    const [first, second] = fake.rpcCalls('camp_refund');
    expect(second.req).toBe(first.req);
    await waitFor(() => expect(screen.getByLabelText('Сумма возврата, ₾')).toHaveValue(''));
    await doRefund('100');
    await waitFor(() => expect(fake.rpcCalls('camp_refund')).toHaveLength(3));
    expect(fake.rpcCalls('camp_refund')[2].req).not.toBe(first.req);
  });
  it('возврат #719: перевод уходит как mth, смена только способа дает новый ключ', async () => {
    seed();
    fake.rpc.camp_refund = () => ({ error: { message: 'Failed to fetch' } });
    await openPart('Сидоров Ян');
    await doRefund('150', 'Наличные');
    await waitFor(() => expect(fake.rpcCalls('camp_refund')).toHaveLength(1));
    await doRefund('150', 'Перевод');
    await waitFor(() => expect(fake.rpcCalls('camp_refund')).toHaveLength(2));
    const [a, b] = fake.rpcCalls('camp_refund');
    expect(a.mth).toBe('Наличные');
    expect(b.mth).toBe('Перевод');
    expect(b.req).not.toBe(a.req);
  });
  it('возврат #719: ответ bad method показывается понятным текстом', async () => {
    seed();
    fake.rpc.camp_refund = () => ({ error: { message: 'bad method' } });
    await openPart('Сидоров Ян');
    await doRefund('150');
    expect(await screen.findByText('Выберите способ возврата: наличные или перевод.')).toBeInTheDocument();
  });
  it('возврат #721: успешный возврат сбрасывает ключ, следующий самостоятельный возврат с теми же данными получает новый', async () => {
    seed();
    fake.rpc.camp_refund = () => ({ id: 'r1', duplicate: false });
    await openPart('Сидоров Ян');
    await doRefund('50');
    await waitFor(() => expect(fake.rpcCalls('camp_refund')).toHaveLength(1));
    await waitFor(() => expect(screen.getByLabelText('Сумма возврата, ₾')).toHaveValue(''));
    await doRefund('50');
    await waitFor(() => expect(fake.rpcCalls('camp_refund')).toHaveLength(2));
    const [a, b] = fake.rpcCalls('camp_refund');
    expect(b.req).not.toBe(a.req);
  });
  it('возврат #721: duplicate = true показывается как «уже записан», не как ошибка', async () => {
    seed();
    fake.rpc.camp_refund = () => ({ id: 'r1', duplicate: true });
    await openPart('Сидоров Ян');
    await doRefund('150');
    expect(await screen.findByText('Этот возврат уже был записан ранее, второй не создан.')).toBeInTheDocument();
  });
  it('возврат #721: ключ, использованный с другими данными, показывается понятным текстом', async () => {
    seed();
    fake.rpc.camp_refund = () => ({ error: { message: 'request id reused' } });
    await openPart('Сидоров Ян');
    await doRefund('150');
    expect(await screen.findByText(/Возврат с такими данными уже записан с другими параметрами/)).toBeInTheDocument();
  });
  it('возврат выше внесенного и неверная сумма: кнопка недоступна или показывается ответ базы', async () => {
    seed();
    fake.rpc.camp_refund = () => ({ error: { message: 'refund above paid' } });
    await openPart('Сидоров Ян');
    const btn = await screen.findByRole('button', { name: 'Оформить возврат' });
    expect(btn).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Сумма возврата, ₾'), { target: { value: '-5' } });
    expect(btn).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Сумма возврата, ₾'), { target: { value: '999' } });
    fireEvent.change(screen.getByLabelText('Способ возврата'), { target: { value: 'Наличные' } });
    fireEvent.click(btn);
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Вернуть деньги' }));
    expect(await screen.findByText('Возврат больше внесенной суммы.')).toBeInTheDocument();
  });
  it('без внесенных денег раздела возврата нет', async () => {
    seed();
    (fake.db.camp_participants as Array<Record<string, unknown>>)[1].camp_payments = [];
    await openPart('Сидоров Ян');
    await screen.findByRole('heading', { name: 'Сидоров Ян' });
    expect(screen.queryByRole('button', { name: 'Оформить возврат' })).toBeNull();
  });
  it('замена: у отменившего выбирается записанный участник, camp_replace_participant', async () => {
    seed();
    fake.rpc.camp_replace_participant = () => 'rp1';
    await openPart('Сидоров Ян');
    const sel = await screen.findByLabelText('Кто занял место');
    expect(within(sel).getAllByRole('option').map(o => o.textContent)).toEqual(['Выберите участника', 'Иванов Петр']);
    fireEvent.change(sel, { target: { value: 'cp1' } });
    fireEvent.change(screen.getByLabelText('Комментарий к замене'), { target: { value: 'Деньги переданы вручную' } });
    fireEvent.click(screen.getByRole('button', { name: 'Оформить замену' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Оформить замену' }));
    await waitFor(() => expect(fake.rpcCalls('camp_replace_participant')[0]).toEqual({ old_pid: 'cp2', new_pid: 'cp1', nt: 'Деньги переданы вручную' }));
  });
  it('у записанного участника раздела замены нет', async () => {
    seed();
    await openPart('Иванов Петр');
    await screen.findByRole('heading', { name: 'Иванов Петр' });
    expect(screen.queryByLabelText('Кто занял место')).toBeNull();
  });
});

describe('Админ: рассылка записанным на сбор (условия 69-71)', () => {
  const preview = { recipients: 3, messages: 3, list: [{ name: 'Мама Анна' }], blocked: [] as { name: string; reason: string }[], sample: 'Сбор «Зимний лагерь»:\nВыезд', token: 't', unreachable: 2, enabled: true };
  it('три вида, по умолчанию «Записанным на сбор»; «Всем родителям клуба» уходит прежним видом info', async () => {
    seed();
    fake.rpc.camp_broadcast_list = () => [];
    fake.rpc.camp_broadcast_preview = () => preview;
    await openCamp('Рассылки');
    expect(await screen.findByRole('button', { name: 'Записанным на сбор', pressed: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Всем родителям клуба' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Напоминание об оплате' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Предпросмотр' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Текст рассылки'), { target: { value: 'Выезд' } });
    fireEvent.click(screen.getByRole('button', { name: 'Предпросмотр' }));
    expect(await screen.findByText('Записанных участников, до семьи которых рассылка не дойдет: 2')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Всем родителям клуба' }));
    fireEvent.click(screen.getByRole('button', { name: 'Предпросмотр' }));
    await waitFor(() => expect(fake.rpcCalls('camp_broadcast_preview')).toHaveLength(2));
    expect(fake.rpcCalls('camp_broadcast_preview').map(c => (c as { k: string }).k)).toEqual(['participants', 'info']);
  });
  it('«Не записанным на сбор» уходит видом unregistered, по умолчанию остается «Записанным» (условие 106)', async () => {
    seed();
    fake.rpc.camp_broadcast_list = () => [{ id: 'b2', kind: 'unregistered', body: 'Бронь', recipients: 4, author_name: 'Админ', created_at: '2026-12-04T10:00:00Z', pending: 0, sent: 4, failed: 0, skipped: 0, cleared: 0 }];
    fake.rpc.camp_broadcast_preview = () => ({ ...preview, unreachable: null });
    await openCamp('Рассылки');
    expect(await screen.findByRole('button', { name: 'Записанным на сбор', pressed: true })).toBeInTheDocument();
    expect(await screen.findByText('Не записанным на сбор', { selector: 'b' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Не записанным на сбор' }));
    fireEvent.change(screen.getByPlaceholderText('Сообщение родителям, чьи дети еще не записаны'), { target: { value: 'Бронь до 5 декабря' } });
    fireEvent.click(screen.getByRole('button', { name: 'Предпросмотр' }));
    await waitFor(() => expect(fake.rpcCalls('camp_broadcast_preview')).toHaveLength(1));
    expect(fake.rpcCalls('camp_broadcast_preview')[0]).toEqual({ cid: 'c1', k: 'unregistered', b: 'Бронь до 5 декабря' });
    expect(screen.queryByText(/не дойдет/)).toBeNull();
  });
  it('журнал подписывает вид записанным', async () => {
    seed();
    fake.rpc.camp_broadcast_list = () => [{ id: 'b1', kind: 'participants', body: 'Выезд', recipients: 3, author_name: 'Админ', created_at: '2026-11-12T10:00:00Z', pending: 0, sent: 3, failed: 0, skipped: 0, cleared: 0 }];
    await openCamp('Рассылки');
    expect(await screen.findByText('Записанным на сбор', { selector: 'b' })).toBeInTheDocument();
  });
});
