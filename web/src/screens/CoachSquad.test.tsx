import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import Group from './Group';
import { EmergencyChoice, EmergencyContact } from './EmergencyContact';

const groups = [{ id: 'g1', name: 'U10' }];
const row = { id: 'p1', full_name: 'Test Player', number: 9, present: 1, absent: 1,
  history: [{ day: '2026-02-03', status: 'present' }, { day: '2026-02-02', status: 'absent' }] };
it('opens the selected player, refreshes on return and never fetches bulk contacts', async () => {
  fake.rpc.coach_squad = () => [row];
  render(<Group groups={groups} scoped />);
  fireEvent.click(await screen.findByText(/Test Player/));
  await screen.findByText('03.02.2026');
  screen.getByText('02.02.2026');
  expect(fake.rpcCalls('group_parents')).toHaveLength(0);
  expect(fake.rpcCalls('coach_emergency')).toHaveLength(0);
  fireEvent.click(screen.getByText('Назад'));
  await screen.findByText(/Test Player/);
  expect(fake.rpcCalls('coach_squad')).toContainEqual({ g: 'g1', p: 'p1' });
});
it('fails closed after removal', async () => {
  fake.rpc.coach_squad = () => ({ error: { message: 'forbidden' } });
  render(<Group groups={groups} scoped />);
  await screen.findByText('Повторить');
  expect(fake.calls.some(c => c.name === 'group_parents')).toBe(false);
});
it('checks consent on request, distinguishes failure and missing contact', async () => {
  fake.rpc.coach_emergency = () => ({ error: { message: 'offline' } });
  render(<EmergencyContact group="g1" player="p1" />);
  fireEvent.click(screen.getByText('Проверить контакт'));
  await screen.findByText('Повторить');
  fake.rpc.coach_emergency = () => ({ data: null, error: null });
  fireEvent.click(await screen.findByText('Повторить'));
  await screen.findByText('Нет доступного контакта. Свяжитесь с администратором.');
});
it('only exposes a validated Telegram link', async () => {
  fake.rpc.coach_emergency = () => 'synthetic_test';
  render(<EmergencyContact group="g1" player="p1" />);
  fireEvent.click(screen.getByText('Проверить контакт'));
  expect(await screen.findByRole('link')).toHaveAttribute('href','https://t.me/synthetic_test');
});
it('parent chooses and withdraws only their own handle', async () => {
  fake.rpc.emergency_choice = ({ allow_contact }) => allow_contact ? 'mine' : 'available';
  render(<EmergencyChoice player="p1" />);
  fireEvent.click(screen.getByText('Экстренная связь'));
  fireEvent.click(await screen.findByText('Разрешить связь в Telegram'));
  fireEvent.click(await screen.findByText('Убрать мой контакт'));
  await screen.findByText('Разрешить связь в Telegram');
  expect(fake.rpcCalls('emergency_choice')).toEqual([null,true,false].map(allow_contact => ({ p: 'p1', allow_contact })));
});
