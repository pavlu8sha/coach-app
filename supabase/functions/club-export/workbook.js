// Книга выгрузки клуба (0447, В2–В6, В9): из строк базы собираются части .xlsx. Без сети и без сжатия.
// Тесты: tests/edge/club-export-workbook.test.mjs, обратная загрузка: web/src/lib/clubExportRoundTrip.test.ts.

const L = {
  ru: {
    sheets: { players: 'Игроки', parents: 'Родители', subscriptions: 'Абонементы', payments: 'Оплаты', attendance: 'Посещаемость', matches: 'Матчи' },
    // первые восемь колонок игроков те же, что в образце загрузки (В3)
    players: ['Фамилия', 'Имя', 'Дата рождения', 'Группа', 'Дата вступления', 'Номер', 'Позиция', 'Пол', 'Статус', 'Способ расчета'],
    parents: ['Имя в Telegram', 'Ник в Telegram', 'Ребенок', 'Дата согласия'],
    subscriptions: ['Месяц', 'Игрок', 'Группа', 'Начислено, {cur}', 'Скидка', 'Оплачено, {cur}', 'Остаток, {cur}', 'Почему нет остатка'],
    payments: ['Дата', 'Месяц отчета', 'Игрок', 'Вид', 'Назначение', 'Сумма, {cur}', 'Способ', 'Отметка'],
    attendance: ['Дата', 'Время', 'Занятие', 'Группа или место', 'Игрок', 'Отметка'],
    matches: ['Дата', 'Время', 'Команда', 'Соперник', 'Турнир', 'Забито', 'Пропущено', 'Статус', 'Игрок', 'Играл', 'Голы', 'Лучший игрок', 'Оценка'],
    yes: 'да', no: 'нет',
    sex: { m: 'м', f: 'ж' },
    status: { active: 'Занимается', paused: 'Пауза', inactive: 'Не занимается', remote: 'Дистанционный ученик' },
    payMode: { subscription: 'Абонемент', per_visit: 'За посещение' },
    why: { discount: 'Скидка', forgiven: 'Долг списан', paid_elsewhere: 'Оплачено вне приложения', before_start: 'До начала учета долгов', future: 'Срок оплаты не наступил',
      inactive: 'Не занимается', no_tariff: 'Нет цены', no_subscription: 'Группа без абонемента', no_row: 'Абонемент не создан', per_visit: 'Оплата за посещение',
      before_added: 'До вступления', paused: 'Пауза' },
    pay: { subscription: 'Абонемент', camp: 'Сбор', match: 'Матч', tournament: 'Турнир', equipment: 'Экипировка', individual: 'Индивидуальное', extra: 'Доп. занятие',
      visit: 'Доп. посещение', own_visit: 'Оплата за визит', event: 'Мероприятие', remote: 'Дистанционный тренер' },
    method: {},
    mark: { reversal: 'Отмена или возврат', cancelled: 'Отменен' },
    lesson: { session: 'Тренировка', individual: 'Индивидуальное', extra: 'Дополнительное' },
    presence: { present: 'Был', absent: 'Не был', excused: 'Уважительная причина' },
    match: { legacy: '', draft: 'Черновик', published: 'Опубликован', cancelled: 'Отменен' },
  },
  en: {
    sheets: { players: 'Players', parents: 'Parents', subscriptions: 'Subscriptions', payments: 'Payments', attendance: 'Attendance', matches: 'Matches' },
    players: ['Surname', 'First name', 'Date of birth', 'Group', 'Joining date', 'Number', 'Position', 'Sex', 'Status', 'Billing'],
    parents: ['Telegram name', 'Telegram username', 'Child', 'Consent date'],
    subscriptions: ['Month', 'Player', 'Group', 'Due, {cur}', 'Discount', 'Paid, {cur}', 'Balance, {cur}', 'Why no balance'],
    payments: ['Date', 'Report month', 'Player', 'Type', 'Purpose', 'Amount, {cur}', 'Method', 'Note'],
    attendance: ['Date', 'Time', 'Session', 'Group or place', 'Player', 'Mark'],
    matches: ['Date', 'Time', 'Team', 'Opponent', 'Tournament', 'Goals for', 'Goals against', 'Status', 'Player', 'Played', 'Goals', 'Best player', 'Rating'],
    yes: 'yes', no: 'no',
    sex: { m: 'm', f: 'f' },
    status: { active: 'Active', paused: 'Paused', inactive: 'Inactive', remote: 'Online student' },
    payMode: { subscription: 'Subscription', per_visit: 'Per visit' },
    why: { discount: 'Discount', forgiven: 'Debt written off', paid_elsewhere: 'Paid outside the app', before_start: 'Before debt tracking started', future: 'Not due yet',
      inactive: 'Inactive', no_tariff: 'No price', no_subscription: 'Group without subscription', no_row: 'Subscription not created', per_visit: 'Pays per visit',
      before_added: 'Before joining', paused: 'Paused' },
    pay: { subscription: 'Subscription', camp: 'Camp', match: 'Match', tournament: 'Tournament', equipment: 'Equipment', individual: 'Individual session', extra: 'Extra session',
      visit: 'Extra visit', own_visit: 'Per-visit payment', event: 'Event', remote: 'Online coach' },
    method: { 'Наличные': 'Cash', 'Перевод': 'Transfer' },
    mark: { reversal: 'Reversal or refund', cancelled: 'Reversed' },
    lesson: { session: 'Training', individual: 'Individual', extra: 'Extra' },
    presence: { present: 'Present', absent: 'Absent', excused: 'Excused' },
    match: { legacy: '', draft: 'Draft', published: 'Published', cancelled: 'Cancelled' },
  },
};

export const SECTIONS = ['players', 'parents', 'subscriptions', 'payments', 'attendance', 'matches'];
export const langOf = (x) => (x === 'en' ? 'en' : 'ru');

// Вид колонки: s текст, n число, d день, m месяц, b да/нет, иначе имя словаря
const KINDS = {
  players: ['s', 's', 'd', 's', 'd', 'n', 's', 'sex', 'status', 'payMode'],
  parents: ['s', 's', 's', 'd'],
  subscriptions: ['m', 's', 's', 'n', 'b', 'n', 'n', 'why'],
  payments: ['d', 'm', 's', 'pay', 's', 'n', 'method', 'mark'],
  attendance: ['d', 's', 'lesson', 's', 's', 'presence'],
  matches: ['d', 's', 's', 's', 's', 'n', 'n', 'match', 's', 'b', 'n', 'b', 'n'],
};
const WIDTH = { s: 24, n: 14, d: 12, m: 12, b: 10 };
const STYLE = { head: 1, d: 2, m: 3 };

// Знаки, недопустимые в XML, убираются; ячейка Excel вмещает 32767 знаков
const esc = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '').slice(0, 32000)
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// В9: текст всегда inlineStr, поэтому «=1+1» остается текстом
const text = (v, s) => (v === null || v === undefined || v === '' ? `<c${s ? ` s="${s}"` : ''}/>` : `<c${s ? ` s="${s}"` : ''} t="inlineStr"><is><t xml:space="preserve">${esc(v)}</t></is></c>`);
const serial = (iso) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso));
  if (!m) return null;
  const n = Date.UTC(+m[1], +m[2] - 1, +m[3]) / 86400000 + 25569;
  return n >= 61 ? n : null; // до 01.03.1900 Excel считает дни иначе
};

function cell(v, kind, t) {
  if (v === null || v === undefined) return '<c/>';
  if (kind === 's') return text(v);
  if (kind === 'b') return text(v ? t.yes : t.no);
  if (kind === 'n') return Number.isFinite(Number(v)) ? `<c><v>${Number(v)}</v></c>` : text(v);
  if (kind === 'd' || kind === 'm') { const n = serial(v); return n === null ? text(v) : `<c s="${STYLE[kind]}"><v>${n}</v></c>`; }
  return text(t[kind][v] ?? v); // незнакомое значение не теряется
}

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** Части книги: путь -> XML. data: раздел -> строки базы. Нет раздела: ошибка, неполный файл не собирается (В10). */
export function workbookParts(data, { lang = 'ru', currency = 'GEL' } = {}) {
  const t = L[langOf(lang)];
  const parts = {};
  SECTIONS.forEach((key, i) => {
    if (!Array.isArray(data[key])) throw new Error(`section missing: ${key}`);
    const kinds = KINDS[key];
    const head = t[key].map((h) => text(h.replace('{cur}', currency), STYLE.head)).join('');
    const rows = data[key].map((r) => `<row>${kinds.map((k, n) => cell(r[n], k, t)).join('')}</row>`);
    parts[`xl/worksheets/sheet${i + 1}.xml`] = `${XML}<worksheet xmlns="${NS}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>`
      + `<cols>${kinds.map((k, n) => `<col min="${n + 1}" max="${n + 1}" width="${WIDTH[k] ?? 20}" customWidth="1"/>`).join('')}</cols><sheetData><row>${head}</row>${rows.join('')}</sheetData></worksheet>`;
  });
  parts['xl/workbook.xml'] = `${XML}<workbook xmlns="${NS}" xmlns:r="${REL}"><sheets>${SECTIONS.map((k, i) => `<sheet name="${t.sheets[k]}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`;
  parts['xl/_rels/workbook.xml.rels'] = `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${SECTIONS.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${REL}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${SECTIONS.length + 1}" Type="${REL}/styles" Target="styles.xml"/></Relationships>`;
  parts['xl/styles.xml'] = `${XML}<styleSheet xmlns="${NS}"><numFmts count="2"><numFmt numFmtId="164" formatCode="dd\\.mm\\.yyyy"/><numFmt numFmtId="165" formatCode="mm\\.yyyy"/></numFmts>`
    + '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>'
    + '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>'
    + '<cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>'
    + '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';
  parts['_rels/.rels'] = `${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
  parts['[Content_Types].xml'] = `${XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>`
    + `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>`
    + `${SECTIONS.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`;
  return parts;
}
