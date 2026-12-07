// @ts-expect-error в проекте нет типов node; vitest читает файлы напрямую
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Мигание при открытии формы правки игрока (05.12.2026): содержимое экрана не должно проявляться второй раз поверх входа самого экрана.
describe('форма правки игрока: без повторной анимации содержимого', () => {
  it('Players.tsx рисует экран правки с классом ks-edit, kit.css гасит анимацию детей', () => {
    const players = readFileSync('src/screens/Players.tsx', 'utf8');
    const kit = readFileSync('src/ui/kit.css', 'utf8');
    expect(players).toMatch(/<main className="page ks-edit"><PlayerEdit/);
    expect(kit).toMatch(/main\.page\.ks-edit > \*:not\(h1\) \{ animation: none; \}/);
  });
});
