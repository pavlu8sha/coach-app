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
const openProfile = async () => fireEvent.click(await screen.findByRole('button', { name: /Мой профиль|My profile/ })); // тема тренера живет в профиле (#911, П3)
const theme = async (label = 'Тема оформления') => within(await screen.findByRole('radiogroup', { name: label }));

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
    const picker = within(within(personalAppearance).getByRole('radiogroup', { name: 'Тема оформления' }));
    expect(html).not.toHaveAttribute('data-theme');
    const dark = picker.getByRole('radio', { name: 'Темная' });
    dark.focus();
    const before = fake.calls.length;
    fireEvent.click(dark);
    expect(fake.calls).toHaveLength(before);
    expect(dark).toHaveFocus();
    expect(dark).toBeChecked();
    expect(await navButton('Еще')).toHaveAttribute('aria-current', 'page');
    expect(html).toHaveAttribute('data-theme', 'dark');
    expect(localStorage.getItem('ks-theme')).toBe('dark');

    opened.unmount();
    render(<App />);
    fireEvent.click(await navButton('Еще'));
    expect((await theme()).getByRole('radio', { name: 'Темная' })).toBeChecked();
    fireEvent.click((await theme()).getByRole('radio', { name: 'Авто' }));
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
    await openProfile();
    const picker = await theme('Appearance');
    expect(picker.getAllByRole('radio').map(radio => radio.closest('label')?.textContent)).toEqual(['Auto', 'Light', 'Dark']);
    fireEvent.click(picker.getByRole('radio', { name: 'Light' }));
    expect(html).toHaveAttribute('data-theme', 'light');
    expect(groupItem).toHaveAttribute('aria-current', 'page');
  });

  it('в режиме тренера и родителя виден один и тот же сохраненный выбор', async () => {
    setup('coach', true);
    render(<App />);
    fireEvent.click(await navButton('Группа'));
    await openProfile();
    fireEvent.click((await theme()).getByRole('radio', { name: 'Темная' }));
    fireEvent.click(screen.getByRole('button', { name: 'Кабинет родителя' }));
    fireEvent.click(await navButton('Профиль'));
    expect((await theme()).getByRole('radio', { name: 'Темная' })).toBeChecked();
    fireEvent.click((await theme()).getByRole('radio', { name: 'Светлая' }));
    fireEvent.click(screen.getByRole('button', { name: 'Вернуться к тренеру' }));
    fireEvent.click(await navButton('Группа')); // вкладка помнит открытый профиль
    expect((await theme()).getByRole('radio', { name: 'Светлая' })).toBeChecked();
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
    await openProfile();
    const picker = await theme();
    expect(picker.getByRole('radio', { name: 'Авто' })).toBeChecked();
    expect(html).toHaveAttribute('data-theme', 'dark');
    expect(html.style.getPropertyValue('--ks-surface')).toBe('#221122');
    fireEvent.click(picker.getByRole('radio', { name: 'Темная' }));
    expect(themeChanged).toBeTypeOf('function');
    await act(async () => { app.colorScheme = 'light'; themeChanged?.(); });
    expect(html).toHaveAttribute('data-theme', 'dark');
    expect(html.style.getPropertyValue('--ks-surface')).toBe('');
    fireEvent.click(picker.getByRole('radio', { name: 'Авто' }));
    expect(html).toHaveAttribute('data-theme', 'light');
    expect(html.style.getPropertyValue('--ks-surface')).toBe('#221122');
  });

  it('#1291: тема — одна радиогруппа «Тема оформления», а не вкладки без панели', async () => {
    setup('parent', true);
    render(<App />);
    fireEvent.click(await navButton('Профиль'));
    const group = await screen.findByRole('radiogroup', { name: 'Тема оформления' });
    expect(screen.queryByRole('tablist', { name: 'Тема оформления' })).toBeNull();
    const radios = within(group).getAllByRole('radio');
    expect(radios.map(r => r.closest('label')?.textContent)).toEqual(['Авто', 'Светлая', 'Темная']);
    // нативные радиокнопки одного имени: стрелки и Tab браузер обрабатывает сам
    expect(radios.every(r => r instanceof HTMLInputElement && r.type === 'radio' && r.name === (radios[0] as HTMLInputElement).name)).toBe(true);
    expect(within(group).queryAllByRole('tab')).toHaveLength(0);
    expect(within(group).getByRole('radio', { name: 'Авто' })).toBeChecked();
    const light = within(group).getByRole('radio', { name: 'Светлая' });
    light.focus();
    fireEvent.click(light);
    expect(light).toBeChecked();
    expect(light).toHaveFocus();
    expect(within(group).getByRole('radio', { name: 'Авто' })).not.toBeChecked();
    expect(html).toHaveAttribute('data-theme', 'light');
  });

  it('#1290: выбор применяется в текущем сеансе, даже если хранилище запрещает запись и чтение', async () => {
    const realSet = Storage.prototype.setItem;
    const realRemove = Storage.prototype.removeItem;
    const realGet = Storage.prototype.getItem;
    const deny = () => { throw new DOMException('denied', 'SecurityError'); };
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, k: string, v: string) { if (k === 'ks-theme') deny(); return realSet.call(this, k, v); });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(function (this: Storage, k: string) { if (k === 'ks-theme') deny(); return realRemove.call(this, k); });
    const readFails = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, k: string) { if (k === 'ks-theme') deny(); return realGet.call(this, k); });
    setup('parent', true);
    render(<App />);
    fireEvent.click(await navButton('Профиль'));
    fireEvent.click((await theme()).getByRole('radio', { name: 'Светлая' }));
    expect(html).toHaveAttribute('data-theme', 'light');
    expect((await theme()).getByRole('radio', { name: 'Светлая' })).toBeChecked();

    // переход на другой экран и обратно: подсвечен и действует тот же режим, а не «Авто»
    fireEvent.click(await navButton('Расписание'));
    fireEvent.click(await navButton('Профиль'));
    expect((await theme()).getByRole('radio', { name: 'Светлая' })).toBeChecked();
    expect(html).toHaveAttribute('data-theme', 'light');

    // запись запрещена, чтение работает и хранит старый выбор: сеанс все равно главнее
    readFails.mockRestore();
    realSet.call(localStorage, 'ks-theme', 'dark');
    fireEvent.click((await theme()).getByRole('radio', { name: 'Авто' }));
    expect(html).not.toHaveAttribute('data-theme');
    fireEvent.click(await navButton('Расписание'));
    fireEvent.click(await navButton('Профиль'));
    expect((await theme()).getByRole('radio', { name: 'Авто' })).toBeChecked();
    expect(html).not.toHaveAttribute('data-theme');

    // хранилище снова доступно: выбор сохраняется как обычно и читается оттуда
    vi.restoreAllMocks();
    fireEvent.click((await theme()).getByRole('radio', { name: 'Темная' }));
    expect(localStorage.getItem('ks-theme')).toBe('dark');
    expect(html).toHaveAttribute('data-theme', 'dark');
    localStorage.setItem('ks-theme', 'light');
    fireEvent.click(await navButton('Расписание'));
    fireEvent.click(await navButton('Профиль'));
    expect((await theme()).getByRole('radio', { name: 'Светлая' })).toBeChecked();
  });
});
