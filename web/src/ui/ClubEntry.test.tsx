import { backStack } from '../nav/backStack';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import ClubEntry, { invitation } from './ClubEntry';

afterEach(() => vi.unstubAllEnvs());

it('only opens club codes on the shared bot', () => {
  expect(invitation('https://t.me/myfcapp_bot?start=club_nova')).toBe('https://t.me/myfcapp_bot?startapp=club_nova');
  expect(invitation('nova')).toBe(invitation('https://t.me/myfcapp_bot?startapp=club_nova'));
  for (const value of ['https://t.me/other?startapp=club_nova', 'create_secret', 'https://example.org', '']) expect(invitation(value)).toBeNull();
});

it('keeps attendance separate per group and resets on exit', () => {
  render(<ClubEntry />);
  const demo = () => fireEvent.click(screen.getByText(/Посмотреть демоверсию/));
  demo();
  fireEvent.click(screen.getByLabelText('Mia'));
  expect(screen.getByRole('status')).toHaveTextContent('3 / 3');
  fireEvent.click(screen.getByText('U12'));
  expect(screen.getByRole('status')).toHaveTextContent('1 / 3');
  fireEvent.click(screen.getByText(/Назад/));
  demo();
  expect(screen.getByLabelText('Mia')).not.toBeChecked();
});

it('opens the personal MyFCApp owner chat by default with a single encoded draft', () => {
  vi.stubEnv('VITE_MYFCAPP_CONTACT', undefined);
  render(<ClubEntry />);
  fireEvent.click(screen.getByText('Я владелец клуба'));
  expect(screen.getByText('@pavlu8sha')).toBeInTheDocument();
  fireEvent.change(screen.getByLabelText('Название клуба'), { target: { value: 'FC Nova & Co' } });
  fireEvent.change(screen.getByLabelText('Город'), { target: { value: 'Тбилиси' } });
  const link = new URL(screen.getByRole('link').getAttribute('href')!);
  expect(link.origin + link.pathname).toBe('https://t.me/pavlu8sha');
  expect([...link.searchParams.entries()]).toEqual([['text', 'Хочу подключить клуб к MyFCApp\nFC Nova & Co\nТбилиси']]);
});

it('requires both fields and encodes the draft for the configured contact', () => {
  vi.stubEnv('VITE_MYFCAPP_CONTACT', '@demo_contact');
  render(<ClubEntry />);
  fireEvent.click(screen.getByText('Я владелец клуба'));
  expect(screen.getByText('Продолжить в Telegram')).not.toHaveAttribute('href');
  fireEvent.change(screen.getByLabelText('Название клуба'), { target: { value: 'A & B' } });
  fireEvent.change(screen.getByLabelText('Город'), { target: { value: 'Test' } });
  const link = new URL(screen.getByRole('link').getAttribute('href')!);
  expect(link.pathname).toBe('/demo_contact');
  expect(link.searchParams.get('text')).toContain('A & B\nTest');
});

it('returns to the coach overview after exploring the demo', () => {
  render(<ClubEntry />);
  fireEvent.click(screen.getByText('Я тренер'));
  fireEvent.click(screen.getByText('Попробовать отметки'));
  fireEvent.click(screen.getByText(/Назад/));
  expect(screen.getByText('Попробовать отметки')).toBeInTheDocument();
});

it('does not invent a recipient when a contact is missing', () => {
  vi.stubEnv('VITE_MYFCAPP_CONTACT', '');
  render(<ClubEntry />);
  fireEvent.click(screen.getByText('Я владелец клуба'));
  for (const input of screen.getAllByRole('textbox')) fireEvent.change(input, { target: { value: 'Nova' } });
  expect(screen.queryByRole('link')).toBeNull();
  expect(screen.getByRole('status')).toHaveTextContent('временно недоступен');
});

it('only accepts the one-time MyFCApp owner link and keeps the draft separate', () => {
  render(<ClubEntry />);
  fireEvent.click(screen.getByText('Я владелец клуба'));
  fireEvent.change(screen.getByLabelText('Название клуба'), { target: { value: 'Nova' } });
  fireEvent.click(screen.getByText('У меня есть ссылка'));
  const url = 'https://t.me/myfcapp_bot?startapp=new_' + 'a'.repeat(32);
  const input = screen.getByLabelText('Ссылка для создания клуба');
  for (const value of [url + '&other=1', url.replace('myfcapp_bot', 'other_bot'), url.replace('new_', 'club_'), url.slice(1)]) {
    fireEvent.change(input, { target: { value } });
    expect(screen.getByRole('alert')).toBeInTheDocument();
    expect(screen.queryByRole('link')).toBeNull();
  }
  fireEvent.change(input, { target: { value: url } });
  expect(screen.getByRole('link')).toHaveAttribute('href', url);
  fireEvent.click(screen.getByText('Запросить приглашение'));
  expect(screen.getByLabelText('Название клуба')).toHaveValue('Nova');
  expect(document.body.textContent).not.toContain(url);
});

it('explains an inactive link and offers a new request', () => {
  render(<ClubEntry inactive />);
  expect(screen.getByRole('alert')).toHaveTextContent('Ссылка больше не действует');
  expect(screen.getByLabelText('Название клуба')).toBeInTheDocument();
});

it('shares one Telegram callback across coach, demo, cleanup and re-entry', () => {
  const handlers = new Set<() => void>();
  const button = { show: vi.fn(), hide: vi.fn(), onClick: (h: () => void) => handlers.add(h) };
  vi.stubGlobal('Telegram', { WebApp: { initData: 'test', BackButton: button } });
  try {
    const stack = backStack();
    const remove = stack.register(vi.fn());
    remove();
    const back = () => act(() => handlers.forEach(handler => handler()));
    for (let n = 0; n < 2; n++) {
      const view = render(<ClubEntry />);
      fireEvent.click(screen.getByText('Я тренер'));
      fireEvent.click(screen.getByText('Попробовать отметки'));
      expect(handlers.size).toBe(1);
      expect(stack.size()).toBe(1);
      expect(screen.queryByRole('button', { name: 'Назад' })).toBeNull();
      back();
      expect(screen.getByText('Попробовать отметки')).toBeInTheDocument();
      back();
      expect(screen.getByText(/Посмотреть демоверсию/)).toBeInTheDocument();
      expect(stack.size()).toBe(0);
      fireEvent.click(screen.getByText('Я тренер'));
      view.unmount();
      expect(stack.size()).toBe(0);
      expect(button.hide).toHaveBeenCalled();
    }
  } finally {
    vi.unstubAllGlobals();
  }
});
