// Книга и логика выгрузки клуба (0447). Условия: docs/CLUB_IMPORT_EXPORT_ACCEPTANCE.md, В2–В10.
import test from 'node:test';
import assert from 'node:assert/strict';
import { SECTIONS, workbookParts } from '../../supabase/functions/club-export/workbook.js';
import { failure, readAll, safePath } from '../../supabase/functions/club-export/export-logic.js';

const empty = () => Object.fromEntries(SECTIONS.map((s) => [s, []]));
const sheet = (parts, key) => parts[`xl/worksheets/sheet${SECTIONS.indexOf(key) + 1}.xml`];
const rowsOf = (xml) => xml.match(/<row>.*?<\/row>/gs);

test('В2: шесть листов по порядку, пустой раздел дает одни заголовки', () => {
  const p = workbookParts(empty());
  assert.deepEqual([...p['xl/workbook.xml'].matchAll(/<sheet name="([^"]+)"/g)].map((m) => m[1]), ['Игроки', 'Родители', 'Абонементы', 'Оплаты', 'Посещаемость', 'Матчи']);
  for (const s of SECTIONS) assert.equal(rowsOf(sheet(p, s)).length, 1);
});

test('В5: валюта в заголовке, лист на английском', () => {
  const p = workbookParts(empty(), { lang: 'en', currency: 'AMD' });
  assert.match(sheet(p, 'payments'), /Amount, AMD/);
  assert.match(sheet(p, 'subscriptions'), /Balance, AMD/);
});

test('В9: текст, похожий на формулу, остается текстом; спецзнаки не ломают XML', () => {
  const d = { ...empty(), parents: [['=1+1', '+2', '-3 <b> & "x"\u0000\ud800', '2026-11-16'], ['@cmd', null, 'Имя 🙂', null]] };
  const xml = sheet(workbookParts(d), 'parents');
  assert.ok(!xml.includes('<f>'));
  for (const s of ['=1+1', '+2', '-3 &lt;b&gt; &amp; "x"', '@cmd', 'Имя 🙂']) assert.ok(xml.includes(`t="inlineStr"><is><t xml:space="preserve">${s}</t>`), s);
});

test('даты, числа и значения словаря; незнакомое значение не теряется', () => {
  const d = { ...empty(), payments: [['2026-12-01', '2027-01-01', 'Аа', 'camp', 'Зимний', -40.5, 'Перевод', 'reversal'], ['2026-12-01', '2026-12-01', 'Бб', 'новый_вид', null, 10, null, null]] };
  const xml = sheet(workbookParts(d, { lang: 'en' }), 'payments');
  assert.match(xml, /<c s="2"><v>46357<\/v><\/c><c s="3"><v>46388<\/v><\/c>/);
  assert.match(xml, /<v>-40.5<\/v>/);
  assert.match(xml, />Transfer</);
  assert.match(xml, />новый_вид</);
});

test('В10: нет раздела, книга не собирается', () => {
  const d = empty(); delete d.matches;
  assert.throws(() => workbookParts(d), /section missing/);
});

test('В10: чтение по страницам до конца; неполное чтение дает отказ', async () => {
  const all = Array.from({ length: 4500 }, (_, i) => [i]);
  const seen = [];
  const got = await readAll(async (o) => { seen.push(o); return { total: 4500, rows: all.slice(o, o + 2000) }; });
  assert.deepEqual(got, all);
  assert.deepEqual(seen, [0, 2000, 4000]);
  assert.equal(await readAll(async () => null), null);
  assert.equal(await readAll(async (o) => ({ total: 3, rows: o ? [] : [[1]] })), null);
  assert.equal(await readAll(async (o) => ({ total: o ? 5 : 4, rows: [[1], [2]] })), null);
  assert.deepEqual(await readAll(async () => ({ total: 0, rows: [] })), []);
});

test('путь файла и ответы на отказ базы', () => {
  const u = '04470000-0000-0000-0000-000000000001';
  assert.ok(safePath(`${u}/${u}.xlsx`));
  for (const p of [`${u}/../${u}.xlsx`, `${u}.xlsx`, `${u}/${u}.pdf`, null]) assert.ok(!safePath(p));
  assert.equal(failure({ code: '42501', message: 'forbidden' }).status, 403);
  assert.equal(failure({ code: '22023', message: 'too many exports' }).error, 'too_many');
  assert.equal(failure({ code: 'PGRST202', message: 'Could not find the function' }).error, 'not_installed');
  assert.deepEqual(failure({ code: 'XX000', message: 'секрет базы' }), { status: 500, error: 'internal' });
});

test('0430: дистанционный ученик и его оплата подписаны на обоих языках', () => {
  const data = { ...empty(), players: [['Внешний', 'Ваня', null, null, null, null, null, null, 'remote', null]], payments: [['2026-12-24', '2026-12-01', 'Внешний Ваня', 'remote', null, 90, null, null]] };
  for (const [lang, status, pay] of [['ru', 'Дистанционный ученик', 'Дистанционный тренер'], ['en', 'Online student', 'Online coach']]) {
    const p = workbookParts(data, { lang });
    assert.ok(rowsOf(sheet(p, 'players'))[1].includes(`>${status}<`));
    assert.ok(rowsOf(sheet(p, 'payments'))[1].includes(`>${pay}<`));
  }
});
