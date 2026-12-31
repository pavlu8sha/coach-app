// Условия: docs/acceptance/ui-fixes-2026-12-23.md, Б14. Отдельный файл: CampDiary.test.tsx параллельно меняет #1448.
import { render, screen, waitFor } from '@testing-library/react';
import { useMemo, type ReactNode } from 'react';
import { expect, it } from 'vitest';
import { fake } from '../test/fakeSupabase';
import { createShellActor } from '../lib/shellActor';
import { DiaryActorScope } from '../lib/diaryAuthorization';
import { diaryLinksAuthEvent } from '../lib/diaryLinksMemory';
import { NavProvider, useNavScope } from '../nav';
import { DiaryLinks } from './CampDiary';

function Scoped({ children, actor }: { children: ReactNode; actor: string }) {
  const ready = useNavScope(actor + ':real');
  const scope = useMemo(() => {
    const shell = createShellActor();
    shell.confirm(actor, 0);
    return { actor: shell, epoch: 0, enabled: true };
  }, [actor]);
  return ready ? <DiaryActorScope.Provider value={scope}>{children}</DiaryActorScope.Provider> : null;
}
const open = (actor = 'admin', reserve = false) => {
  fake.user = { id: actor };
  return render(<NavProvider initial="home"><Scoped actor={actor}><DiaryLinks reserve={reserve} /></Scoped></NavProvider>);
};
const NAME = 'Дневник сборов · Surami';
const list = [{ id: 'c1', name: 'Surami', role: 'admin' }];
const never = () => new Promise(() => {});

async function openedOnce() {
  fake.rpc.camp_diary_list = () => list;
  const v = open();
  expect(await screen.findByRole('button', { name: NAME })).toBeInTheDocument();
  v.unmount();
}

it('Б14: при повторном открытии кнопка дневника есть в первом кадре, ответа сервера не ждем', async () => {
  await openedOnce();
  fake.rpc.camp_diary_list = never;
  open();
  expect(screen.getByRole('button', { name: NAME })).toBeInTheDocument();
});

it('Б14: при самом первом открытии «Сборов» место кнопки занято, без дневника оно освобождается', async () => {
  let answer!: (v: unknown) => void;
  fake.rpc.camp_diary_list = () => new Promise(r => { answer = r; });
  const { container } = open('admin', true);
  expect(container.querySelectorAll('.ks-btn')).toHaveLength(1);
  expect(screen.queryByRole('button')).toBeNull(); // заглушку нельзя нажать, чтение с экрана ее пропускает
  await waitFor(() => expect(answer).toBeDefined());
  answer([]);
  await waitFor(() => expect(container.querySelectorAll('.ks-btn')).toHaveLength(0));
});

it('Б14: дневник убрали: запомненная кнопка исчезает после ответа и больше не появляется', async () => {
  await openedOnce();
  fake.rpc.camp_diary_list = () => [];
  const v = open();
  await waitFor(() => expect(screen.queryByRole('button')).toBeNull());
  v.unmount();
  fake.rpc.camp_diary_list = never;
  open();
  expect(screen.queryByRole('button')).toBeNull();
});

it('Б14: отказ в доступе убирает запомненную кнопку', async () => {
  await openedOnce();
  fake.rpc.camp_diary_list = () => ({ error: { message: 'denied', code: '42501' } });
  open();
  await waitFor(() => expect(screen.queryByRole('button')).toBeNull());
});

it('Б14: A загрузил, вышел, B открыл: дневника A нет ни в одном кадре', async () => {
  await openedOnce();
  fake.rpc.camp_diary_list = never;
  const other = open('other'); // даже без события выхода
  expect(screen.queryByRole('button')).toBeNull();
  other.unmount();
  diaryLinksAuthEvent('SIGNED_OUT', null);
  open();
  expect(screen.queryByRole('button')).toBeNull();
});
