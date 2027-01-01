import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { mockShellAuth } from '../test/shellAuth';
import { fake } from '../test/fakeSupabase';
import { tbilisiToday } from '../lib/campAttention';
import App from '../App';

const camp = '82000000-0000-4000-9000-000000000020';
const tomorrow = new Date(Date.parse(tbilisiToday() + 'T12:00Z') + 86400000).toISOString().slice(0, 10);
const row = { event_id: 'camp:' + camp + ':' + tomorrow, event_date: tomorrow, event_time: null, event_type: 'camp', title: 'Сбор в горах', location: 'Сурами', event_status: 'upcoming', attendance_status: null };
async function openCalendar(day = tomorrow, beforeRender?: () => void) {
  const dayRow = {...row, event_id:'camp:' + camp + ':' + day, event_date:day};
  fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'parent' }];
  fake.rpc.my_children = () => [{ player_id: 'p1', full_name: 'Аня' }, { player_id: 'p2', full_name: 'Ника' }];
  fake.db.player_guardians = ['p1','p2'].map(id => ({ user_id:'u', player_id:id, players:{id, full_name:id==='p2'?'Ника':'Аня', status:'active', club_id:'our'} }));
  fake.db.players = fake.db.player_guardians.map(g => g.players);
  fake.db.camp_participants = ['p1','p2'].map(id => ({id:'part-'+id, player_id:id, camp_id:camp, status:'registered', amount:10, camp_payments:[]}));
  fake.db.camp_tariffs = [{ id:'tariff', camp_id:camp, active:true, name:'На день', price:10 }];
  fake.db.camps = [{ id: camp, name: 'Карточка сбора', club_id: 'our', active: true, starts_on: day, ends_on: day }];
  fake.rpc.parent_calendar_additions = ({p_player}) => p_player === 'p2' ? [dayRow] : [];
  beforeRender?.();
  render(<App />);
  fireEvent.click(within(await screen.findByRole('navigation')).getByRole('button', { name: 'Расписание' }));
  fireEvent.change(await screen.findByRole('combobox', { name: 'Ребенок' }), { target: { value: 'p2' } });
  if (day.slice(0, 7) !== tbilisiToday().slice(0, 7)) fireEvent.click(screen.getByRole('button', { name: day > tbilisiToday() ? 'Следующий месяц' : 'Предыдущий месяц' }));
  const label = new Date(day + 'T12:00:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
  fireEvent.click(await screen.findByRole('button', { name: new RegExp('^' + label) }));
  return screen.findByRole('button', { name: row.title });
}

it('из выбранного дня открывается только точный сбор, назад возвращает ребенка и дату', async () => {
  fireEvent.click(await openCalendar());
  expect(await screen.findByRole('heading', { name: 'Карточка сбора' })).toBeInTheDocument();
  expect(screen.queryByText('Аня')).not.toBeInTheDocument();
  expect(screen.getByText('Ника')).toBeInTheDocument();
  expect(fake.rpcCalls('parent_calendar_additions')).toContainEqual({p_player: 'p2', p_from: tomorrow, p_to: tomorrow});
  expect(fake.rpcCalls('camp_seats')).toContainEqual({cid: camp});
  fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
  expect(await screen.findByRole('button', { name: row.title })).toBeInTheDocument();
  expect(screen.getByRole('combobox', {name: 'Ребенок'})).toHaveValue('p2');
  const label = new Date(tomorrow + 'T12:00:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
  expect(screen.getByRole('button', { name: new RegExp('^' + label) })).toHaveAttribute('aria-pressed', 'true');
  fireEvent.change(screen.getByRole('combobox', { name: 'Ребенок' }), { target: { value: 'p1' } });
  expect(screen.queryByRole('button', { name: row.title })).not.toBeInTheDocument();
});

it('если личная запись уже исчезла, другой семейный сбор не подставляется и данные карточки не запрашиваются', async () => {
  const open = await openCalendar();
  fake.rpc.parent_calendar_additions = () => [];
  fireEvent.click(open);
  expect(await screen.findByRole('heading', { name: 'Сбор не найден' })).toBeInTheDocument();
  expect(screen.queryByText('Карточка сбора')).toBeNull();
  expect(fake.rpcCalls('camp_seats')).toHaveLength(0);
  expect(screen.getByRole('button', { name: 'Назад' })).toBeInTheDocument();
});

it('сетевой отказ при повторной проверке не считается отменой записи: карточку можно перечитать', async () => {
  const open = await openCalendar();
  fake.rpc.parent_calendar_additions = () => ({error:{message:'network failure'}});
  fireEvent.click(open);
  await screen.findByText('Не удалось загрузить сборы');
  expect(screen.queryByText('Сбор не найден')).toBeNull();
  fake.rpc.parent_calendar_additions = () => [row];
  fireEvent.click(screen.getByRole('button', {name:'Повторить'}));
  await screen.findByText('Тарифы');
  expect(screen.getByRole('heading', { name: 'Карточка сбора' })).toBeInTheDocument();
});

it.each(['cancelled','moved','disabled'])('изменение после первой проверки: %s, данные другого ребенка и документы не раскрываются', async change => {
  const button = await openCalendar();
  const gate = fake.hold('camp_participants');
  fireEvent.click(button);
  await waitFor(() => expect(fake.holds.camp_participants).toHaveLength(0));
  expect(screen.getByRole('button', { name: 'Назад' })).toBeInTheDocument();
  expect(fake.rpcCalls('camp_seats')).toHaveLength(0);
  expect(screen.queryByText('Карточка сбора')).toBeNull();
  if (change === 'cancelled') fake.db.camp_participants.find(p => p.player_id === 'p2')!.status = 'cancelled';
  else if (change === 'moved') fake.db.camps[0].starts_on = '2099-01-01';
  else fake.db.camps[0].active = false;
  await act(async () => { gate.release(); });
  await screen.findByRole('heading',{name:'Сбор не найден'});
  expect(screen.queryByText(/^Запись отменена\./)).toBeNull();
  expect(screen.queryByText('Аня')).toBeNull();
  expect(screen.queryByText('Карточка сбора')).toBeNull();
  expect(fake.rpcCalls('camp_documents_list')).toHaveLength(0);
  expect(fake.rpcCalls('camp_seats')).toHaveLength(0);
  fireEvent.click(screen.getByRole('button',{name:'Назад'}));
  expect(await screen.findByRole('combobox',{name:'Ребенок'})).toHaveValue('p2');
});

it('неактивный исторический сбор остается доступен, если его последний день уже прошел по времени клуба', async () => {
  const yesterday = new Date(Date.parse(tbilisiToday() + 'T12:00Z') - 86400000).toISOString().slice(0,10);
  const button = await openCalendar(yesterday);
  fake.db.camps[0].active = false;
  fireEvent.click(button);
  await screen.findByText('Тарифы');
  expect(screen.getByRole('heading',{name:'Карточка сбора'})).toBeInTheDocument();
  expect(screen.queryByRole('heading',{name:'Сбор не найден'})).toBeNull();
});

it('показывает обычный текст вместо ссылки, если идентификатор сбора не совпал с днем', async () => {
  const bad = { ...row, title: 'Другой день', event_id: 'camp:' + camp + ':1999-01-01' };
  const fakeBase = { ...row, title: 'Не из списка сборов', event_id: 'camp:82000000-0000-4000-9000-000000000090:' + tomorrow };
  await openCalendar(tomorrow, () => {
    fake.rpc.parent_calendar = () => [fakeBase];
    fake.rpc.my_competition_invitations = () => [];
    fake.rpc.parent_calendar_additions = ({ p_player }) => p_player === 'p2' ? [row, bad] : [];
  });
  for (const title of [bad.title, fakeBase.title]) {
    expect(screen.getByText(title)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: title })).toBeNull();
  }
});

it('назад доступно во время проверки; запоздалый ответ не открывает сбор снова', async () => {
  const button = await openCalendar();
  let release!: (events: unknown[]) => void;
  fake.rpc.parent_calendar_additions = ({ p_from, p_to }) => p_from === p_to
    ? new Promise(resolve => { release = resolve; }) : [row];
  fireEvent.click(button);
  await waitFor(() => expect(release).toBeTypeOf('function'));
  fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
  await screen.findByRole('button', { name: row.title });
  await act(async () => release([row]));
  expect(fake.rpcCalls('camp_seats')).toHaveLength(0);
  expect(screen.queryByRole('heading', { name: 'Карточка сбора' })).toBeNull();
});

it('не продолжает загрузку карточки старого аккаунта после подтвержденного переключения', async () => {
  const auth = mockShellAuth();
  try {
    const button = await openCalendar(tomorrow, () => {
      fake.db.users.push({id:'other-parent', is_admin:false, chosen_role:'parent'});
    });
    fake.rpc.my_children = () => [];
    let release!: (events: unknown[]) => void;
    fake.rpc.parent_calendar_additions = () => new Promise(resolve => { release = resolve; });
    fireEvent.click(button);
    await waitFor(() => expect(release).toBeTypeOf('function'));
    await auth.change('SIGNED_IN', 'other-parent');
    await screen.findByRole('button', { name: 'Оплата' });
    await act(async () => release([row]));
    expect(screen.queryByRole('heading', { name: 'Карточка сбора' })).toBeNull();
    expect(screen.queryByText(row.title)).toBeNull();
    expect(fake.rpcCalls('camp_seats')).toHaveLength(0);
  } finally { auth.restore(); }
});

it('после своей отмены сохраняет подтверждение без содержимого закрытой карточки', async () => {
  const open = await openCalendar(tomorrow, () => {
    fake.db.camp_cancel_terms = [{camp_id:camp, version:1, periods:[{from:null,to:null,text:'Старые условия карточки'}]}];
  });
  fireEvent.click(open);
  await screen.findByRole('region', { name: 'Ника' });
  fake.rpc.camp_parent_cancel = ({pid}) => {
    fake.db.camp_participants.find(p => p.id === pid)!.status = 'cancelled';
    return {terms:{text:'Свежий период из ответа'}};
  };
  fake.rpc.parent_calendar_additions = () => fake.db.camp_participants.some(p => p.player_id === 'p2' && p.status === 'registered') ? [row] : [];
  const held = fake.hold('camp_participants');
  fireEvent.click(screen.getByRole('button', { name: 'Отменить запись' }));
  const confirmation = await screen.findByRole('dialog');
  fireEvent.click(within(confirmation).getByRole('button', { name: 'Отменить запись' }));
  await waitFor(() => expect(fake.holds.camp_participants).toHaveLength(0));
  const success = 'Запись отменена. Условия на сегодня: Свежий период из ответа. Сумму возврата определяет администратор.';
  expect(screen.getByText(success)).toHaveAttribute('role', 'status');
  expect(screen.queryByRole('region', { name: 'Ника' })).toBeNull();
  await act(async () => { held.release(); });
  expect(await screen.findByRole('heading', { name: /^Сбор$/ })).toBeInTheDocument();
  expect(screen.getByText(success)).toBeInTheDocument();
  expect(screen.queryByText('Сбор не найден')).toBeNull();
  expect(screen.queryByText(/Старые условия карточки/)).toBeNull();
  expect(screen.queryByRole('heading', { name: 'Карточка сбора' })).toBeNull();
  expect(fake.rpcCalls('camp_parent_cancel')).toEqual([{pid:'part-p2'}]);
  fireEvent.click(screen.getByRole('button', { name: 'Назад' }));
  await screen.findByText('На этот день событий нет');
  expect(screen.getByRole('combobox', { name: 'Ребенок' })).toHaveValue('p2');
  expect(screen.queryByRole('button', { name: row.title })).toBeNull();
});

it('после правки записи подтверждение и обновление переживают повторную проверку', async () => {
  fireEvent.click(await openCalendar());
  const child = await screen.findByRole('region', {name:'Ника'});
  fake.rpc.camp_parent_update = ({pid,cmt}) => {
    fake.db.camp_participants.find(p => p.id === pid)!.comment = cmt;
    return null;
  };
  fireEvent.click(within(child).getByRole('button', { name: 'Изменить запись' }));
  fireEvent.change(within(child).getByRole('textbox', { name: 'Комментарий' }), {target:{value:'Новый комментарий'}});
  const held = fake.hold('camp_participants');
  fireEvent.click(within(child).getByRole('button', { name: 'Сохранить' }));
  await waitFor(() => expect(fake.holds.camp_participants).toHaveLength(0));
  expect(screen.getByText('Запись изменена.')).toHaveAttribute('role', 'status');
  expect(screen.queryByRole('region', { name: 'Ника' })).toBeNull();
  await act(async () => { held.release(); });
  expect(await screen.findByText(/Новый комментарий/)).toBeInTheDocument();
  expect(screen.getByText('Запись изменена.')).toBeInTheDocument();
  expect(fake.rpcCalls('camp_parent_update')).toEqual([{pid:'part-p2',tid:null,cmt:'Новый комментарий'}]);
});

it.each([
  ['23505', 'already cancelled', 'Запись уже отменена.', false],
  ['22023', 'not registered', 'Запись не активна.', true],
  ['42501', 'forbidden', 'Недостаточно прав.', false],
] as const)('подтвержденная потеря регистрации/прав (%s %s) безопасно перечитывает карточку', async (code, message, errorText, edit) => {
  fireEvent.click(await openCalendar());
  const child = await screen.findByRole('region', { name: 'Ника' });
  const table = code === '42501' ? 'players' : 'camp_participants';
  const held = fake.hold(table);
  fake.rpc[edit ? 'camp_parent_update' : 'camp_parent_cancel'] = () => {
    // Состав семьи мог быть получен до отзыва; RLS уже скрывает метаданные.
    if (code === '42501') fake.db.players = fake.db.players.filter(p => p.id !== 'p2');
    else fake.db.camp_participants.find(p => p.player_id === 'p2')!.status = 'cancelled';
    return { error: { code, message, details:null, hint:null } };
  };
  if (edit) {
    fireEvent.click(within(child).getByRole('button', { name: 'Изменить запись' }));
    fireEvent.click(within(child).getByRole('button', { name: 'Сохранить' }));
  } else {
    fireEvent.click(within(child).getByRole('button', { name: 'Отменить запись' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Отменить запись' }));
  }
  await waitFor(() => expect(fake.holds[table]).toHaveLength(0));
  expect(screen.getByText(errorText)).toHaveAttribute('role', 'alert');
  expect(screen.queryByRole('region', {name:'Ника'})).toBeNull();
  await act(async () => held.release());
  await screen.findByRole('heading', {name:'Сбор не найден'});
  expect(screen.queryByText(/^Запись отменена\.|^Запись изменена\./)).toBeNull();
  expect(screen.queryByRole('heading', {name:'Карточка сбора'})).toBeNull();
  expect(fake.rpcCalls('camp_seats')).toHaveLength(1);
});

it.each([
  ['PGRST002', 'already cancelled', 'Не удалось выполнить действие. Проверьте соединение и повторите.'],
  ['22023', 'tariff change closed', 'Срок смены тарифа прошел.'],
])('ошибка RPC (%s %s) не выдается за потерю регистрации', async (code, message, errorText) => {
  fireEvent.click(await openCalendar());
  const child = await screen.findByRole('region', { name: 'Ника' });
  const held = fake.hold('camp_participants');
  fake.rpc.camp_parent_update = () => ({error:{code,message,details:null,hint:null}});
  fireEvent.click(within(child).getByRole('button', {name:'Изменить запись'}));
  fireEvent.click(within(child).getByRole('button', {name:'Сохранить'}));
  expect(await screen.findByText(errorText)).toHaveAttribute('role', 'alert');
  expect(screen.getByRole('region', {name:'Ника'})).toBeInTheDocument();
  expect(screen.queryByText('Сбор не найден')).toBeNull();
  expect(fake.holds.camp_participants).toHaveLength(1);
  await act(async () => held.release());
});


it('после потери ребенка в my_children не подменяет его другим ребенком и не запрашивает тарифы или документы', async () => {
  const open = await openCalendar();
  fake.rpc.my_children = () => [{player_id:'p1', full_name:'Аня'}];
  // Старая связь остается только в фикстуре. Календарь может успеть
  // подтвердить запись до того, как новый состав семьи станет виден карточке.
  fireEvent.click(open);
  await screen.findByRole('heading',{name:'Сбор не найден'});
  expect(screen.queryByText('Карточка сбора')).toBeNull();
  expect(screen.queryByText('Аня')).toBeNull();
  expect(screen.queryByText('Ника')).toBeNull();
  expect(fake.rpcCalls('camp_seats')).toHaveLength(0);
  expect(fake.rpcCalls('camp_documents_list')).toHaveLength(0);
});

it('карточка из календаря берет имя выбранного ребенка из RPC, игнорируя старое чтение связей и гостевую запись', async () => {
  const open = await openCalendar();
  fake.errors.player_guardians = 'устаревшее чтение связей не используется';
  fake.db.camp_participants.push({id:'guest-own',player_id:null,owner_user_id:'u',guest_name:'Гость семьи',camp_id:camp,status:'registered',amount:10,camp_payments:[]});
  fake.rpc.my_children = () => [{player_id:'p1', full_name:'Аня'}, {player_id:'p2', full_name:'Имя из RPC'}];
  fireEvent.click(open);
  expect(await screen.findByRole('region',{name:'Имя из RPC'})).toBeVisible();
  expect(screen.queryByText('Ника')).toBeNull();
  expect(screen.queryByText('Аня')).toBeNull();
  expect(screen.queryByText('Гость семьи')).toBeNull();
});
