import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, it, expect } from 'vitest';
import { setLangForTests } from '../i18n';
import { fake } from '../test/fakeSupabase';

afterEach(() => setLangForTests(null));

it('KA · этап, источник, филиал, число заявок и сброс отбора', async () => {
  setLangForTests('ka');
  // Статические подписи вычисляются при загрузке экрана.
  const { default: Leads } = await import('./Leads');
  fake.db.trials = ['bot', 'web'].map((source, i) => ({
    id: String(i), stage: 'initial', revision: 0, status: 'new', source,
    full_name: 'ტესტი ' + i, created_at: '2020-01-01T00:00:00Z',
  }));
  render(<Leads />);
  const stage = await screen.findByLabelText('განაცხადის ეტაპი');
  expect(screen.getByLabelText('შეთავაზებული ჯგუფის ფილიალი')).toBeVisible();
  expect(screen.getByText('ახალი 24 საათზე მეტია · 2')).toBeVisible();
  fireEvent.change(stage, { target: { value: 'overdue' } });
  fireEvent.change(screen.getByLabelText('განაცხადის წყარო'), { target: { value: 'bot' } });
  expect(screen.getByText('ნაპოვნი განაცხადები: 1')).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'განაცხადების ფილტრების გასუფთავება' }));
  expect(screen.getByText('ნაპოვნი განაცხადები: 2')).toBeVisible();
});
