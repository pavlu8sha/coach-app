import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App';
import { fake } from './test/fakeSupabase';
import { mockShellAuth } from './test/shellAuth';
import { resetStartParam } from './lib/startParam';
import { tr, setLangForTests, type Lang } from './i18n';
import { type MyChild } from './lib/myChildren';

const childA: MyChild = { player_id: 'synthetic-child-a', full_name: 'Synthetic Child A', group_id: 'synthetic-a-group', group_name: 'U9-A', status: 'active' };
const childB: MyChild = { player_id: 'synthetic-child-b', full_name: 'Synthetic Child B', group_id: 'synthetic-b-group', group_name: 'U11-B', status: 'active' };
const foreign: MyChild = { ...childA, player_id: 'synthetic-unrelated', full_name: 'Synthetic Unrelated' };
const kitA = 'Synthetic kit A', kitB = 'Synthetic kit B';
const item = () => tr('{pre}Позиция {x}', { pre: '', x: 1 });
const size = () => tr('{pre}Размер {x}', { pre: '', x: 1 });
const quantity = () => tr('{pre}Количество {x}', { pre: '', x: 1 });
const form = () => within(screen.getByRole('form', { name: tr('Новый заказ') }));
const selectChild = (child: MyChild) => fireEvent.change(form().getByLabelText(tr('Ребенок')), { target: { value: child.player_id } });
const setField = (label: string, value: string) => fireEvent.change(form().getByLabelText(tr(label)), { target: { value } });
const submit = () => form().getByRole('button', { name: tr('Оформить заказ') });
const detail = (kit: string) => within(screen.getByRole('dialog', { name: kit }));
// The real page registers the native callback once, so keep the same mock SDK across cases.
let nativeHandler: (() => void) | undefined;
const telegramBack = { show: vi.fn(), hide: vi.fn(), onClick: (callback: () => void) => { nativeHandler = callback; }, offClick: vi.fn() };
const noOrders = () => {
  expect(fake.rpcCalls('eq_parent_create_order')).toEqual([]);
  expect(fake.rpcCalls('eq_parent_create_batch')).toEqual([]);
  expect(fake.rpcCalls('eq_parent_edit_order')).toEqual([]);
  expect(fake.calls.filter(c => c.kind !== 'rpc')).toEqual([]);
  expect(fake.calls.filter(c => c.kind === 'rpc' && c.name !== 'notify_prefs_get' && /notify|broadcast|send_message|payment_add/.test(c.name))).toEqual([]);
};

afterEach(() => { setLangForTests(null); resetStartParam(); });

// Actual App route, fake catalog and linked children. No confirmation or actual order.
it.each((['ru', 'en', 'ka'] as Lang[]).flatMap(lang => [false, true].map(native => ({ lang, native }))))(
  '#1626D: sibling cart, detail and confirmation Back preserve separate drafts ($lang, Telegram=$native)', async ({ lang, native }) => {
    setLangForTests(lang);
    vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
    if (native) {
      vi.stubGlobal('Telegram', { WebApp: { initData: 'synthetic', ready() {}, expand() {}, themeParams: {}, BackButton: telegramBack } });
    }
    resetStartParam();
    fake.db.users = [{ id: 'u', club_id: 'synthetic-equipment-club', is_admin: false, chosen_role: 'parent' }];
    fake.db.clubs = [{ id: 'synthetic-equipment-club' }];
    fake.db.players = [childA, childB, foreign].map(k => ({ id: k.player_id, full_name: k.full_name, group_id: k.group_id, groups: { name: k.group_name } }));
    fake.rpc.my_children = () => [childA, childB];
    fake.rpc.my_link_requests = () => [];
    fake.rpc.my_pending_consents = () => [];
    fake.rpc.parent_match_totals = () => [];
    fake.rpc.player_photo_get = () => null;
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

    const openDetail = async (kit: string) => {
      const group = within(await screen.findByRole('group', { name: tr('Каталог: {x}', { x: item() }) }));
      fireEvent.click(group.getByRole('button', { name: new RegExp(kit) }));
      await screen.findByRole('dialog', { name: kit });
    };
    const checkDraft = (child: MyChild, kit: string, sz: string, qty: string, insc: string, num: string, amount: string) => {
      expect(form().getByLabelText(tr('Ребенок'))).toHaveValue(child.player_id);
      expect(form().getByLabelText(item())).toHaveValue(kit);
      expect(form().getByLabelText(size())).toHaveValue(sz);
      expect(form().getByLabelText(quantity())).toHaveValue(qty);
      expect(form().getByLabelText(tr('Надпись'))).toHaveValue(insc);
      expect(form().getByLabelText(tr('Номер'))).toHaveValue(num);
      expect(form().getByText(amount, { selector: 'b', exact: true })).toBeVisible();
    };
    const checkReview = (child: MyChild, other: MyChild, kit: string, otherKit: string, sz: string, qty: number, amount: string, insc: string, num: string) => {
      const review = within(screen.getByRole('dialog', { name: tr('Подтверждение') }));
      expect(review.getAllByRole('region')).toHaveLength(1);
      const selected = within(review.getByRole('region', { name: child.full_name }));
      expect(review.queryByRole('region', { name: other.full_name })).toBeNull();
      expect(selected.getAllByRole('listitem')).toHaveLength(1);
      expect(selected.getByText(kit, { exact: true })).toBeVisible();
      expect(selected.getByText(tr('Размер') + ': ' + sz + ' · ' + tr('Количество') + ': ' + qty)).toBeVisible();
      expect(selected.getByText(amount, { exact: true })).toBeVisible();
      expect(selected.getByText(tr('Надпись') + ': ' + insc)).toBeVisible();
      expect(selected.getByText(tr('Номер') + ': ' + num)).toBeVisible();
      expect(review.queryByText(otherKit, { exact: true })).toBeNull();
      expect(review.getAllByText(amount, { exact: true })).toHaveLength(2); // item and catalog total
      expect(review.getByText(tr('Скидку за комплект посчитает клуб.'))).toBeVisible();
      expect(review.getByRole('button', { name: tr('Подтвердить') })).toBeEnabled();
      noOrders();
      fireEvent.click(review.getByRole('button', { name: tr('Назад') })); // existing modal cancel, never confirm
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(submit()).toHaveFocus();
    };

    try {
      render(<App />);
      const nav = within(await screen.findByRole('navigation', { name: tr('Разделы') }));
      fireEvent.click(nav.getByRole('button', { name: tr('Профиль') }));
      fireEvent.click(await screen.findByRole('button', { name: new RegExp('^' + tr('Экипировка')) }));
      fireEvent.click(await screen.findByRole('button', { name: tr('Заказать экипировку') }));
      await screen.findByRole('form', { name: tr('Новый заказ') });
      expect(form().getByLabelText(tr('Ребенок'))).toHaveValue(childA.player_id);
      expect(form().queryByRole('option', { name: foreign.full_name })).toBeNull();
      expect(submit()).toBeDisabled();

      await openDetail(kitA);
      expect(detail(kitA).getByText(childA.full_name, { exact: true })).toBeVisible();
      fireEvent.click(detail(kitA).getByRole('button', { name: '128' }));
      fireEvent.click(detail(kitA).getByRole('button', { name: tr('Увеличить количество') }));
      expect(detail(kitA).getByText('250 ₾', { exact: true })).toBeVisible();
      fireEvent.click(detail(kitA).getByRole('button', { name: tr('Добавить в заказ') }));
      setField('Надпись', 'Draft A'); setField('Номер', '12');
      checkDraft(childA, kitA, '128', '2', 'Draft A', '12', '250 ₾');

      selectChild(childB);
      checkDraft(childB, '', '', '1', '', '', '0 ₾');
      expect(submit()).toBeDisabled();
      await openDetail(kitB);
      expect(detail(kitB).getByText(childB.full_name, { exact: true })).toBeVisible();
      fireEvent.click(detail(kitB).getByRole('button', { name: 'M' }));
      if (native) {
        expect(detail(kitB).queryByRole('button', { name: tr('Назад') })).toBeNull();
        expect(nativeHandler).toBeTypeOf('function');
        act(() => { nativeHandler!(); });
      } else fireEvent.click(detail(kitB).getByRole('button', { name: tr('Назад') }));
      expect(screen.queryByRole('dialog')).toBeNull();
      checkDraft(childB, '', '', '1', '', '', '0 ₾'); // canceled detail did not write even locally
      await openDetail(kitB);
      fireEvent.click(detail(kitB).getByRole('button', { name: 'L' }));
      fireEvent.click(detail(kitB).getByRole('button', { name: tr('Увеличить количество') }));
      fireEvent.click(detail(kitB).getByRole('button', { name: tr('Увеличить количество') }));
      expect(detail(kitB).getByText('210 ₾', { exact: true })).toBeVisible();
      fireEvent.click(detail(kitB).getByRole('button', { name: tr('Добавить в заказ') }));
      setField('Надпись', 'Draft B'); setField('Номер', '33');
      checkDraft(childB, kitB, 'L', '3', 'Draft B', '33', '210 ₾');

      selectChild(childA);
      checkDraft(childA, kitA, '128', '2', 'Draft A', '12', '250 ₾');
      fireEvent.click(submit());
      checkReview(childA, childB, kitA, kitB, '128', 2, '250 ₾', 'Draft A', '12');
      checkDraft(childA, kitA, '128', '2', 'Draft A', '12', '250 ₾');

      selectChild(childB);
      checkDraft(childB, kitB, 'L', '3', 'Draft B', '33', '210 ₾');
      fireEvent.click(submit());
      checkReview(childB, childA, kitB, kitA, 'L', 3, '210 ₾', 'Draft B', '33');
      checkDraft(childB, kitB, 'L', '3', 'Draft B', '33', '210 ₾');
      fireEvent.click(form().getByRole('button', { name: tr('Закрыть') }));
      expect(await screen.findByText(tr('Заказов пока нет'))).toBeVisible();
      fireEvent.click(screen.getByRole('button', { name: tr('Заказать экипировку') }));
      await waitFor(() => expect(form().getByLabelText(item())).toHaveValue(''));
      checkDraft(childA, '', '', '1', '', '', '0 ₾');
      selectChild(childB);
      checkDraft(childB, '', '', '1', '', '', '0 ₾'); // explicit close resets both drafts
      noOrders();
    } finally {
      auth.restore();
    }
  },
);
