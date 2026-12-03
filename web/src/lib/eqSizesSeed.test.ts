import { describe, expect, it } from 'vitest';
import { PRODUCTS } from './clubInfo';

// #652 (0237): начальные списки размеров в миграции должны совпадать с витриной «О клубе → Экипировка» (SIZES_KIT / SIZES_OUTER) и в том же порядке.
const FILES = import.meta.glob('../../../db/migrations/0237_eq_sizes_location.sql', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const sql = Object.values(FILES)[0] ?? '';
const parse = (m: RegExpMatchArray | null): string[] => (m?.[1] ?? '').split(',').map(x => x.trim().replace(/^'|'$/g, ''));
const listFrom = (group: 1 | 2): string[] => parse(group === 1 ? sql.match(/when 1 then array\[([^\]]+)\]/) : sql.match(/else array\[([^\]]+)\]/));
const showcase = (id: string) => (PRODUCTS.find(p => p.id === id)?.sizes ?? '').split('/').map(x => x.trim());

it('миграция 0237 найдена', () => { expect(sql.length).toBeGreaterThan(100); });

describe('начальные списки размеров 0237 и витрина экипировки', () => {
  it('тренировочный, игровой и вратарский комплекты: одинаковый список', () => {
    expect(showcase('train')).toEqual(showcase('game'));
    expect(showcase('train')).toEqual(showcase('gk'));
    expect(listFrom(1)).toEqual(showcase('train'));
    expect(listFrom(1).length).toBe(9);
  });
  it('костюм и дождевик: одинаковый список', () => {
    expect(showcase('suit')).toEqual(showcase('rain'));
    expect(listFrom(2)).toEqual(showcase('suit'));
    expect(listFrom(2).length).toBe(12);
  });
  it('названия позиций сида есть в миграции', () => {
    for (const n of ['тренировочная форма', 'игровая форма', 'вратарская форма', 'спортивный костюм', 'дождевик']) expect(sql).toContain(`'${n}'`);
  });
});
