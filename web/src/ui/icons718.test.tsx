// @ts-expect-error node:fs в тестах без типов node
import { readFileSync } from 'node:fs';
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { SECTIONS } from '../lib/adminMenu';
import MenuSettings from '../screens/MenuSettings';
import { BottomNav, ListRow } from './components';

const DICT: Record<string, string> = {
  sessions: 'clipboard-check', players: 'users', money: 'wallet', cmatches: 'trophy', clubevents: 'ticket', requests: 'inbox',
  ind: 'user', extra: 'dumbbell', schedule: 'calendar', equip: 'package', camps: 'tent', photos: 'image', content: 'book-open',
  leads: 'user-plus', stats: 'chart', tlog: 'clock', points: 'star', missed: 'user-minus', coaches: 'user-round-cog', groups: 'layers', prices: 'tag', payinfo: 'wallet-cards',
  club: 'settings', pstart: 'calendar-clock', pcheck: 'list-check', journal: 'bell', homework: 'video', menu: 'sliders-horizontal',
};

describe('словарь иконок разделов администратора (#718, I1)', () => {
  it('все 28 разделов получают назначенную иконку, все различны', () => {
    expect(SECTIONS).toHaveLength(28);
    for (const s of SECTIONS) expect(s.icon, s.id).toBe(DICT[s.id]);
    expect(new Set(SECTIONS.map(s => s.icon)).size).toBe(28);
  });

  it('«Настройки клуба» и «Меню», «Фото клуба» и «Индивидуальные» различаются', () => {
    const ic = (id: string) => SECTIONS.find(s => s.id === id)?.icon;
    expect(ic('club')).not.toBe(ic('menu'));
    expect(ic('photos')).not.toBe(ic('ind'));
  });

  it('нижняя панель рисует svg для каждой иконки словаря', () => {
    render(<BottomNav label="Разделы" value="sessions" items={SECTIONS.slice(0, 5).map(s => ({ value: s.id, label: s.title, icon: s.icon }))} onChange={() => {}} />);
    for (const b of screen.getAllByRole('button')) expect(b.querySelector('svg path, svg rect, svg circle')).not.toBeNull();
  });

  it('«О клубе» и «Профиль» в навигации различаются', () => {
    const src: string = readFileSync('src/App.tsx', 'utf8');
    expect(src.match(/label: tr\('О клубе'\), icon: 'info'/g)).toHaveLength(2);
    expect(src).not.toMatch(/label: tr\('О клубе'\), icon: 'user'/);
  });
});

describe('иконка в ListRow', () => {
  it('без icon разметка прежняя, с icon — декоративная svg слева от названия', () => {
    const { container, rerender } = render(<ListRow title="Раздел" sub={['Описание']} />);
    expect(container.querySelector('.ks-row-ico')).toBeNull();
    rerender(<ListRow title="Раздел" sub={['Описание']} icon="tent" />);
    const ico = container.querySelector('.ks-row-ico');
    expect(ico?.getAttribute('aria-hidden')).toBe('true');
    expect(ico?.querySelector('svg')?.getAttribute('aria-hidden')).toBe('true');
    expect(ico?.nextElementSibling?.className).toBe('ks-row-main');
  });

  it('стиль иконки фиксированного размера и не сжимается', () => {
    const css: string = readFileSync('src/ui/kit.css', 'utf8');
    expect(css).toMatch(/\.ks-row-ico \{[^}]*flex: none;[^}]*width: 24px;[^}]*height: 24px;/);
  });

  it('«Еще» передает иконки разделов', () => {
    const src: string = readFileSync('src/screens/More.tsx', 'utf8');
    expect(src).toMatch(/<ListRow key=\{s\.id\} icon=\{s\.icon\}/);
  });
});

describe('«Меню»: иконки в обоих списках', () => {
  beforeEach(() => {
    fake.db.clubs = [{ id: 'c1' }];
    fake.db.club_settings = [];
  });
  it('у каждой строки «На панели» и «В «Еще»» есть значок', async () => {
    const { container } = render(<MenuSettings onChanged={() => {}} />);
    await waitFor(() => expect(screen.getByLabelText('На панель: Запросы')).toBeTruthy());
    const rows = container.querySelectorAll('.ks-row');
    expect(rows.length).toBeGreaterThan(20);
    for (const r of rows) expect(r.querySelector('.ks-row-ico svg')).not.toBeNull();
  });
});

describe('панель тренера: тот же экран «отметки» — тот же значок, что у администратора (#718)', () => {
  it('«Отметки» тренера используют значок раздела «Отметки»', async () => {
    const { COACH_BAR } = await import('../lib/coachMenu');
    const sessions = COACH_BAR.find(i => i.value === 'sessions');
    expect(sessions?.icon).toBe(SECTIONS.find(s => s.id === 'sessions')?.icon);
  });
});
