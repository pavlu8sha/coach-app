// @ts-expect-error node:fs в тестах без типов node
import { readdirSync, readFileSync } from 'node:fs';
import { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { setLangForTests } from '../i18n';
import AdminPayments from '../screens/AdminPayments';
import { TargetPicker } from '../screens/ExtraTargets';
import { SearchInput } from './components';
import { PlayerSearch } from './PlayerSearch';

// Условия: docs/acceptance/search-clear-2026-12-27.md
const clear = () => screen.queryByRole('button', { name: 'Очистить поиск' });

describe('Крестик в поле поиска', () => {
  // jsdom не прокручивает; настоящий фокус поля запускает прокрутку к нему
  beforeEach(() => { Element.prototype.scrollIntoView = () => {}; });
  afterEach(() => setLangForTests('ru'));

  it('К1, К2: виден только с текстом, стирает его, оставляет курсор и не отправляет форму', () => {
    const submit = vi.fn();
    const Box = () => { const [q, setQ] = useState(''); return <form onSubmit={submit}><SearchInput label="Поиск" placeholder="" value={q} onChange={setQ} /></form>; };
    render(<Box />);
    const input = screen.getByLabelText('Поиск') as HTMLInputElement;
    expect(clear()).toBeNull();
    fireEvent.change(input, { target: { value: 'Петров' } });
    fireEvent.click(clear()!);
    expect(input.value).toBe('');
    expect(input).toHaveFocus();
    expect(clear()).toBeNull();
    expect(submit).not.toHaveBeenCalled();
  });

  it('К5: поиск в составе матча очищается вместе со списком', async () => {
    fake.db.players = [{ id: 'p1', full_name: 'Петров Иван' }];
    render(<PlayerSearch id="t" label="Добавить игрока" placeholder="" exclude={() => false} onPick={() => {}} />);
    const input = screen.getByLabelText('Добавить игрока') as HTMLInputElement;
    fireEvent.change(input, { target: { value: 'Петров' } });
    await screen.findByText('Петров Иван');
    fireEvent.click(clear()!);
    expect(input).toHaveFocus();
    expect(input.value).toBe('');
    expect(screen.queryByText('Петров Иван')).toBeNull();
  });

  it.each([
    ['«Платежи»', <AdminPayments />, 'Найти игрока'],
    ['доп. тренировка', <TargetPicker groups={[]} selected={[]} onToggle={() => {}} invited={[]} onInvite={() => {}} onUninvite={() => {}} />, 'Пригласить игрока'],
  ])('К3: %s, поздний ответ после очистки список не возвращает', async (_n, ui, label) => {
    fake.db.players = [{ id: 'p1', full_name: 'Петров Иван', status: 'active' }];
    const held = fake.hold('players');
    render(ui);
    fireEvent.change(screen.getByLabelText(label), { target: { value: 'Петров' } });
    await waitFor(() => expect(fake.holds.players).toHaveLength(0)); // запрос ушел и ждет ответа
    fireEvent.click(clear()!);
    held.release();
    await new Promise(r => setTimeout(r, 50));
    expect(screen.queryByText('Петров Иван')).toBeNull();
  });

  it('К3, К5 (страж): поиск с задержкой отбрасывает поздний ответ, отдельных полей поиска игрока нет', () => {
    const dir = 'src/screens/';
    const files = (readdirSync(dir) as string[]).filter(f => f.endsWith('.tsx') && !f.includes('.test.')).map((f): [string, string] => [f, readFileSync(dir + f, 'utf8')]);
    expect(files.filter(([, s]) => /if \(!r\.error\) setFound\(/.test(s)).map(([f]) => f)).toEqual([]);
    for (const f of ['Events.tsx', 'ClubEvents.tsx']) expect(files.find(([n]) => n === f)![1]).toContain('<SearchInput label={tr(');
  });

  it.each([['en', 'Clear search'], ['ka', 'ძებნის გასუფთავება']] as const)('К7: перевод (%s)', (lang, name) => {
    setLangForTests(lang);
    render(<SearchInput label="x" placeholder="" value="a" onChange={() => {}} />);
    expect(screen.getByRole('button', { name })).toBeInTheDocument();
  });

  it('К6: место под крестик и скрытая стрелка подсказок', () => {
    const css = readFileSync('src/ui/kit.css', 'utf8');
    expect(css).toMatch(/\.ks-search \.ks-input \{[^}]*padding-right: 46px/);
    expect(css).toMatch(/\.ks-search-clear \{[^}]*width: 44px/);
    expect(css).toMatch(/\.ks-search input::-webkit-calendar-picker-indicator \{ display: none !important; \}/);
  });
});
