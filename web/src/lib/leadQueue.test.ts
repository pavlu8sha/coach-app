import { expect, it, vi } from 'vitest';
import { leadStage, readLeadQueue, waitingOverDay } from './leadQueue';

const page = (id: string, count = 2) => ({ data: [{ id }], count, error: null });
it('continues after a server-side page cap', async () => {
  const read = vi.fn(async (from: number) => page(String(from)));
  expect(await readLeadQueue(read, () => true)).toEqual([{ id: '0' }, { id: '1' }]);
  expect(read).toHaveBeenLastCalledWith(1, 200);
});
it.each([page('a'), page('b', 3), { ...page('b'), data: [] }, { ...page('b'), count: null },
  { ...page('b'), data: null }])('rejects partial or shifted pages %j', async second => {
  await expect(readLeadQueue(async from => from ? second : page('a'), () => true)).rejects.toBeDefined();
});
it('stops when leaving the screen', async () => {
  let active = true;
  const read = vi.fn(async () => { active = false; return page('a'); });
  expect(await readLeadQueue(read, () => active)).toBeNull();
  expect(read).toHaveBeenCalledTimes(1);
});
it('does not infer attendance from a legacy status or a direct enrolment', () => {
  expect(leadStage({ stage: 'initial', status: 'trial' })).toBe('trial');
  expect(leadStage({ stage: 'present', status: 'trial' })).toBe('present');
  expect(leadStage({ stage: 'present', status: 'contacted' })).toBe('contacted');
  expect(leadStage({ stage: 'present', status: 'joined' })).toBe('joined');
  expect(leadStage({ stage: 'initial', status: 'declined' })).toBe('declined');
  expect(leadStage({ stage: 'initial', status: 'new' })).toBe('new');
  expect(leadStage({ stage: 'enrolled', status: 'joined' })).toBe('joined');
});
it('strictly more than 24 hours, only while new', () => {
  const lead = { status: 'new', created_at: '2026-01-01T04:00:00+04:00' };
  const day = Date.parse('2026-01-02T00:00:00Z');
  expect(waitingOverDay(lead, day)).toBe(false);
  expect(waitingOverDay(lead, day + 1)).toBe(true);
  expect(waitingOverDay({ ...lead, status: 'contacted' }, day + 1)).toBe(false);
});
