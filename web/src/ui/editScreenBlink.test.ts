// @ts-expect-error в проекте нет типов node; vitest читает файлы напрямую
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

// Мигание при открытии формы правки игрока (05.12.2026): содержимое экрана не должно проявляться второй раз поверх входа самого экрана.
describe('форма правки игрока: без повторной анимации содержимого', () => {
  it('Players.tsx рисует экран правки с классом ks-edit, kit.css гасит анимацию детей', () => {
    const players = readFileSync('src/screens/Players.tsx', 'utf8');
    const kit = readFileSync('src/ui/kit.css', 'utf8');
    expect(players).toMatch(/<main className="page ks-edit ks-calm"><PlayerEdit/);
    expect(kit).toMatch(/main\.page\.ks-edit > \*:not\(h1\) \{ animation: none; \}/);
  });
});

// Моргание при открытии «Изменить данные» и при возврате на карточку (запись 18.12.2026): экран тоже не проявляется,
// docs/UI_PLAYER_CARD_BLINK_2026-12-18_ACCEPTANCE.md, п. 1-2
describe('форма правки и карточка игрока: без входа экрана', () => {
  it('kit.css гасит анимацию самого экрана ks-calm и его детей; карточка рисуется с ks-calm', () => {
    const kit = readFileSync('src/ui/kit.css', 'utf8');
    const card = readFileSync('src/screens/PlayerCard.tsx', 'utf8');
    expect(kit).toMatch(/main\.page\.ks-calm, main\.page\.ks-calm > \*:not\(h1\) \{ animation: none; \}/);
    expect(card).toMatch(/<main className="page ks-calm">/);
  });

  it('класс ks-calm больше нигде в стилях не используется', () => {
    const kit = readFileSync('src/ui/kit.css', 'utf8');
    const styles = readFileSync('src/styles.css', 'utf8');
    expect((kit.match(/ks-calm/g) ?? []).length).toBe(2);
    expect(styles).not.toMatch(/ks-calm/);
  });
});
