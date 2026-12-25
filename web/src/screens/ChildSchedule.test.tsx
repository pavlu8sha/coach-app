import { render, screen } from '@testing-library/react';
import { afterEach, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { setLangForTests } from '../i18n';
import { tbilisiNow } from '../lib/extraSessionPhase';
import ChildSchedule from './ChildSchedule';

afterEach(() => setLangForTests(null));

// docs/acceptance/calendar-titles-i18n-2026-12-25.md
it('НТ5: расписание ребенка по-английски: название тренировки переведено', async () => {
  setLangForTests('en');
  fake.rpc.child_calendar = () => [{ event_id: 'schedule:a', event_date: tbilisiNow().day, event_time: '17:00:00', event_type: 'training', title: 'Тренировка по расписанию', location: null, event_status: 'upcoming', attendance_status: null }];
  render(<ChildSchedule />);
  expect(await screen.findByText('Scheduled training')).toBeInTheDocument();
});
