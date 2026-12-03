import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BottomNav } from './components';
import { adminBarItems } from '../lib/adminMenu';

describe('нижняя панель администратора: доступные имена (#718, N1)', () => {
  it('короткая видимая подпись, полное доступное имя у сокращённых пунктов', () => {
    render(<BottomNav label="Разделы" value="ind" items={adminBarItems(['ind', 'extra', 'tlog', 'sessions'])} onChange={() => {}} />);
    for (const [shortText, full] of [['Индивид.', 'Индивидуальные'], ['Доп. занятия', 'Дополнительные'], ['Учёт трен.', 'Учёт тренеров']]) {
      const btn = screen.getByRole('button', { name: full });
      expect(btn).toHaveTextContent(shortText);
      expect(btn.getAttribute('aria-label')).toBe(full);
    }
  });

  it('у несокращённых пунктов и «Ещё» aria-label нет, имя берётся из видимого текста', () => {
    render(<BottomNav label="Разделы" value="sessions" items={adminBarItems(['sessions', 'players'])} onChange={() => {}} />);
    for (const name of ['Отметки', 'Игроки', 'Ещё']) expect(screen.getByRole('button', { name }).hasAttribute('aria-label')).toBe(false);
  });

  it('панели других ролей не получают aria-label', () => {
    render(<BottomNav label="Разделы" value="home" items={[{ value: 'home', label: 'Ребёнок', icon: 'child' }, { value: 'profile', label: 'Профиль', icon: 'user' }]} onChange={() => {}} />);
    for (const b of screen.getAllByRole('button')) expect(b.hasAttribute('aria-label')).toBe(false);
  });
});
