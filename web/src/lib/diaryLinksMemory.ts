/**
 * Кнопки «Дневник сборов» с прошлого открытия (Б14, docs/acceptance/ui-fixes-2026-12-23.md): показываем их в первом кадре,
 * пока сервер отвечает. Храним только id и название сбора для одной области (пользователь и режим). Доступ не дает:
 * сам дневник открывает сервер.
 */
const STORE = 'ks.diaryLinks';
export type DiaryLink = { id: string; name: string };
type Saved = { scope: string; camps: DiaryLink[] };

const read = (): Saved | null => {
  try {
    const v = JSON.parse(localStorage.getItem(STORE) ?? 'null') as Saved | null;
    return v && typeof v.scope === 'string' && Array.isArray(v.camps) && v.camps.every(c => typeof c?.id === 'string' && typeof c.name === 'string') ? v : null;
  } catch {
    return null;
  }
};

export function recallDiaryLinks(scope: string): DiaryLink[] | undefined {
  const v = read();
  return scope && v?.scope === scope ? v.camps : undefined;
}

export function rememberDiaryLinks(scope: string, camps: DiaryLink[]): void {
  try {
    localStorage.setItem(STORE, JSON.stringify({ scope, camps: camps.map(c => ({ id: c.id, name: c.name })) }));
  } catch {
    /* нет хранилища: кнопка появится после ответа сервера */
  }
}

/** Выход и смена пользователя: запомненное удаляется. */
export function diaryLinksAuthEvent(ev: string, session: { user?: { id?: string } } | null): void {
  const id = session?.user?.id;
  const saved = read();
  if (ev !== 'SIGNED_OUT' && (!id || !saved || saved.scope.split(':')[0] === id)) return;
  try { localStorage.removeItem(STORE); } catch { /* нет хранилища */ }
}
