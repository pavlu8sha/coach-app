import { expect, it, vi } from 'vitest';
import { supabase } from '../test/fakeSupabase';
import { loadFamilyPayModes } from './payMode';

it('reads siblings together and matches by ID, independent of response order', async () => {
  const read = vi.fn().mockResolvedValue({ data: [
    { id: 'b', pay_mode: 'subscription' }, { id: 'a', pay_mode: 'per_visit' },
  ] });
  const from = vi.spyOn(supabase, 'from').mockReturnValue({ select: () => ({ in: read }) });
  try {
    expect((await loadFamilyPayModes(new Set())).size).toBe(0);
    const modes = await loadFamilyPayModes(new Set(['a', 'b']));
    expect(read).toHaveBeenCalledWith('id', ['a', 'b']);
    expect(from).toHaveBeenCalledTimes(1);
    expect(modes.get('a')?.pay_mode).toBe('per_visit');
    expect(modes.get('b')?.pay_mode).toBe('subscription');
    read.mockResolvedValueOnce({ error: { code: '42703' } });
    expect((await loadFamilyPayModes(new Set(['a']))).size).toBe(1);
    expect(read).toHaveBeenCalledTimes(3);
    read.mockResolvedValueOnce({ error: { message: 'offline' } });
    await expect(loadFamilyPayModes(new Set(['a']))).rejects.toThrow('offline');
    expect(read).toHaveBeenCalledTimes(4);
  } finally {
    from.mockRestore();
  }
});
