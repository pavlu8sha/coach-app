import myfcappLogo from '../ui/myfcapp.svg';
// Заставка загрузки: эмблема на белом фоне в темной теме (docs/SPLASH_DARK_LOGO_ACCEPTANCE.md).
// @ts-expect-error в проекте нет типов node; vitest читает файл напрямую
import { readFileSync } from 'node:fs';
import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { Splash } from './Message';

const css: string = readFileSync('src/ui/kit.css', 'utf8');

describe('заставка: эмблемы по темам', () => {
  it('п.1, 4: обе эмблемы на месте, заставка подписана для чтения с экрана', () => {
    const { container } = render(<Splash />);
    expect(screen.getByRole('status', { name: 'Загрузка' })).toBeInTheDocument();
    expect(container.querySelector('img.ks-logo-light')?.getAttribute('src')).toBe('/icon-192.png');
    expect(container.querySelector('img.ks-logo-dark')?.getAttribute('src')).toBe('/logo-dark.png');
  });

  it('п.2–3: обе эмблемы одного размера 112 px, отдельной подписи KicksApp нет', () => {
    const { container } = render(<Splash />);
    for (const c of ['ks-logo-light', 'ks-logo-dark']) {
      const img = container.querySelector(`img.${c}`);
      expect(img?.getAttribute('width')).toBe('112');
      expect(img?.getAttribute('height')).toBe('112');
    }
    expect(screen.queryByText('KicksApp')).toBeNull();
    expect(css).toMatch(/\.ks-splash img \{ width: 112px; height: 112px;/);
  });

  it('п.2–3: белая эмблема скрыта по умолчанию и показывается в темной теме обоими путями', () => {
    expect(css).toMatch(/\.ks-splash \.ks-logo-dark \{ display: none;/);
    expect(css).toMatch(/prefers-color-scheme: dark\) \{\s*:root:not\(\[data-theme='light'\]\) \.ks-splash \.ks-logo-light[^}]*\}\s*:root:not\(\[data-theme='light'\]\) \.ks-splash \.ks-logo-dark \{ display: block; \}/);
    expect(css).toMatch(/:root\[data-theme='dark'\] \.ks-splash \.ks-logo-dark \{ display: block; \}/);
  });
});

// docs/SHARED_BOT_SPLASH_ACCEPTANCE.md
describe('заставка в общем боте клубов', () => {
  afterEach(() => window.history.replaceState(null, '', '/'));

  it('З1: с отметкой ?app=clubs название MyFCApp, эмблем KicksApp нет', () => {
    window.history.replaceState(null, '', '/?app=clubs#tgWebAppData=x');
    const { container } = render(<Splash />);
    expect(screen.getByRole('status', { name: 'Загрузка' })).toBeInTheDocument();
    expect(screen.getByText('MyFCApp')).toBeInTheDocument();
    const logos = container.querySelectorAll('img');
    expect(logos).toHaveLength(1);
    expect(logos[0]).toHaveAttribute('src', myfcappLogo);
    expect(logos[0]).toHaveAttribute('alt', '');
    expect(logos[0]).toHaveAttribute('width', '112');
    expect(logos[0]).toHaveAttribute('height', '112');
    expect(container.querySelector('.ks-spinner')).not.toBeNull();
  });

  it.each(['/', '/?app=other', '/?open=booking'])('З2: адрес %s показывает прежние эмблемы', url => {
    window.history.replaceState(null, '', url);
    const { container } = render(<Splash />);
    expect(container.querySelectorAll('img')).toHaveLength(2);
    expect(screen.queryByText('MyFCApp')).toBeNull();
  });
});
