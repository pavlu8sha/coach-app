import { render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import App from './App';
import { fake } from './test/fakeSupabase';
import { peekOpenTarget, resetStartParam } from './lib/startParam';
import { saveSnapshot } from './nav/storage';

// Кнопка «Привязать ребенка» под напоминанием: ?open=link (docs/LINK_REMINDER_ACCEPTANCE.md, Н8)
const KID = { user_id: 'u', player_id: 'p1', consent_revoked_at: null, players: { id: 'p1', full_name: 'Аня', club_id: 'club1', status: 'active' } };
const last = (tab: string) => saveSnapshot('u', 'real', { v: 1, active: tab, day: new Date().toLocaleDateString('en-CA'), stacks: { [tab]: [{ screen: tab, params: {}, ui: {}, scrollY: 0 }] } } as never);
const go = () => { window.history.replaceState(null, '', '/?open=link'); resetStartParam(); render(<App />); };
const current = async () => within(await screen.findByRole('navigation', { name: 'Разделы' })).getAllByRole('button').filter(b => b.getAttribute('aria-current') === 'page').map(b => b.textContent);
afterEach(() => { window.history.replaceState(null, '', '/'); resetStartParam(); });

describe('ссылка из напоминания', () => {
  it('родитель без ребенка попадает к поиску ребенка с любой прошлой вкладки; заявка сама не создается', async () => {
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'parent' }]; fake.db.player_guardians = []; fake.db.link_requests = [];
    last('about');
    go();
    expect(await screen.findByRole('heading', { name: 'Подключите профиль ребенка' })).toBeInTheDocument();
    expect(peekOpenTarget()).toBeNull();
    expect(fake.db.link_requests).toHaveLength(0);
  });
  it('ребенок уже привязан: остается прошлая вкладка', async () => {
    fake.db.users = [{ id: 'u', is_admin: false, chosen_role: 'parent' }]; fake.db.player_guardians = [KID];
    last('profile');
    go();
    expect(await screen.findByRole('heading', { name: 'Профиль' })).toBeInTheDocument();
    expect(await current()).toEqual(['Профиль']);
  });
});
