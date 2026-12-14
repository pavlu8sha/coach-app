// Шапка «Мероприятия» (скриншот Павла 14.12, iPhone): после #1099 кнопки «Не записались» и «+ Мероприятие»
// не помещались рядом с заголовком, «+ Мероприятие» уходила за правый край. Стили vitest не считает:
// правила CSS проверяются по тексту файла, класс шапки по разметке экрана.
// @ts-expect-error в проекте нет типов node; vitest читает файлы напрямую
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const kit: string = readFileSync('src/ui/kit.css', 'utf8');
const screenSrc: string = readFileSync('src/screens/ClubEvents.tsx', 'utf8');
const css = (selector: string) => kit.split('\n').find(l => l.startsWith(selector)) ?? '';

describe('Ш1: шапка «Мероприятия» переносит кнопки на новую строку', () => {
  it('у шапки списка мероприятий класс ks-head-wrap', () => {
    expect(screenSrc).toMatch(/className="ks-head ks-head-wrap"/);
  });
  it('ks-head-wrap разрешает перенос, кнопки тоже переносятся', () => {
    expect(css('.ks-head-wrap {')).toMatch(/flex-wrap: wrap/);
    expect(css('.ks-head-wrap .ks-head-actions {')).toMatch(/flex-wrap: wrap/);
  });
  it('класс ks-head-wrap новый: больше нигде в стилях не объявлен', () => {
    expect(kit.match(/\.ks-head-wrap\b/g)?.length).toBe(2);
  });
});
