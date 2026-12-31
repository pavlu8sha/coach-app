// Админка владельца приложения (0450). Условия: docs/APP_OWNER_ADMIN_ACCEPTANCE.md.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { resetTgUsernameSync } from '../lib/tgUsername';
import { NavProvider } from '../nav';
import App from '../App';
import { saveCabinetColor } from '../lib/theme';
import AppOwner, { type AppClub } from './AppOwner';

const club = (x: Partial<AppClub>): AppClub => ({ id: 'c1', title: 'Клуб Мечта', created_on: '2026-12-21', players: 2, groups: 1, last_training: '2026-12-23', owners: [{ name: 'Иван', username: 'ivan_coach' }], ...x });
const show = () => render(<NavProvider initial="home"><AppOwner accountId="test-owner" /></NavProvider>);

beforeEach(() => {
  resetTgUsernameSync();
  fake.rpc.app_clubs = () => [club({}), club({ id: 'c2', title: 'Пустой', players: 0, groups: 0, last_training: null, owners: [] })];
  fake.rpc.club_invite_list = () => [];
  fake.rpc.club_invite_create = () => ({ id: 'i9', token: 'a'.repeat(32) });
});
afterEach(() => vi.unstubAllGlobals());

describe('список клубов', () => {
  it('К1, К3: числа, даты и пустой клуб', async () => {
    show();
    expect(await screen.findByText('Клуб Мечта')).toBeInTheDocument();
    expect(screen.getByText('2 игрока · 1 группа')).toBeInTheDocument();
    expect(screen.getByText('Последняя тренировка с отметками: 23.12.2026')).toBeInTheDocument();
    expect(screen.getAllByText('Клуб создан 21.12.2026')).toHaveLength(2);
    expect(screen.getByText('Тренировок с отметками еще нет')).toBeInTheDocument();
    expect(screen.getByText('Владелец не назначен')).toBeInTheDocument();
  });

  it('К4: чат с владельцем открывает Telegram', async () => {
    const open = vi.fn();
    vi.stubGlobal('Telegram', { WebApp: { initData: 'signed', openTelegramLink: open } });
    show();
    fireEvent.click(await screen.findByRole('link', { name: 'Написать в Telegram: Иван' }));
    expect(open).toHaveBeenCalledWith('https://t.me/ivan_coach');
  });

  it('К5: сбой с повтором, затем пустой список', async () => {
    let n = 0;
    fake.rpc.app_clubs = () => (n++ ? [] : { error: { message: 'boom' } });
    show();
    fireEvent.click(await screen.findByRole('button', { name: 'Повторить' }));
    expect(await screen.findByText('Клубов пока нет')).toBeInTheDocument();
  });

  it('С1: созданная ссылка не пропадает при переходе между вкладками', async () => {
    show();
    fireEvent.click(screen.getByRole('button', { name: 'Приглашения' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Создать ссылку' }));
    const link = `https://t.me/myfcapp_bot?startapp=new_${'a'.repeat(32)}`;
    expect(await screen.findByText(link)).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Клубы' }));
    expect(screen.getByText(link)).not.toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Приглашения' }));
    expect(screen.getByText(link)).toBeVisible();
  });
});

describe('какое приложение открыть', () => {
  // живая сессия администратора Kickstart; answer — ответ tg-auth о боте
  const launch = (right: unknown, answer: () => Response | Promise<Response>) => {
    fake.user = { id: 'u' };
    fake.db.users = [{ id: 'u', is_admin: true, chosen_role: null, club_id: 'k' }];
    fake.rpc.app_owner_me = () => right;
    const fetchMock = vi.fn(async (_u: RequestInfo | URL, _i?: RequestInit) => answer());
    vi.stubGlobal('Telegram', { WebApp: { initData: 'signed', initDataUnsafe: {}, ready: () => undefined, expand: () => undefined, themeParams: {} } });
    vi.stubGlobal('fetch', fetchMock);
    render(<App />);
    return fetchMock;
  };
  const says = (shared: boolean) => () => new Response(JSON.stringify({ ok: true, shared }));

  it('В1, В4: право и общий бот — админка; запрос к серверу один', async () => {
    saveCabinetColor('u', '#c8102e');
    const mock = launch(true, says(true));
    expect(await screen.findByText('Клуб Мечта')).toBeInTheDocument();
    expect(screen.queryByRole('navigation')).toBeNull();
    expect(document.querySelector<HTMLElement>('[data-owner-cabinet]')?.style.getPropertyValue('--ks-fill')).toBe('#c8102e');
    expect(document.documentElement.style.getPropertyValue('--ks-fill')).not.toBe('#c8102e');
    expect(mock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['В3: право, но бот Kickstart', true, says(false)],
    ['В2: общий бот без права', false, says(true)],
    ['В5: сервер не ответил', true, () => Promise.reject(new Error('network'))],
    ['В6: 0450 не применена', { error: { code: 'PGRST202', message: 'no function' } }, says(true)],
  ])('%s — обычное приложение', async (_n, right, answer) => {
    saveCabinetColor('u', '#c8102e');
    launch(right, answer as () => Response);
    expect(await screen.findByRole('navigation')).toBeInTheDocument();
    await waitFor(() => expect(fake.rpcCalls('app_owner_me')).toHaveLength(1));
    expect(fake.rpcCalls('app_clubs')).toHaveLength(0);
    expect(document.querySelector('[data-owner-cabinet]')).toBeNull();
    expect(document.documentElement.style.getPropertyValue('--ks-fill')).not.toBe('#c8102e');
    expect(fake.rpcCalls('app_club_colors')).toHaveLength(0);
  });
});
