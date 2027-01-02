// Test-only entry, reached through the isolated loopback smoke build, never the production Vite inputs.
import { fake } from './fakeSupabase';
import type { MyChild } from '../lib/myChildren';
import { createSmokeNetwork, SMOKE_INIT_DATA } from './browser-smoke.network';

if (location.hostname !== '127.0.0.1' || location.pathname !== '/src/test/browser-smoke.html') throw new Error('Synthetic smoke fixture is loopback only');
const query = new URLSearchParams(location.search);
const role = query.get('role');
const language = query.get('lang');
const theme = query.get('theme');
const native = query.get('native');
if ((role !== 'admin' && role !== 'parent' && role !== 'coach') || (language !== 'ru' && language !== 'en') || (theme !== 'light' && theme !== 'dark') || (native !== '0' && native !== '1')) throw new Error('Invalid synthetic smoke mode');
localStorage.setItem('ks-theme', theme);
// Install before main.tsx imports: the real App's username-only startup sync
// receives exactly one in-memory answer; every other non-loopback fetch fails.
const network = createSmokeNetwork(location.origin, native === '1', window.fetch.bind(window));
window.fetch = network.fetch;

const club = '11111111-1111-4111-8111-111111111111';
const user = 'synthetic-browser-' + role;
const a: MyChild = { player_id: 'synthetic-child-a', full_name: 'Synthetic Child A', group_id: 'synthetic-group-a', group_name: 'U9-A', status: 'active' };
const b: MyChild = { player_id: 'synthetic-child-b', full_name: 'Synthetic Child B', group_id: 'synthetic-group-b', group_name: 'U11-B', status: 'active' };
const notice = { id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', recipient: 'synthetic-notice-recipient', name: 'Synthetic recipient', kind: 'rsvp_invite', state: 'failed', created: '2026-12-14T12:00:00Z', sent: null, attempts: 1, reason: 'blocked', hidden: false, preview: 'Synthetic failed preview', old: false, stalled: false };
let journalReady = false;
fake.user = { id: user };
fake.db.users = [{ id: user, club_id: club, is_admin: role === 'admin', chosen_role: role === 'coach' ? 'coach' : 'parent' }];
fake.db.clubs = [{ id: club }];
fake.db.groups = [];
fake.rpc.owner_me = () => ({ is_owner: false, club_ids: [] });
fake.rpc.club_profile = () => [{ club_id: club, title: 'Synthetic Football Club', short_title: 'Synthetic FC', logo_url: null, branches: [], time_zone: 'Asia/Tbilisi' }];
fake.rpc.club_currency = () => ({ currency: 'GEL', time_zone: 'Asia/Tbilisi' });
fake.rpc.my_children = () => role === 'parent' ? [a, b] : [];
fake.rpc.my_link_requests = () => [];
fake.rpc.my_pending_consents = () => [];
fake.rpc.parent_match_totals = () => [];
fake.rpc.player_photo_get = () => null;
// Calendar fixture is relative to the club day; tomorrow remains in the window
// even if the smoke starts immediately before midnight. 2012 admits Feb 29.
const clubDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Tbilisi', year: 'numeric', month: '2-digit', day: '2-digit' })
  .formatToParts(new Date());
const datePart = (type: Intl.DateTimeFormatPartTypes) => clubDate.find(x => x.type === type)!.value;
const midnight = Date.parse([datePart('year'), datePart('month'), datePart('day')].join('-') + 'T00:00:00Z');
const dayAt = (offset: number) => new Date(midnight + offset * 86400000).toISOString().slice(0, 10);
const birthdayDay = dayAt(1);
if (role === 'admin') {
  fake.db.players = [
    { id: 'synthetic-birthday', club_id: club, status: 'active', group_id: null, full_name: 'Synthetic Browser Birthday', birth_date: '2012-' + birthdayDay.slice(5) },
    { id: 'synthetic-nonbirthday', club_id: club, status: 'active', group_id: null, full_name: 'Synthetic Browser Nonbirthday', birth_date: '2012-' + dayAt(15).slice(5) },
    { id: 'synthetic-paused-birthday', club_id: club, status: 'paused', group_id: null, full_name: 'Synthetic Browser Paused Birthday', birth_date: '2012-' + birthdayDay.slice(5) },
    { id: 'synthetic-foreign-birthday', club_id: '22222222-2222-4222-8222-222222222222', status: 'active', group_id: null, full_name: 'Synthetic Browser Foreign Birthday', birth_date: '2012-' + birthdayDay.slice(5) },
  ];
  const trial = { club_id: club, revision: 0, birth_year: null, phone: null, username: null, parent_name: null, note: null, source: 'app', status: 'trial',
    created_at: '2026-12-01T12:00:00Z', updated_at: '2026-12-14T12:00:00Z', starts_at: '2026-12-13T12:00:00Z', instructions: null };
  fake.db.trials = [
    { ...trial, id: 'synthetic-attended', full_name: 'Synthetic attended trial', stage: 'present' },
    { ...trial, id: 'synthetic-accepted', full_name: 'Synthetic accepted trial', stage: 'accepted' },
  ];
  const equipment = { club_id: club, ordered_on: '2026-12-14', total: 160, paid: 60, installment: false, number: null,
    inscription: null, location: 'Synthetic hall', equipment_order_status_history: [], equipment_issues: [],
    equipment_order_lines: [{ id: 'synthetic-line', kit: 'Synthetic shirt', size: '128', quantity: 1, unit_price: 160 }] };
  const readyPlayer = { full_name: 'Synthetic Browser Ready', groups: { name: 'U10' } };
  fake.db.equipment_orders = [
    { ...equipment, id: 'synthetic-ready', player_id: 'synthetic-ready-player', players: readyPlayer, status: 'ready', ordered_on: '2026-01-01' },
    { ...equipment, id: 'synthetic-number-hint', player_id: 'synthetic-ready-player', players: readyPlayer, status: 'accepted', number: '77' },
    { ...equipment, id: 'synthetic-nonready', player_id: 'synthetic-nonready-player', players: { full_name: 'Synthetic Browser Nonready', groups: { name: 'U10' } }, status: 'sewing' },
  ];
  fake.db.equipment_catalog = [{ kit: 'Synthetic shirt', price: 160, valid_from: '2026-01-01' }];
  fake.rpc.eq_kit_sizes = () => [{ kit: 'Synthetic shirt', size: '128', sort: 0 }];
  fake.rpc.eq_product_list = () => [];
  fake.rpc.notifications_failed_recent = () => 1;
  fake.rpc.attention_debt_summary = () => [{ debtor_count: 0, debt_total: 0 }];
  fake.rpc.missed_trainings_list = () => [];
  fake.rpc.notification_journal_page = () => journalReady ? {
    updated: notice.created,
    summary: { total: 1, failed: 1, pending: 0, sent: 0, skipped: 0, old: 0, stalled: 0, oldest: null },
    rows: [notice], kinds: ['rsvp_invite'], people: [], next_cursor: null,
  } : { error: { code: '500', message: 'Synthetic private diagnostic' } };
  fake.rpc.notification_journal_detail = ({ notification_id }) => notification_id === notice.id ? { ...notice, body: 'Synthetic journal detail' } : null;
} else if (role === 'parent') {
  fake.db.players = [a, b, { ...a, player_id: 'synthetic-unrelated', full_name: 'Synthetic Unrelated' }].map(c => ({ id: c.player_id, full_name: c.full_name, group_id: c.group_id, groups: { name: c.group_name }, status: c.status }));
  fake.rpc.eq_parent_orders = () => ({ enabled: true, orders: [] });
  fake.rpc.eq_product_list = () => [];
  fake.rpc.eq_kit_sizes = () => [{ kit: 'Synthetic kit A', size: '128', sort: 1 }, { kit: 'Synthetic kit A', size: '140', sort: 2 }];
  fake.db.equipment_catalog = [{ kit: 'Synthetic kit A', price: 125, valid_from: '2026-01-01' }];
} else {
  // A real coach route requires an assigned group, not only chosen_role.
  const group = { id: '33333333-3333-4333-8333-333333333333', club_id: club, name: 'Synthetic Coach Group', plays_matches: true };
  fake.db.groups = [group];
  fake.db.coach_groups = [{ user_id: user, groups: group }];
  fake.db.players = [];
  fake.rpc.my_locations = () => [];
  const today = dayAt(0);
  const mondayOffset = (new Date(midnight).getUTCDay() + 6) % 7;
  fake.rpc.coach_today_club = ({ p_club, p_block }) => p_club === club && p_block === 'context'
    ? { club_id: club, day: today, week_start: dayAt(-mondayOffset), week_end: dayAt(6-mondayOffset), time_zone: 'Asia/Tbilisi', assigned: true, items: [] }
    : { error: { code: '42501', message: 'Unexpected synthetic coach block' } };
  fake.rpc.coach_workspace = ({ p_audit }) => p_audit === false
    ? { day: today, review: false, rows: [{ name: group.name, start: '2026-09-01', end: null }] }
    : { error: { code: '42501', message: 'Unexpected synthetic coach audit' } };
  fake.rpc.coach_earnings = () => ({ state: 'off' });
  fake.rpc.camp_diary_list = () => [];
  fake.rpc.coach_history = () => ({ state: 'ready', day: today, month: today.slice(0, 7) + '-01', trainings: [], matches: [] });
}

const handlers = new Set<() => void>();
let backVisible = false;
let nativePresses = 0;
if (native === '1') {
  // An inert synthetic SDK, not real initData. Fake auth already holds the synthetic session.
  window.Telegram = { WebApp: { initData: SMOKE_INIT_DATA, ready() {}, expand() {}, themeParams: {},
    BackButton: { show() { backVisible = true; }, hide() { backVisible = false; }, onClick(cb) { handlers.add(cb); }, offClick(cb) { handlers.delete(cb); } },
  } };
}
Object.defineProperty(window, '__coachBrowserSmoke', { value: {
  rpcCalls: (name: string) => fake.rpcCalls(name),
  calls: () => fake.calls.slice(),
  birthdayDay: () => birthdayDay,
  networkStatus: network.status,
  allowJournal: () => { journalReady = true; },
  nativeBack: () => {
    if (!backVisible || handlers.size !== 1) throw new Error('Synthetic native Back is not ready');
    nativePresses++;
    for (const handle of handlers) handle();
  },
  nativeStatus: () => ({ visible: backVisible, handlers: handlers.size, presses: nativePresses }),
} });
// Import the real app entry only after the synthetic role/session and SDK are prepared.
void import('../main');
