// Issue #702: в репозитории не должно быть готового bundle, который можно принять за актуальный.
// Генератор собирает только непрерывный диапазон NOT_APPLIED по сохранённому результату preflight.sql.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrations = fs.readdirSync(path.join(ROOT, 'db/migrations'))
  .filter(f => /^\d{4}_.*\.sql$/.test(f))
  .sort();
const latest = migrations.at(-1).slice(0, 4);
const scriptPath = path.join(ROOT, 'scripts/make-apply-bundle.sh');
const script = fs.readFileSync(scriptPath, 'utf8');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const hasBash = spawnSync('bash', ['--version'], { stdio: 'ignore' }).status === 0;

const withTransactions = migrations.filter(f =>
  /^\s*(begin|commit)\s*;\s*$/im.test(read(`db/migrations/${f}`)));
const source = withTransactions.at(-1) || (migrations.length > 1 ? migrations.at(-2) : migrations.at(-1));
const from = source.slice(0, 4);

const statusLine = (migration, status) => `${migration}\tfalse\t${status}\t`;
const statusesFor = (start, overrides = {}) => migrations.map(migration => {
  const num = migration.slice(0, 4);
  return [migration, overrides[num] ?? (num >= start ? 'NOT_APPLIED' : 'APPLIED')];
});
const writeStatusFile = (dir, rows) => {
  const file = path.join(dir, 'preflight.tsv');
  fs.writeFileSync(file, rows.map(([migration, status]) => statusLine(migration, status)).join('\n') + '\n');
  return file;
};
const withStatusDir = fn => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bundle702-'));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
};
const runBundle = (args, options = {}) =>
  spawnSync('bash', [scriptPath, ...args], { cwd: ROOT, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024, ...options });

test('в репозитории нет готового apply_all.sql', () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'db/ops/apply_all.sql')), false,
    'Готовый bundle снова добавлен в репозиторий; используйте scripts/make-apply-bundle.sh');
});

test('инструкции не отправляют к удалённому apply_all.sql', () => {
  for (const file of ['docs/MONDAY_MIGRATIONS.md', 'db/ops/diagnose.sql']) {
    assert.doesNotMatch(read(file), /apply_all\.sql/, `${file} всё ещё ссылается на исторический bundle`);
  }
  assert.doesNotMatch(script, /apply_all\.sql/, 'генератор не должен предлагать сохранять bundle в репозиторий');
});

test('документация использует статусы preflight и генератор bundle', () => {
  const doc = read('docs/MONDAY_MIGRATIONS.md');
  assert.doesNotMatch(doc, /applied\s*=\s*(true|false)/, 'старая инструкция про applied = true/false вернулась');
  assert.match(doc, /scripts\/make-apply-bundle\.sh\s+0048\s+\/tmp\/preflight\.tsv/);
  assert.match(doc, /NOT_APPLIED/);
  assert.match(doc, /SUPERSEDED/);
  assert.match(doc, /UNKNOWN/);
  assert.match(doc, /preflight\.sql/);
});

test('preflight.sql и последняя миграция согласованы', () => {
  const preflight = read('db/ops/preflight.sql');
  const header = preflight.match(/миграций\s+(\d{4})[–-](\d{4})/i);
  assert.ok(header, 'в preflight.sql нет диапазона миграций');
  assert.equal(header[2], latest, 'обновите диапазон в preflight.sql');
});

test('генератор требует FROM и файл статусов', { skip: !hasBash }, () => {
  const noArgs = runBundle([]);
  assert.notEqual(noArgs.status, 0, 'без аргументов генератор должен завершиться ошибкой');
  assert.match(noArgs.stderr, /Использование/);

  const missingFile = runBundle([from, path.join(ROOT, 'no-such-preflight.tsv')]);
  assert.notEqual(missingFile.status, 0, 'отсутствующий файл статусов должен отклоняться');
  assert.match(missingFile.stderr, /не найден/);

  withStatusDir(dir => {
    const statusFile = writeStatusFile(dir, statusesFor(from));
    const missingMigration = runBundle(['9999', statusFile]);
    assert.notEqual(missingMigration.status, 0, 'несуществующий FROM должен отклоняться');
    assert.match(missingMigration.stderr, /не найдена/);
  });
});

test('генератор собирает чистый NOT_APPLIED диапазон одной транзакцией', { skip: !hasBash }, () => {
  withStatusDir(dir => {
    const statusFile = writeStatusFile(dir, statusesFor(from));
    const result = runBundle([from, statusFile]);
    assert.equal(result.status, 0, result.stderr);
    const out = result.stdout;

    assert.match(out, new RegExp(`^-- Миграции ${from}–${latest} одной транзакцией`, 'm'));

    const included = [...out.matchAll(/^-- ===== (\d{4}_[^ ]+\.sql) =====$/gm)].map(m => m[1]);
    const expected = migrations.filter(f => f.slice(0, 4) >= from);
    assert.deepEqual(included, expected, 'bundle должен содержать только подтверждённый диапазон');

    const transactions = out.match(/^\s*(begin|commit)\s*;\s*$/gim) || [];
    assert.deepEqual(transactions.map(s => s.trim().toLowerCase()), ['begin;', 'commit;'],
      'в bundle должна быть ровно одна внешняя транзакция');
  });
});

test('генератор отказывает при APPLIED/SUPERSEDED/UNKNOWN в диапазоне', { skip: !hasBash }, () => {
  withStatusDir(dir => {
    for (const bad of ['APPLIED', 'SUPERSEDED', 'UNKNOWN']) {
      const statusFile = writeStatusFile(dir, statusesFor(from, { [from]: bad }));
      const result = runBundle([from, statusFile]);
      assert.notEqual(result.status, 0, `${bad} в диапазоне должен блокировать bundle`);
      assert.match(result.stderr, new RegExp(bad));
    }
  });
});

test('генератор отказывает при UNKNOWN даже до FROM', { skip: !hasBash }, () => {
  withStatusDir(dir => {
    const before = migrations.find(f => f.slice(0, 4) < from);
    assert.ok(before, 'нужна миграция до FROM для проверки UNKNOWN');
    const statusFile = writeStatusFile(dir, statusesFor(from, { [before.slice(0, 4)]: 'UNKNOWN' }));
    const result = runBundle([from, statusFile]);
    assert.notEqual(result.status, 0, 'UNKNOWN до FROM должен блокировать bundle');
    assert.match(result.stderr, /UNKNOWN/);
  });
});

test('генератор отказывает при NOT_APPLIED до FROM', { skip: !hasBash }, () => {
  withStatusDir(dir => {
    const index = migrations.indexOf(source);
    assert.ok(index > 0, 'нужна миграция до FROM для проверки пропуска');
    const previous = migrations[index - 1].slice(0, 4);
    const statusFile = writeStatusFile(dir, statusesFor(from, { [previous]: 'NOT_APPLIED' }));
    const result = runBundle([from, statusFile]);
    assert.notEqual(result.status, 0, 'NOT_APPLIED до FROM должен блокировать bundle');
    assert.match(result.stderr, /До FROM/);
  });
});

test('генератор отказывает при отсутствующем статусе или мусорном файле', { skip: !hasBash }, () => {
  withStatusDir(dir => {
    const statusFile = writeStatusFile(dir, statusesFor(from).filter(([migration]) => migration !== migrations.at(-1)));
    const missingStatus = runBundle([from, statusFile]);
    assert.notEqual(missingStatus.status, 0, 'отсутствующий статус должен блокировать bundle');
    assert.match(missingStatus.stderr, /нет .*\.sql/);

    fs.writeFileSync(statusFile, 'это не результат preflight\n');
    const garbage = runBundle([from, statusFile]);
    assert.notEqual(garbage.status, 0, 'файл без статусов должен блокироваться');
    assert.match(garbage.stderr, /нет строк/);
  });
});

test('#914: BOM в начале файла миграции не попадает в середину пакета', { skip: !hasBash }, () => withStatusDir(dir => {
  const withBom = migrations.filter(f => fs.readFileSync(path.join(ROOT, 'db/migrations', f)).subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])));
  assert.ok(withBom.length > 0, 'ожидалась хотя бы одна миграция с BOM (0119)');
  const start = withBom[0].slice(0, 4);
  const r = runBundle([start, writeStatusFile(dir, statusesFor(start))]);
  assert.equal(r.status, 0, r.stderr);
  const lines = r.stdout.split('\n');
  assert.equal(lines.filter(l => l.startsWith('\ufeff')).length, 0, 'строка пакета начинается с BOM: PostgreSQL даст syntax error');
}));

for (const [format, prefix] of [['psql', '  '], ['Markdown', '  | ']]) {
  test('#1207: ' + format + ' дает тот же SQL, что TSV', { skip: !hasBash }, () => {
    withStatusDir(dir => {
      const rows = statusesFor(from);
      const file = writeStatusFile(dir, rows);
      const reference = runBundle([from, file]);
      assert.equal(reference.status, 0, reference.stderr);
      const lines = [
        prefix + 'migration | applied | status | note |',
        format === 'psql' ? '----------+---------+--------+-----' : '|:---|:---:|---:|---|',
        ...rows.map(([name, status]) => prefix + name.padEnd(60) + ' | ' +
          (status === 'APPLIED' ? 'true ' : 'f    ') + ' | ' + status.padEnd(14) + ' | UNKNOWN |'),
        '(' + rows.length + ' rows)',
      ];
      fs.writeFileSync(file, lines.join('\r\n'));
      const result = runBundle([from, file]);
      assert.equal(result.status, 0, result.stderr);
      assert.ok(result.stdout === reference.stdout);
    });
  });

  test('#1207: ' + format + ' не скрывает опасные статусы и не читает note вместо status', { skip: !hasBash }, () => {
    withStatusDir(dir => {
      const file = path.join(dir, 'table.txt');
      const lines = statusesFor(from).map(([name, status]) => prefix + name + ' | f | ' + status + ' | |');
      const name = migrations.at(-1);
      for (const last of ['APPLIED', 'SUPERSEDED', 'UNKNOWN', '', 'NOT_APPLIED_EXTRA']) {
        const row = prefix + name + ' | f | ' + last + ' | NOT_APPLIED |';
        fs.writeFileSync(file, [...lines.slice(0, -1), row].join('\n'));
        const result = runBundle([from, file]);
        assert.notEqual(result.status, 0, last);
        assert.equal(result.stdout, '');
      }
      fs.writeFileSync(file, [...lines, name + ',true,APPLIED,'].join('\n'));
      const conflict = runBundle([from, file]);
      assert.equal(conflict.status, 2);
      assert.match(conflict.stderr, /Противоречивые/);
      assert.equal(conflict.stdout, '');
    });
  });
}

test('#1207: поврежденная строка статуса блокирует пакет даже при корректном дубликате', { skip: !hasBash }, () => {
  withStatusDir(dir => {
    const name = migrations.at(-1);
    const file = writeStatusFile(dir, statusesFor(from));
    const good = fs.readFileSync(file, 'utf8');
    for (const bad of [
      `| ${name} | f | NOT_APPLIED_EXTRA | APPLIED |`,
      `| ${name} | NOT_APPLIED | APPLIED | note |`,
      `| ${name} | NOT_APPLIED |`,
      `${name}|f||NOT_APPLIED`,
      `${name}\tfalse\t\tNOT_APPLIED`,
      `${name},false,,NOT_APPLIED`,
    ]) {
      fs.writeFileSync(file, good + bad); // без финального перевода строки
      const rejected = runBundle([from, file]);
      assert.equal(rejected.status, 2, bad);
      assert.equal(rejected.stdout, '', bad);
      assert.match(rejected.stderr, /Некорректная строка/);
    }
  });
});

test('#1207: разделитель определяется первой ячейкой, а не содержимым note', { skip: !hasBash }, () => {
  withStatusDir(dir => {
    const rows = statusesFor(from);
    const file = writeStatusFile(dir, rows);
    const reference = runBundle([from, file]);
    assert.equal(reference.status, 0, reference.stderr);
    for (const separator of [',', '\t', '|']) {
      fs.writeFileSync(file, rows.map(([name, status]) => [
        name, 'f', status, 'note | UNKNOWN, APPLIED\tSUPERSEDED'
      ].join(separator)).join('\r\n'));
      const result = runBundle([from, file]);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout, reference.stdout);
    }
  });
});

test('#1207: полный preflight частичной схемы с SUPERSEDED до FROM и обрезанный последний статус', { skip: !hasBash }, () => {
  withStatusDir(dir => {
    const first = migrations[0].slice(0, 4);
    const rows = statusesFor(from, { [first]: 'SUPERSEDED' });
    assert.ok(first < from);
    const file = writeStatusFile(dir, rows);
    const reference = runBundle([from, file]);
    assert.equal(reference.status, 0, reference.stderr);
    const name = migrations.at(-1);
    for (const format of ['tsv', 'aligned', 'markdown', 'csv']) {
      const separator = format === 'tsv' ? '\t' : format === 'csv' ? ',' : format === 'aligned' ? ' | ' : '|';
      const tableRow = (cells) => format === 'markdown' ? '| ' + cells.join(' | ') + ' |' : cells.join(separator);
      const full = [tableRow(['migration', 'applied', 'status', 'note']), ...rows.map(([m, status]) => tableRow([m, status === 'APPLIED' ? 't' : 'f', status, '']))];
      fs.writeFileSync(file, full.join('\n'));
      const actual = runBundle([from, file]);
      assert.equal(actual.status, 0, actual.stderr);
      assert.equal(actual.stdout, reference.stdout);
      fs.writeFileSync(file, full.join('\n') + '\n' + tableRow([name, 'NOT_APPLIED']));
      const malformed = runBundle([from, file]);
      assert.equal(malformed.status, 2, format);
      assert.equal(malformed.stdout, '');
    }
  });
});
