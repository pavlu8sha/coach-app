import { expect, it } from 'vitest';
import { attendanceOn, authorMark, marksOn, placeOn } from './diaryIndex';

it('keeps transfers, rooms and removals separate across day changes', () => {
  const first = { participant: 'p', day: '01', kind: 'group', unit: 'A' };
  const book = { moves: [first, { ...first, kind: 'room', unit: '7' },
    { ...first, day: '02', unit: 'B' }, { ...first, day: '03', unit: null }] };
  expect(placeOn(book, 'p', 'group', '02')).toBe('B');
  expect(placeOn(book, 'p', 'group', '03')).toBe('');
  expect(placeOn(book, 'p', 'room', '03')).toBe('7');
  expect(placeOn(book, 'p', 'group', '01')).toBe('A');
});

it('distinguishes absent from unmarked and isolates pending changes', () => {
  const rows = [{ participant: 'p', day: '01', present: false }];
  expect(attendanceOn(rows, '01').get('p')).toBe(false);
  expect(attendanceOn(rows, '02').has('p')).toBe(false);
  expect(attendanceOn([{ ...rows[0], present: true }], '01').get('p')).toBe(true);
  expect(attendanceOn(rows, '01').get('p')).toBe(false);
});

it('reads history once for repeated cell lookups and preserves author order', () => {
  let reads = 0;
  const base = { subject: 'p', nomination: 'n', value: 3, author: 'a', day: '01' };
  const rows = [base, { ...base, author: 'b', value: 5 }, { ...base, subject: 'q' },
    { ...base, nomination: 'other' }, { ...base, get day() { reads++; return '02'; } }];
  for (let i = 0; i < 100; i++) {
    expect(authorMark(rows, '01', 'n', 'p', 'b')?.value).toBe(5);
    expect(marksOn(rows, '01', 'n', 'p').map(m => m.author)).toEqual(['a', 'b']);
  }
  expect(reads).toBe(1);
  expect(authorMark([base], '01', 'n', 'p', 'b')).toBeUndefined();
  expect(marksOn(rows, '02', 'n', 'p')).toHaveLength(1);
});
