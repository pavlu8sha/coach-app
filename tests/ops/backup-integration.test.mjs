// Интеграционные проверки скриптов резервного копирования на локальном PostgreSQL (REL-01, замечания к PR #621).
// Запускаются, только если задан BACKUP_IT_PG_URL (локальный сервер без имени базы, например
// postgresql://runner@localhost:5432) и есть pg_dump, psql, pg_restore, age, age-keygen. Иначе пропускаются.
// Против Supabase не запускаются: restore-check сам отвергает нелокальные адреса.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const BASE = process.env.BACKUP_IT_PG_URL;
if (BASE && !/^postgres(ql)?:\/\/([^@/]*@)?(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$/.test(BASE)) {
  throw new Error('Backup integration requires its own local synthetic PostgreSQL connection');
}
const has = cmd => spawnSync('bash', ['-c', `command -v ${cmd}`]).status === 0;
const skip = !BASE ? 'BACKUP_IT_PG_URL не задан'
  : !['pg_dump', 'psql', 'pg_restore', 'age', 'age-keygen'].every(has) ? 'нет pg_dump/psql/pg_restore/age' : false;

const rnd = Math.random().toString(16).slice(2, 8);
const SRC = `kickstart_it_src_${rnd}`;
const PRE = `kickstart_it_pre_${rnd}`;
const OWNER = `kickstart_it_owner_${rnd}`;
const DIARY = `kickstart_it_diary_${rnd}`;
const DIARY_CONCUR = `kickstart_it_diary_concur_${rnd}`;
const DIARY_MIGRATION = 'db/migrations/0324_camp_diary.sql';
const DIARY_PARALLEL = 'db/migrations/0420_camp_diary_parallel.sql'; // меняет функцию из 0324, поэтому ставится только вслед за ней
const DIARY_SCORE_ALL = 'db/migrations/0428_camp_diary_score_all.sql'; // а эта вслед за 0420
const diarySkip = skip || (!fs.existsSync(path.join(ROOT, DIARY_MIGRATION)) && '0324 candidate not present');
const MIGRATION = 'db/migrations/0351_service_waive.sql';
// Пакет второго клуба (#1236) пересоздаёт функции, тела которых 0351 сверяет дословно: в проде он применяется после 0351. 0422 (#1020) идет после пакета, 0435, 0436, 0474 и 0475 требуют 0422. 0479 (#1228) правит функции долгов и мероприятий после них, 0484 дополняет 0479. 0486 (#1107) хранит месяц в паспорте клуба. 0491 (#1325) принимает только готовые тела функций кассы.
const CLUB_STACK = /\/(0359|036[01237]|0368|037[6-9]|038[0-4]|0387|0388|0421|0422|0423|0429|0430|0425|0431|0432|0435|0436|0439|0440|0446|0447|0450|0451|0452|0454|0455|0457|0461|0462|0463|0474|0475|0479|0484|0485|0486|0487|0488|0489|0491|0492)_/;
// 0406 переписывает parent_dues поверх тела 0351 и без 0351 не применяется.
const AFTER_WAIVER = 'db/migrations/0406_guest_visit_waived_debt.sql';
const canonical = /create function public\.service_waive_state\(/.test(fs.readFileSync(path.join(ROOT, MIGRATION), 'utf8'));
const waiverSkip = skip || (!canonical && '0351 canonical migration pending; legacy refusal tested separately');
const BYSTANDERS = ['kickstart_restore_check', `kickstart_restore_check_bystander_${rnd}`];
let tmp, key, recipient;
let ownerCreated = false, diaryCreated = false, diaryConcurCreated = false;
const player = '35000000-0000-0000-0000-000000000031';
const extra = '35000000-0000-0000-0000-000000000041';
const own = '35000000-0000-0000-0000-000000000042';
const actor = (id) => `set role authenticated; select set_config('request.jwt.claims','{"sub":"35000000-0000-0000-0000-0000000000${id}","role":"authenticated"}',false);`;
const admin = actor('11');


function psql(db, sql) {
  const r = spawnSync('psql', [`${BASE}/${db}`, '-X', '-Atq', '-v', 'ON_ERROR_STOP=1', '-c', sql], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`psql ${db}: ${r.stderr}`);
  return r.stdout.trim();
}
const dbs = () => psql('postgres', 'select datname from pg_database order by 1').split('\n');
const ownLeftovers = () => dbs().filter(d => /^kickstart_restore_check_\d{8}_\d{6}_/.test(d));

function run(script, args, env, extraPath) {
  return spawnSync('bash', [path.join(ROOT, 'db/ops', script), ...args], {
    encoding: 'utf8',
    env: { ...process.env, PATH: (extraPath ? extraPath + ':' : '') + process.env.PATH, HOME: tmp,
           BACKUP_ENV_FILE: path.join(tmp, 'none.env'), ...env },
  });
}
function dump(dir, env = {}, extraPath, source = SRC) {
  const t = fs.mkdtempSync(path.join(tmp, 'tmpdir-'));
  const r = run('backup-pg-dump.sh', [], { SUPABASE_DB_URL: `${BASE}/${source}`, AGE_RECIPIENT: recipient,
    BACKUP_DIR: dir, TMPDIR: t, ...env }, extraPath);
  return { ...r, tmpLeft: fs.readdirSync(t) };
}
const listFiles = dir => fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).filter(f => fs.statSync(path.join(dir, f)).isFile()) : [];

before(() => {
  if (skip) return;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'kickstart-it-'));
  key = path.join(tmp, 'age-key.txt');
  const g = spawnSync('age-keygen', ['-o', key], { encoding: 'utf8' });
  recipient = (g.stderr + g.stdout).match(/age1[0-9a-z]+/)[0];
  psql('postgres', `create database ${PRE}`);
  const files = ['db/tests/setup_local.sql',
    ...fs.readdirSync(path.join(ROOT, 'db/migrations')).filter(f => f.endsWith('.sql')).sort().map(f => `db/migrations/${f}`)];
  const apply = (database, file) => {
    const r = spawnSync('psql', [`${BASE}/${database}`, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', path.join(ROOT, file)], { encoding: 'utf8' });
    assert.equal(r.status, 0, `${file}: ${r.stderr}`);
  };
  // Deployed database still has no 0351. Exercise the historical migration separately
  // and prove it is refused, never treat a publicly stored waiver as canonical.
  for (const f of files.filter(f => f !== MIGRATION && f !== DIARY_MIGRATION && f !== DIARY_PARALLEL && f !== DIARY_SCORE_ALL && f !== AFTER_WAIVER && !CLUB_STACK.test(f))) apply(PRE, f);
  psql(PRE, 'create table public.t(id int); insert into public.t select generate_series(1, 3);');
  apply(PRE, 'db/tests/backup_owner_grants_fixture.sql');
  psql('postgres', `create database ${OWNER} template ${PRE}`);
  ownerCreated = true;
  psql(OWNER, "create table owner_private.unapproved_registry_witness(v text);insert into owner_private.unapproved_registry_witness values ('MUST_NOT_ENTER_OWNER_ARCHIVE')");
  psql('postgres', `create database ${SRC} template ${PRE}`);
  if (canonical) {
    apply(SRC, MIGRATION);
    for (const f of files.filter(f => CLUB_STACK.test(f) || f === AFTER_WAIVER)) apply(SRC, f); // копия и восстановление проверяются вместе с пакетом
    const fixture = fs.readFileSync(path.join(ROOT, 'db/tests/rls_service_waive_privacy_test.sql'), 'utf8');
    psql(SRC, fixture.slice(fixture.indexOf('insert into public.clubs'), fixture.indexOf('create function pg_temp.as_actor')));
    psql(SRC, `
      create table owner_private.unapproved_finance_witness(v text);
      insert into owner_private.unapproved_finance_witness(v) values ('MUST_NOT_ENTER_ARCHIVE');
      ${admin}
      select public.extra_waive('${extra}','${player}','individual','Synthetic Extra reason');
      select public.own_visit_waive('${own}','${player}','individual','Synthetic Own reason');`);
  }
  if (!diarySkip) {
    psql('postgres', `create database ${DIARY} template ${PRE}`);
    diaryCreated = true;
    apply(DIARY, DIARY_MIGRATION);
    apply(DIARY, DIARY_PARALLEL);
    apply(DIARY, DIARY_SCORE_ALL);
    apply(DIARY, 'db/tests/backup_diary_fixture.sql');
  }
  for (const d of BYSTANDERS) {
    if (dbs().includes(d)) throw new Error(`база ${d} уже существует, тест её не трогает: удалите вручную или смените сервер`);
    psql('postgres', `create database ${d}`);
    psql(d, "create table marker(v text); insert into marker values ('чужая база')");
  }
});

after(() => {
  if (skip) return;
  for (const d of [SRC, PRE, ...(ownerCreated ? [OWNER] : []), ...(diaryCreated ? [DIARY] : []), ...(diaryConcurCreated ? [DIARY_CONCUR] : []), ...BYSTANDERS, ...ownLeftovers()]) psql('postgres', `drop database if exists "${d}"`);
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('дамп: в каталоге копий только файлы age, открытый дамп нигде не остаётся', { skip }, () => {
  const dir = path.join(tmp, 'ok');
  const r = dump(dir);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  // по воскресеньям daily-копия дублируется в weekly/ (db/ops/backup-pg-dump.sh, ротация): считаем основную копию, а дубль проверяем отдельно
  const all = listFiles(dir);
  const files = all.filter(f => !f.startsWith('weekly' + path.sep) && !f.startsWith('weekly/'));
  const weekly = all.filter(f => !files.includes(f));
  const size = canonical ? 5 : 4;
  assert.equal(files.length, size, all.join(','));
  assert.ok(weekly.length === 0 || weekly.length === size, 'weekly: ' + weekly.join(','));
  if (new Date().getDay() === 0) assert.equal(weekly.length, size, 'воскресенье: весь комплект должен дублироваться в weekly/');
  for (const f of all) {
    assert.match(f, /\.(dump|manifest|waiver0351|ownergrants0240|private)\.age$/);
    assert.equal(fs.readFileSync(path.join(dir, f)).subarray(0, 21).toString(), 'age-encryption.org/v1');
  }
  assert.deepEqual(r.tmpLeft, [], 'временная папка с открытым дампом удалена');
});

test('сбой шифрования: копия не пишется, открытого дампа нет ни в каталоге копий, ни во временной папке', { skip }, () => {
  const shim = path.join(tmp, 'shim');
  fs.mkdirSync(shim, { recursive: true });
  fs.writeFileSync(path.join(shim, 'age'), '#!/bin/sh\necho "age: сбой (тест)" >&2\nexit 1\n', { mode: 0o755 });
  const dir = path.join(tmp, 'agefail');
  const r = dump(dir, {}, shim);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /age не зашифровал дамп/);
  assert.deepEqual(listFiles(dir), []);
  assert.deepEqual(r.tmpLeft, []);
});

test('ALLOW_PLAIN=1 не даёт записать открытую копию даже при рабочей базе', { skip }, () => {
  const dir = path.join(tmp, 'plain');
  const r = dump(dir, { ALLOW_PLAIN: '1' });
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.deepEqual(listFiles(dir), []);
});

function freshDump(name, source = SRC, extraPath) {
  const dir = path.join(tmp, name);
  const r = dump(dir, { BACKUP_KIND: 'premigration' }, extraPath, source);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const f = listFiles(dir).find(x => x.endsWith('.dump.age'));
  return path.join(dir, f);
}
function bystandersIntact() {
  for (const d of BYSTANDERS) {
    assert.ok(dbs().includes(d), `база ${d} должна остаться`);
    assert.equal(psql(d, 'select v from marker'), 'чужая база');
  }
}
const restore = (file, env = {}) => run('backup-restore-check.sh', [file],
  { TEST_PG_URL: BASE, AGE_IDENTITY: key, ...env });

test('проверка восстановления проходит и не трогает существующие базы, включая kickstart_restore_check', { skip }, () => {
  const f = freshDump('rc-ok');
  const r = restore(f);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ПРОЙДЕНО/);
  bystandersIntact();
  assert.deepEqual(ownLeftovers(), [], 'своя тестовая база удалена');
});

test('проверка восстановления при расхождении: код 1, чужие базы целы, своя удалена', { skip }, () => {
  const f = freshDump('rc-bad');
  const mfEnc = f.replace(/\.dump\.age$/, '.manifest.age');
  const plain = path.join(tmp, 'm.txt');
  assert.equal(spawnSync('age', ['-d', '-i', key, '-o', plain, mfEnc]).status, 0);
  fs.writeFileSync(plain, fs.readFileSync(plain, 'utf8').replace(/^t\|3$/m, 't|4'));
  fs.rmSync(mfEnc);
  assert.equal(spawnSync('age', ['-r', recipient, '-o', mfEnc, plain]).status, 0);
  const r = restore(f);
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /счётчики строк не совпадают/);
  bystandersIntact();
  assert.deepEqual(ownLeftovers(), []);
});

test('KEEP_RESTORE_DB=1 оставляет только свою базу этого запуска', { skip }, () => {
  const f = freshDump('rc-keep');
  const r = restore(f, { KEEP_RESTORE_DB: '1' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const left = ownLeftovers();
  assert.equal(left.length, 1, left.join(','));
  assert.equal(psql(left[0], 'select count(*) from public.t'), '3');
  bystandersIntact();
  psql('postgres', `drop database "${left[0]}"`);
});

const part = (file, type) => file.replace(/\.dump\.age$/, `.${type}.age`);
function clearCopy(file) {
  const plain = path.join(fs.mkdtempSync(path.join(tmp, 'private-stage-')), 'clear');
  const d = spawnSync('age', ['-d', '-i', key, '-o', plain, file], { encoding: 'utf8' });
  assert.equal(d.status, 0, d.stderr);
  return plain;
}
function encryptCopy(plain, file) {
  fs.rmSync(file, { force: true });
  const r = spawnSync('age', ['-r', recipient, '-o', file, plain], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
}
function replaceManifest(file, fn) {
  const name = part(file, 'manifest');
  const plain = clearCopy(name);
  try { fs.writeFileSync(plain, fn(fs.readFileSync(plain, 'utf8'))); encryptCopy(plain, name); }
  finally { fs.rmSync(plain); }
}

test('архив до 0351 восстанавливается и со старым manifest без поля waiver0351', { skip }, () => {
  const f = freshDump('legacy', PRE);
  assert.equal(fs.existsSync(part(f, 'waiver0351')), false);
  replaceManifest(f, text => text.replace(/^# waiver0351: absent\n/m, ''));
  const r = restore(f);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /ПРОЙДЕНО/);
  assert.deepEqual(ownLeftovers(), []);
});

test('неполная 0351 не публикует ни одну часть комплекта', { skip }, () => {
  psql(PRE, 'alter table public.extra_bookings add column waived_at timestamptz');
  try {
    const dir = path.join(tmp, 'partial');
    const r = dump(dir, {}, undefined, PRE);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /контур 0351 неполон/);
    assert.deepEqual(listFiles(dir), []);
    assert.deepEqual(r.tmpLeft, []);
  } finally { psql(PRE, 'alter table public.extra_bookings drop column waived_at'); }
});

test('исторический публичный 0351 отказан явно, не замещает новый архив', { skip: skip || canonical }, () => {
  const historical = `kickstart_it_old_${rnd}`;
  psql('postgres', `create database ${historical} template ${PRE}`);
  try {
    const sql = spawnSync('psql', [`${BASE}/${historical}`, '-X', '-q', '-v', 'ON_ERROR_STOP=1', '-f', path.join(ROOT, MIGRATION)], { encoding: 'utf8' });
    assert.equal(sql.status, 0, sql.stderr);
    const dir = path.join(tmp, 'historical-refused');
    const r = dump(dir, {}, undefined, historical);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /контур 0351 неполон/);
    assert.deepEqual(listFiles(dir), []);
  } finally { psql('postgres', `drop database "${historical}"`); }
});

test('на работающей 0351 прямой grant закрытых данных прерывает копирование', { skip: waiverSkip }, () => {
  psql(SRC, 'grant select on owner_private.extra_waivers to authenticated');
  try {
    const dir = path.join(tmp, 'private-grant');
    const r = dump(dir);
    assert.equal(r.status, 2, r.stdout + r.stderr);
    assert.match(r.stderr, /контур 0351 неполон/);
    assert.deepEqual(listFiles(dir), []);
  } finally { psql(SRC, 'revoke select on owner_private.extra_waivers from authenticated'); }
});

test('0351: три таблицы, snapshot при конкурентном undo, ACL и фактические RPC после восстановления', { skip: waiverSkip }, () => {
  const shim = path.join(tmp, 'snapshot-shim');
  fs.mkdirSync(shim);
  const pgDump = spawnSync('bash', ['-c', 'command -v pg_dump'], { encoding: 'utf8' }).stdout.trim();
  // pg_dump вызван после захвата общего снимка. На источнике undo должен произойти ДО обоих дампов.
  fs.writeFileSync(path.join(shim, 'pg_dump'), `#!/bin/bash
set -euo pipefail
for arg in "$@"; do
  if [[ "$arg" == --table=owner_private.extra_waivers ]]; then
    psql '${BASE}/${SRC}' -Xq -v ON_ERROR_STOP=1 >&2 <<'SQL'
${admin}
select public.own_visit_set_paid('${own}','${player}',false);
SQL
  fi
done
exec "${pgDump}" "$@"
`, { mode: 0o755 });
  try {
    const f = freshDump('waiver-snapshot', SRC, shim);
    assert.equal(psql(SRC, 'select count(*) from owner_private.own_visit_waivers'), '0');
    const privateArchive = clearCopy(part(f, 'waiver0351'));
    try {
      const toc = spawnSync('pg_restore', ['-l', privateArchive], { encoding: 'utf8' });
      assert.equal(toc.status, 0, toc.stderr);
      assert.deepEqual(toc.stdout.split('\n').filter(l => l.includes(' TABLE DATA ')).map(l=>l.trim().split(/\s+/)[6]).sort(),
        ['extra_waivers', 'own_visit_waivers', 'service_waiver_audit']);
      assert.doesNotMatch(toc.stdout, /cash|salary|expense|unapproved_finance_witness|owner_private grants/);
    } finally { fs.rmSync(privateArchive); }
    const r = restore(f, { KEEP_RESTORE_DB: '1' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /согласованность и закрытые права 0351 восстановлены/);
    assert.doesNotMatch(r.stdout + r.stderr, /Synthetic (Extra|Own) reason/);
    const [db] = ownLeftovers();
    assert.ok(db);
    const scalar = s => psql(db,s).split('\n').at(-1);
    try {
      assert.equal(scalar(`${admin} select public.service_waive_state('extra',array['${extra}']::uuid[],true)#>>'{rows,0,waived_comment}';`), 'Synthetic Extra reason');
      assert.equal(scalar(`${admin} select public.service_waive_state('own_visit',array['${own}']::uuid[],true)#>>'{rows,0,waived_comment}';`), 'Synthetic Own reason');
      assert.deepEqual(JSON.parse(scalar(`${actor('13')} select public.service_waive_state('own_visit',array['${own}']::uuid[],true)#>'{rows,0}';`)),
        { player_id: player, session_id: own });
      assert.equal(scalar(`${actor('12')} select public.service_waive_state('extra',array['${extra}']::uuid[],true)->'readable';`), '[]');
      assert.equal(scalar(`${actor('14')} select sum(waived)||'|'||sum(debt)||'|'||sum(confirmed_paid) from public.parent_dues_with_payment_status() where kind in ('extra','own_visit');`), '50.00|0|0');
      assert.equal(scalar("select count(*) from owner_private.service_waiver_audit"), '2');
      assert.equal(scalar("select count(*) from public.audit_log where action='service_waive' and after ? 'comment'"), '0');
      assert.equal(scalar("select to_regclass('owner_private.unapproved_finance_witness') is null and to_regclass('owner_private.grants') is not null and to_regclass('owner_private.expenses') is null"), 't');
      assert.throws(() => scalar(`update public.extra_bookings set paid=false where session_id='${extra}';`), /active waiver must be reopened/);
      scalar(`${admin} select public.own_visit_set_paid('${own}','${player}',false);`);
      assert.equal(scalar('select count(*) from owner_private.service_waiver_audit'), '3');
    } finally { psql('postgres', `drop database "${db}"`); }
  } finally {
    // Keep the source functional for the rest of the suite; historic audit is append-only.
    psql(SRC, `${admin} select public.own_visit_waive('${own}','${player}','individual','Synthetic Own reason');`);
  }
});

test('0405 и 0472: ID товаров, фото и закрытые права после восстановления из зашифрованной копии', { skip }, () => {
  const jpeg = fs.readFileSync(path.join(ROOT, 'db/tests/concurrency_equipment_product_photo.sh'), 'utf8').match(/\(1, '([A-Za-z0-9+/=]+)'\)/)[1];
  const db = `kickstart_it_photo_${rnd}`;
  psql('postgres', `create database ${db} template ${SRC}`);
  const club = n => `04720000-0000-0000-0003-00000000000${n}`;
  const as = `set role authenticated; select set_config('request.jwt.claims','{"sub":"${club(3)}","role":"authenticated"}',false);`;
  const mapping = d => psql(d, "select club_id, id, catalog_key from public.equipment_products order by club_id, id");
  const photos = d => psql(d, "select product_id, club_id, version, md5(image), version = md5(image) from public.equipment_product_photos order by 1");
  try {
    psql(db, `insert into public.clubs(id,name) values ('${club(1)}','Synthetic photo A'),('${club(2)}','Synthetic photo B');
      insert into public.users(id,telegram_id,display_name,is_admin,club_id) values ('${club(3)}',4720003,'Synthetic photo admin',true,'${club(1)}');
      insert into public.equipment_catalog(club_id,kit,price,valid_from) values ('${club(1)}','Synthetic cap',10,'2026-01-01'),('${club(1)}',' Synthetic cap ',11,'2026-01-01'),('${club(2)}','Synthetic cap',12,'2026-01-01');`);
    const id = psql(db, `select id from public.equipment_products where club_id='${club(1)}' and catalog_key='Synthetic cap'`);
    psql(db, `${as} select public.eq_product_photo_set('${id}','${jpeg}');`);
    assert.match(photos(db), /\|t$/);
    const f = freshDump('product-photo', db);
    const r = restore(f, { KEEP_RESTORE_DB: '1' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const [copy] = ownLeftovers();
    assert.ok(copy);
    try {
      assert.equal(mapping(copy), mapping(db));
      assert.equal(photos(copy), photos(db));
      assert.equal(psql(copy, `${as} select photo from public.eq_product_photos_get(array['${id}']::uuid[]);`).split('\n').at(-1), jpeg);
      assert.equal(psql(copy, "select count(*) from unnest(array['equipment_products','equipment_product_photos']) t, unnest(array['anon','authenticated','service_role']) r where has_table_privilege(r,'public.'||t,'select,insert,update,delete')"), '0');
      assert.equal(psql(copy, "select bool_and(relrowsecurity) from pg_class where oid in ('public.equipment_products'::regclass,'public.equipment_product_photos'::regclass)"), 't');
      psql(copy, `delete from public.equipment_catalog where club_id='${club(1)}' and kit='Synthetic cap'`);
      assert.equal(photos(copy), '', 'триггер очистки работает и в восстановленной базе');
    } finally { psql('postgres', `drop database "${copy}"`); }
  } finally { psql('postgres', `drop database if exists "${db}"`); }
});

test('0478: приглашения, ответы, история и права после восстановления; родитель отвечает в копии', { skip }, () => {
  const db = `kickstart_it_comp_${rnd}`;
  psql('postgres', `create database ${db} template ${SRC}`);
  const k = n => `04780000-0000-0000-0003-0000000000${n}`;
  const as = n => `set role authenticated; select set_config('request.jwt.claims','{"sub":"${k(n)}","role":"authenticated"}',false);`;
  const rows = d => psql(d, `select jsonb_build_array((select jsonb_agg(to_jsonb(c)) from public.competitions c), (select jsonb_agg(to_jsonb(i) order by i.player_id) from public.competition_invites i),
    (select jsonb_agg(to_jsonb(l) order by l.id) from public.competition_log l))`);
  const answer = (d, a) => psql(d, `${as(12)} select (public.competition_answer(m.competition_id, m.player_id, '${a}', m.terms_token, m.rev)) ->> 'answer' from public.my_competition_invitations() m where m.player_id = '${k(21)}';`).split('\n').at(-1);
  try {
    psql(db, `insert into public.clubs(id,name) values ('${k(10)}','Synthetic competition');
      insert into public.users(id,telegram_id,display_name,is_admin,club_id) values ('${k(11)}',4780011,'Synthetic admin',true,'${k(10)}'),('${k(12)}',4780012,'Synthetic parent',false,'${k(10)}');
      insert into public.players(id,club_id,full_name,status) values ('${k(21)}','${k(10)}','Synthetic child 1','active'),('${k(22)}','${k(10)}','Synthetic child 2','active');
      insert into public.player_guardians(player_id,user_id,relation,consent_version,consent_given_at) values ('${k(21)}','${k(12)}','parent','v1',now());
      insert into public.tournaments(id,club_id,team,kind,name,fee,starts_on) values ('${k(31)}','${k(10)}','U9','cup','Synthetic cup',50,current_date+30);`);
    psql(db, `${as(11)} select public.competition_save('${k(41)}', null, jsonb_build_object('tournament_id','${k(31)}','kind',null,'name',null,'starts_on',null,'ends_on',null,'starts_time',null,'place','Synthetic place','terms',null,'fee',null,'answer_until',null));
      select public.competition_invites_set('${k(41)}', 1, array['${k(21)}','${k(22)}']::uuid[]);
      select public.competition_publish('${k(41)}', 2, public.competition_get('${k(41)}') ->> 'terms_token');`);
    assert.equal(answer(db, 'yes'), 'yes');
    const f = freshDump('competition', db);
    const r = restore(f, { KEEP_RESTORE_DB: '1' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const [copy] = ownLeftovers();
    assert.ok(copy);
    try {
      assert.equal(rows(copy), rows(db));
      assert.equal(answer(copy, 'no'), 'no', 'родитель меняет ответ в восстановленной базе');
      assert.equal(psql(copy, `${as(11)} select declined || '|' || waiting from public.competition_list();`).split('\n').at(-1), '1|1');
      assert.equal(psql(copy, "select count(*) from unnest(array['competitions','competition_invites','competition_log']) t, unnest(array['anon','authenticated','service_role']) r where has_table_privilege(r,'public.'||t,'select,insert,update,delete')"), '0');
      assert.throws(() => psql(copy, `${as(11)} select public.event_delete('${k(31)}');`), /event not empty/);
    } finally { psql('postgres', `drop database "${copy}"`); }
  } finally { psql('postgres', `drop database if exists "${db}"`); }
});

test('0479: возврат за мероприятие, его правила и расчет после восстановления из зашифрованной копии', { skip: waiverSkip }, () => {
  const db = `kickstart_it_refund_${rnd}`;
  psql('postgres', `create database ${db} template ${SRC}`);
  const id = n => `04790000-0000-0000-0002-00000000000${n}`;
  const as = `set role authenticated; select set_config('request.jwt.claims','{"sub":"${id(2)}","role":"authenticated"}',false);`;
  const rows = d => psql(d, `select op, amount, method, paid_on, note, cancels, request_id, recorded_by from public.service_payments where ref_id='${id(4)}' order by amount`);
  const refund = (d, amount, key) => psql(d, `${as} select public.club_event_record_refund('${id(4)}','${id(3)}',(select id from public.service_payments where request_id='${id(5)}'),${amount},'Перевод',public.tbilisi_day((select public.club_tz()), now()),'Болезнь','${id(key)}');`).split('\n').at(-1);
  const counted = d => psql(d, `${as} select public.club_event_participants_list('${id(4)}')->0->>'counted';`).split('\n').at(-1);
  // Напрямую от владельца базы: RPC возврата читает функции кассы из owner_private, их в копии нет (как и у остальной передачи наличных, 0284 и 0325).
  const raw = (d, amount) => psql(d, `select set_config('request.jwt.claims','{"sub":"${id(2)}"}',false);
    insert into public.service_payments(kind,ref_id,player_id,op,amount,cancels,paid_on,method,note,request_id) select kind,ref_id,player_id,'refund',${amount},id,public.tbilisi_day((select public.club_tz()), now()),method,'Болезнь',gen_random_uuid() from public.service_payments where request_id='${id(5)}';`);
  try {
    psql(db, `insert into public.clubs(id,name) values ('${id(1)}','Synthetic refund');
      insert into public.users(id,telegram_id,display_name,is_admin,club_id) values ('${id(2)}',4790002,'Synthetic refund admin',true,'${id(1)}');
      insert into public.players(id,club_id,full_name,status) values ('${id(3)}','${id(1)}','Synthetic player','active');
      insert into public.club_events(id,club_id,name,starts_on,base_price,status) values ('${id(4)}','${id(1)}','Synthetic trip',current_date,100,'active');
      insert into public.club_event_participants(event_id,player_id) values ('${id(4)}','${id(3)}');`);
    psql(db, `${as} select public.club_event_pay('${id(4)}','${id(3)}',100,'Перевод',null,'${id(5)}');`);
    refund(db, 30, 6);
    const fin = (d, key) => psql(d, `${as} select public.club_event_refund_finalize('${id(4)}','${id(3)}','${id(key)}');`).split('\n').at(-1);
    const closed = fin(db, 7);
    const f = freshDump('event-refund', db);
    const r = restore(f, { KEEP_RESTORE_DB: '1' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const [copy] = ownLeftovers();
    assert.ok(copy);
    try {
      assert.match(rows(copy), /refund\|-30\.00/);
      assert.equal(rows(copy), rows(db));
      assert.equal(counted(copy), '70.00');
      // 0484: закрытый ключ остается закрытым, записанный возврат узнается по ключу
      assert.match(closed, /"state": "cancelled"/);
      assert.equal(fin(copy, 7), closed);
      assert.equal(JSON.parse(fin(copy, 6)).state, 'recorded');
      assert.throws(() => refund(copy, 5, 7), /refund request cancelled/, '0484: закрытый ключ после восстановления');
      assert.throws(() => raw(copy, -70.01), /refund exceeds remainder/, 'триггер восстановлен');
      raw(copy, -70);
      assert.throws(() => raw(copy, -0.01), /refund exceeds remainder/);
      assert.equal(counted(copy), '0.00');
      const pf = spawnSync('psql', [`${BASE}/${copy}`, '-X', '-Atq', '-f', path.join(ROOT, 'db/ops/preflight.sql')], { encoding: 'utf8' });
      assert.match(pf.stdout, /^0479_club_event_refunds\|t\|APPLIED/m);
      assert.match(pf.stdout, /^0484_club_event_refund_key\|t\|APPLIED/m);
    } finally { psql('postgres', `drop database "${copy}"`); }
  } finally { psql('postgres', `drop database if exists "${db}"`); }
});

test('0480: гостевые заявки на сбор, согласие, проверка срока и закрытые права после восстановления', { skip }, () => {
  const db = `kickstart_it_guest_${rnd}`;
  psql('postgres', `create database ${db} template ${SRC}`);
  const id = n => `04800000-0000-0000-0003-${String(n).padStart(12, '0')}`;
  const code = n => `0480c0de-0000-4000-a000-${String(n).padStart(12, '0')}`;
  const submit = n => `set role anon; select public.camp_guest_submit('it-480','${code(n)}','Synthetic child ${'ab'[n - 1]}','2014-01-01','Synthetic parent','5555555','${id(41)}','camp-guest-1')->>'link';`;
  const rows = d => psql(d, "select md5(jsonb_agg(to_jsonb(r) order by code_hash)::text), count(*) from public.camp_guest_requests r") + psql(d, 'select camp_id, opened_by from public.camp_guest_intake order by 1');
  try {
    psql(db, `insert into public.clubs(id,name) values ('${id(1)}','Synthetic guest club');
      insert into public.club_profile(club_id,title,bot_username,invite_code) values ('${id(1)}','Synthetic guest club','it480bot','it-480');
      insert into public.users(id,telegram_id,display_name,is_admin,club_id) values ('${id(11)}',4800011,'Synthetic owner',true,'${id(1)}'),('${id(12)}',4800012,'Synthetic family',false,'${id(1)}');
      insert into public.camps(id,club_id,name,starts_on,ends_on,active,slug) values ('${id(31)}','${id(1)}','Synthetic camp','2099-01-01','2099-01-05',true,'it-480');
      insert into public.camp_tariffs(id,camp_id,name,price) values ('${id(41)}','${id(31)}','Synthetic tariff',10);
      insert into public.camp_guest_intake(camp_id,opened_by) values ('${id(31)}','${id(11)}');`);
    psql(db, submit(1)); psql(db, submit(2));
    assert.match(psql(db, `set role service_role; select public.camp_guest_confirm_by_telegram('it480bot',4800012,'${code(1)}');`), /"state": "new"/);
    const f = freshDump('camp-guest', db);
    const r = restore(f, { KEEP_RESTORE_DB: '1' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const [copy] = ownLeftovers();
    assert.ok(copy);
    try {
      assert.equal(rows(copy), rows(db));
      assert.equal(psql(copy, "select count(*) from unnest(array['camp_guest_intake','camp_guest_requests']) t, unnest(array['anon','authenticated','service_role']) r where has_table_privilege(r,'public.'||t,'select,insert,update,delete')"), '0');
      assert.equal(psql(copy, "select bool_and(relrowsecurity) from pg_class where oid in ('public.camp_guest_intake'::regclass,'public.camp_guest_requests'::regclass)"), 't');
      assert.match(psql(copy, `select public.camp_guest_confirm_by_telegram('it480bot',4800012,'${code(2)}');`), /"state": "new"/, 'ссылка работает и в восстановленной базе');
      psql(copy, `update public.camps set booking_deadline='2020-01-01' where id='${id(31)}'`);
      assert.throws(() => psql(copy, `set role authenticated; select set_config('request.jwt.claims','{"sub":"${id(11)}","role":"authenticated"}',false); select public.camp_application_decide((select id from public.camp_applications where child_name='Synthetic child a'),true,null);`), /booking closed/);
    } finally { psql('postgres', `drop database "${copy}"`); }
  } finally { psql('postgres', `drop database if exists "${db}"`); }
});

test('0351: отсутствующая, поврежденная или не объявленная закрытая часть не допускает restore', { skip: waiverSkip }, () => {
  for (const kind of ['missing','corrupt','undeclared','wrong-sha','wrong-rows','wrong-archive']) {
    const f = freshDump('broken-' + kind);
    const side = part(f, 'waiver0351');
    if (kind === 'missing') fs.rmSync(side);
    if (kind === 'corrupt') fs.writeFileSync(side, 'bad encrypted component');
    if (kind === 'undeclared') { fs.rmSync(side); replaceManifest(f, text => text.replace(/^# waiver0351.*\n/gm, '')); }
    if (kind === 'wrong-sha') replaceManifest(f, text => text.replace(/^# waiver0351_sha256: .+$/m, '# waiver0351_sha256: ' + '0'.repeat(64)));
    if (kind === 'wrong-rows') replaceManifest(f, text => text.replace(/^# waiver0351_rows: .+$/m, '# waiver0351_rows: 99|99|99'));
    if (kind === 'wrong-archive') {
      const rogue = path.join(tmp, 'private-wrong.dump');
      const d = spawnSync('pg_dump', [`${BASE}/${SRC}`, '-Fc', '--table=owner_private.unapproved_finance_witness', '-f', rogue], { encoding: 'utf8' });
      assert.equal(d.status, 0, d.stderr);
      const sha = createHash('sha256').update(fs.readFileSync(rogue)).digest('hex');
      encryptCopy(rogue, side);
      fs.rmSync(rogue);
      replaceManifest(f, text => text.replace(/^# waiver0351_sha256: .+$/m, '# waiver0351_sha256: ' + sha));
    }
    const r = restore(f, { KEEP_RESTORE_DB: '1' });
    assert.equal(r.status, 1, kind + ': ' + r.stdout + r.stderr);
    assert.doesNotMatch(r.stdout, /ПРОЙДЕНО/);
    assert.deepEqual(ownLeftovers(), []);
  }
});

test('ротация удаляет старый комплект целиком по основному файлу', { skip }, () => {
  const dir = path.join(tmp, 'rotation');
  fs.mkdirSync(path.join(dir, 'daily'), { recursive: true });
  const base = path.join(dir, 'daily', 'kickstart-2000-01-01_0000');
  for (const ext of ['dump.age','manifest.age','waiver0351.age','ownergrants0240.age']) fs.writeFileSync(base + '.' + ext, 'synthetic fixture');
  fs.utimesSync(base + '.dump.age', new Date(2000,0,1), new Date(2000,0,1));
  const r = dump(dir);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(listFiles(dir).some(f=>f.includes('2000-01-01')), false);
});

test('0351: незаявленная колонка или история с посторонним полем не копируются', { skip: waiverSkip }, () => {
  const variants = [
    ['column', 'alter table owner_private.extra_waivers add column unrelated text',
      'alter table owner_private.extra_waivers drop column unrelated'],
    ['audit-key', "update owner_private.service_waiver_audit set detail=detail||'{\"unrelated\":\"synthetic\"}'",
      "update owner_private.service_waiver_audit set detail=detail-'unrelated'"],
  ];
  for (const [kind, setup, cleanup] of variants) {
    psql(SRC, setup);
    try {
      const dir = path.join(tmp, 'drift-' + kind);
      const r = dump(dir);
      assert.equal(r.status, 2, r.stdout + r.stderr);
      assert.match(r.stderr, /контур 0351 неполон/);
      assert.doesNotMatch(r.stderr + r.stdout, /unrelated|Synthetic (Extra|Own) reason/);
      assert.deepEqual(listFiles(dir), []);
    } finally { psql(SRC, cleanup); }
  }
});

test('0351: сбой шифрования третьей части не публикует остальные и очищает временные файлы', { skip: waiverSkip }, () => {
  const shim = path.join(tmp, 'side-age-failure');
  const dir = path.join(tmp, 'side-age-failure-out');
  fs.mkdirSync(shim);
  const age = spawnSync('bash', ['-c', 'command -v age'], { encoding: 'utf8' }).stdout.trim();
  fs.writeFileSync(path.join(shim, 'age'), `#!/bin/sh
for arg in "$@"; do case "$arg" in *.waiver0351.age.partial) : > "$arg"; exit 1;; esac; done
exec "${age}" "$@"
`, { mode: 0o755 });
  const r = dump(dir, {}, shim);
  assert.equal(r.status, 2, r.stdout + r.stderr);
  assert.match(r.stderr, /age не зашифровал разрешенные записи 0351/);
  assert.deepEqual(listFiles(dir), []);
  assert.deepEqual(r.tmpLeft, []);
});

test('частичный 0351 в старом архиве без TOC-маркеров и без изменения счетчиков отвергается', { skip }, () => {
  // Produce a genuine two-file legacy-shaped archive: pg_dump from a database with
  // only the compatibility column, no waiver RPC, public triggers, notes or sidecar.
  // Replace only the public dump and its checksum, retaining the original row counts.
  const f = freshDump('legacy-partial-column', PRE);
  const raw = path.join(tmp, 'legacy-column.dump');
  psql(PRE, 'alter table public.extra_bookings add column waived_at timestamptz');
  try {
    const dump = spawnSync('pg_dump', [`${BASE}/${PRE}`,'--format=custom','--no-owner','--compress=6',
      '-n','public','-n','auth','-n','storage','-n','cron','-n','snap_*','-f',raw], { encoding:'utf8' });
    assert.equal(dump.status, 0, dump.stderr);
    const toc = spawnSync('pg_restore', ['-l',raw], { encoding:'utf8' });
    assert.equal(toc.status, 0, toc.stderr);
    assert.doesNotMatch(toc.stdout, /service_waive_state|extra_keep_active_waiver|own_visit_keep_active_waiver|audit_service_waiver_club/);
    assert.equal(fs.existsSync(part(f, 'waiver0351')), false);
    const sha = createHash('sha256').update(fs.readFileSync(raw)).digest('hex');
    encryptCopy(raw,f);
    replaceManifest(f, text => text.replace(/^# waiver0351: absent\n/m,'')
      .replace(/^# sha256: .+$/m, '# sha256: ' + sha));
  } finally {
    fs.rmSync(raw, { force:true });
    psql(PRE,'alter table public.extra_bookings drop column waived_at');
  }
  const r = restore(f, { KEEP_RESTORE_DB:'1' });
  assert.equal(r.status, 1, r.stdout + r.stderr);
  assert.match(r.stderr, /в восстановленном архиве есть признаки 0351 без закрытого компонента/);
  assert.doesNotMatch(r.stdout, /ПРОЙДЕНО/);
  bystandersIntact();
  assert.deepEqual(ownLeftovers(), []);
});

const registryActor = id => `set role authenticated; select set_config('request.jwt.claims','{"sub":"02400000-0000-0000-0000-0000000000${id}","role":"authenticated"}',false); select set_config('request.jwt.claim.sub','02400000-0000-0000-0000-0000000000${id}',false);`;
const registryState = database => {
  const r = spawnSync('psql',[ `${BASE}/${database}`,'-X','-Atq','-v','ON_ERROR_STOP=1','-f',path.join(ROOT,'db/ops/backup-owner-grants-state.sql') ],{encoding:'utf8'});
  assert.equal(r.status,0,r.stderr); return r.stdout.trim();
};

test('0240: same snapshot, encrypted registry-only companion, exact audit and restored owner scope', { skip }, () => {
  const shim = path.join(tmp,'owner-snapshot-shim');
  fs.mkdirSync(shim);
  const pgDump = spawnSync('bash',['-c','command -v pg_dump'],{encoding:'utf8'}).stdout.trim();
  const before = registryState(OWNER);
  assert.match(before,/^PRESENT\|4\|[0-9a-f]{64}\|5\|[0-9a-f]{64}$/);
  // Revoke after exported snapshot starts but before the private and public pg_dump.
  fs.writeFileSync(path.join(shim,'pg_dump'), `#!/bin/bash
set -euo pipefail
for arg in "$@"; do
  if [[ "$arg" == --table=owner_private.grants ]]; then
    psql '${BASE}/${OWNER}' -Xq -v ON_ERROR_STOP=1 >&2 -c "update owner_private.grants set revoked_at=clock_timestamp(),revoked_by='Synthetic concurrent revoke' where id='02400000-0000-0000-0000-000000000021'"
  fi
done
exec "${pgDump}" "$@"
`,{mode:0o755});
  const f = freshDump('owner-snapshot',OWNER,shim);
  assert.match(registryState(OWNER),/^PRESENT\|4\|[0-9a-f]{64}\|6\|[0-9a-f]{64}$/);
  assert.equal(psql(OWNER,`${registryActor('11')} select public.owner_me()->>'is_owner'`).split('\n').at(-1),'false');
  const clear=clearCopy(part(f,'ownergrants0240'));
  try {
    const toc=spawnSync('pg_restore',['-l',clear],{encoding:'utf8'});
    assert.equal(toc.status,0,toc.stderr);
    assert.deepEqual(toc.stdout.split('\n').filter(l=>l.includes(' TABLE DATA ')).map(l=>l.trim().split(/\s+/)[6]),['grants']);
    assert.doesNotMatch(toc.stdout,/expenses|salary|cash|waivers|unapproved_registry_witness/);
  } finally { fs.rmSync(clear); }
  const result=restore(f,{KEEP_RESTORE_DB:'1'});
  assert.equal(result.status,0,result.stdout+result.stderr);
  assert.match(result.stdout,/реестр прав владельца 0240, исходный аудит и закрытые права восстановлены/);
  assert.doesNotMatch(result.stdout+result.stderr,/Synthetic private registry note/);
  const [db]=ownLeftovers(); assert.ok(db);
  try {
    assert.equal(registryState(db),before);
    const scalar=sql=>psql(db,sql).split('\n').at(-1);
    assert.deepEqual(JSON.parse(scalar(`${registryActor('11')} select public.owner_me()`)),{is_owner:true,club_ids:['02400000-0000-0000-0000-000000000001']});
    assert.deepEqual(JSON.parse(scalar(`${registryActor('12')} select public.owner_me()`)),{is_owner:true,club_ids:['02400000-0000-0000-0000-000000000002']});
    for(const id of ['13','14','15']) assert.deepEqual(JSON.parse(scalar(`${registryActor(id)} select public.owner_me()`)),{is_owner:false,club_ids:[]});
    assert.throws(()=>scalar(`${registryActor('11')} select * from owner_private.grants`),/permission denied/);
    assert.throws(()=>scalar(`${registryActor('11')} select owner_private.is_owner('02400000-0000-0000-0000-000000000001')`),/permission denied/);
    assert.throws(()=>scalar('set role anon; select public.owner_me()'),/permission denied/);
    assert.throws(()=>scalar('set role service_role; select public.owner_me()'),/permission denied/);
    // Internal helper tested as the isolated DB owner with the same JWT actor, no financial RPC/read.
    assert.equal(scalar(`select set_config('request.jwt.claim.sub','02400000-0000-0000-0000-000000000011',false); select owner_private.is_owner('02400000-0000-0000-0000-000000000001') and not owner_private.is_owner('02400000-0000-0000-0000-000000000002')`),'t');
    assert.throws(()=>scalar(`select set_config('request.jwt.claim.sub','02400000-0000-0000-0000-000000000011',false); select owner_private.require_owner('02400000-0000-0000-0000-000000000002')`),/forbidden/);
    assert.throws(()=>scalar("delete from owner_private.grants"),/append-only/);
    assert.throws(()=>scalar("truncate owner_private.grants"),/append-only/);
    assert.throws(()=>scalar("update owner_private.grants set note='synthetic rewrite'"),/only revocation/);
    assert.equal(scalar("select count(*) from public.audit_log where entity='owner_grant' or action in ('owner_grant.insert','owner_grant.revoke')"),'5');
    assert.equal(scalar("select to_regclass('owner_private.unapproved_registry_witness') is null and to_regclass('owner_private.expenses') is null"),'t');
  } finally { psql('postgres',`drop database "${db}"`); }
});

test('0240: direct client grant and extra source column abort all encrypted parts', { skip }, () => {
  for (const [name,add,undo] of [
    ['grant','grant select on owner_private.grants to authenticated','revoke select on owner_private.grants from authenticated'],
    ['column','alter table owner_private.grants add column unrelated text','alter table owner_private.grants drop column unrelated'],
  ]) {
    psql(PRE,add);
    try {
      const dir=path.join(tmp,'owner-drift-'+name);
      const r=dump(dir,{},undefined,PRE);
      assert.equal(r.status,2,r.stdout+r.stderr);
      assert.match(r.stderr,/реестр прав 0240 неполон/);
      assert.deepEqual(listFiles(dir),[]);
      assert.deepEqual(r.tmpLeft,[]);
    } finally {psql(PRE,undo);}
  }
});

test('0240: missing/undeclared/corrupt or wrong-checksum registry archive is refused', { skip }, () => {
  for(const kind of ['missing','undeclared','wrong-sha','wrong-rows','rogue']) {
    const f=freshDump('owner-bad-'+kind,PRE);
    const side=part(f,'ownergrants0240');
    if(kind==='missing')fs.rmSync(side);
    if(kind==='undeclared'){fs.rmSync(side);replaceManifest(f,m=>m.replace(/^# ownergrants0240.*\n/gm,''));}
    if(kind==='wrong-sha')replaceManifest(f,m=>m.replace(/^# ownergrants0240_sha256: .+$/m,'# ownergrants0240_sha256: '+'0'.repeat(64)));
    if(kind==='wrong-rows')replaceManifest(f,m=>m.replace(/^# ownergrants0240_rows: .+$/m,'# ownergrants0240_rows: 9|'+'0'.repeat(64)+'|9|'+'0'.repeat(64)));
    if(kind==='rogue'){
      const raw=path.join(tmp,'owner-rogue.dump');
      try {
        const d=spawnSync('pg_dump',[`${BASE}/${OWNER}`,'-Fc','--table=owner_private.unapproved_registry_witness','-f',raw],{encoding:'utf8'});
        assert.equal(d.status,0,d.stderr);
        const sha=createHash('sha256').update(fs.readFileSync(raw)).digest('hex');
        encryptCopy(raw,side);
        replaceManifest(f,m=>m.replace(/^# ownergrants0240_sha256: .+$/m,'# ownergrants0240_sha256: '+sha));
      } finally {fs.rmSync(raw,{force:true});}
    }
    const r=restore(f,{KEEP_RESTORE_DB:'1'});
    assert.equal(r.status,1,r.stdout+r.stderr);
    assert.doesNotMatch(r.stdout,/ПРОЙДЕНО/);
    assert.deepEqual(ownLeftovers(),[]);
  }
});

test('0240: encryption failure publishes no part and clears temp files', { skip }, () => {
  const shim=path.join(tmp,'owner-age-failure');
  fs.mkdirSync(shim);
  const age=spawnSync('bash',['-c','command -v age'],{encoding:'utf8'}).stdout.trim();
  fs.writeFileSync(path.join(shim,'age'),`#!/bin/sh
for arg in "$@"; do case "$arg" in *.ownergrants0240.age.partial) : > "$arg"; exit 1;; esac; done
exec "${age}" "$@"
`,{mode:0o755});
  const dir=path.join(tmp,'owner-age-failure-out');
  const r=dump(dir,{},shim,PRE);
  assert.equal(r.status,2,r.stdout+r.stderr);
  assert.match(r.stderr,/age не зашифровал реестр прав 0240/);
  assert.deepEqual(listFiles(dir),[]);
  assert.deepEqual(r.tmpLeft,[]);
});

const diaryMetadata = f => {
  const plain = clearCopy(part(f, 'manifest'));
  try {
    return fs.readFileSync(plain, 'utf8').split('\n').filter(l => l.startsWith('# diary0324')).map(l =>
      l.replace(/^# diary0324: /, '').replace(/^# diary0324_row: /, '').replace(/^# diary0324_sequence: OK$/, 'SEQUENCE_OK')).join('\n');
  } finally { fs.rmSync(plain); }
};
const diaryState = database => {
  const r = spawnSync('psql', [`${BASE}/${database}`, '-X', '-Atq', '-v', 'ON_ERROR_STOP=1', '-f', path.join(ROOT, 'db/ops/backup-diary-state.sql')], {encoding:'utf8'});
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
};

const diaryActor = id => `set role authenticated; select set_config('request.jwt.claims','{"sub":"90510000-0000-0000-0000-0000000000${id}","role":"authenticated"}',false); select set_config('request.jwt.claim.sub','90510000-0000-0000-0000-0000000000${id}',false);`;
const diaryClub='90510000-0000-0000-0000-000000000001';
const diaryCamp='90510000-0000-0000-0000-000000000020';
const diaryPlayer='90510000-0000-0000-0000-000000000040';

test('0324 + 0240: encrypted archive restores actual owner registry, two immutable diary versions, audit, outbox and ACL', { skip: diarySkip }, () => {
  const f=freshDump('diary-history',DIARY);
  const expected=diaryMetadata(f);
  const ownerExpected=registryState(DIARY);
  assert.match(expected,/^PRESENT\|[0-9a-f]{64}\n/);
  assert.match(expected,/^publications\|2\|[0-9a-f]{64}$/m);
  assert.match(expected,/^snapshots\|2\|[0-9a-f]{64}$/m);
  assert.match(expected,/^audit\|7\|[0-9a-f]{64}$/m);
  assert.match(expected,/^outbox\|2\|[0-9a-f]{64}$/m);
  assert.equal(diaryState(DIARY),expected);
  assert.match(ownerExpected,/^PRESENT\|5\|[0-9a-f]{64}\|6\|[0-9a-f]{64}$/);
  const clear=clearCopy(f);
  try {
    const toc=spawnSync('pg_restore',['-l',clear],{encoding:'utf8'});
    assert.equal(toc.status,0,toc.stderr);
    assert.equal((toc.stdout.match(/ TABLE DATA diary /g)??[]).length,14);
    assert.doesNotMatch(toc.stdout,/ TABLE(?: DATA)? owner_private /);
  } finally {fs.rmSync(clear,{force:true});}
  const result=restore(f,{KEEP_RESTORE_DB:'1'});
  assert.equal(result.status,0,result.stdout+result.stderr);
  assert.match(result.stdout,/реестр прав владельца 0240, исходный аудит и закрытые права восстановлены/);
  assert.match(result.stdout,/история и закрытые права дневника 0324 восстановлены/);
  const [db]=ownLeftovers(); assert.ok(db);
  const scalar=sql=>psql(db,sql).split('\n').at(-1);
  try {
    assert.equal(registryState(db),ownerExpected,'owner grant registry and original public owner audit preserved exactly');
    assert.equal(diaryState(db),expected,'all diary rows and contract preserved exactly');
    assert.deepEqual(JSON.parse(scalar(`${diaryActor('11')} select public.owner_me()`)),{is_owner:true,club_ids:[diaryClub]});
    assert.equal(scalar(`${diaryActor('11')} select public.camp_diary_read('${diaryCamp}')->>'role'`),'owner');
    assert.equal(scalar(`${diaryActor('11')} select public.camp_diary_read('${diaryCamp}')->>'version'`),'2');
    assert.throws(()=>scalar(`${registryActor('11')} select public.camp_diary_read('${diaryCamp}')`),/forbidden/);
    assert.throws(()=>scalar(`${diaryActor('17')} select public.camp_diary_read('${diaryCamp}')`),/forbidden/);
    assert.equal(scalar(`${diaryActor('14')} select (public.camp_diary_family('${diaryCamp}')#>>'{children,0,results,0,value}')::numeric::int`),'4');
    assert.equal(scalar(`${diaryActor('14')} select jsonb_array_length(public.camp_diary_family('${diaryCamp}')->'children')`),'1');
    assert.equal(scalar(`${diaryActor('14')} select coalesce((public.camp_diary_family('${diaryCamp}')#>'{children,0,results,0}') ? 'average',false) or coalesce((public.camp_diary_family('${diaryCamp}')#>'{children,0,results,0}') ? 'best',false)`),'f');
    assert.throws(()=>scalar(`${diaryActor('14')} select public.camp_diary_read('${diaryCamp}')`),/forbidden/);
    assert.equal(scalar("select string_agg((results#>>'{0,value}')::numeric::int::text,',' order by version) from diary.snapshots"),'3,4');
    assert.throws(()=>scalar("update diary.snapshots set results='[]'"),/immutable diary history/);
    assert.equal(scalar("select has_schema_privilege('authenticated','diary','usage') or has_table_privilege('authenticated','diary.snapshots','select')"),'f');
    assert.equal(scalar("select (select case when is_called then last_value+1 else last_value end from diary.categories_seq_seq) > (select max(seq) from diary.categories)"),'t');
    assert.equal(scalar("select count(*) from diary.outbox"),'2');
    assert.equal(scalar("select count(*) from public.notifications where kind='camp_diary'"),'2');
    const pf=spawnSync('psql',[`${BASE}/${db}`,'-X','-Atq','-v','ON_ERROR_STOP=1','-f',path.join(ROOT,'db/ops/preflight.sql')],{encoding:'utf8'});
    assert.equal(pf.status,0,pf.stderr);
    assert.deepEqual(pf.stdout.split(/\r?\n/).filter(line=>line.startsWith('0324_camp_diary|')),['0324_camp_diary|t|APPLIED|']);
  } finally {psql('postgres',`drop database "${db}"`);}
});

test('0324: registry, public audit, and diary publication from one snapshot even with concurrent v3 publication', { skip: diarySkip }, () => {
  psql('postgres',`create database ${DIARY_CONCUR} template ${DIARY}`);diaryConcurCreated=true;
  const before=diaryState(DIARY_CONCUR),ownerBefore=registryState(DIARY_CONCUR);
  const shim=path.join(tmp,'diary-snapshot-shim');fs.mkdirSync(shim);
  const pgDump=spawnSync('bash',['-c','command -v pg_dump'],{encoding:'utf8'}).stdout.trim();
  fs.writeFileSync(path.join(shim,'pg_dump'),`#!/bin/bash
set -euo pipefail
for arg in "$@"; do
  if [[ "$arg" == --table=owner_private.grants ]]; then
    psql '${BASE}/${DIARY_CONCUR}' -Xq -v ON_ERROR_STOP=1 >&2 <<'SQL'
${diaryActor('11')}
select public.camp_diary_write('${diaryCamp}',(public.camp_diary_read('${diaryCamp}')->>'revision')::int,gen_random_uuid(),'correct','{"reason":"Synthetic concurrent correction"}');
select public.camp_diary_write('${diaryCamp}',(public.camp_diary_read('${diaryCamp}')->>'revision')::int,gen_random_uuid(),'publish','{"acknowledge_warnings":true}');
reset role;
update owner_private.grants set revoked_at=clock_timestamp(),revoked_by='Synthetic concurrent registry revoke' where id='02400000-0000-0000-0000-000000000021';
SQL
  fi
done
exec "${pgDump}" "$@"
`,{mode:0o755});
  try {
    const f=freshDump('diary-concurrent',DIARY_CONCUR,shim);
    assert.equal(diaryMetadata(f),before);
    assert.equal(psql(DIARY_CONCUR,"select count(*) from diary.publications"),'3');
    assert.match(registryState(DIARY_CONCUR),/^PRESENT\|5\|[0-9a-f]{64}\|7\|[0-9a-f]{64}$/);
    assert.notEqual(registryState(DIARY_CONCUR),ownerBefore);
    const r=restore(f,{KEEP_RESTORE_DB:'1'});assert.equal(r.status,0,r.stdout+r.stderr);
    const [db]=ownLeftovers();assert.ok(db);
    try {
      assert.equal(diaryState(db),before);
      assert.equal(registryState(db),ownerBefore);
      assert.equal(psql(db,"select count(*) from diary.publications"),'2');
      assert.equal(psql(db,"select count(*) from public.notifications where kind='camp_diary'"),'2');
      assert.equal(psql(db,"select count(*) from public.audit_log where entity='owner_grant' or action in ('owner_grant.insert','owner_grant.revoke')"),'6');
      assert.equal(psql(db,`${registryActor('11')} select public.owner_me()->>'is_owner'`).split('\n').at(-1),'true');
    } finally {psql('postgres',`drop database "${db}"`);}
  } finally {
    if(diaryConcurCreated){psql('postgres',`drop database "${DIARY_CONCUR}"`);diaryConcurCreated=false;}
  }
});

test('0324: missing/corrupt registry, or tampered diary hash, cannot report restore success', { skip: diarySkip }, () => {
  for(const kind of ['missing','corrupt','diary-wrong-hash']) {
    const f=freshDump('diary-dependency-'+kind,DIARY);
    if(kind==='missing') fs.rmSync(part(f,'ownergrants0240'));
    if(kind==='corrupt') fs.writeFileSync(part(f,'ownergrants0240'),'synthetic corrupt archive');
    if(kind==='diary-wrong-hash') replaceManifest(f,m=>m.replace(/^# diary0324_row: snapshots\|2\|[0-9a-f]{64}$/m,'# diary0324_row: snapshots|2|'+'0'.repeat(64)));
    const r=restore(f,{KEEP_RESTORE_DB:'1'});
    assert.equal(r.status,1,r.stdout+r.stderr);
    assert.doesNotMatch(r.stdout,/ПРОЙДЕНО/);
    assert.deepEqual(ownLeftovers(),[]);
  }
});
test('0324: partial ACL and missing diary manifest refuse backup/restore before success', { skip: diarySkip }, () => {
  psql(DIARY, 'grant select on diary.books to authenticated');
  try {
    const dir = path.join(tmp, 'diary-drift');
    const r = dump(dir, {}, undefined, DIARY);
    assert.equal(r.status,2,r.stdout+r.stderr);
    assert.match(r.stderr,/контур 0324 неполон/);
    assert.deepEqual(listFiles(dir),[]);
  } finally { psql(DIARY, 'revoke select on diary.books from authenticated'); }
  const f = freshDump('diary-undeclared', DIARY);
  replaceManifest(f, m => m.replace(/^# diary0324.*\n/gm,''));
  const r = restore(f);
  assert.equal(r.status,1,r.stdout+r.stderr);
  assert.match(r.stderr,/0324 без подтвержденного контура/);
  assert.deepEqual(ownLeftovers(),[]);
});

test('0324: soft disabled archive retains immutable history but cannot resume old outbox', { skip: diarySkip }, () => {
  const p = spawnSync('psql', [`${BASE}/${DIARY}`, '-X','-Atq','-v','ON_ERROR_STOP=1','-f',path.join(ROOT,'db/ops/rollback-0324-camp-diary.sql')],{encoding:'utf8'});
  assert.equal(p.status,0,p.stderr);
  const f = freshDump('diary-disabled', DIARY);
  const m = diaryMetadata(f);
  const r = restore(f,{KEEP_RESTORE_DB:'1'});assert.equal(r.status,0,r.stdout+r.stderr);
  const [db] = ownLeftovers();assert.ok(db);
  try {
    assert.equal(diaryState(db),m);
    assert.deepEqual(JSON.parse(psql(db,`${diaryActor('11')} select public.owner_me()`).split('\n').at(-1)),{is_owner:true,club_ids:[diaryClub]});
    assert.throws(()=>psql(db,`${diaryActor('11')} select public.camp_diary_read('${diaryCamp}')`),/permission denied/);
    assert.equal(psql(db,"select count(*) from diary.publications"),'2');
  } finally {psql('postgres',`drop database "${db}"`);}
  assert.match(m,/^DISABLED\|[0-9a-f]{64}/);
  assert.match(m,/^publications\|2\|/m);
  assert.match(m,/^outbox\|2\|/m);
  assert.equal(psql(DIARY,"select count(*) from public.notifications where kind='camp_diary' and state='pending'"),'0');
  const re = spawnSync('psql', [`${BASE}/${DIARY}`, '-X','-Atq','-v','ON_ERROR_STOP=1','-f',path.join(ROOT,'db/ops/resume-0324-camp-diary.sql')],{encoding:'utf8'});
  assert.equal(re.status,0,re.stderr);
  assert.match(diaryState(DIARY),/^PRESENT\|/);
  assert.equal(psql(DIARY,"select count(*) from public.notifications where kind='camp_diary' and state='pending'"),'0');
  assert.equal(psql(DIARY,"select count(*) from diary.publications"),'2');
});

test('#716: копия с ролями Supabase и схемой cron от расширения проходит на сервере без них', { skip }, () => {
  const db = `kickstart_it_supa_${rnd}`;
  const roles = ['supabase_admin', 'supabase_auth_admin', 'supabase_storage_admin', 'dashboard_user'];
  const mine = roles.filter(r => psql('postgres', `select count(*) from pg_roles where rolname='${r}'`) === '0');
  // Роли общие на весь сервер: удаляются только те, которых до теста не было.
  const dropMine = () => mine.forEach(r => psql('postgres', `drop role if exists ${r}`));
  let live = false;
  try {
    mine.forEach(r => psql('postgres', `create role ${r} nologin`));
    psql('postgres', `create database ${db} template ${SRC}`);
    live = true;
    // pg_cron на стенде нет. Схема cron, принадлежащая расширению, в дамп не входит, а права по умолчанию в ней входят: как в Supabase.
    psql(db, `
      create schema cron;
      alter extension plpgsql add schema cron;
      alter default privileges for role supabase_admin in schema cron grant all on tables to service_role;
      alter default privileges for role supabase_auth_admin in schema auth grant all on tables to dashboard_user;
      create table auth.witness_716(id int); insert into auth.witness_716 values (1),(2);
      grant all on schema auth to supabase_auth_admin, dashboard_user;
      grant select on auth.witness_716 to supabase_storage_admin;`);
    const f = freshDump('supabase-roles', db);
    psql('postgres', `drop database ${db}`);
    live = false;
    dropMine();
    const r = restore(f, { KEEP_RESTORE_DB: '1' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /ПРОЙДЕНО/);
    const [left] = ownLeftovers();
    try { assert.equal(psql(left, 'select count(*) from auth.witness_716'), '2'); }
    finally { psql('postgres', `drop database "${left}"`); }
    assert.equal(psql('postgres', `select count(*) from pg_roles where rolname = any('{${roles}}') and rolcanlogin`), '0');
  } finally {
    if (live) psql('postgres', `drop database if exists ${db}`);
    ownLeftovers().forEach(d => psql('postgres', `drop database "${d}"`));
    dropMine();
  }
});

test('#716: схема cron внутри архива восстанавливается без конфликта', { skip }, () => {
  psql(SRC, 'create schema cron; create table cron.witness(id int)');
  try {
    const r = restore(freshDump('cron-inside'));
    assert.equal(r.status, 0, r.stdout + r.stderr);
  } finally { psql(SRC, 'drop schema cron cascade'); }
});

test('#716: monthly пишет в свою папку, удаляет только свои комплекты старше 12 месяцев', { skip }, () => {
  const dir = path.join(tmp, 'monthly');
  const old = (sub, days) => {
    fs.mkdirSync(path.join(dir, sub), { recursive: true });
    for (const p of ['dump', 'manifest', 'waiver0351', 'ownergrants0240', 'private']) {
      const f = path.join(dir, sub, `kickstart-old${days}.${p}.age`);
      fs.writeFileSync(f, 'x');
      const t = Date.now() / 1000 - days * 86400;
      fs.utimesSync(f, t, t);
    }
  };
  old('monthly', 400); old('monthly', 340); old('daily', 400); old('premigration', 400);
  const r = dump(dir, { BACKUP_KIND: 'monthly' });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  const files = listFiles(dir);
  assert.equal(files.filter(f => f.startsWith('monthly') && f.includes('old400')).length, 0, files.join(','));
  assert.equal(files.filter(f => f.startsWith('monthly') && f.includes('old340')).length, 5);
  assert.equal(files.filter(f => f.startsWith('daily')).length, 5);
  assert.equal(files.filter(f => f.startsWith('premigration')).length, 5);
  assert.equal(files.filter(f => f.startsWith('weekly')).length, 0);
  assert.equal(files.filter(f => /^monthly.kickstart-\d{4}-/.test(f)).length, canonical ? 5 : 4);
});

// ---- Условия 14–17: зарплаты, расходы и касса в копии на компьютере владельца ----
test('условие 14–15, 17: закрытые таблицы восстанавливаются полностью, в прочие части не попадают', { skip }, () => {
  psql(SRC, `create table owner_private.finance_probe(id int primary key, camp uuid references public.camps(id), v text);
    insert into owner_private.finance_probe values (1, null, 'SECRET_SALARY'), (2, null, 'x')`);
  try {
    const f = freshDump('private-ok');
    const main = clearCopy(f);
    try {
      const toc = spawnSync('pg_restore', ['-l', main], { encoding: 'utf8' }).stdout;
      assert.doesNotMatch(toc, /finance_probe|salary_accruals|TABLE DATA owner_private/);
    } finally { fs.rmSync(main); }
    const m = clearCopy(part(f, 'manifest'));
    const text = fs.readFileSync(m, 'utf8');
    fs.rmSync(m);
    assert.match(text, /^# private: present$/m);
    assert.match(text, /^# private_row: owner_private\.finance_probe\|2\|[0-9a-f]{64}$/m);
    assert.match(text, /^# private_row: owner_private\.salary_accruals\|/m);
    assert.doesNotMatch(text, /SECRET_SALARY/);
    const r = restore(f, { KEEP_RESTORE_DB: 'full' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /ok - закрытые таблицы \(зарплаты, расходы, касса\) совпадают: \d+/);
    assert.doesNotMatch(r.stdout + r.stderr, /SECRET_SALARY/);
    const left = ownLeftovers();
    assert.equal(left.length, 1, left.join(','));
    try {
      assert.equal(psql(left[0], 'select v from owner_private.finance_probe where id=1'), 'SECRET_SALARY');
      const n = "select count(*) from pg_class where relnamespace='owner_private'::regnamespace and relkind='r'";
      assert.equal(psql(left[0], n), psql(SRC, n));
      const fn = "select count(*)||'|'||md5(string_agg(proname||md5(prosrc)||coalesce(proacl::text,''),',' order by oid::regprocedure::text collate \"C\")) from pg_proc where pronamespace='owner_private'::regnamespace";
      assert.equal(psql(left[0], fn), psql(SRC, fn));
      const trg = "select count(*) from pg_trigger t join pg_class c on c.oid=t.tgrelid where not t.tgisinternal and c.relnamespace in ('public'::regnamespace,'owner_private'::regnamespace)";
      assert.equal(psql(left[0], trg), psql(SRC, trg));
      for (const role of ['anon', 'authenticated', 'service_role']) assert.equal(psql(left[0], `select has_schema_privilege('${role}','owner_private','usage')`), 'f');
    } finally { psql('postgres', `drop database "${left[0]}"`); }
    bystandersIntact();
  } finally { psql(SRC, 'drop table owner_private.finance_probe'); }
});

test('условие 15: нет файла, повреждён, другая сумма, пропущенная таблица, стёртая запись: отказ', { skip }, () => {
  const good = freshDump('private-bad');
  const bad = { missing: /нет зашифрованных закрытых таблиц/, corrupt: /повреждён|не расшифровывается/, hash: /закрытые таблицы не совпали/, row: /закрытые таблицы не совпали/, undeclared: /в manifest нет записи/ };
  for (const [kind, message] of Object.entries(bad)) {
    const dir = path.join(tmp, `private-bad-${kind}`);
    fs.cpSync(path.dirname(good), dir, { recursive: true });
    const f = path.join(dir, path.basename(good));
    if (kind === 'missing') fs.rmSync(part(f, 'private'));
    if (kind === 'corrupt') fs.writeFileSync(part(f, 'private'), 'synthetic corrupt archive');
    if (kind === 'hash') replaceManifest(f, t => t.replace(/^(# private_row: owner_private\.grants\|\d+\|)[0-9a-f]{64}$/m, `$1${'0'.repeat(64)}`));
    if (kind === 'row') replaceManifest(f, t => t.replace(/^# private_row: owner_private\.expenses\|.*\n/m, ''));
    if (kind === 'undeclared') replaceManifest(f, t => t.replace(/^# private.*\n/gm, ''));
    const r = restore(f, { KEEP_RESTORE_DB: 'full' });
    assert.equal(r.status, 1, kind + r.stdout + r.stderr);
    assert.match(r.stderr, message, kind);
    assert.doesNotMatch(r.stdout, /ПРОЙДЕНО/);
    assert.deepEqual(ownLeftovers(), [], kind);
  }
});

test('условие 16: копия без закрытых таблиц проверяется и прямо говорит, что финансов в ней нет', { skip }, () => {
  const f = freshDump('private-legacy');
  fs.rmSync(part(f, 'private'));
  replaceManifest(f, t => t.replace(/^# private.*\n/gm, ''));
  const r = restore(f);
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.match(r.stdout, /зарплат, расходов и кассы в этой копии нет/);
});
