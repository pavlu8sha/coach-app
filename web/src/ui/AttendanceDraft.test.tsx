import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DraftOwner, draftSlot } from '../lib/attendanceDraft';
import AttendanceDraft from './AttendanceDraft';

vi.mock('../lib/attendanceDraft', async importOriginal => ({
  ...await importOriginal<typeof import('../lib/attendanceDraft')>(),
  draftSlot: vi.fn(),
}));

const edits = [{ player_id: 'p1', version: 'v1', was: false }];
function fixture(exists: boolean) {
  const slot = { exists, unlock: vi.fn(async () => exists ? edits : []), remaining: () => 60000,
    write: vi.fn(async () => {}), remove: vi.fn(async () => {}) };
  vi.mocked(draftSlot).mockResolvedValue(slot);
  const restore = vi.fn();
  const form = (changes: typeof edits) => <DraftOwner.Provider value="actor/club">
    <AttendanceDraft kind="extra" session="session" changes={changes} blocked={false} restore={restore} />
  </DraftOwner.Provider>;
  const view = render(form(exists ? [] : edits));
  return { slot, restore, update: (changes: typeof edits) => view.rerender(form(changes)) };
}

it('writes only after opt in, clears when confirmed and permits explicit removal', async () => {
  const { slot, update } = fixture(false);
  const enable = await screen.findByText(/Личное устройство/);
  expect(slot.write).not.toHaveBeenCalled();
  fireEvent.click(enable);
  await waitFor(() => expect(slot.write).toHaveBeenCalledWith(edits));
  update([]);
  await waitFor(() => expect(slot.write).toHaveBeenLastCalledWith([]));
  fireEvent.click(screen.getByText('Удалить черновик'));
  await waitFor(() => expect(slot.remove).toHaveBeenCalledOnce());
});

it('does not replace fresh input while waiting for the key', async () => {
  const { slot, restore, update } = fixture(true);
  let unlock!: (rows: typeof edits) => void;
  slot.unlock.mockImplementationOnce(() => new Promise(resolve => { unlock = resolve; }));
  fireEvent.click(await screen.findByText(/Восстановить черновик/));
  update(edits);
  unlock(edits);
  expect(await screen.findByText(/Восстановить черновик/)).toBeDisabled();
  expect(restore).not.toHaveBeenCalled();
  expect(slot.write).not.toHaveBeenCalled();
});

it('does not reveal or overwrite a draft when the server refuses the key', async () => {
  const { slot, restore } = fixture(true);
  slot.unlock.mockRejectedValueOnce(new Error('access'));
  fireEvent.click(await screen.findByText(/Восстановить черновик/));
  await screen.findByRole('alert');
  expect(restore).not.toHaveBeenCalled();
  expect(slot.write).not.toHaveBeenCalled();
  expect(slot.remove).not.toHaveBeenCalled();
});
