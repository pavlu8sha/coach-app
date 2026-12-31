import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { addDays, fmtDate, today } from '../lib/coach';
import { setLangForTests } from '../i18n';
import Individual from './Individual';
import IndSignupList from './IndSignupList';

// Условия приемки: docs/IND_SIGNUP_TEXT_ACCEPTANCE.md (Э1–Э8)
const d0 = today();
const d1 = addDays(d0, 1);
const far = addDays(d0, 9);

function seed() {
  fake.db.clubs = [{ id: 'c1' }];
  fake.db.club_settings = [{ club_id: 'c1', key: 'ind.capIndividual', scope: null, value: '4' }];
  fake.db.individual_sessions = [
    { id: 'old', starts_at: `${addDays(d0, -1)}T19:00:00`, ends_at: null, topic: 'Прошлое', goalkeepers: false, individual_bookings: [] },
    { id: 's1', starts_at: `${d0}T19:00:00`, ends_at: `${d0}T20:00:00`, topic: 'Удары', goalkeepers: false, individual_bookings: [
      { player_id: 'p2', players: { full_name: 'Zeta Ivan' } }, { player_id: 'p1', players: { full_name: 'Alfa Petr' } },
    ] },
    { id: 's2', starts_at: `${d1}T19:00:00`, ends_at: null, topic: null, goalkeepers: true, individual_bookings: [{ player_id: 'p3', players: { full_name: 'Gk Oleg' } }] },
    { id: 's3', starts_at: `${far}T18:00:00`, ends_at: null, topic: 'Далеко', goalkeepers: false, individual_bookings: [] },
  ];
  fake.rpc.waitlist_session = ({ s }: { s: string }) => (s === 's1' ? [{ pos: 2, name: 'Queue Two' }, { pos: 1, name: 'Queue One' }] : []);
}

const box = () => screen.getByRole('textbox') as HTMLTextAreaElement;
const writes: string[] = [];
const clip = (impl?: (t: string) => Promise<void>) => Object.defineProperty(navigator, 'clipboard', { value: { writeText: impl ?? ((t: string) => { writes.push(t); return Promise.resolve(); }) }, configurable: true });

afterEach(() => { setLangForTests(null); writes.length = 0; });

describe('«Индивидуальные» → «Списки»', () => {
  it('Э1: вкладка «Списки» в разделе, текст собирается из записей ближайших 7 дней', async () => {
    seed();
    render(<Individual />);
    fireEvent.click(await screen.findByRole('tab', { name: 'Списки' }));
    await waitFor(() => expect(box().value).toContain('1 — Alfa Petr\n2 — Zeta Ivan'));
    const t = box().value;
    expect(t.startsWith('Списки записавшихся на индивидуальные и вратарские тренировки.')).toBe(true);
    expect(t).toContain(`📅 ${fmtDate(d0)}`);
    expect(t).toContain('Есть 2 свободных места!'); // лимит 4 из настроек клуба
    expect(t).toContain('В очереди, если освободятся места:\n1 — Queue One\n2 — Queue Two');
    expect(t).toContain('🧤 Вратари\n\n⏰ 19:00\n1 — Gk Oleg\nЕсть 6 свободных мест!'); // вратарский лимит по умолчанию 7
    expect(t).not.toContain('Прошлое');
    expect(t).not.toContain('Далеко'); // дальше 7 дней по умолчанию не отмечено
  });

  it('Э2: дни отмечаются: снятый день уходит из текста, отмеченный дальний добавляется; ни одного — подсказка, копировать нельзя', async () => {
    seed();
    render(<IndSignupList />);
    await waitFor(() => expect(box().value).toContain('Alfa Petr'));
    const boxes = screen.getAllByRole('checkbox') as HTMLInputElement[];
    expect(boxes.map(b => b.checked)).toEqual([true, true, false]);
    fireEvent.click(boxes[2]);
    expect(box().value).toContain('Далеко');
    fireEvent.click(boxes[0]);
    fireEvent.click(boxes[1]);
    fireEvent.click(boxes[2]);
    expect(box().value).toBe('Отметьте хотя бы один день.');
    expect(screen.getByRole('button', { name: 'Скопировать' })).toBeDisabled();
  });

  it('Э3: напоминание на сегодня: приветствие и только сегодняшние занятия', async () => {
    seed();
    render(<IndSignupList />);
    await waitFor(() => expect(box().value).toContain('Alfa Petr'));
    fireEvent.click(screen.getByRole('button', { name: 'Напоминание на сегодня' }));
    const t = box().value;
    expect(t.startsWith('Добрый день!\n\nЖдем сегодня всех записавшихся к указанному времени.')).toBe(true);
    expect(t).toContain('Alfa Petr');
    expect(t).not.toContain('Gk Oleg');
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  it('Э4: сегодня занятий нет — «Сегодня занятий нет.», копировать нельзя', async () => {
    seed();
    fake.db.individual_sessions = fake.db.individual_sessions.filter(s => s.id !== 's1');
    render(<IndSignupList />);
    await waitFor(() => expect(box().value).toContain('Gk Oleg'));
    fireEvent.click(screen.getByRole('button', { name: 'Напоминание на сегодня' }));
    expect(box().value).toBe('Сегодня занятий нет.');
    expect(screen.getByRole('button', { name: 'Скопировать' })).toBeDisabled();
  });

  it('Э5: «Скопировать» кладет в буфер ровно текст из поля и показывает «Скопировано»', async () => {
    seed();
    clip();
    render(<IndSignupList />);
    await waitFor(() => expect(box().value).toContain('Alfa Petr'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Скопировать' })); });
    expect(writes).toEqual([box().value]);
    expect(await screen.findByRole('button', { name: 'Скопировано' })).toBeInTheDocument();
  });

  it('Э6: буфер недоступен или отказал — сообщение, надпись кнопки не меняется', async () => {
    seed();
    clip(() => Promise.reject(new Error('denied')));
    render(<IndSignupList />);
    await waitFor(() => expect(box().value).toContain('Alfa Petr'));
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Скопировать' })); });
    expect(await screen.findByRole('alert')).toHaveTextContent('Не удалось скопировать. Выделите текст и скопируйте вручную.');
    expect(screen.getByRole('button', { name: 'Скопировать' })).toBeInTheDocument();
    Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
  });

  it('Э7: ошибка загрузки занятий или очереди — экран ошибки, а не список без очереди', async () => {
    seed();
    fake.rpc.waitlist_session = () => ({ error: { message: 'forbidden' } });
    render(<IndSignupList />);
    expect(await screen.findByText('Не удалось загрузить списки')).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
  });

  it('С3: недопустимый лимит в настройках клуба — строки о свободных местах нет, пустой — по умолчанию', async () => {
    seed();
    fake.db.club_settings = [
      { club_id: 'c1', key: 'ind.capIndividual', scope: null, value: 'abc' },
      { club_id: 'c1', key: 'ind.capGoalkeepers', scope: null, value: '' },
    ];
    render(<IndSignupList />);
    await waitFor(() => expect(box().value).toContain('Alfa Petr'));
    const t = box().value;
    expect(t).toContain('2 — Zeta Ivan\nВ очереди'); // у индивидуального строки о местах нет
    expect(t).toContain('1 — Gk Oleg\nЕсть 6 свободных мест!'); // вратарский: пусто — 7 по умолчанию
  });

  it('Э8: на английском весь служебный текст по-английски', async () => {
    seed();
    setLangForTests('en');
    render(<IndSignupList />);
    await waitFor(() => expect(box().value).toContain('Alfa Petr'));
    const t = box().value;
    expect(t.startsWith('Sign-up lists for individual and goalkeeper trainings.')).toBe(true);
    expect(t).toContain('2 free spots left!');
    expect(t.replace(/Удары/g, '')).not.toMatch(/[Ѐ-ӿ]/);
    expect(screen.getByRole('button', { name: 'Copy' })).toBeInTheDocument();
  });

  it('М10: свое число мест занятия: свободные места по нему, а не по настройкам клуба', async () => {
    seed();
    fake.db.individual_sessions = fake.db.individual_sessions.map(s => (s.id === 's2' ? { ...s, capacity: 4 } : s));
    render(<IndSignupList />);
    await waitFor(() => expect(box().value).toContain('Gk Oleg'));
    expect(box().value).toContain('1 — Gk Oleg\nЕсть 3 свободных места!'); // клубное для вратарей 7, у занятия 4
  });
});
