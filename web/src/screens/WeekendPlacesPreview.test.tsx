import { act, render, screen, fireEvent, within } from '@testing-library/react';
import { afterEach, beforeEach, it, expect } from 'vitest';
import { fake } from '../test/fakeSupabase';
import Individual from './Individual';
import More from './More';
import { DEFAULT_BAR, SECTIONS } from '../lib/adminMenu';
import { setLangForTests, tr } from '../i18n';
import { NavProvider, NavRoot } from '../nav';
const sample = { club_id:'club-a', weekend_start:'2026-12-19', weekend_end:'2026-12-20', notify_enabled:true, enabled_count:3, unset_only_count:2, slots:[{starts_at:'2026-12-20T12:30:00',direction:'goalkeeper',free:1}] };
afterEach(()=>setLangForTests(null));
beforeEach(() => { fake.db.users = [{ id: 'u', is_admin: true, chosen_role: 'parent', club_id: 'club-a' }]; });
async function open() {
  fireEvent.click(await screen.findByRole('tab',{name:'Места на выходных'}));
  return screen.getByRole('button',{name:'Проверить свободные места'});
}
it('проверяет места вручную; без отправки или вызова первой волны, группы родителей показаны отдельно', async () => {
  fake.rpc.booking_weekend_preview=()=>sample;
  const pending = fake.hold('individual_sessions');
  render(<Individual previewClubId="club-a" />);
  expect(screen.getByRole('status', { name: 'Загрузка' })).toBeVisible();
  const btn=await open();
  expect(fake.rpcCalls('booking_weekend_preview')).toHaveLength(0);
  fireEvent.click(btn);
  expect(await screen.findByText(/Вратарская · 20.12.2026 12:30 · Свободных мест: 1/)).toBeVisible();
  expect(screen.getByText('Родителей с включенной настройкой: 3')).toBeVisible();
  expect(screen.getByText('Родителей без сохраненного выбора: 2')).toBeVisible();
  expect(screen.queryByRole('button',{name:/отправить/i})).toBeNull();
  expect(fake.rpcCalls('first_wave_friday')).toHaveLength(0);
  expect(screen.queryByRole('status', { name: 'Загрузка' })).not.toBeInTheDocument();
  await act(async () => pending.release({ error: { message: 'overdue list load' } }));
  expect(screen.queryByText('Не удалось загрузить занятия')).not.toBeInTheDocument();
  expect(screen.getByText('Родителей с включенной настройкой: 3')).toBeVisible();
});
it('обновление читает свежие места; ошибка не оставляет устаревших чисел',async()=>{
  let n=0; fake.rpc.booking_weekend_preview=()=>++n===1?sample:n===2?{error:{message:'offline'}}:{...sample,enabled_count:5,unset_only_count:1};
  render(<Individual previewClubId="club-a" />);
  await screen.findByText('Занятий нет');
  const btn=await open();fireEvent.click(btn); await screen.findByText('Родителей с включенной настройкой: 3');
  expect(screen.queryByRole('status', { name: 'Загрузка' })).not.toBeInTheDocument();
  expect(screen.queryByText('Занятий нет')).not.toBeInTheDocument();
  fireEvent.click(btn);expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText(/Свободных мест: 1/)).toBeNull();
  fireEvent.click(btn);
  expect(await screen.findByText('Родителей с включенной настройкой: 5')).toBeVisible();
  expect(screen.getByText('Родителей без сохраненного выбора: 1')).toBeVisible();
});
it('явно показывает отсутствие мест и выключенный режим без получателей',async()=>{
  fake.rpc.booking_weekend_preview=()=>({...sample,notify_enabled:false,slots:[],enabled_count:0,unset_only_count:0});
  render(<Individual previewClubId="club-a" />);
  await screen.findByText('Занятий нет');
  const btn=await open();fireEvent.click(btn);expect(await screen.findByText('Нет мест для общей рассылки.')).toBeVisible();
  expect(screen.getByText('Уведомления о записи выключены в клубе.')).toBeVisible();
  expect(screen.queryByText(/Родителей без сохраненного выбора/)).toBeNull();
});

it('на прежней базе не показывает выдуманную сводку и не мешает открыть список', async () => {
  fake.rpc.booking_weekend_preview = () => ({ error: { code: 'PGRST202', message: 'missing RPC' } });
  render(<Individual previewClubId="club-a" />);
  const btn=await open(); fireEvent.click(btn);
  expect(await screen.findByRole('alert')).toHaveTextContent('Предпросмотр мест пока недоступен. Попробуйте позже.');
  expect(screen.queryByText(/Родителей с включенной настройкой/)).not.toBeInTheDocument();
  expect(fake.rpcCalls('first_wave_friday')).toHaveLength(0);
  fireEvent.click(screen.getByRole('tab', {name:'Предстоящие'}));
  expect(await screen.findByText('Занятий нет')).toBeVisible();
});

it('принимает оба дня выходных, правильные направления и граничную вместимость', async () => {
  fake.rpc.booking_weekend_preview = () => ({ ...sample, slots: [
    { direction: 'ind_sat', starts_at: '2026-12-19T00:00:00', free: 100 },
    { direction: 'ind_sun', starts_at: '2026-12-20T23:59:59.999999', free: 1 },
    sample.slots[0],
  ] });
  render(<Individual previewClubId="club-a" />);
  fireEvent.click(await open());
  expect(await screen.findByText(/Индивидуальная · 19.12.2026 00:00 · Свободных мест: 100/)).toBeVisible();
  expect(screen.getByText(/Индивидуальная · 20.12.2026 23:59 · Свободных мест: 1/)).toBeVisible();
  expect(screen.queryByRole('alert')).toBeNull();
});

it.each(['ru','en','ka'] as const)('ordinary More → Individual → Weekend places in %s',async lang=>{
  setLangForTests(lang);
  fake.rpc.booking_weekend_preview=()=>sample;
  render(<NavProvider initial="more"><NavRoot root="more"><More groups={[]} bar={DEFAULT_BAR} onMenuChanged={()=>{}} previewClubId="club-a"/></NavRoot></NavProvider>);
  const entry=await screen.findByText(SECTIONS.find(s=>s.id==='ind')!.title,{exact:true});
  fireEvent.click(entry);
  fireEvent.click(await screen.findByRole('tab',{name:tr('Места на выходных')}));
  expect(screen.getByText(tr('Предпросмотр индивидуальных и вратарских занятий. Сообщения не отправляются.'))).toBeVisible();
  expect(fake.rpcCalls('booking_weekend_preview')).toHaveLength(0);
  fireEvent.click(screen.getByRole('button',{name:tr('Проверить свободные места')}));
  expect(await screen.findByText(tr('Родителей с включенной настройкой: {n}',{n:3}))).toBeVisible();
  expect(screen.getByText(tr('Родителей без сохраненного выбора: {n}',{n:2}))).toBeVisible();
  expect(fake.rpcCalls('booking_weekend_preview')).toEqual([{p_club:'club-a'}]);
  expect(fake.rpcCalls('first_wave_friday')).toHaveLength(0);
});
