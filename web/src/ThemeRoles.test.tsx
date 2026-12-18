import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import { setLangForTests } from './i18n';
import { fake } from './test/fakeSupabase';

const html = document.documentElement;
const group = { id: 'g1', name: 'U10' };
const setup = (role: 'admin' | 'coach' | 'parent', linked = false) => {
  fake.db.users = [{ id: 'u', is_admin: role === 'admin', chosen_role: role === 'parent' ? 'parent' : null }];
  fake.db.groups = [group];
  fake.db.coach_groups = role === 'coach' ? [{ user_id: 'u', groups: group }] : [];
  fake.db.player_guardians = linked ? [{ user_id: 'u', players: { id: 'p1', full_name: 'Саша', groups: group } }] : [];
};
const navButton = async (name: string | RegExp) =>
  within(await screen.findByRole('navigation', { name: /^(Разделы|Sections)$/ })).getByRole('button', { name });
const theme = async (label = 'Тема оформления') => within(await screen.findByRole('tablist', { name: label }));

describe('личная тема в реальном интерфейсе приложения', () => {
  afterEach(() => {
    setLangForTests(null);
    html.style.removeProperty('--ks-bg');
    html.style.removeProperty('--ks-surface');
  });

  it('администратор выбирает тему в «Еще», не меняя настройки клуба, вкладку или фокус', async () => {
    // The Telegram script is also present in a plain browser; an empty initData is not a Mini App.
    vi.stubGlobal('Telegram', { WebApp: { initData: '', ready: vi.fn(), expand: vi.fn(), colorScheme: 'light', themeParams: {} } });
    setup('admin');
    const opened = render(<App />);
    fireEvent.click(await navButton('Еще'));
    const personalAppearance = await screen.findByRole('region', { name: 'Тема' });
    const picker = within(within(personalAppearance).getByRole('tablist', { name: 'Тема оформления' }));
    expect(html).not.toHaveAttribute('data-theme');
    const dark = picker.getByRole('tab', { name: 'Темная' });
    dark.focus();
    const before = fake.calls.length;
    fireEvent.click(dark);
    expect(fake.calls).toHaveLength(before);
    expect(dark).toHaveFocus();
    expect(dark).toHaveAttribute('aria-selected', 'true');
    expect(await navButton('Еще')).toHaveAttribute('aria-current', 'page');
    expect(html).toHaveAttribute('data-theme', 'dark');
    expect(localStorage.getItem('ks-theme')).toBe('dark');

    opened.unmount();
    render(<App />);
    fireEvent.click(await navButton('Еще'));
    expect((await theme()).getByRole('tab', { name: 'Темная' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click((await theme()).getByRole('tab', { name: 'Авто' }));
    expect(localStorage.getItem('ks-theme')).toBeNull();
    expect(html).not.toHaveAttribute('data-theme');
  });

  it('тренер переключает тему в «Группе», без дополнительной вкладки', async () => {
    setLangForTests('en');
    setup('coach');
    render(<App />);
    const groupItem = await navButton(/^(Группа|Group)$/);
    expect(groupItem.closest('nav')?.querySelectorAll('button')).toHaveLength(5);
    fireEvent.click(groupItem);
    const picker = await theme('Appearance');
    expect(picker.getAllByRole('tab').map(tab => tab.textContent)).toEqual(['Auto', 'Light', 'Dark']);
    fireEvent.click(picker.getByRole('tab', { name: 'Light' }));
    expect(html).toHaveAttribute('data-theme', 'light');
    expect(groupItem).toHaveAttribute('aria-current', 'page');
  });

  it('в режиме тренера и родителя виден один и тот же сохраненный выбор', async () => {
    setup('coach', true);
    render(<App />);
    fireEvent.click(await navButton('Группа'));
    fireEvent.click((await theme()).getByRole('tab', { name: 'Темная' }));
    fireEvent.click(screen.getByRole('button', { name: 'Кабинет родителя' }));
    fireEvent.click(await navButton('Профиль'));
    expect((await theme()).getByRole('tab', { name: 'Темная' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click((await theme()).getByRole('tab', { name: 'Светлая' }));
    fireEvent.click(screen.getByRole('button', { name: 'Вернуться к тренеру' }));
    fireEvent.click(await navButton('Группа'));
    expect((await theme()).getByRole('tab', { name: 'Светлая' })).toHaveAttribute('aria-selected', 'true');
    expect(html).toHaveAttribute('data-theme', 'light');
  });

  it('в Telegram «Авто» следует хосту, а явный выбор не сбрасывается при его смене', async () => {
    setup('coach');
    let themeChanged: (() => void) | undefined;
    const app = {
      initData: 'test-fixture', ready: vi.fn(), expand: vi.fn(), colorScheme: 'dark',
      themeParams: { bg_color: '#221122' },
      onEvent: (event: string, cb: () => void) => { if (event === 'themeChanged') themeChanged = cb; },
    };
    vi.stubGlobal('Telegram', { WebApp: app });
    render(<App />);
    fireEvent.click(await navButton('Группа'));
    const picker = await theme();
    expect(picker.getByRole('tab', { name: 'Авто' })).toHaveAttribute('aria-selected', 'true');
    expect(html).toHaveAttribute('data-theme', 'dark');
    expect(html.style.getPropertyValue('--ks-surface')).toBe('#221122');
    fireEvent.click(picker.getByRole('tab', { name: 'Темная' }));
    expect(themeChanged).toBeTypeOf('function');
    await act(async () => { app.colorScheme = 'light'; themeChanged?.(); });
    expect(html).toHaveAttribute('data-theme', 'dark');
    expect(html.style.getPropertyValue('--ks-surface')).toBe('');
    fireEvent.click(picker.getByRole('tab', { name: 'Авто' }));
    expect(html).toHaveAttribute('data-theme', 'light');
    expect(html.style.getPropertyValue('--ks-surface')).toBe('#221122');
  });
});
