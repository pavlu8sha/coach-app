import { expect, it } from 'vitest';
import { createPlayerCardMemoScope, playerMemoSlot } from './playerCardMemo';

it('контекст разрешен только для подтвержденного клуба карточки', () => {
  expect(createPlayerCardMemoScope('u', null).allows('fixture-club')).toBe(false);
  const scope = createPlayerCardMemoScope('u', 'fixture-club');
  expect(scope.allows()).toBe(false);
  expect(scope.allows('other-fixture-club')).toBe(false);
  expect(scope.allows('fixture-club')).toBe(true);
});

it('снимки живут только в одном посещении раздела и не записываются после завершения', () => {
  const slot = playerMemoSlot<string>();
  const first = createPlayerCardMemoScope('u', 'fixture-club');
  first.write(slot, 'p1', 'fixture');
  expect(first.read(slot, 'p1')).toBe('fixture');
  const next = createPlayerCardMemoScope('u', 'fixture-club');
  expect(next.epoch).not.toBe(first.epoch);
  expect(next.read(slot, 'p1')).toBeUndefined();
  first.revoke();
  first.write(slot, 'p1', 'late');
  expect(first.allows('fixture-club')).toBe(false);
  expect(first.read(slot, 'p1')).toBeUndefined();
});
