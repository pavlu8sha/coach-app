// Разбор таблицы игроков (0426). Условия: docs/CLUB_IMPORT_EXPORT_ACCEPTANCE.md, З2–З5, З14.
import { strToU8, zipSync } from 'fflate';
import { afterEach, describe, expect, it } from 'vitest';
import { setLangForTests } from '../i18n';
import { buildRows, detect, parseDate, parseFile, parseText, SAMPLE, unknownGroups, type ImportTable } from './playersImport';

afterEach(() => setLangForTests(null));

const NS = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
/** Книга .xlsx как ее пишет Excel: общие строки, стили дат, пропуски пустых ячеек. */
function xlsx(sheet: string, o: { strings?: string; date1904?: boolean; extra?: Record<string, Uint8Array>; sheets?: string } = {}): Uint8Array {
  return zipSync({
    '[Content_Types].xml': strToU8('<Types/>'),
    'xl/workbook.xml': strToU8(`<workbook ${NS} xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${o.date1904 ? '<workbookPr date1904="1"/>' : ''}<sheets>${o.sheets ?? '<sheet name="Скрытый" sheetId="1" state="hidden" r:id="rId1"/><sheet name="Игроки" sheetId="2" r:id="rId2"/>'}</sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Target="/xl/worksheets/sheet2.xml"/></Relationships>'),
    'xl/worksheets/sheet1.xml': strToU8(`<worksheet ${NS}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>не тот лист</t></is></c></row></sheetData></worksheet>`),
    'xl/worksheets/sheet2.xml': strToU8(`<worksheet ${NS}><sheetData>${sheet}</sheetData></worksheet>`),
    'xl/sharedStrings.xml': strToU8(`<sst ${NS}>${o.strings ?? '<si><t>Фамилия и имя</t></si><si><t>Дата рождения</t></si><si><r><t>Зайцев </t></r><r><t>Лука</t></r><rPh sb="0" eb="1"><t>чтение</t></rPh></si>'}</sst>`),
    'xl/styles.xml': strToU8(`<styleSheet ${NS}><numFmts><numFmt numFmtId="164" formatCode="dd\\.mm\\.yyyy"/><numFmt numFmtId="165" formatCode="[Red]0.00"/></numFmts><cellStyleXfs><xf numFmtId="14"/></cellStyleXfs><cellXfs><xf numFmtId="0"/><xf numFmtId="14"/><xf numFmtId="164"/><xf numFmtId="165"/></cellXfs></styleSheet>`),
    ...o.extra,
  });
}
const file = (data: Uint8Array | string, name: string) => ({ name, size: typeof data === 'string' ? strToU8(data).length : data.length, arrayBuffer: async () => { const b = typeof data === 'string' ? strToU8(data) : data; return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer; } });
const cells = (t: ImportTable) => t.map(r => r.cells);
const groups = [{ id: 'g1', name: 'U10-A' }, { id: 'g2', name: 'Вратарская' }];
const rowsOf = (text: string, map: Record<string, string> = {}) => { const d = detect(parseText(text)); return buildRows(d.rows, d.fields, groups, map); };

describe('чтение .xlsx (З2, З4)', () => {
  it('первый видимый лист, общие строки, даты по стилю, номера строк файла', async () => {
    const t = await parseFile(file(xlsx('<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="D1" t="str"><v>Номер</v></c></row><row r="4"><c r="A4" t="s"><v>2</v></c><c r="B4" s="1"><v>43163</v></c><c r="D4"><v>7</v></c></row><row r="5"><c r="A5" t="inlineStr"><is><t>Белов Ян</t></is></c><c r="B5" s="2"><v>43163.5</v></c><c r="D5" s="3"><v>10</v></c></row>'), 'Игроки.XLSX'));
    expect(t).toEqual([
      { n: 1, cells: ['Фамилия и имя', 'Дата рождения', '', 'Номер'] },
      { n: 4, cells: ['Зайцев Лука', '2018-03-04', '', '7'] },
      { n: 5, cells: ['Белов Ян', '2018-03-04', '', '10'] },
    ]);
  });
  it('календарь 1904 года (Excel для Mac)', async () => {
    const t = await parseFile(file(xlsx('<row r="1"><c r="A1" s="1"><v>41701</v></c></row>', { date1904: true }), 'a.xlsx'));
    expect(t[0].cells[0]).toBe('2018-03-04');
  });
  it('старый .xls, файл с паролем, чужой формат, поврежденный и слишком большой файл отклоняются', async () => {
    const ole = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0, 0]);
    await expect(parseFile(file(ole, 'a.xls'))).rejects.toThrow('old');
    await expect(parseFile(file(ole, 'a.xlsx'))).rejects.toThrow('old');
    await expect(parseFile(file(strToU8('PK\u0003\u0004битый'), 'a.xlsx'))).rejects.toThrow('broken');
    await expect(parseFile(file(zipSync({ 'word/document.xml': strToU8('<a/>') }), 'a.docx'))).rejects.toThrow('broken');
    await expect(parseFile(file(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0, 1, 2]), 'a.pdf'))).rejects.toThrow('format');
    await expect(parseFile({ name: 'a.xlsx', size: 5 * 1024 * 1024 + 1, arrayBuffer: async () => { throw new Error('не читать'); } })).rejects.toThrow('big');
  });
  it('архив, который распаковывается в сотни мегабайт, не распаковывается', async () => {
    await expect(parseFile(file(xlsx('', { extra: { 'xl/sharedStrings.xml': new Uint8Array(60 * 1024 * 1024) } }), 'a.xlsx'))).rejects.toThrow('big');
  });
});

describe('чтение .csv и вставки (З2)', () => {
  it('точка с запятой, кавычки, перенос внутри ячейки, BOM', async () => {
    expect(cells(await parseFile(file('\ufeffИмя;Группа\r\n"Белов; Ян";"U10\n""А"""\r\n\r\n', 'a.csv')))).toEqual([['Имя', 'Группа'], ['Белов; Ян', 'U10\n"А"']]);
  });
  it('кодировка Windows-1251 из русского Excel', async () => {
    const cp = new Uint8Array([0xc8, 0xec, 0xff, 0x3b, 0xcf, 0xee, 0xeb, 0x0a, 0xdf, 0xed, 0x3b, 0xec]); // «Имя;Пол\nЯн;м»
    expect(cells(await parseFile(file(cp, 'a.csv')))).toEqual([['Имя', 'Пол'], ['Ян', 'м']]);
  });
  it('вставка из Excel разделена табуляцией, запятые остаются в ячейке', () => {
    expect(cells(parseText('Имя\tПозиция\nБелов Ян\tвратарь, защитник'))).toEqual([['Имя', 'Позиция'], ['Белов Ян', 'вратарь, защитник']]);
  });
  it('номер строки считается по файлу, пустые строки не сдвигают его', () => {
    expect(parseText('Имя\n\nБелов Ян').map(r => r.n)).toEqual([1, 3]);
  });
});

describe('колонки (З3, З14)', () => {
  it('русские и английские заголовки, порядок любой, заголовок не в первой строке', () => {
    const d = detect(parseText('Список клуба\t\t\nДата рожд.\tФИО\tГруппа\tКоманда мечты\n04.03.2018\tЗайцев Лука\tU10-A\tх'));
    expect(d.fields).toEqual(['birth', 'name', 'group', null]);
    expect(d.unknown).toEqual(['Команда мечты']);
    expect(d.rows.map(r => r.n)).toEqual([3]);
    expect(detect(parseText('Last name\tFirst name\tDate of birth\tTeam\tJoined\tNumber\tPosition\tGender\na\tb')).fields).toEqual(['last', 'first', 'birth', 'group', 'joined', 'number', 'position', 'sex']);
  });
  it('контакты родителей не загружаются и названы отдельно', () => {
    const d = detect(parseText('Фамилия\tИмя\tИмя мамы\tТелефон\tTelegram родителя\nЗайцев\tЛука\tАнна\t555\t@a'));
    expect(d.fields).toEqual(['last', 'first', null, null, null]);
    expect(d.parents).toEqual(['Имя мамы', 'Телефон', 'Telegram родителя']);
    expect(d.unknown).toEqual([]);
  });
  it('список имен без заголовка: одна колонка это имена', () => {
    const d = detect(parseText('Зайцев Лука\nБелов Ян'));
    expect(d.fields).toEqual(['name']);
    expect(d.rows).toHaveLength(2);
  });
  it('без заголовка несколько колонок назначают вручную', () => {
    const d = detect(parseText('Зайцев Лука\t04.03.2018\nБелов Ян\t05.03.2018'));
    expect(d.fields).toEqual([null, null]);
    expect(d.titles).toEqual(['Зайцев Лука', '04.03.2018']);
    expect(d.rows).toHaveLength(2);
  });
  it('единственная колонка «Имя» это имя целиком', () => {
    expect(detect(parseText('Имя\tГруппа\nЗайцев Лука\tU10-A')).fields).toEqual(['name', 'group']);
  });
  it('повтор одного заголовка не затирает первую колонку', () => {
    expect(detect(parseText('ФИО\tГруппа\tГруппа\na\tb\tc')).fields).toEqual(['name', 'group', null]);
  });
  it.each(['ru', 'en'] as const)('образец разбирается целиком (%s)', l => {
    setLangForTests(l);
    const d = detect(parseText(SAMPLE()));
    expect(d.fields).toEqual(['last', 'first', 'birth', 'group', 'joined', 'number', 'position', 'sex']);
    expect(buildRows(d.rows, d.fields, groups, {})[0].warn).toEqual([]);
  });
});

describe('даты (З4)', () => {
  it.each([
    ['04.03.2018', { iso: '2018-03-04' }], ['4.3.2018', { iso: '2018-03-04' }], ['2018-03-04', { iso: '2018-03-04' }], ['2018-03-04 00:00:00', { iso: '2018-03-04' }],
    ['43163', { iso: '2018-03-04' }], ['25/03/2018', { iso: '2018-03-25' }], ['03/25/2018', { iso: '2018-03-25' }], ['05/05/2018', { iso: '2018-05-05' }],
    ['03/04/2018', { bad: 'ambiguous' }], ['03-04-2018', { bad: 'ambiguous' }], ['31.02.2018', { bad: 'date' }], ['04.03.18', { bad: 'date' }], ['март', { bad: 'date' }],
    ['2018', { year: true }], ['2018 г.', { year: true }], ['', {}],
  ])('%s', (s, r) => expect(parseDate(s)).toEqual(r));
});

describe('строки для сервера (З3–З5)', () => {
  it('значения приводятся, группа ищется без учета регистра и пробелов', () => {
    expect(rowsOf('Фамилия\tИмя\tДата рождения\tГруппа\tНомер\tПол\tПозиция\tДата вступления\nЗайцев\tЛука\t04.03.2018\t u10-a \t№ 7\tмальчик\tВратарь\t01.09.2026')[0]).toEqual({
      n: 2, label: 'Зайцев Лука', groupName: 'u10-a', warn: [], bad: [],
      row: { n: 2, last: 'Зайцев', first: 'Лука', birth: '2018-03-04', group: 'g1', number: '7', sex: 'm', position: 'Вратарь', joined: '2026-09-01' },
    });
  });
  it('неоднозначная дата и непонятный пол уходят ошибкой, а не догадкой', () => {
    const r = rowsOf('ФИО\tДата рождения\tПол\nЗайцев Лука\t03/04/2018\tда')[0];
    expect(r.bad).toEqual(['birth_ambiguous', 'sex']);
    expect(r.row).toMatchObject({ birth: '03/04/2018', sex: 'да' });
  });
  it('только год рождения: поле пустое, есть предупреждение', () => {
    const r = rowsOf('ФИО\tГод рождения\nЗайцев Лука\t2018')[0];
    expect(r.warn).toEqual(['year']);
    expect(r.row.birth).toBeUndefined();
  });
  it('незнакомые группы собираются без повторов, выбор администратора применяется', () => {
    const text = 'ФИО\tГруппа\nА А\tСтаршие\nБ Б\tстаршие \nВ В\tU10-A\nГ Г\tМладшие';
    const d = detect(parseText(text));
    expect(unknownGroups(d.rows, d.fields, groups)).toEqual(['Старшие', 'Младшие']);
    expect(rowsOf(text, { старшие: 'g2', младшие: '' }).map(r => r.row.group)).toEqual(['g2', 'g2', 'g1', undefined]);
  });
  it('строка без единого нужного значения не загружается, строка без имени остается с ошибкой сервера', () => {
    expect(rowsOf('ФИО\tГруппа\tПрочее\n\t\tитого\n\tU10-A\t').map(r => [r.n, r.row.name])).toEqual([[3, '']]);
  });
});
