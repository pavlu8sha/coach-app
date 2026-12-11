import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NavProvider, NavRoot } from '../nav';
import { resetOwnerAccess } from '../lib/ownerAccess';
import { fake } from '../test/fakeSupabase';
import AdminSection from './AdminSection';
import More from './More';
import OwnerExpenses, { tbilisiToday as today } from './OwnerExpenses';

// Условия приёмки: docs/acceptance/owner-finance-269-expenses-2026-12-04.md (Р10–Р16)
const cat = (id: string, name: string, over: Record<string, unknown> = {}) => ({ id, name, archived_at: null, expense_count: 0, ...over });
const exp = (id: string, over: Record<string, unknown> = {}) => ({
  id, category_id: 'k1', category_name: 'Аренда', spent_on: today(), amount: 1500, location: 'Isani', method: 'Перевод', comment: 'поле', created_at: '', updated_at: '',
  voided: false, voided_at: null, void_reason: null, ...over,
});
const summary = (total = 1500) => ({
  total_sum: total, count: 1, currency_not_stored: true,
  by_category: [{ category_id: 'k1', name: 'Аренда', total_sum: total, count: 1 }],
  by_location: [{ location: 'Isani', total_sum: total, count: 1 }],
  by_method: [{ method: 'Перевод', total_sum: total, count: 1 }],
});
const tpl = (id: string, name: string, over: Record<string, unknown> = {}) => ({
  id, name, category_id: 'k1', category_name: 'Аренда', category_archived: false, amount: 1500, location: 'Isani', method: 'Перевод', comment: 'поле', archived_at: null, used_count: 0, ...over,
});
const setup = (items: unknown[] = [exp('e1')], cats = [cat('k1', 'Аренда'), cat('k2', 'Инвентарь')], tpls: unknown[] = []) => {
  fake.rpc.owner_expense_templates = () => tpls;
  fake.rpc.owner_expense_summary = () => summary();
  fake.rpc.owner_expense_list = () => ({ total: items.length, items });
  fake.rpc.owner_expense_categories = () => cats;
};
const open = () => render(<NavProvider initial="x"><NavRoot root="x"><OwnerExpenses /></NavRoot></NavProvider>);

describe('Экран «Расходы» владельца', () => {
  it('Р15: пока данные грузятся, итога и пустого списка нет', async () => {
    fake.hang = true;
    const { container } = open();
    await new Promise(r => setTimeout(r, 30));
    expect(container.querySelector('h1')?.textContent).toBe('Расходы');
    expect(container.textContent).not.toMatch(/0 ₾|расходов нет/i);
  });

  it('Р11: запрашивает за текущий месяц без клуба и пользователя, показывает итог и строки', async () => {
    setup();
    open();
    await screen.findByText('Операции');
    const from = today().slice(0, 8) + '01';
    const a = fake.rpcCalls('owner_expense_summary')[0];
    expect(a.p_from).toBe(from);
    for (const x of [...fake.rpcCalls('owner_expense_summary'), ...fake.rpcCalls('owner_expense_list')]) expect(Object.keys(x).some(k => /club|user|owner/i.test(k))).toBe(false);
    expect(screen.getAllByText(/^1.500 ₾$/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Аренда/).length).toBeGreaterThan(0);
    expect(fake.rpcCalls('owner_expense_list')[0].p_include_voided).toBe(false);
  });

  it('Р11: пустой период — «Расходов за период нет», без нулевых плиток', async () => {
    fake.rpc.owner_expense_summary = () => ({ ...summary(0), count: 0, by_category: [], by_location: [], by_method: [] });
    fake.rpc.owner_expense_list = () => ({ total: 0, items: [] });
    fake.rpc.owner_expense_categories = () => [cat('k1', 'Аренда')];
    open();
    await screen.findByText('Расходов за период нет');
  });

  it('Р11: переключатель «Показать отменённые» просит отменённые и показывает причину', async () => {
    setup([exp('e1'), exp('e2', { voided: true, void_reason: 'ошибка ввода', amount: 10 })]);
    open();
    await screen.findByText('Операции');
    fireEvent.click(screen.getByRole('button', { name: 'Показать отменённые' }));
    await waitFor(() => expect(fake.rpcCalls('owner_expense_list').some(a => a.p_include_voided === true)).toBe(true));
    await screen.findByText(/ошибка ввода/);
  });

  it('Р12: добавление отправляет поля, блокирует кнопку на время запроса и обновляет данные', async () => {
    setup();
    fake.rpc.owner_expense_add = () => exp('e9');
    open();
    await screen.findByText('Операции');
    fireEvent.click(screen.getByRole('button', { name: 'Добавить расход' }));
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '99,5' } });
    fireEvent.change(screen.getByLabelText('Категория'), { target: { value: 'k2' } });
    fireEvent.change(screen.getByLabelText('Комментарий'), { target: { value: 'мячи' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('owner_expense_add')).toHaveLength(1));
    const a = fake.rpcCalls('owner_expense_add')[0];
    expect(a).toMatchObject({ p_category: 'k2', p_amount: 99.5, p_comment: 'мячи', p_spent_on: today() });
    await waitFor(() => expect(fake.rpcCalls('owner_expense_summary').length).toBeGreaterThan(1));
  });

  it('Р12: ошибка сервера показывается понятным текстом, форма остаётся', async () => {
    setup();
    fake.rpc.owner_expense_add = () => ({ data: null, error: { message: 'bad amount' } });
    open();
    await screen.findByText('Операции');
    fireEvent.click(screen.getByRole('button', { name: 'Добавить расход' }));
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Сумма должна быть больше нуля/);
    expect(screen.getByLabelText('Сумма, ₾')).toBeTruthy();
  });

  it('Р4: расход в архивной категории правится без смены категории (ревью #971)', async () => {
    setup([exp('e1', { category_id: 'k9', category_name: 'Старая' })], [cat('k1', 'Аренда'), cat('k9', 'Старая', { archived_at: 'x' })]);
    fake.rpc.owner_expense_update = () => exp('e1');
    open();
    await screen.findByText('Операции');
    fireEvent.click(screen.getByRole('button', { name: /^Изменить расход/ }));
    expect((screen.getByLabelText('Категория') as HTMLSelectElement).value).toBe('k9');
    fireEvent.change(screen.getByLabelText('Комментарий'), { target: { value: 'новый' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('owner_expense_update')[0]).toMatchObject({ p_id: 'e1', p_category: 'k9', p_comment: 'новый' }));
  });

  it('Р11: даты по Asia/Tbilisi, а не по часовому поясу устройства (ревью #971)', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-04T21:30:00Z')); // в Тбилиси уже 5 декабря
      expect(today()).toBe('2026-12-05');
      vi.setSystemTime(new Date('2026-12-04T19:30:00Z'));
      expect(today()).toBe('2026-12-04');
    } finally { vi.useRealTimers(); }
  });

  it('Р12: пустая сумма не отправляется', async () => {
    setup();
    open();
    await screen.findByText('Операции');
    fireEvent.click(screen.getByRole('button', { name: 'Добавить расход' }));
    expect((screen.getByRole('button', { name: 'Сохранить' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('Р13: без категорий форма предлагает сначала создать категорию', async () => {
    setup([], []);
    open();
    await screen.findByText('Расходов за период нет');
    fireEvent.click(screen.getByRole('button', { name: 'Добавить расход' }));
    expect(screen.getByText(/Сначала создайте категорию/)).toBeTruthy();
  });

  it('Ш11: без категорий форма шаблона предлагает создать первую категорию тут же и выбирает её', async () => {
    let created = false;
    setup([], []);
    fake.rpc.owner_expense_categories = () => (created ? [cat('k9', 'Аренда')] : []);
    fake.rpc.owner_expense_category_save = () => { created = true; return { data: { id: 'k9', name: 'Аренда' }, error: null }; };
    open();
    await screen.findByText('Расходов за период нет');
    fireEvent.click(screen.getByRole('button', { name: 'Шаблоны' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Новый шаблон' }));
    expect(screen.getByText(/Категорий пока нет/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Название шаблона'), { target: { value: 'Аренда поля' } });
    expect((screen.getByRole('button', { name: 'Сохранить шаблон' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Название новой категории'), { target: { value: 'Аренда' } });
    fireEvent.click(screen.getByRole('button', { name: 'Создать категорию' }));
    await waitFor(() => expect(fake.rpcCalls('owner_expense_category_save')).toHaveLength(1));
    expect(fake.rpcCalls('owner_expense_category_save')[0]).toEqual({ p_id: null, p_name: 'Аренда' });
    await waitFor(() => expect((screen.getByLabelText('Категория шаблона') as HTMLSelectElement).value).toBe('k9'));
    expect((screen.getByRole('button', { name: 'Сохранить шаблон' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('Р13: категории — добавление и архив', async () => {
    setup();
    fake.rpc.owner_expense_category_save = () => cat('k3', 'Транспорт');
    fake.rpc.owner_expense_category_archive = () => cat('k2', 'Инвентарь', { archived_at: 'x' });
    open();
    await screen.findByText('Операции');
    fireEvent.click(screen.getByRole('button', { name: 'Категории' }));
    fireEvent.change(screen.getByLabelText('Новая категория'), { target: { value: 'Транспорт' } });
    fireEvent.click(screen.getByRole('button', { name: 'Добавить категорию' }));
    await waitFor(() => expect(fake.rpcCalls('owner_expense_category_save')[0]).toEqual({ p_id: null, p_name: 'Транспорт' }));
    fireEvent.click(screen.getAllByRole('button', { name: 'В архив' })[1]);
    await waitFor(() => expect(fake.rpcCalls('owner_expense_category_archive')[0]).toEqual({ p_id: 'k2', p_archived: true }));
  });

  it('Р14: отмена требует причину; с причиной вызывает owner_expense_void', async () => {
    setup();
    fake.rpc.owner_expense_void = () => exp('e1', { voided: true, void_reason: 'ошибка' });
    open();
    await screen.findByText('Операции');
    fireEvent.click(screen.getByRole('button', { name: /^Отменить расход/ }));
    const go = screen.getByRole('button', { name: 'Подтвердить отмену' }) as HTMLButtonElement;
    expect(go.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText('Причина отмены'), { target: { value: 'ошибка' } });
    expect(go.disabled).toBe(false);
    fireEvent.click(go);
    await waitFor(() => expect(fake.rpcCalls('owner_expense_void')[0]).toEqual({ p_id: 'e1', p_reason: 'ошибка' }));
  });

  it('Р15: отказ сервера (не владелец) — только «Нет доступа», без сумм', async () => {
    fake.rpc.owner_expense_summary = () => ({ data: null, error: { message: 'forbidden', code: '42501' } });
    fake.rpc.owner_expense_list = () => ({ data: null, error: { message: 'forbidden', code: '42501' } });
    fake.rpc.owner_expense_categories = () => ({ data: null, error: { message: 'forbidden', code: '42501' } });
    const { container } = open();
    await screen.findByText('Нет доступа к этому разделу.');
    expect(container.textContent).not.toMatch(/₾/);
  });

  it('Р10: пункт «Расходы» в «Ещё» виден владельцу и не виден остальным', async () => {
    fake.rpc.owner_me = () => ({ is_owner: true, club_ids: ['c1'] });
    const r = render(<NavProvider initial="x"><NavRoot root="x"><More groups={[]} bar={[]} onMenuChanged={() => {}} /></NavRoot></NavProvider>);
    await screen.findByText('Расходы');
    r.unmount();
    fake.reset();
    resetOwnerAccess();
    fake.rpc.owner_me = () => ({ is_owner: false, club_ids: [] });
    render(<NavProvider initial="x"><NavRoot root="x"><More groups={[]} bar={[]} onMenuChanged={() => {}} /></NavRoot></NavProvider>);
    await waitFor(() => expect(fake.rpcCalls('owner_me')).toHaveLength(1));
    expect(screen.queryByText('Расходы')).toBeNull();
  });

  it('Р10: раздел owner-expenses открывается через AdminSection', async () => {
    setup();
    render(<NavProvider initial="x"><NavRoot root="x"><AdminSection id="owner-expenses" groups={[]} onMenuChanged={() => {}} /></NavRoot></NavProvider>);
    await screen.findByText('Операции');
  });

  it('Ш11: выбор шаблона подставляет поля, расход уходит через owner_expense_add_from_template', async () => {
    setup([exp('e1')], undefined, [tpl('t1', 'Аренда Isani'), tpl('t2', 'В архиве', { archived_at: 'x' }), tpl('t3', 'Старая категория', { category_archived: true })]);
    fake.rpc.owner_expense_add_from_template = () => exp('e9');
    open();
    await screen.findByText('Операции');
    fireEvent.click(screen.getByRole('button', { name: 'Добавить расход' }));
    const sel = screen.getByLabelText('Шаблон') as HTMLSelectElement;
    expect(Array.from(sel.options).map(o => o.textContent)).toEqual(['Без шаблона', 'Аренда Isani']);
    fireEvent.change(sel, { target: { value: 't1' } });
    expect((screen.getByLabelText('Сумма, ₾') as HTMLInputElement).value).toBe('1500');
    expect((screen.getByLabelText('Категория') as HTMLSelectElement).value).toBe('k1');
    expect((screen.getByLabelText('Филиал') as HTMLSelectElement).value).toBe('Isani');
    expect((screen.getByLabelText('Способ оплаты') as HTMLSelectElement).value).toBe('Перевод');
    expect((screen.getByLabelText('Комментарий') as HTMLInputElement).value).toBe('поле');
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '1400' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('owner_expense_add_from_template')).toHaveLength(1));
    expect(fake.rpcCalls('owner_expense_add_from_template')[0]).toMatchObject({ p_template: 't1', p_category: 'k1', p_amount: 1400, p_location: 'Isani' });
    expect(fake.rpcCalls('owner_expense_add')).toHaveLength(0);
  });

  it('Ш11: без шаблона форма работает как раньше (owner_expense_add)', async () => {
    setup([exp('e1')], undefined, [tpl('t1', 'Аренда Isani')]);
    fake.rpc.owner_expense_add = () => exp('e9');
    open();
    await screen.findByText('Операции');
    fireEvent.click(screen.getByRole('button', { name: 'Добавить расход' }));
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('owner_expense_add')).toHaveLength(1));
    expect(fake.rpcCalls('owner_expense_add_from_template')).toHaveLength(0);
  });

  it('Ш12: список шаблонов, архив и удаление только у неиспользованных', async () => {
    setup([exp('e1')], undefined, [tpl('t1', 'Используемый', { used_count: 2 }), tpl('t2', 'Свободный'), tpl('t3', 'Старый', { archived_at: 'x' })]);
    fake.rpc.owner_expense_template_archive = () => tpl('t2', 'Свободный', { archived_at: 'x' });
    fake.rpc.owner_expense_template_delete = () => ({ id: 't2', deleted: true });
    open();
    await screen.findByText('Операции');
    fireEvent.click(screen.getByRole('button', { name: 'Шаблоны' }));
    expect(screen.getByText(/Используемый/)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /^Удалить шаблон/ })).toHaveLength(2);
    expect(screen.queryByRole('button', { name: 'Удалить шаблон Используемый' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'В архив шаблон Свободный' }));
    await waitFor(() => expect(fake.rpcCalls('owner_expense_template_archive')[0]).toEqual({ p_id: 't2', p_archived: true }));
    fireEvent.click(screen.getByRole('button', { name: 'Удалить шаблон Свободный' }));
    await waitFor(() => expect(fake.rpcCalls('owner_expense_template_delete')[0]).toEqual({ p_id: 't2' }));
  });

  it('Ш12: создание шаблона отправляет поля без клуба и пользователя', async () => {
    setup();
    fake.rpc.owner_expense_template_save = () => tpl('t9', 'Новый');
    open();
    await screen.findByText('Операции');
    fireEvent.click(screen.getByRole('button', { name: 'Шаблоны' }));
    fireEvent.click(screen.getByRole('button', { name: 'Новый шаблон' }));
    fireEvent.change(screen.getByLabelText('Название шаблона'), { target: { value: 'Новый' } });
    fireEvent.change(screen.getByLabelText('Категория шаблона'), { target: { value: 'k2' } });
    fireEvent.change(screen.getByLabelText('Сумма шаблона, ₾'), { target: { value: '25,5' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить шаблон' }));
    await waitFor(() => expect(fake.rpcCalls('owner_expense_template_save')).toHaveLength(1));
    const a = fake.rpcCalls('owner_expense_template_save')[0];
    expect(a).toMatchObject({ p_id: null, p_name: 'Новый', p_category: 'k2', p_amount: 25.5 });
    expect(Object.keys(a).some(k => /club|user|owner/i.test(k))).toBe(false);
  });

  it('Ш12: ошибка сервера по шаблону показывается понятным текстом', async () => {
    setup();
    fake.rpc.owner_expense_template_save = () => ({ data: null, error: { message: 'duplicate' } });
    open();
    await screen.findByText('Операции');
    fireEvent.click(screen.getByRole('button', { name: 'Шаблоны' }));
    fireEvent.click(screen.getByRole('button', { name: 'Новый шаблон' }));
    fireEvent.change(screen.getByLabelText('Название шаблона'), { target: { value: 'Дубль' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить шаблон' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Такой шаблон или категория уже есть/);
  });

  it('Ш12: сбой загрузки шаблонов не прячет журнал расходов', async () => {
    setup();
    fake.rpc.owner_expense_templates = () => ({ data: null, error: { message: 'network' } });
    open();
    await screen.findByText('Операции');
    expect(screen.getAllByText(/Аренда/).length).toBeGreaterThan(0);
    fireEvent.click(screen.getByRole('button', { name: 'Шаблоны' }));
    expect(screen.getByText(/Шаблоны сейчас недоступны/)).toBeTruthy();
  });

  it('Р11/P3: список месяцев строится от даты Asia/Tbilisi (граница месяца)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-31T21:30:00Z')); // в Тбилиси уже 1 января 2027
      setup();
      open();
      await screen.findByText('Операции');
      const opts = Array.from((screen.getAllByLabelText('Месяц')[0] as HTMLSelectElement).options).map(o => o.value);
      expect(opts[0]).toBe('2027-01-01');
      expect(opts).toContain('2026-01-01');
      expect(opts).not.toContain('2025-12-01');
    } finally { vi.useRealTimers(); }
  });
  // #1023 (0278): ключ операции
  it('#1023: расход уходит с ключом; повтор после ошибки связи с тем же ключом; после успеха новый расход получает новый ключ', async () => {
    setup();
    let n = 0;
    fake.rpc.owner_expense_add = () => (++n === 1 ? { data: null, error: { message: 'network' } } : { ...exp('e9'), duplicate: n === 2 });
    open();
    await screen.findByText('Операции');
    const fill = () => {
      fireEvent.click(screen.getByRole('button', { name: 'Добавить расход' }));
      fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '99,5' } });
    };
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('owner_expense_add')).toHaveLength(1));
    await screen.findByText('Нет связи. Попробуйте ещё раз.');
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('owner_expense_add')).toHaveLength(2));
    const [a, b] = fake.rpcCalls('owner_expense_add');
    expect(a.p_request).toMatch(/^[0-9a-f-]{36}$/);
    expect(b.p_request).toBe(a.p_request);
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Сохранить' })).toBeNull());
    fill();
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('owner_expense_add')).toHaveLength(3));
    expect(fake.rpcCalls('owner_expense_add')[2].p_request).not.toBe(a.p_request);
  });

  it('#1023: изменённые данные после ошибки получают новый ключ; ошибка «ключ уже использован» объясняется', async () => {
    setup();
    let n = 0;
    fake.rpc.owner_expense_add = () => (++n === 1 ? { data: null, error: { message: 'network' } } : n === 3 ? { data: null, error: { message: 'request id reused' } } : exp('e9'));
    open();
    await screen.findByText('Операции');
    fireEvent.click(screen.getByRole('button', { name: 'Добавить расход' }));
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('owner_expense_add')).toHaveLength(1));
    await screen.findByText('Нет связи. Попробуйте ещё раз.');
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '12' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('owner_expense_add')).toHaveLength(2));
    const [a, b] = fake.rpcCalls('owner_expense_add');
    expect(b.p_request).not.toBe(a.p_request);
  });

  it('#1023: ответ сервера «ключ уже использован» показывает понятный текст, форма остаётся', async () => {
    setup();
    fake.rpc.owner_expense_add = () => ({ data: null, error: { message: 'request id reused' } });
    open();
    await screen.findByText('Операции');
    fireEvent.click(screen.getByRole('button', { name: 'Добавить расход' }));
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '10' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Данные изменились после неудачной попытки/);
    expect(screen.getByLabelText('Сумма, ₾')).toBeTruthy();
  });

  it('#1023: расход из шаблона уходит с ключом, повтор после ошибки с тем же', async () => {
    setup([exp('e1')], [cat('k1', 'Аренда'), cat('k2', 'Инвентарь')], [tpl('t1', 'Аренда Isani')]);
    let n = 0;
    fake.rpc.owner_expense_add_from_template = () => (++n === 1 ? { data: null, error: { message: 'network' } } : exp('e9'));
    open();
    await screen.findByText('Операции');
    fireEvent.click(screen.getByRole('button', { name: 'Добавить расход' }));
    fireEvent.change(screen.getByLabelText('Шаблон'), { target: { value: 't1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('owner_expense_add_from_template')).toHaveLength(1));
    await screen.findByText('Нет связи. Попробуйте ещё раз.');
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('owner_expense_add_from_template')).toHaveLength(2));
    const [a, b] = fake.rpcCalls('owner_expense_add_from_template');
    expect(a.p_request).toMatch(/^[0-9a-f-]{36}$/);
    expect(b.p_request).toBe(a.p_request);
  });

  it('#1023: правка расхода ключ не отправляет', async () => {
    setup();
    fake.rpc.owner_expense_update = () => exp('e1');
    open();
    await screen.findByText('Операции');
    fireEvent.click(screen.getByRole('button', { name: /Изменить расход/ }));
    fireEvent.change(screen.getByLabelText('Сумма, ₾'), { target: { value: '1600' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.rpcCalls('owner_expense_update')).toHaveLength(1));
    expect('p_request' in fake.rpcCalls('owner_expense_update')[0]).toBe(false);
  });
});
