import { expect, it, vi } from 'vitest';
import { fake, supabase } from '../test/fakeSupabase';
import { authorizeToday } from './coachToday';

it('shares only concurrent identity reads, not writes, actors or later retries', async () => {
  fake.reset();
  fake.db.users = [{ id: 'u', club_id: 'club' }];
  const current = () => true;
  const scope = { current, id: 'u', clubId: 'club', signal: new AbortController().signal };
  const verify = vi.spyOn(supabase.auth, 'getUser');
  try {
    const results = await Promise.all([
      ...Array.from({ length: 3 }, () => authorizeToday(scope, current, true)),
      authorizeToday(scope, current),
      authorizeToday({ ...scope }, current, true),
    ]);
    expect(results.every(auth => auth?.current())).toBe(true);
    expect(verify).toHaveBeenCalledTimes(3);
    await authorizeToday(scope, current, true);
    expect(verify).toHaveBeenCalledTimes(4);
    fake.db.users = [{ id: 'u', club_id: 'other' }];
    await expect(authorizeToday(scope, current, true)).rejects.toMatchObject({ code: 'KS432' });
  } finally {
    verify.mockRestore();
  }
});
