// Условия: docs/acceptance/ui-fixes-2026-12-23.md
// @ts-expect-error в проекте нет типов node; vitest читает файлы напрямую
import { readFileSync } from 'node:fs';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { NavProvider, NavRoot } from '../nav';
import ParentPaymentHistory from '../screens/ParentPaymentHistory';
import PlayerEdit from '../screens/PlayerEdit';
import { VerifiedPlayers } from '../screens/Players';
import Schedule from '../screens/Schedule';

describe('Б2: место поля «Пол» занято с первого кадра', () => {
  it('заглушка есть до ответа и заменяется полем', async () => {
    fake.db.players = [{ id: 'p1', group_id: null, sex: 'm' }];
    render(<PlayerEdit initial={{ id: 'p1', full_name: 'Игрок', first_name: null, last_name: 'Игрок', primary_position: null, jersey_number: null, jersey_team: null, jersey_season_start: null, birth_date: null, group_id: null, status: 'active' }} groups={[]} clubId="c1" onDone={() => {}} onCancel={() => {}} />);
    expect(screen.getByTestId('sex-loading')).toHaveTextContent('Пол');
    await waitFor(() => expect(screen.getByLabelText('Пол')).toHaveValue('m'));
    expect(screen.queryByTestId('sex-loading')).toBeNull();
  });
});

describe('Б3, Б4: форма тренировки в расписании', () => {
  it('список тренеров загружен заранее и один раз, место названо как в списке', async () => {
    fake.rpc.trainer_options = () => [{ name: 'Дима', display_name: 'Дима', card: true, groups: [] }, { name: 'Гио', display_name: 'Гио', card: true, groups: [] }];
    fake.db.groups = [{ id: 'g1', name: 'U9-A' }];
    fake.db.weekly_schedule = [
      { id: 's1', group_id: 'g1', weekday: 1, starts_at: '16:00', ends_at: '17:00', location: 'Красный парк', kind: 'Групповая', coaches: 'Дима' },
      { id: 's2', group_id: 'g1', weekday: 3, starts_at: '16:00', ends_at: '17:00', location: 'Красный парк', kind: 'Групповая', coaches: 'Дима' },
    ];
    render(<Schedule all />);
    await screen.findAllByText('Red Garden');
    await waitFor(() => expect(fake.rpcCalls('trainer_options')).toHaveLength(1));
    for (const i of [0, 0]) {
      fireEvent.click(screen.getAllByRole('button', { name: 'Изменить' })[i]);
      // синхронно, без ожидания: полный список в первом кадре
      expect(within(screen.getByRole('group', { name: 'Тренеры' })).getAllByRole('button').map(b => b.textContent)).toEqual(['Дима', 'Гио']);
    }
    expect(fake.rpcCalls('trainer_options')).toHaveLength(1);
    expect(screen.getByLabelText('Место')).toHaveValue('Red Garden');
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    await waitFor(() => expect(fake.writes('weekly_schedule', 'update')[0]).toMatchObject({ location: 'Red Garden', coaches: 'Дима' }));
  });
  it('не администратору список тренеров не запрашивается', async () => {
    fake.db.groups = [{ id: 'g1', name: 'U9-A' }];
    fake.db.weekly_schedule = [{ id: 's1', group_id: 'g1', weekday: 1, starts_at: '16:00', ends_at: null, location: 'Isani', kind: 'Групповая', coaches: null }];
    render(<Schedule all editable={false} />);
    await screen.findByText('Isani');
    expect(fake.rpcCalls('trainer_options')).toHaveLength(0);
  });
});

describe('Б5: «Дети без привязки»', () => {
  it('проверка прав и загрузка данных выглядят одинаково, второй экран без анимации входа', async () => {
    let release!: (v: unknown) => void;
    fake.rpc.player_access_coverage = () => new Promise(r => { release = r; });
    fake.db.users = [{ id: 'u', is_admin: true, chosen_role: null, club_id: 'club-a' }];
    render(<NavProvider initial="more"><NavRoot root="more"><VerifiedPlayers coverageBack={() => {}} /></NavRoot></NavProvider>);
    const look = () => screen.getByRole('main').innerHTML;
    const first = look();
    expect(screen.getByRole('status', { name: 'Загрузка' })).toBeVisible();
    await waitFor(() => expect(fake.rpcCalls('player_access_coverage')).toHaveLength(1));
    expect(look()).toBe(first);
    expect(screen.getByRole('main')).toHaveClass('ks-calm');
    release({ groups: [], players: [] });
    await screen.findByText('Привязано · 0 / 0');
  });
});

describe('Б6: плашка в подписи строки', () => {
  it('не выходит за свою колонку', () => {
    const kit: string = readFileSync('src/ui/kit.css', 'utf8');
    expect(kit).toMatch(/\.ks-row-sub \.ks-pill \{[^}]*max-width: 100%;[^}]*white-space: normal;/);
  });
});

describe('Б8: категории истории платежей', () => {
  const kinds = () => within(screen.getByRole('combobox', { name: 'Категория' })).getAllByRole('option').map(o => o.textContent);
  const openWith = async (rows: unknown[]) => {
    fake.rpc.parent_payment_history = () => ({ snapshot: 's', changed: false, rows });
    render(<ParentPaymentHistory player="p1" name="Игрок" />);
    fireEvent.click(screen.getByRole('button', { name: 'История платежей: Игрок' }));
    await waitFor(() => expect(screen.queryByRole('status', { name: 'Загрузка' })).toBeNull());
  };
  it('полная история: только категории с платежами', async () => {
    await openWith([{ kind: 'camp', amount: 10 }, { kind: 'opening_balance', amount: 5 }]);
    expect(kinds()).toEqual(['Все', 'Сборы', 'Экипировка']);
    // абонементов нет: сразу показаны все платежи, а не пустая категория
    expect(screen.getByRole('combobox', { name: 'Категория' })).toHaveValue('all');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });
  it('есть оплата абонемента: она выбрана сразу', async () => {
    await openWith([{ kind: 'subscription', amount: 165 }, { kind: 'camp', amount: 10 }]);
    expect(kinds()).toEqual(['Все', 'Абонементы', 'Сборы']);
    expect(screen.getByRole('combobox', { name: 'Категория' })).toHaveValue('subscription');
  });
  it('загружена часть: список полный, чтобы не выдать непроверенное за отсутствие', async () => {
    await openWith(Array.from({ length: 31 }, () => ({ kind: 'camp', amount: 10 })));
    expect(kinds()).toHaveLength(14);
  });
});
