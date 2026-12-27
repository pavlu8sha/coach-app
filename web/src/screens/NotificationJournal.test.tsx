import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { setLangForTests } from '../i18n';
import NotificationJournal from './NotificationJournal';

const created = '2026-05-02T12:10Z';
const row = {
  id: 'notice',
  recipient: 'test-112233',
  name: 'Example A',
  kind: 'rsvp_invite',
  state: 'failed',
  attempts: 1,
  created,
  preview: 'Winter Cup',
  hidden: false,
  reason: 'blocked',
};
const page = {
  updated: created,
  summary: { total: 1, pending: 0, sent: 0, failed: 1, skipped: 0, old: 0, stalled: 0 },
  rows: [row],
  kinds: ['rsvp_invite'],
  people: [],
  next_cursor: null,
};
const detail = { ...row, body: 'Winter Cup details', checks: 0 };
const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));

it('loads detail separately, renders text safely and returns to the list', async () => {
  fake.rpc.notification_journal_page = () => page;
  fake.rpc.notification_journal_detail = () => ({ ...detail, body: '<b>details</b>' });
  render(<NotificationJournal />);
  expect(screen.getByRole('status')).toBeInTheDocument();
  fireEvent.click(await screen.findByText(row.preview));
  expect(await screen.findByText('<b>details</b>')).toBeInTheDocument();
  expect(fake.rpcCalls('notification_journal_detail')).toEqual([{ notification_id: row.id }]);
  await click('Назад');
  expect(await screen.findByText(row.preview)).toBeInTheDocument();
  expect(fake.rpcCalls('notification_journal_page')).toHaveLength(1);
});
it('recovers from a failed read and keeps the previous snapshot on refresh error', async () => {
  fake.rpc.notification_journal_page = () => ({ error: { message: 'private' } });
  render(<NotificationJournal />);
  expect(await screen.findByRole('alert')).toBeInTheDocument();
  expect(screen.queryByText(/private/)).toBeNull();
  fake.rpc.notification_journal_page = () => page;
  await click('Повторить загрузку');
  await screen.findByText(row.preview);
  fake.rpc.notification_journal_page = () => ({ error: { message: 'offline' } });
  await click('Обновить');
  await screen.findByRole('alert');
  expect(screen.getByText(row.preview)).toBeInTheDocument();
});
it('clears protected data when authorization is revoked', async () => {
  fake.rpc.notification_journal_page = () => page;
  fake.rpc.notification_journal_detail = () => ({ error: { code: '42501' } });
  render(<NotificationJournal />);
  fireEvent.click(await screen.findByText(row.preview));
  expect(await screen.findByRole('alert')).toHaveTextContent('Журнал недоступен');
  await click('Назад');
  expect(screen.queryByText(row.preview)).toBeNull();
});
it('deduplicates next pages and resets the cursor when filtering', async () => {
  const cursor = { created, id: 'notice', as_of: created };
  fake.rpc.notification_journal_page = ({ p_cursor }) =>
    p_cursor ? { ...page, rows: [row, { ...row, id: 'second', preview: 'Next' }] } : { ...page, next_cursor: cursor };
  render(<NotificationJournal />);
  await click('Показать еще');
  await screen.findByText('Next');
  expect(screen.getAllByText(row.preview)).toHaveLength(1);
  fireEvent.click(screen.getByText('Дольше 15 минут'));
  await waitFor(() =>
    expect(fake.rpcCalls('notification_journal_page').at(-1)).toMatchObject({ p_cursor: null, old_only: true }),
  );
});
it('allows selecting a precise recipient after a name search', async () => {
  fake.rpc.notification_journal_page = ({ name_query }) =>
    name_query ? { ...page, people: [{ id: 'demo-445566', name: 'Test B' }] } : page;
  render(<NotificationJournal />);
  await click('Фильтры');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Test' } });
  await click('Test B · 445566');
  await click('Применить');
  await waitFor(() =>
    expect(fake.rpcCalls('notification_journal_page').at(-1)).toMatchObject({ recipient_id: 'demo-445566' }),
  );
});

it('handles a notification disappearing after the list was read', async () => {
  fake.rpc.notification_journal_page = () => page;
  fake.rpc.notification_journal_detail = () => null;
  render(<NotificationJournal />);
  fireEvent.click(await screen.findByText(row.preview));
  expect(await screen.findByText('Запись больше недоступна')).toBeInTheDocument();
  await click('Назад');
  await waitFor(() => expect(fake.rpcCalls('notification_journal_page')).toHaveLength(2));
});

it('revalidates on returning from background and hides the previous snapshot', async () => {
  fake.rpc.notification_journal_page = () => page;
  render(<NotificationJournal />);
  await screen.findByText(row.preview);
  fake.rpc.notification_journal_page = () => ({ error: { code: '42501' } });
  fireEvent(document, new Event('visibilitychange'));
  expect(await screen.findByRole('alert')).toHaveTextContent('Журнал недоступен');
  expect(screen.queryByText(row.preview)).toBeNull();
});

it('renders the hidden marker in the list and details and never presents the obsolete diagnostic view', async () => {
  fake.rpc.notification_journal_page = () => ({ ...page, rows: [{ ...row, hidden: true, preview: '' }] });
  fake.rpc.notification_journal_detail = () => ({ ...detail, hidden: true, body: '' });
  render(<NotificationJournal />);
  fireEvent.click(await screen.findByText('Текст скрыт'));
  expect(await screen.findByText('Текст скрыт')).toBeInTheDocument();
  expect(screen.queryByText('Последняя ошибка')).toBeNull();
});
it('rolling period preset sends both dates as null, and a calendar day is explicit', async () => {
  fake.rpc.notification_journal_page = () => page;
  render(<NotificationJournal />);
  await screen.findByText(row.preview);
  await click('Фильтры');
  await click('Последние 7 дней');
  await click('Применить');
  await waitFor(() => expect(fake.rpcCalls('notification_journal_page').at(-1)).toMatchObject({ from_day: null, to_day: null, p_cursor: null }));
  await click('Фильтры');
  await click('Сегодня');
  await click('Применить');
  await waitFor(() => expect(fake.rpcCalls('notification_journal_page').at(-1)).toMatchObject({ from_day: expect.any(String), to_day: expect.any(String) }));
});
it('#1569: known coach and equipment kinds get their own names in the list, details and filter; unknown stays neutral', async () => {
  const kinds = ['coach_changes', 'coach_marks', 'eq_digest', 'future_kind'];
  const rows = kinds.map((kind, i) => ({ ...row, id: `n${i}`, kind, preview: `Preview ${i}` }));
  fake.rpc.notification_journal_page = () => ({ ...page, rows, kinds });
  fake.rpc.notification_journal_detail = () => ({ ...detail, ...rows[2] });
  render(<NotificationJournal />);
  await screen.findByText('Preview 0');
  await click('Фильтры');
  const select = screen.getByRole('option', { name: 'Другой тип' }).closest('select')!;
  const options = Array.from(select.options).map((o) => o.textContent);
  expect(options).toEqual(['Все', 'Изменения у групп тренера', 'Неотмеченные тренировки', 'Сводка заказов экипировки', 'Другой тип']);
  for (const name of ['Изменения у групп тренера', 'Неотмеченные тренировки', 'Сводка заказов экипировки', 'Другой тип']) {
    expect(screen.getAllByText(name).length).toBeGreaterThanOrEqual(2); // строка списка и пункт фильтра
  }
  fireEvent.click(screen.getByText('Preview 2'));
  await screen.findByText('Winter Cup details');
  expect(screen.getAllByText('Сводка заказов экипировки').length).toBeGreaterThanOrEqual(1); // в деталях тоже свое название
});
it('#1569: the names are translated to English and Georgian', async () => {
  const kinds = ['coach_changes', 'coach_marks', 'eq_digest'];
  fake.rpc.notification_journal_page = () => ({ ...page, rows: kinds.map((kind, i) => ({ ...row, id: `n${i}`, kind, preview: `P${i}` })), kinds });
  try {
    for (const [lang, names] of [['en', ['Changes in coach’s groups', 'Unmarked training sessions', 'Equipment order digest']], ['ka', ['ცვლილებები მწვრთნელის ჯგუფებში', 'მოუნიშნავი ვარჯიშები', 'ეკიპირების შეკვეთების მიმოხილვა']]] as const) {
      setLangForTests(lang);
      const { unmount } = render(<NotificationJournal />);
      await screen.findByText('P0');
      for (const n of names) expect(screen.getByText(n)).toBeInTheDocument();
      unmount();
    }
  } finally {
    setLangForTests('ru');
  }
});
