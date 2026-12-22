// «Слово о месяце» (0392), экран тренера. Условия: docs/CHILD_MONTH_ACCEPTANCE.md.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { DirtyGuardHost, NavProvider, NavRoot } from '../nav';
import { fake } from '../test/fakeSupabase';
import Group from './Group';
import MonthNotes, { defaultNoteMonth } from './MonthNotes';

const show = () => render(<><MonthNotes gid="g1" groupName="U10-A" onBack={() => {}} /><DirtyGuardHost /></>);
beforeEach(() => {
  fake.rpc.month_notes_list = () => [{ player_id: 'p1', full_name: 'Марк Тест', note: null }, { player_id: 'p2', full_name: 'Аня Тест', note: 'Молодец' }];
  fake.rpc.month_note_set = () => null;
});

describe('«Слово о месяце»', () => {
  it('месяц по умолчанию: до 20 числа прошлый, потом текущий', () => {
    expect(defaultNoteMonth('2027-01-05')).toBe('2026-12');
    expect(defaultNoteMonth('2026-12-19')).toBe('2026-11');
    expect(defaultNoteMonth('2026-12-20')).toBe('2026-12');
  });

  it('МР-07: счетчик, сохранение обновляет список', async () => {
    show();
    expect(await screen.findByText('Написано 1 из 2')).toBeInTheDocument();
    expect(screen.getByText(/Текст увидит его родитель/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Марк Тест/ }));
    expect(screen.getByRole('button', { name: 'Сохранить' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Марк Тест', { selector: 'textarea' }), { target: { value: ' Стал  смелее ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByText('Написано 2 из 2')).toBeInTheDocument();
    expect(screen.getByText('Стал смелее')).toBeInTheDocument();
    expect(fake.rpcCalls('month_note_set')[0]).toMatchObject({ p: 'p1', txt: ' Стал  смелее ' });
  });

  it('МР-07: отказ сервера виден, текст остается', async () => {
    fake.rpc.month_note_set = () => ({ error: { message: 'boom' } });
    show();
    fireEvent.click(await screen.findByRole('button', { name: /Марк Тест/ }));
    const box = screen.getByLabelText('Марк Тест', { selector: 'textarea' });
    fireEvent.change(box, { target: { value: 'Текст' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(box).toHaveValue('Текст');
  });

  it('МР-07: переход к другому ребенку с несохраненным текстом спрашивает', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: /Марк Тест/ }));
    fireEvent.change(screen.getByLabelText('Марк Тест', { selector: 'textarea' }), { target: { value: 'Черновик' } });
    fireEvent.click(screen.getByRole('button', { name: /Аня Тест/ }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByLabelText('Марк Тест', { selector: 'textarea' })).toHaveValue('Черновик');
  });

  it('МР-10: без миграции ошибка с повтором', async () => {
    fake.rpc.month_notes_list = () => ({ error: { code: 'PGRST202', message: 'missing' } });
    show();
    expect(await screen.findByText(/миграция 0392/)).toBeInTheDocument();
  });

  it('МР-07: вход из «Группы»', async () => {
    fake.db.players = [{ id: 'p1', full_name: 'Марк Тест', group_id: 'g1', status: 'active' }];
    render(<NavProvider initial="group"><NavRoot root="group"><Group groups={[{ id: 'g1', name: 'U10-A' }] as never} /></NavRoot></NavProvider>);
    fireEvent.click(await screen.findByRole('button', { name: /Слово о месяце/ }));
    await waitFor(() => expect(screen.getByText('Написано 1 из 2')).toBeInTheDocument());
  });
});
