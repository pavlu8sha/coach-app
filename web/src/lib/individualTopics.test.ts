import { describe, expect, it } from 'vitest';
// @ts-expect-error нет типов node
import { readFileSync } from 'node:fs';
import { nextOpenDay, slotKey, topicsFrom, topicsToStore } from './individualTopics';

// Условия: docs/acceptance/ind-template-topics.md
const sat = { isodow: 6, start: '19:00:00', gk: false };
const none = new Set<string>();

describe('темы индивидуальных по кругу', () => {
  it('ИТ1: формула совпадает с сервером (0177) и с датами, которые назвал Павел 11.11', () => {
    const sql: string = readFileSync('../db/migrations/0177_ind_autocreate_topic_offset.sql', 'utf8');
    expect(sql).toContain("$$((d - date '2024-01-01') / 7 + 2) % array_length(r.topics, 1)$$");
    const club = ['спереди', 'сбоку', 'сзади', 'прием мяча'];
    expect(['2026-11-07', '2026-11-14', '2026-11-15', '2026-11-21', '2026-11-28', '2026-12-05', '2026-12-12'].map(d => topicsFrom(club, d)[0]))
      .toEqual(['сзади', 'прием мяча', 'прием мяча', 'спереди', 'сбоку', 'сзади', 'прием мяча']);
  });
  it('ИТ1: первая тема списка попадает на ближайший день при любом числе тем, запись и показ обратны друг другу', () => {
    for (let n = 1; n <= 7; n++) for (const day of ['2026-12-26', '2027-01-02', '2027-01-03', '2027-03-28']) {
      const shown = Array.from({ length: n }, (_, i) => `т${i}`);
      const stored = topicsToStore(shown, day);
      expect(topicsFrom(stored, day)).toEqual(shown);
      const week = Math.floor((Date.parse(day) - Date.parse('2024-01-01')) / 604_800_000);
      expect(stored[(week + 2) % n]).toBe('т0');
      expect(stored[(week + 3) % n]).toBe(`т${1 % n}`);
    }
    expect(topicsFrom([], '2027-01-02')).toEqual([]);
    expect(topicsToStore([], '2027-01-02')).toEqual([]);
  });
  it('ИТ2: ближайший день: сегодня до начала, иначе через неделю; созданные и отмененные занятия пропускаются', () => {
    expect(nextOpenDay(sat, none, { day: '2026-12-31', time: '20:00' })).toBe('2027-01-02');
    expect(nextOpenDay(sat, none, { day: '2027-01-02', time: '18:59' })).toBe('2027-01-02');
    expect(nextOpenDay(sat, none, { day: '2027-01-02', time: '19:01' })).toBe('2027-01-09');
    // как на сервере: (день + начало) < сейчас; ровно в начало занятие еще создается, через секунду уже нет (#1662)
    expect(nextOpenDay(sat, none, { day: '2027-01-02', time: '19:00:00' })).toBe('2027-01-02');
    expect(nextOpenDay({ ...sat, start: '19:00' }, none, { day: '2027-01-02', time: '19:00:00' })).toBe('2027-01-02');
    expect(nextOpenDay(sat, none, { day: '2027-01-02', time: '19:00:01' })).toBe('2027-01-09');
    expect(nextOpenDay({ ...sat, start: '19:00' }, none, { day: '2027-01-02', time: '19:00:01' })).toBe('2027-01-09');
    expect(nextOpenDay(sat, new Set(['IND-2027-01-02-1900', 'IND-2027-01-09-1900']), { day: '2026-12-31', time: '20:00' })).toBe('2027-01-16');
    expect(nextOpenDay(sat, new Set(['IND-2027-01-02-1900-GK', 'IND-2027-01-02-1800']), { day: '2026-12-31', time: '20:00' })).toBe('2027-01-02');
    expect(nextOpenDay({ ...sat, isodow: 7 }, none, { day: '2027-01-03', time: '10:00' })).toBe('2027-01-03');
    expect(slotKey('2027-01-03', { isodow: 7, start: '19:00', gk: true })).toBe('IND-2027-01-03-1900-GK');
  });
});
