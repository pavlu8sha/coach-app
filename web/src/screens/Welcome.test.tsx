import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import Welcome from './Welcome';

describe('страница без входа', () => {
  it('сохраняет приветствие и преимущества без вымышленного профиля и командных баллов', () => {
    vi.stubEnv('VITE_TG_BOT_USERNAME', '@kicksapp_bot');
    render(<Welcome />);
    expect(screen.getByRole('link', { name: 'Подключиться к школе' })).toHaveAttribute('href', 'https://t.me/kicksapp_bot');
    expect(screen.getByRole('heading', { name: 'KicksApp', level: 1 })).toBeInTheDocument();
    const benefits = within(screen.getByRole('region', { name: 'Что внутри' }));
    for (const title of ['Расписание', 'Прогресс ребенка', 'Все для семьи']) {
      expect(benefits.getByText(title)).toBeInTheDocument();
    }
    expect(screen.queryByRole('region', { name: 'Пример профиля' })).toBeNull();
    expect(screen.queryByText('Пример Игрок')).toBeNull();
    expect(screen.queryByText('Победа команды')).toBeNull();
    expect(screen.queryByText('+2', { exact: true })).toBeNull();
    expect(screen.queryByText(/гол|рейтинг/i)).toBeNull();
    expect(screen.queryByText(/Уже есть аккаунт/)).toBeNull();
  });

  it('«Войти» показывается только когда вход из браузера включен', () => {
    const onLogin = vi.fn();
    render(<Welcome onLogin={onLogin} />);
    fireEvent.click(screen.getByRole('button', { name: 'Войти' }));
    expect(onLogin).toHaveBeenCalledTimes(1);
  });

  it('#1236 Э4: без имени бота кнопки нет, чат администратора Kickstart не подставляется', () => {
    vi.stubEnv('VITE_TG_BOT_USERNAME', '');
    render(<Welcome />);
    expect(screen.queryByRole('link', { name: 'Подключиться к школе' })).toBeNull();
    expect(document.querySelector('a[href*="fc_kickstart"]')).toBeNull();
  });
});
