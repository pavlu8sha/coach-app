// «Слово за 3 месяца» (0397), экран тренера. Условия: docs/CHILD_QUARTER_ACCEPTANCE.md.
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DirtyGuardHost, NavProvider, NavRoot } from '../nav';
import { fake } from '../test/fakeSupabase';
import Group from './Group';
import QuarterNotes from './QuarterNotes';

const show = () => render(<><QuarterNotes gid="g1" groupName="U10-A" onBack={() => {}} /><DirtyGuardHost /></>);
afterEach(() => { vi.useRealTimers(); });
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2027-05-20T12:00:00+04:00'));
  fake.rpc.quarter_notes_list = () => [{ player_id: 'p1', full_name: 'Марк Тест', note: null }, { player_id: 'p2', full_name: 'Аня Тест', note: 'Молодец' }];
  fake.rpc.quarter_note_set = () => null;
});

describe('«Слово за 3 месяца»', () => {
  it('ИТ-07: счетчик, сохранение обновляет список', async () => {
    show();
    expect(await screen.findByText('Написано 1 из 2')).toBeInTheDocument();
    expect(screen.getByText(/Текст увидит его родитель/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Марк Тест/ }));
    expect(screen.getByRole('button', { name: 'Сохранить' })).toBeDisabled();
    fireEvent.change(screen.getByLabelText('Марк Тест', { selector: 'textarea' }), { target: { value: ' Стал  смелее ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByText('Написано 2 из 2')).toBeInTheDocument();
    expect(screen.getByText('Стал смелее')).toBeInTheDocument();
    expect(fake.rpcCalls('quarter_note_set')[0]).toMatchObject({ p: 'p1', q: '2027-04-01', txt: ' Стал  смелее ' });
  });

  it('ИТ-07: отказ сервера виден, текст остается', async () => {
    fake.rpc.quarter_note_set = () => ({ error: { message: 'boom' } });
    show();
    fireEvent.click(await screen.findByRole('button', { name: /Марк Тест/ }));
    const box = screen.getByLabelText('Марк Тест', { selector: 'textarea' });
    fireEvent.change(box, { target: { value: 'Текст' } });
    fireEvent.click(screen.getByRole('button', { name: 'Сохранить' }));
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(box).toHaveValue('Текст');
  });

  it('ИТ-07: переход к другому ребенку с несохраненным текстом спрашивает', async () => {
    show();
    fireEvent.click(await screen.findByRole('button', { name: /Марк Тест/ }));
    fireEvent.change(screen.getByLabelText('Марк Тест', { selector: 'textarea' }), { target: { value: 'Черновик' } });
    fireEvent.click(screen.getByRole('button', { name: /Аня Тест/ }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByLabelText('Марк Тест', { selector: 'textarea' })).toHaveValue('Черновик');
  });

  it('ИТ-10: без миграции ошибка с повтором', async () => {
    fake.rpc.quarter_notes_list = () => ({ error: { code: 'PGRST202', message: 'missing' } });
    show();
    expect(await screen.findByText(/миграция 0397/)).toBeInTheDocument();
  });

  it('ИТ-07: вход из «Группы»', async () => {
    fake.db.players = [{ id: 'p1', full_name: 'Марк Тест', group_id: 'g1', status: 'active' }];
    render(<NavProvider initial="group"><NavRoot root="group"><Group groups={[{ id: 'g1', name: 'U10-A' }] as never} /></NavRoot></NavProvider>);
    fireEvent.click(await screen.findByRole('button', { name: /Слово за 3 месяца/ }));
    await waitFor(() => expect(screen.getByText('Написано 1 из 2')).toBeInTheDocument());
  });

  it('ИТ-07: до 1 января 2027 входа из «Группы» нет', async () => {
    vi.setSystemTime(new Date('2026-12-31T23:30:00+04:00'));
    fake.db.players = [{ id: 'p1', full_name: 'Марк Тест', group_id: 'g1', status: 'active' }];
    render(<NavProvider initial="group"><NavRoot root="group"><Group groups={[{ id: 'g1', name: 'U10-A' }] as never} /></NavRoot></NavProvider>);
    expect(await screen.findByText('Марк Тест')).toBeInTheDocument();
    expect(screen.queryByText('Слово за 3 месяца')).toBeNull();
  });
});
