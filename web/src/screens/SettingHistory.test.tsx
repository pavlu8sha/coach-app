import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { setLangForTests, tr } from '../i18n';
import { fake } from '../test/fakeSupabase';
import { SettingHistory } from './SettingHistory';

const at = '2026-12-15T08:31:15.123456+00:00';
const snapshot = (value: string | null, key = 'matches.champFee', scope = 'U7') => ({ key, scope, value });
const restricted = { key: '__restricted__' };
const change = (id: number) => ({
  id, at, action: 'change', author: 'Synthetic admin', before: snapshot('old'), after: snapshot(`new-${id}`),
});
const open = () => fireEvent.click(screen.getByRole('button', { name: tr('История изменений настроек') }));
const retry = () => fireEvent.click(screen.getByRole('button', { name: tr('Повторить') }));
const pageMore = () => fireEvent.click(screen.getByRole('button', { name: tr('Показать еще') }));
const alert = async () => expect(await screen.findByRole('alert')).toHaveTextContent(tr('Не удалось загрузить историю настроек.'));
const page = (first: number, length: number) => Array.from({ length }, (_, i) => change(first - i));
const args = (club: string, before_id: number | null) => ({ expected_club: club, before_id, page_size: 21 });
const deferred = () => {
  let resolve!: (value: unknown) => void;
  const promise = new Promise<unknown>(r => { resolve = r; });
  return { promise, resolve };
};
afterEach(() => setLangForTests(null));

describe('0321 settings history read contract', () => {
  it.each(['ru', 'en', 'ka'] as const)('renders legacy NULL, empty string, all actions and restricted rows in %s', async language => {
    setLangForTests(language);
    const rows = [
      { ...change(6), action: 'create', before: null, after: snapshot(null, 'historic.authorized.key', ''), author: null },
      { ...change(5), before: snapshot(null), after: snapshot('') },
      { ...change(4), action: 'reset', after: null, author: null },
      { ...change(3), action: 'delete', after: null, author: null },
      { ...change(2), before: restricted, after: restricted, author: '' },
      { ...change(1), action: 'create', before: null, after: restricted, author: null },
    ];
    fake.rpc.club_setting_history = () => rows;
    render(<SettingHistory club="c1" version={0} />);
    expect(fake.rpcCalls('club_setting_history')).toEqual([]);
    open();
    await screen.findByText('historic.authorized.key');
    const cards = screen.getAllByRole('article');
    expect(cards).toHaveLength(6);
    expect(cards[0]).toHaveTextContent(tr('Создание'));
    expect(cards[0]).toHaveTextContent(`${tr('Нет записи')} → NULL`);
    expect(cards[1]).toHaveTextContent(tr('Изменение'));
    expect(cards[1]).toHaveTextContent(`NULL → ${tr('Пустая строка')}`);
    expect(cards[1]).toHaveTextContent('U7');
    expect(cards[2]).toHaveTextContent(tr('Сброс'));
    expect(cards[3]).toHaveTextContent(tr('Удаление'));
    for (const card of cards.slice(4)) {
      expect(card).toHaveTextContent(tr('Служебная настройка'));
      expect(card).not.toHaveTextContent('__restricted__');
      expect(card).not.toHaveTextContent('U7');
    }
    expect(within(cards[4]).getAllByText(tr('Значение скрыто'), { exact: false })).not.toHaveLength(0);
    expect(cards[4]).toHaveTextContent(`${tr('Значение скрыто')} → ${tr('Значение скрыто')}`);
    expect(cards[5]).toHaveTextContent(`${tr('Нет записи')} → ${tr('Значение скрыто')}`);
    expect(cards[0]).toHaveTextContent(tr('Автор не отображается'));
    expect(cards[3]).toHaveTextContent(tr('Автор не отображается'));
    expect(fake.rpcCalls('club_setting_history')).toEqual([args('c1', null)]);
    expect(fake.writes('audit_log')).toEqual([]);
    expect(fake.rpcCalls('club_setting_write')).toEqual([]);
  });

  it.each([
    [null, '', 'NULL', 'Пустая строка'],
    ['', null, 'Пустая строка', 'NULL'],
    ['old', 'new', 'old', 'new'],
  ] as const)('accepts actual ordinary changes %s → %s', async (before, after, beforeText, afterText) => {
    fake.rpc.club_setting_history = () => [{ ...change(1), before: snapshot(before), after: snapshot(after) }];
    render(<SettingHistory club="c1" version={0} />);
    open();
    const card = await screen.findByRole('article');
    expect(card).toHaveTextContent(tr('Изменение'));
    expect(card).toHaveTextContent(`${beforeText} → ${afterText}`);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('accepts tied timestamps and uses the last visible identity rather than the lookahead', async () => {
    fake.rpc.club_setting_history = ({ before_id }) => before_id === null ? page(21, 21) : page(1, 1);
    render(<SettingHistory club="c1" version={0} />);
    open();
    await screen.findByText('new-21');
    expect(screen.getAllByRole('article')).toHaveLength(20);
    expect(screen.queryByText('new-1')).toBeNull();
    pageMore();
    expect(await screen.findByText('new-1')).toBeVisible();
    expect(screen.getAllByRole('article')).toHaveLength(21);
    expect(fake.rpcCalls('club_setting_history')).toEqual([args('c1', null), args('c1', 2)]);
    expect(screen.queryByRole('button', { name: tr('Показать еще') })).toBeNull();
  });

  it.each([
    ['unknown action', { action: 'other' }],
    ['both absent', { before: null, after: null }],
    ['create with prior row', { action: 'create' }],
    ['delete with next row', { action: 'delete' }],
    ['reset without prior row', { action: 'reset', before: null, after: null }],
    ['changed key', { after: snapshot('test', 'other.key') }],
    ['changed scope', { after: snapshot('test', 'matches.champFee', 'U8') }],
    ['unchanged ordinary text', { before: snapshot('old'), after: snapshot('old') }],
    ['unchanged ordinary NULL', { before: snapshot(null), after: snapshot(null) }],
    ['unchanged ordinary empty string', { before: snapshot(''), after: snapshot('') }],
    ['ordinary missing value', { after: { key: 'matches.champFee', scope: 'U7' } }],
    ['ordinary incorrect scope', { after: { key: 'matches.champFee', scope: null, value: null } }],
    ['ordinary nontext value', { after: snapshot('test'), before: { key: 'matches.champFee', scope: 'U7', value: 3 } }],
    ['restricted scope leakage', { after: { ...restricted, scope: 'private-marker' }, before: restricted }],
    ['restricted value leakage', { after: { ...restricted, value: 'private-marker' }, before: restricted }],
    ['mixed restricted and ordinary', { before: restricted }],
    ['string ID', { id: '1' }],
    ['unsafe ID', { id: Number.MAX_SAFE_INTEGER + 1 }],
    ['fractional ID', { id: 1.5 }],
    ['zero ID', { id: 0 }],
    ['bad timestamp', { at: 'yesterday' }],
    ['invalid calendar day', { at: '2026-02-30T08:31:15Z' }],
    ['missing timezone', { at: '2026-12-15T08:31:15' }],
    ['incorrect author', { author: { id: 'private-marker' } }],
  ] as const)('fails closed on %s before showing any row; retry starts fresh', async (_name, patch) => {
    fake.rpc.club_setting_history = () => [change(3), { ...change(2), ...patch }];
    render(<SettingHistory club="c1" version={0} />);
    open();
    await alert();
    expect(screen.queryAllByRole('article')).toHaveLength(0);
    expect(screen.queryByText('Изменений пока нет.')).toBeNull();
    expect(screen.queryByText('private-marker', { exact: false })).toBeNull();
    fake.rpc.club_setting_history = () => [change(8)];
    retry();
    expect(await screen.findByText('new-8')).toBeVisible();
    expect(fake.rpcCalls('club_setting_history')).toEqual([args('c1', null), args('c1', null)]);
  });

  it.each([
    ['duplicate lookahead', [...page(21, 20), change(2)]],
    ['increasing IDs', [change(1), change(2)]],
    ['oversized page', page(22, 22)],
    ['non-array response', { id: 1 }],
  ] as const)('rejects %s', async (_name, response) => {
    fake.rpc.club_setting_history = () => response;
    render(<SettingHistory club="c1" version={0} />);
    open();
    await alert();
    expect(screen.queryAllByRole('article')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: tr('Показать еще') })).toBeNull();
  });

  it.each(['duplicate cursor', 'forbidden', 'malformed lookahead'])('clears previously shown rows on %s and reloads the first page', async reason => {
    fake.rpc.club_setting_history = ({ before_id }) => before_id === null ? page(42, 21)
      : reason === 'duplicate cursor' ? [change(before_id)]
      : reason === 'forbidden' ? { error: { code: '42501', message: 'private-marker' } }
      : [...page(22, 20), { ...change(2), action: 'other' }];
    render(<SettingHistory club="c1" version={0} />);
    open();
    await screen.findByText('new-42');
    expect(screen.getAllByRole('article')).toHaveLength(20);
    pageMore();
    await alert();
    expect(screen.queryAllByRole('article')).toHaveLength(0);
    expect(screen.queryByText('private-marker', { exact: false })).toBeNull();
    fake.rpc.club_setting_history = () => [change(43)];
    retry();
    await screen.findByText('new-43');
    expect(screen.getAllByRole('article')).toHaveLength(1);
    expect(fake.rpcCalls('club_setting_history')).toEqual([args('c1', null), args('c1', 23), args('c1', null)]);
  });

  it('discards late old-club and closed-disclosure responses; a changed version reloads', async () => {
    const oldClub = deferred();
    const oldVersion = deferred();
    fake.rpc.club_setting_history = () => oldClub.promise;
    const app = render(<SettingHistory club="c1" version={0} />);
    open();
    await waitFor(() => expect(fake.rpcCalls('club_setting_history')).toEqual([args('c1', null)]));
    fake.rpc.club_setting_history = () => [change(10)];
    app.rerender(<SettingHistory club="c2" version={0} />);
    await screen.findByText('new-10');
    await act(async () => oldClub.resolve([change(9)]));
    expect(screen.queryByText('new-9')).toBeNull();
    open();
    expect(screen.queryAllByRole('article')).toHaveLength(0);
    fake.rpc.club_setting_history = () => oldVersion.promise;
    open();
    await waitFor(() => expect(fake.rpcCalls('club_setting_history')).toHaveLength(3));
    open();
    fake.rpc.club_setting_history = () => [change(11)];
    open();
    await screen.findByText('new-11');
    await act(async () => oldVersion.resolve([change(8)]));
    expect(screen.queryByText('new-8')).toBeNull();
    fake.rpc.club_setting_history = () => [change(12)];
    app.rerender(<SettingHistory club="c2" version={1} />);
    expect(screen.queryByText('new-11')).toBeNull();
    await screen.findByText('new-12');
    expect(fake.rpcCalls('club_setting_history')).toEqual([args('c1', null), args('c2', null), args('c2', null), args('c2', null), args('c2', null)]);
  });
});
