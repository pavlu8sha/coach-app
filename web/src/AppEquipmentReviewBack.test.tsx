import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App';
import { fake } from './test/fakeSupabase';
import { mockShellAuth } from './test/shellAuth';
import { backStack } from './nav';
import { resetStartParam } from './lib/startParam';
import { tr, setLangForTests, type Lang } from './i18n';

const a = { player_id: 'synthetic-a', full_name: 'Synthetic A', group_id: null, group_name: null, status: 'active' };
const b = { player_id: 'synthetic-b', full_name: 'Synthetic B', group_id: null, group_name: null, status: 'active' };
const kitA = 'Synthetic kit A', kitB = 'Synthetic kit B';
// The page registers one native handler per lifetime, even across test fixture mounts.
let nativeHandler: (() => void) | undefined;
const telegramBack = { show: vi.fn(), hide: vi.fn(), onClick: (cb: () => void) => { nativeHandler = cb; }, offClick: vi.fn() };
const form = () => within(screen.getByRole('form', { name: tr('Новый заказ') }));
const review = () => within(screen.getByRole('dialog', { name: tr('Подтверждение') }));
const item = () => tr('{pre}Позиция {x}', { pre: '', x: 1 });
const size = () => tr('{pre}Размер {x}', { pre: '', x: 1 });
const qty = () => tr('{pre}Количество {x}', { pre: '', x: 1 });
const pick = (label: string, value: string) => fireEvent.change(form().getByLabelText(label), { target: { value } });
const submit = () => form().getByRole('button', { name: tr('Оформить заказ') });
// Wait for the existing stack's asynchronous browser-history cleanup before the next user action.
function nextPop(): Promise<void> {
  return new Promise((resolve, reject) => {
    const listener = () => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(() => {
      window.removeEventListener('popstate', listener);
      reject(new Error('browser history did not settle'));
    }, 1000);
    window.addEventListener('popstate', listener, { once: true });
  });
}
const afterPop = async (action: () => void) => {
  const settled = nextPop();
  action();
  await act(async () => { await settled; });
};
const noOrders = () => {
  expect(fake.rpcCalls('eq_parent_create_order')).toHaveLength(0);
  expect(fake.rpcCalls('eq_parent_create_batch')).toHaveLength(0);
  expect(fake.rpcCalls('eq_parent_edit_order')).toHaveLength(0);
  expect(fake.calls.filter(c => c.kind !== 'rpc')).toEqual([]);
  expect(fake.calls.filter(c => c.kind === 'rpc' && c.name !== 'notify_prefs_get' && /notify|send_message|broadcast|payment_add/.test(c.name))).toEqual([]);
};

afterEach(() => { setLangForTests(null); resetStartParam(); });

it.each((['ru', 'en', 'ka'] as Lang[]).flatMap(lang => [false, true].map(native => ({ lang, native }))))(
  '#1692: system Back closes only equipment review, preserving the selected sibling cart ($lang, Telegram=$native)', async ({ lang, native }) => {
    setLangForTests(lang);
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    if (native) vi.stubGlobal('Telegram', { WebApp: { initData: 'synthetic', ready() {}, expand() {}, themeParams: {}, BackButton: telegramBack } });
    resetStartParam();
    fake.db.users = [{ id: 'u', club_id: 'synthetic-club', is_admin: false, chosen_role: 'parent' }];
    fake.rpc.my_children = () => [a, b];
    fake.rpc.my_link_requests = () => [];
    fake.rpc.my_pending_consents = () => [];
    fake.rpc.parent_match_totals = () => [];
    fake.rpc.eq_parent_orders = () => ({ enabled: true, orders: [] });
    fake.rpc.eq_product_list = () => [];
    fake.rpc.eq_kit_sizes = () => [
      { kit: kitA, size: '128', sort: 1 }, { kit: kitA, size: '140', sort: 2 },
      { kit: kitB, size: 'M', sort: 1 }, { kit: kitB, size: 'L', sort: 2 },
    ];
    fake.db.equipment_catalog = [
      { kit: kitA, price: 125, valid_from: '2026-01-01' }, { kit: kitB, price: 70, valid_from: '2026-01-01' },
    ];
    const auth = mockShellAuth();
    const systemBack = async () => {
      if (native) {
        expect(nativeHandler).toBeTypeOf('function');
        await afterPop(() => act(() => { nativeHandler!(); }));
      } else {
        // Actual browser-history API, never call the modal cancel directly.
        await afterPop(() => { window.history.back(); });
      }
    };
    const checkB = () => {
      expect(form().getByLabelText(tr('Ребенок'))).toHaveValue(b.player_id);
      expect(form().getByLabelText(item())).toHaveValue(kitB);
      expect(form().getByLabelText(size())).toHaveValue('L');
      expect(form().getByLabelText(qty())).toHaveValue('3');
      expect(form().getByLabelText(tr('Надпись'))).toHaveValue('Draft B');
      expect(form().getByText('210 ₾', { selector: 'b', exact: true })).toBeVisible();
    };
    const app = render(<App />);
    try {
      fireEvent.click(within(await screen.findByRole('navigation', { name: tr('Разделы') })).getByRole('button', { name: tr('Профиль') }));
      fireEvent.click(await screen.findByRole('button', { name: new RegExp('^' + tr('Экипировка')) }));
      fireEvent.click(await screen.findByRole('button', { name: tr('Заказать экипировку') }));
      await screen.findByRole('form', { name: tr('Новый заказ') });
      pick(item(), kitA); pick(size(), '128'); pick(qty(), '2');
      pick(tr('Надпись'), 'Draft A');
      pick(tr('Ребенок'), b.player_id);
      pick(item(), kitB); pick(size(), 'L'); pick(qty(), '3');
      pick(tr('Надпись'), 'Draft B');
      checkB();
      const before = backStack().size();
      fireEvent.click(submit());
      expect(review().getByRole('region', { name: b.full_name })).toHaveTextContent('210 ₾');
      expect(review().queryByRole('region', { name: a.full_name })).toBeNull();
      await systemBack();
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      // The previous bug popped the whole equipment route, destroying both drafts.
      checkB();
      expect(backStack().size()).toBe(before);
      expect(submit()).toHaveFocus();
      pick(tr('Ребенок'), a.player_id);
      expect(form().getByLabelText(item())).toHaveValue(kitA);
      expect(form().getByLabelText(size())).toHaveValue('128');
      expect(form().getByLabelText(qty())).toHaveValue('2');
      expect(form().getByLabelText(tr('Надпись'))).toHaveValue('Draft A');
      pick(tr('Ребенок'), b.player_id);
      checkB();
      // Explicit modal Back still cancels and its extra handler is removed.
      fireEvent.click(submit());
      expect(backStack().size()).toBe(before + 1);
      await afterPop(() => fireEvent.click(review().getByRole('button', { name: tr('Назад') })));
      checkB();
      expect(backStack().size()).toBe(before);
      expect(submit()).toHaveFocus();
      // Escape and backdrop also cancel through the same handler cleanup.
      fireEvent.click(submit());
      expect(backStack().size()).toBe(before + 1);
      await afterPop(() => fireEvent.keyDown(window, { key: 'Escape' }));
      checkB();
      expect(backStack().size()).toBe(before);
      fireEvent.click(submit());
      await afterPop(() => fireEvent.click(screen.getByRole('dialog', { name: tr('Подтверждение') })));
      checkB();
      expect(backStack().size()).toBe(before);
      noOrders();
      // The next system Back returns through the old equipment route as before.
      await systemBack();
      expect(await screen.findByRole('heading', { name: tr('Профиль') })).toBeVisible();
      expect(screen.queryByRole('form', { name: tr('Новый заказ') })).toBeNull();
      expect(backStack().size()).toBe(before - 1);
      noOrders();
    } finally {
      try {
        if (backStack().size()) await afterPop(app.unmount);
        else app.unmount();
      } finally { auth.restore(); }
    }
  },
);
