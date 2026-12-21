import { act, render, screen, fireEvent } from '@testing-library/react';
import { it, expect } from 'vitest';
import { fake } from '../test/fakeSupabase';
import Individual from './Individual';
const sample = { weekend_start:'2026-12-19', weekend_end:'2026-12-20', notify_enabled:true, enabled_count:3, unset_only_count:2, slots:[{starts_at:'2026-12-20T12:30:00',direction:'goalkeeper',free:1}] };
async function open() {
  fireEvent.click(await screen.findByRole('tab',{name:'Места на выходных'}));
  return screen.getByRole('button',{name:'Проверить свободные места'});
}
it('проверяет места вручную; без отправки или вызова первой волны, группы родителей показаны отдельно', async () => {
  fake.rpc.booking_weekend_preview=()=>sample;
  const pending = fake.hold('individual_sessions');
  render(<Individual />);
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
  let n=0; fake.rpc.booking_weekend_preview=()=>++n===1?sample:{error:{message:'forbidden'}};
  render(<Individual />);
  await screen.findByText('Занятий нет');
  const btn=await open();fireEvent.click(btn); await screen.findByText('Родителей с включенной настройкой: 3');
  expect(screen.queryByRole('status', { name: 'Загрузка' })).not.toBeInTheDocument();
  expect(screen.queryByText('Занятий нет')).not.toBeInTheDocument();
  fireEvent.click(btn);expect(await screen.findByRole('alert')).toBeVisible();
  expect(screen.queryByText(/Свободных мест: 1/)).toBeNull();
});
it('явно показывает отсутствие мест и выключенный режим без получателей',async()=>{
  fake.rpc.booking_weekend_preview=()=>({...sample,notify_enabled:false,slots:[]});
  render(<Individual />);
  await screen.findByText('Занятий нет');
  const btn=await open();fireEvent.click(btn);expect(await screen.findByText('Нет мест для общей рассылки.')).toBeVisible();
  expect(screen.getByText('Уведомления о записи выключены в клубе.')).toBeVisible();
  expect(screen.queryByText(/Родителей без сохраненного выбора/)).toBeNull();
});

it('на прежней базе не показывает выдуманную сводку и не мешает открыть список', async () => {
  fake.rpc.booking_weekend_preview = () => ({ error: { code: 'PGRST202', message: 'missing RPC' } });
  render(<Individual />);
  const btn=await open(); fireEvent.click(btn);
  expect(await screen.findByRole('alert')).toHaveTextContent('Предпросмотр мест пока недоступен. Попробуйте позже.');
  expect(screen.queryByText(/Родителей с включенной настройкой/)).not.toBeInTheDocument();
  expect(fake.rpcCalls('first_wave_friday')).toHaveLength(0);
  fireEvent.click(screen.getByRole('tab', {name:'Предстоящие'}));
  expect(await screen.findByText('Занятий нет')).toBeVisible();
});
