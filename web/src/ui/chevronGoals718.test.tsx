import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import ParentCalendar from '../screens/ParentCalendar';
import { ChevronSvg } from './components';

describe('календарь: SVG-шевроны вместо «‹»/«›» (#718, V3)', () => {
  beforeEach(() => {
    fake.reset();
    fake.db.player_guardians = [{ user_id: 'u', player_id: 'p1', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня', groups: { name: 'U9' } } }];
    fake.rpc.parent_calendar = () => [];
  });

  it('кнопки листания сохраняют доступное имя и содержат SVG без текстовых стрелок', async () => {
    render(<ParentCalendar />);
    await screen.findByText('Календарь ребёнка');
    for (const name of ['Предыдущий месяц', 'Следующий месяц']) {
      const b = screen.getByRole('button', { name });
      expect(b.textContent).toBe('');
      expect(b.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    }
  });

  it('шеврон зеркален: влево и вправо рисуются разными путями', () => {
    const { container } = render(<><ChevronSvg dir="left" /><ChevronSvg dir="right" /></>);
    const [l, r] = [...container.querySelectorAll('path')].map(p => p.getAttribute('d'));
    expect(l).toBeTruthy();
    expect(l).not.toBe(r);
  });
});
