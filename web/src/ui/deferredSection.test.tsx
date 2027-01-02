import { render, screen, fireEvent } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { deferredSection } from './deferredSection';

it('loads only on navigation and retries a rejected chunk', async () => {
  const load = vi.fn(async () => ({ default: () => <p>Ready</p> }))
    .mockRejectedValueOnce(new Error('offline'));
  const Section = deferredSection(load);
  expect(load).not.toHaveBeenCalled();
  render(<Section />);
  expect(screen.getByRole('status')).toBeInTheDocument();
  fireEvent.click(await screen.findByRole('button', { name: 'Повторить' }));
  expect(await screen.findByText('Ready')).toBeInTheDocument();
  expect(load).toHaveBeenCalledTimes(2);
});

it('does not mount a late screen after leaving the section', async () => {
  const mount = vi.fn(() => null);
  const Section = deferredSection(async () => ({ default: mount }));
  const view = render(<Section />);
  view.unmount();
  await new Promise(resolve => setTimeout(resolve, 0));
  expect(mount).not.toHaveBeenCalled();
});
