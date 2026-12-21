import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import Welcome from './Welcome';

describe('страница без входа', () => {
  it('предложение, главная кнопка и пример с пометкой; без голов и рейтингов', () => {
    vi.stubEnv('VITE_TG_BOT_USERNAME', '@kicksapp_bot');
    render(<Welcome />);
    expect(screen.getByRole('link', { name: 'Подключиться к школе' })).toHaveAttribute('href', 'https://t.me/kicksapp_bot');
    expect(screen.getByText('Пример · вымышленные данные')).toBeInTheDocument();
    expect(screen.queryByText(/гол|рейтинг/i)).toBeNull();
    expect(screen.queryByText(/Уже есть аккаунт/)).toBeNull();
  });

  it('«Войти» показывается только когда вход из браузера включен', () => {
    const onLogin = vi.fn();
    render(<Welcome onLogin={onLogin} />);
    fireEvent.click(screen.getByRole('button', { name: 'Войти' }));
    expect(onLogin).toHaveBeenCalled();
  });

  it('#1236 Э4: без имени бота кнопки нет, чат администратора Kickstart не подставляется', () => {
    vi.stubEnv('VITE_TG_BOT_USERNAME', '');
    render(<Welcome />);
    expect(screen.queryByRole('link', { name: 'Подключиться к школе' })).toBeNull();
    expect(document.querySelector('a[href*="fc_kickstart"]')).toBeNull();
  });
});
