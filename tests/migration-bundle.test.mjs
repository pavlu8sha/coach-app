// Issue #702: в репозитории не должно быть готового bundle, который можно принять за актуальный.
// Единственный безопасный путь — scripts/make-apply-bundle.sh FROM, где FROM — первый NOT_APPLIED из preflight.sql.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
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
  assert.match(doc, /scripts\/make-apply-bundle\.sh\s+0028/);
  assert.match(doc, /NOT_APPLIED/);
  assert.match(doc, /preflight\.sql/);
});

test('preflight.sql и последняя миграция согласованы', () => {
  const preflight = read('db/ops/preflight.sql');
  const header = preflight.match(/миграций\s+(\d{4})[–-](\d{4})/i);
  assert.ok(header, 'в preflight.sql нет диапазона миграций');
  assert.equal(header[2], latest, 'обновите диапазон в preflight.sql');
});

test('генератор требует FROM и собирает одну транзакцию без вложенных begin/commit', { skip: !hasBash }, () => {
  const noArg = spawnSync('bash', [scriptPath], { cwd: ROOT, encoding: 'utf8' });
  assert.notEqual(noArg.status, 0, 'без FROM генератор должен завершиться ошибкой');
  assert.match(noArg.stderr, /Использование/);

  const missing = spawnSync('bash', [scriptPath, '9999'], { cwd: ROOT, encoding: 'utf8' });
  assert.notEqual(missing.status, 0, 'несуществующий FROM должен завершиться ошибкой');

  const withTransactions = migrations.filter(f =>
    /^\s*(begin|commit)\s*;\s*$/im.test(fs.readFileSync(path.join(ROOT, 'db/migrations', f), 'utf8')));
  const source = withTransactions.at(-1) || (migrations.length > 1 ? migrations.at(-2) : migrations.at(-1));
  const from = source.slice(0, 4);
  const result = spawnSync('bash', [scriptPath, from], { cwd: ROOT, encoding: 'utf8', maxBuffer: 20 * 1024 * 1024 });
  assert.equal(result.status, 0, result.stderr);
  const out = result.stdout;

  assert.match(out, new RegExp(`^-- Миграции ${from}–${latest} одной транзакцией`, 'm'));

  const included = [...out.matchAll(/^-- ===== (\d{4}_[^ ]+\.sql) =====$/gm)].map(m => m[1]);
  const expected = migrations.filter(f => f.slice(0, 4) >= from);
  assert.deepEqual(included, expected, 'bundle должен содержать все миграции от FROM до последней');

  const transactions = out.match(/^\s*(begin|commit)\s*;\s*$/gim) || [];
  assert.deepEqual(transactions.map(s => s.trim().toLowerCase()), ['begin;', 'commit;'],
    'в bundle должна быть ровно одна внешняя транзакция');
});
