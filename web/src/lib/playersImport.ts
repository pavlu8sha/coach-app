import { tr } from '../i18n';

// Разбор таблицы игроков на устройстве (0426). Условия: docs/CLUB_IMPORT_EXPORT_ACCEPTANCE.md, З2–З5, З14.
// Здесь только чтение и приведение значений; проверяет и записывает сервер (players_import).

export const MAX_FILE = 5 * 1024 * 1024;
export const MAX_ROWS = 500;
const MAX_UNPACKED = 50 * 1024 * 1024; // одна часть книги после распаковки

/** Строка таблицы: номер строки в файле и ячейки текстом (дата Excel уже ГГГГ-ММ-ДД). */
export type ImportTable = { n: number; cells: string[] }[];
export type Field = 'name' | 'last' | 'first' | 'birth' | 'group' | 'joined' | 'number' | 'position' | 'sex';
/** old: .xls или пароль; big: размер; format: не таблица; broken: книга не читается. */
export class ImportFileError extends Error {
  constructor(readonly code: 'old' | 'big' | 'format' | 'broken') { super(code); }
}

export const fieldLabels = (): Record<Field, string> => ({
  name: tr('Фамилия и имя'), last: tr('Фамилия'), first: tr('Имя'), birth: tr('Дата рождения'), group: tr('Группа'),
  joined: tr('Дата вступления'), number: tr('Номер'), position: tr('Позиция'), sex: tr('Пол'),
});

/** Образец: строки через табуляцию, вставляются в Excel и Google Таблицы и загружаются обратно. */
export const SAMPLE = () => {
  const l = fieldLabels();
  return [
    [l.last, l.first, l.birth, l.group, l.joined, l.number, l.position, l.sex],
    [tr('Иванов'), tr('Петр'), '04.03.2018', 'U10-A', '01.09.2026', '7', tr('Вратарь'), tr('м')],
  ].map(r => r.join('\t')).join('\n');
};

const isoDay = (y: number, m: number, d: number): string | null => {
  const t = new Date(Date.UTC(y, m - 1, d));
  return y >= 1900 && y <= 2100 && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : null;
};
const serialDay = (serial: number) => new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000).toISOString().slice(0, 10);

// ---- чтение файла

const isDateFormat = (id: number, code: string | undefined) =>
  code === undefined ? (id >= 14 && id <= 17) || id === 22 || (id >= 27 && id <= 36) || (id >= 50 && id <= 58)
    : /[dy]/i.test(code.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, ''));

async function readXlsx(bytes: Uint8Array): Promise<ImportTable> {
  const { unzipSync, strFromU8 } = await import('fflate');
  let parts: Record<string, Uint8Array>;
  let tooBig = false;
  try {
    parts = unzipSync(bytes, {
      filter: f => {
        if (!/^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|styles\.xml|worksheets\/[^/]+\.xml)$/i.test(f.name)) return false;
        if (f.originalSize > MAX_UNPACKED) tooBig = true;
        return !tooBig;
      },
    });
  } catch {
    throw new ImportFileError('broken');
  }
  if (tooBig) throw new ImportFileError('big');
  const byName = new Map(Object.entries(parts).map(([k, v]) => [k.toLowerCase(), v]));
  const xml = (name: string): Document | null => {
    const b = byName.get(name.toLowerCase());
    if (!b) return null;
    const d = new DOMParser().parseFromString(strFromU8(b), 'application/xml');
    if (d.getElementsByTagName('parsererror').length) throw new ImportFileError('broken');
    return d;
  };
  const all = (n: Document | Element | null | undefined, tag: string) => (n ? Array.from(n.getElementsByTagNameNS('*', tag)) : []);
  const book = xml('xl/workbook.xml');
  const sheets = all(book, 'sheet');
  const sheet = sheets.find(s => !/hidden/i.test(s.getAttribute('state') ?? '')) ?? sheets[0];
  if (!sheet) throw new ImportFileError('broken');
  const rid = Array.from(sheet.attributes).find(a => a.localName === 'id')?.value;
  const target = all(xml('xl/_rels/workbook.xml.rels'), 'Relationship').find(r => r.getAttribute('Id') === rid)?.getAttribute('Target') ?? '';
  const doc = xml(target.startsWith('/') ? target.slice(1) : 'xl/' + target.replace(/^\.\//, ''));
  if (!doc) throw new ImportFileError('broken');

  // текст из кусочков <t>, без фонетических подсказок <rPh>
  const text = (el: Element) => all(el, 't').filter(t => (t.parentNode as Element | null)?.localName !== 'rPh').map(t => t.textContent ?? '').join('');
  const strings = all(xml('xl/sharedStrings.xml'), 'si').map(text);
  const styles = xml('xl/styles.xml');
  const codes = new Map(all(styles, 'numFmt').map(f => [Number(f.getAttribute('numFmtId')), f.getAttribute('formatCode') ?? '']));
  const dateStyles = all(all(styles, 'cellXfs')[0], 'xf').map(x => { const id = Number(x.getAttribute('numFmtId')); return isDateFormat(id, codes.get(id)); });
  const shift = /^(1|true)$/i.test(all(book, 'workbookPr')[0]?.getAttribute('date1904') ?? '') ? 1462 : 0;

  const out: ImportTable = [];
  let last = 0;
  for (const row of all(doc, 'row')) {
    const n = Number(row.getAttribute('r')) || last + 1;
    last = n;
    const cells: string[] = [];
    let next = 0;
    for (const c of all(row, 'c')) {
      const ref = /^[A-Z]+/.exec(c.getAttribute('r') ?? '')?.[0];
      const i = ref ? [...ref].reduce((s, ch) => s * 26 + ch.charCodeAt(0) - 64, 0) - 1 : next;
      if (i >= 200) break; // дальше только мусор форматирования
      next = i + 1;
      const type = c.getAttribute('t') ?? 'n';
      const v = all(c, 'v')[0]?.textContent ?? '';
      cells[i] = type === 'inlineStr' ? text(c) : type === 's' ? strings[Number(v)] ?? ''
        : type === 'n' && v !== '' && dateStyles[Number(c.getAttribute('s') ?? 0)] && Number.isFinite(Number(v)) ? serialDay(Number(v) + shift)
        : type === 'd' ? v.slice(0, 10) : type === 'e' ? '' : v;
    }
    const full = Array.from(cells, x => (x ?? '').trim());
    if (full.some(Boolean)) out.push({ n, cells: full });
  }
  return out;
}

/** .csv, .txt и вставленные строки. Разделитель: табуляция, если она есть, иначе самый частый из «;» и «,» в первой строке. */
export function parseText(src: string): ImportTable {
  const s = src.replace(/^\ufeff/, '').replace(/\r\n?/g, '\n');
  const line = s.split('\n').find(l => l.trim()) ?? '';
  const count = (ch: string) => line.split(ch).length;
  const sep = s.includes('\t') ? '\t' : count(';') >= count(',') ? ';' : ',';
  const out: ImportTable = [];
  let cells: string[] = [], cell = '', quoted = false, n = 1, start = 1;
  const endRow = () => {
    cells.push(cell.trim());
    if (cells.some(Boolean)) out.push({ n: start, cells });
    cells = []; cell = '';
  };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\n') n++;
    if (quoted) {
      if (ch !== '"') cell += ch;
      else if (s[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (ch === '"' && !cell.trim()) { quoted = true; cell = ''; }
    else if (ch === sep) { cells.push(cell.trim()); cell = ''; }
    else if (ch === '\n') { endRow(); start = n; }
    else cell += ch;
  }
  endRow();
  return out;
}

export async function parseFile(f: Pick<File, 'name' | 'size' | 'arrayBuffer'>): Promise<ImportTable> {
  if (f.size > MAX_FILE) throw new ImportFileError('big');
  const b = new Uint8Array(await f.arrayBuffer());
  if (b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0) throw new ImportFileError('old'); // .xls и книга с паролем
  if (b[0] === 0x50 && b[1] === 0x4b) return readXlsx(b);
  if (b[0] === 0xff && b[1] === 0xfe) return parseText(new TextDecoder('utf-16le').decode(b));
  if (b.includes(0)) throw new ImportFileError('format');
  try {
    return parseText(new TextDecoder('utf-8', { fatal: true }).decode(b));
  } catch {
    return parseText(new TextDecoder('windows-1251').decode(b)); // русский Excel сохраняет .csv в этой кодировке
  }
}

// ---- колонки

const norm = (s: string) => s.toLowerCase().replace(/\u0451/g, 'е').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const PARENT = /родител|мам|пап|мать|отец|отца|матер|опекун|телефон|телеграм|почта|контакт|parent|mother|father|guardian|phone|mobile|telegram|e ?mail|contact/;
const HEADERS: [Field, RegExp][] = [
  ['name', /^(фио|фи|ф и о|ф и|фамилия и имя|фамилия имя|имя и фамилия|имя фамилия|фамилия имя отчество|игрок|ребенок|имя игрока|имя ребенка|full name|name|player|player name|child|child name)$/],
  ['last', /^(фамилия|фамилия игрока|фамилия ребенка|last name|surname|family name)$/],
  ['first', /^(имя|first name|given name)$/],
  ['birth', /^(дата рождения|дата рожд|д р|др|день рождения|год рождения|рождение|birth|birth date|birthdate|birthday|date of birth|dob|year of birth|birth year)$/],
  ['joined', /^(дата вступления|дата зачисления|дата начала|вступил|в клубе с|joined|join date|joining date|joined on|start date|date joined)$/],
  ['group', /^(группа|команда|название группы|group|team|squad)$/],
  ['number', /^(номер|номер игрока|игровой номер|номер на футболке|number|no|jersey|jersey number|shirt number)$/],
  ['position', /^(позиция|амплуа|position)$/],
  ['sex', /^(пол|sex|gender)$/],
];
const fieldOf = (title: string): Field | null => {
  const t = norm(title);
  return PARENT.test(t) ? null : HEADERS.find(([, re]) => re.test(t))?.[0] ?? null;
};

export interface Detected {
  /** Подписи колонок: заголовок или первое значение, если заголовка нет. */
  titles: string[];
  fields: (Field | null)[];
  rows: ImportTable;
  /** Колонки с контактами родителей (З14) и остальные незнакомые. */
  parents: string[];
  unknown: string[];
  header: boolean;
}

export function detect(table: ImportTable): Detected {
  const width = Math.max(0, ...table.map(r => r.cells.length));
  const fit = (cells: string[]) => Array.from({ length: width }, (_, i) => cells[i] ?? '');
  // заголовок: одна из первых десяти строк, где узнано имя
  const at = table.slice(0, 10).findIndex(r => r.cells.some(c => ['name', 'last', 'first'].includes(fieldOf(c) ?? '')));
  if (at < 0) {
    return { titles: fit(table[0]?.cells ?? []), fields: width === 1 ? ['name'] : Array.from({ length: width }, () => null), rows: table, parents: [], unknown: [], header: false };
  }
  const titles = fit(table[at].cells);
  const used = new Set<Field>();
  const fields = titles.map(t => { const f = fieldOf(t); if (!f || used.has(f)) return null; used.add(f); return f; });
  // только «Имя» или только «Фамилия»: в колонке имя целиком
  if (!used.has('name') && used.has('first') !== used.has('last')) fields[fields.findIndex(f => f === 'first' || f === 'last')] = 'name';
  const rest = titles.filter((t, i) => t && !fields[i]);
  return { titles, fields, rows: table.slice(at + 1), parents: rest.filter(t => PARENT.test(norm(t))), unknown: rest.filter(t => !PARENT.test(norm(t))), header: true };
}

// ---- значения

export function parseDate(src: string): { iso?: string; bad?: 'ambiguous' | 'date'; year?: true } {
  const s = src.trim();
  if (!s) return {};
  if (/^\d{4}(\s*г\.?)?$/i.test(s)) return { year: true };
  if (/^\d{5}$/.test(s)) return { iso: serialDay(Number(s)) };
  const done = (iso: string | null) => (iso ? { iso } : { bad: 'date' as const });
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T ].*)?$/.exec(s);
  if (m) return done(isoDay(+m[1], +m[2], +m[3]));
  m = /^(\d{1,2})\.(\d{1,2})\.(\d{4})(?:\s*г\.?)?$/i.exec(s);
  if (m) return done(isoDay(+m[3], +m[2], +m[1]));
  m = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (!m) return { bad: 'date' };
  const [a, b, y] = [+m[1], +m[2], +m[3]];
  if (a !== b && a <= 12 && b <= 12) return { bad: 'ambiguous' }; // 03/04: день и месяц не различить
  return done(b > 12 ? isoDay(y, a, b) : isoDay(y, b, a));
}

const SEX: Record<string, 'm' | 'f'> = {
  м: 'm', муж: 'm', мужской: 'm', мальчик: 'm', m: 'm', male: 'm', boy: 'm',
  ж: 'f', жен: 'f', женский: 'f', девочка: 'f', f: 'f', female: 'f', girl: 'f',
};

export interface PlayerRow { n: number; name?: string; last?: string; first?: string; birth?: string; joined?: string; group?: string; number?: string; position?: string; sex?: string; force?: true }
export interface BuiltRow {
  n: number;
  label: string;
  groupName: string;
  row: PlayerRow;
  warn: 'year'[];
  /** Уточнение к ошибке сервера: значение ушло как есть, сервер его не примет. */
  bad: ('birth_ambiguous' | 'joined_ambiguous' | 'sex')[];
}

export const groupKey = (s: string) => s.trim().toLowerCase();
const groupOf = (name: string, groups: { id: string; name: string }[]) => groups.find(g => groupKey(g.name) === groupKey(name));

/** Названия групп, которых нет в клубе (З5), без повторов. */
export function unknownGroups(rows: ImportTable, fields: (Field | null)[], groups: { id: string; name: string }[]): string[] {
  const i = fields.indexOf('group');
  const seen = new Map<string, string>();
  if (i >= 0) for (const r of rows) {
    const g = (r.cells[i] ?? '').trim();
    if (g && !groupOf(g, groups) && !seen.has(groupKey(g))) seen.set(groupKey(g), g);
  }
  return [...seen.values()];
}

/** Заголовок прямо называет порядок: «Фамилия и имя» или «Имя и фамилия». В «ФИО» и «Игрок» порядок не известен. */
const nameOrder = (title: string): 'last' | 'first' | null =>
  /^фамилия( и)? имя$/.test(norm(title)) ? 'last' : /^имя( и)? фамилия$/.test(norm(title)) ? 'first' : null;

/** Строки для players_import. choice: незнакомая группа (groupKey) → id группы или '' («Без группы»). */
export function buildRows(rows: ImportTable, fields: (Field | null)[], groups: { id: string; name: string }[], choice: Record<string, string>, titles: string[] = []): BuiltRow[] {
  const out: BuiltRow[] = [];
  const order = nameOrder(titles[fields.indexOf('name')] ?? '');
  for (const r of rows) {
    const get = (f: Field) => { const i = fields.indexOf(f); return i < 0 ? '' : (r.cells[i] ?? '').replace(/\s+/g, ' ').trim(); };
    if (!fields.some((f, i) => f && (r.cells[i] ?? '').trim())) continue;
    const row: PlayerRow = { n: r.n };
    const warn: BuiltRow['warn'] = [];
    const bad: BuiltRow['bad'] = [];
    let last = get('last'), first = get('first');
    const name = get('name');
    const words = name.split(' ');
    if (!last && !first && order && words.length === 2) [last, first] = order === 'last' ? words : [words[1], words[0]];
    if (last || first) { if (last) row.last = last; if (first) row.first = first; } else row.name = name;
    for (const f of ['birth', 'joined'] as const) {
      const v = get(f);
      const d = parseDate(v);
      if (d.iso) row[f] = d.iso;
      else if (d.year && f === 'birth') warn.push('year');
      else if (v) { row[f] = v; if (d.bad === 'ambiguous') bad.push(`${f}_ambiguous`); }
    }
    const groupName = get('group');
    const group = groupName ? groupOf(groupName, groups)?.id ?? choice[groupKey(groupName)] : '';
    if (group) row.group = group;
    const number = get('number').replace(/^[№#]\s*/, '');
    if (number) row.number = number;
    const position = get('position');
    if (position) row.position = position;
    const sex = get('sex');
    if (sex) { row.sex = SEX[sex.toLowerCase().replace(/\.$/, '')] ?? sex; if (row.sex !== 'm' && row.sex !== 'f') bad.push('sex'); }
    out.push({ n: r.n, label: [last, first].filter(Boolean).join(' ') || name, groupName, row, warn, bad });
  }
  return out;
}
