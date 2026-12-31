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
    expect((kit.match(/ks-calm/g) ?? []).length).toBe(3);
    expect(styles).not.toMatch(/ks-calm/);
  });
});

// #1297: исключение ks-calm проигрывало базовому проявлению по весу селектора, и дети экрана все равно мигали ks-fade.
// Вес считается для простых селекторов kit.css: #id, .класс, [атрибут], :псевдокласс (у :not берется вес аргумента), тег; * не весит.
function specificity(selector: string): [number, number, number] {
  let a = 0, b = 0, c = 0;
  let rest = selector.replace(/:not\(([^()]*)\)/g, (_m, arg: string) => {
    const [x, y, z] = specificity(arg);
    a += x; b += y; c += z;
    return ' ';
  });
  rest = rest.replace(/#[\w-]+/g, () => { a++; return ' '; });
  rest = rest.replace(/\.[\w-]+|\[[^\]]*\]|:[\w-]+(\([^()]*\))?/g, () => { b++; return ' '; });
  rest = rest.replace(/[a-zA-Z][\w-]*/g, () => { c++; return ' '; });
  return [a, b, c];
}
const stronger = (x: number[], y: number[]) => x[0] !== y[0] ? x[0] > y[0] : x[1] !== y[1] ? x[1] > y[1] : x[2] > y[2];
const ruleSelectors = (css: string, body: RegExp) => [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
  .filter(m => body.test(m[2]))
  .flatMap(m => m[1].replace(/\/\*[\s\S]*?\*\//g, '').split(',').map(x => x.trim()).filter(Boolean));

describe('ks-calm: исключение сильнее проявления содержимого (#1297)', () => {
  it('счетчик веса селекторов считает как браузер', () => {
    expect(specificity('.page > :not(h1):not(.ks-group):not([aria-hidden])')).toEqual([0, 3, 1]);
    expect(specificity('main.page.ks-calm > *:not(h1)')).toEqual([0, 2, 2]);
    expect(specificity('main.page > :nth-child(2)')).toEqual([0, 2, 1]);
  });

  it('для каждого правила, которое анимирует прямых детей .page, есть исключение ks-calm с большим весом и тем же охватом', () => {
    const kit = readFileSync('src/ui/kit.css', 'utf8');
    const calm = ruleSelectors(kit, /animation:\s*none/).filter(x => /^main\.page\.ks-calm > /.test(x));
    const animated = ruleSelectors(kit, /animation:\s*ks-/).filter(x => /\.page > /.test(x) && !/\.page > \.page/.test(x));
    expect(animated).toContain('.page > :not(h1):not(.ks-group):not([aria-hidden])');
    for (const sel of animated) {
      const cover = calm.filter(x => stronger(specificity(x), specificity(sel)));
      expect(cover.length, `нет исключения сильнее «${sel}»`).toBeGreaterThan(0);
    }
    expect(kit).toMatch(/main\.page\.ks-calm > :not\(h1\):not\(\.ks-group\):not\(\[aria-hidden\]\) \{ animation: none; \}/);
  });
});
