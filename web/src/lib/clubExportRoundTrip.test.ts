// В3: лист «Игроки» из выгрузки (0447) загружается обратно через «Загрузить из таблицы» (0426).
import { strToU8, zipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import { setLangForTests } from '../i18n';
// @ts-expect-error модуль Edge Function без типов
import { SECTIONS, workbookParts } from '../../../supabase/functions/club-export/workbook.js';
import { buildRows, detect, parseFile, SAMPLE, parseText } from './playersImport';

afterEach(() => setLangForTests(null));
const players = [['Иванов', 'Петр', '2018-03-04', 'U10-A', '2026-09-01', 7, 'Вратарь', 'm', 'active', 'subscription'], ['=Зайцев Лука', null, null, null, null, null, null, null, 'inactive', 'per_visit']];

describe('обратная загрузка', () => {
  it.each(['ru', 'en'] as const)('%s', async l => {
    setLangForTests(l);
    const parts = workbookParts({ ...Object.fromEntries((SECTIONS as string[]).map(s => [s, []])), players }, { lang: l }) as Record<string, string>;
    const b = zipSync(Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, strToU8(v)])));
    const d = detect(await parseFile({ name: 'club.xlsx', size: b.length, arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer }));
    expect(d.titles.slice(0, 8)).toEqual(detect(parseText(SAMPLE())).titles);
    expect(d.fields).toEqual(['last', 'first', 'birth', 'group', 'joined', 'number', 'position', 'sex', null, null]);
    expect(d.rows[0].cells.slice(0, 8)).toEqual(['Иванов', 'Петр', '2018-03-04', 'U10-A', '2026-09-01', '7', 'Вратарь', l === 'ru' ? 'м' : 'm']);
    const rows = buildRows(d.rows, d.fields, [{ id: 'g', name: 'U10-A' }], {});
    expect(rows.map(r => r.bad)).toEqual([[], []]);
    expect(rows[0].warn).toEqual([]);
    expect(d.rows[1].cells[0]).toBe('=Зайцев Лука');
  });
});
