// #238 PR 2b: старое поле player_guardians.consent_revoked_at больше не условие доступа (условия приёмки С2, С3).
// С2: миграции после 0173 не возвращают его в функции (иначе правка любой функции вернёт старое правило доступа).
// С3: в клиенте оно встречается только в 8 известных выборках «моих детей»; их заменит шлюз согласия (PR 3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

// Исключения: поле выводится как данные, а не как условие доступа (файл: число вхождений, только точное совпадение).
// 0186 пересоздаёт export_my_data (тело 0173): поле отзыва показывается родителю в разделе children выгрузки, доступ по parent_access_ok.
// 0199 пересоздаёт decide_link (тело 0173): два вхождения в ветке «on conflict do update» — прежнее поведение для родителей вне новой модели; потолок опекунов считается через parent_access_ok.
// 0236 сохраняет прежнее поведение revoke_consent вне новой модели; оба вхождения проверяются отдельно ниже — только в legacy-ветке.
// 0380 пересоздаёт decide_link (тело 0199 без изменений, добавлена только проверка клуба): те же два вхождения.
const MIGRATION_DATA_ONLY = {
  '0186_points_legacy_off.sql': 3,
  '0199_link_guardian_cap.sql': 2,
  '0236_revoke_consent_idempotent.sql': 2,
  '0380_club_isolation_players.sql': 2,
};

// 0471 (#699) читает поле только чтобы заметить его изменение и стереть ручной контакт (в том числе отзыв и возврат).
// Условием доступа оно быть не должно, поэтому исключение привязано к точным проверенным телам двух функций, а не к числу вхождений.
const MANUAL_CONTACT_MIGRATION = '0471_manual_parent_telegram.sql';
const SOURCE_CHANGE_BODY = 'ddbf6c2d9727ab83725f392b8ee2d0defc08df5784037cb0d1ef4f8766400f91';
const CONTACT_BODY = '6172cb3479d23ca3be6a867237074faf2f9446ceebe1c064a6151e04339e8df0';
const CHANGE_CLAUSE = 'elsif (old.consent_version, old.consent_revoked_at) is distinct from (new.consent_version, new.consent_revoked_at) then\n      perform public.player_manual_telegram_advance(new.player_id, new.user_id, true, null);';
const digest = body => createHash('sha256').update(body).digest('hex');
function migrationLegacyAllowed(file, sql) {
  const matches = [...sql.matchAll(/consent_revoked_at/g)];
  if (file !== MANUAL_CONTACT_MIGRATION) return matches.length === (MIGRATION_DATA_ONLY[file] ?? 0);
  const normalized = sql.replace(/\r\n/g, '\n');
  const source = [...normalized.matchAll(/create (?:or replace )?function public\.player_manual_telegram_source_changed\(\)\s+returns trigger language plpgsql security definer set search_path = '' as \$\$([\s\S]*?)\$\$;/g)];
  const contact = [...normalized.matchAll(/create (?:or replace )?function public\.player_manual_telegram_contact\([^\n]*\)\s+returns jsonb language plpgsql security definer set search_path = '' as \$\$([\s\S]*?)\$\$;/g)];
  if (matches.length !== 2 || source.length !== 1 || contact.length !== 1) return false;
  const triggerBody = source[0][1];
  const contactBody = contact[0][1];
  return digest(triggerBody) === SOURCE_CHANGE_BODY
    && digest(contactBody) === CONTACT_BODY
    && triggerBody.split(CHANGE_CLAUSE).length === 2
    && (triggerBody.match(/consent_revoked_at/g) ?? []).length === 2
    && contactBody.includes('public.parent_access_ok(pg.user_id, pg.player_id)');
}

test('миграции после 0173 не возвращают consent_revoked_at как условие доступа', () => {
  const dir = path.join(ROOT, 'db/migrations');
  const bad = fs.readdirSync(dir)
    .filter(f => /^\d{4}_.*\.sql$/.test(f) && Number(f.slice(0, 4)) > 173)
    .filter(f => !migrationLegacyAllowed(f, fs.readFileSync(path.join(dir, f), 'utf8')));
  assert.deepEqual(bad, [], `используйте parent_access_ok(user_id, player_id) вместо consent_revoked_at: ${bad.join(', ')}`);
});

test('0471: точное обнаружение изменений для очистки контакта, не проверка доступа', () => {
  const sql = fs.readFileSync(path.join(ROOT, 'db/migrations', MANUAL_CONTACT_MIGRATION), 'utf8');
  assert.ok(migrationLegacyAllowed(MANUAL_CONTACT_MIGRATION, sql));
  assert.equal(migrationLegacyAllowed(MANUAL_CONTACT_MIGRATION, sql + '\n-- consent_revoked_at\n'), false, 'лишнее вхождение отклоняется');
  const moved = sql.replace(CHANGE_CLAUSE, 'elsif true then\n      perform public.player_manual_telegram_advance(new.player_id, new.user_id, true, null);')
    + '\n-- old.consent_revoked_at new.consent_revoked_at\n';
  assert.equal((moved.match(/consent_revoked_at/g) ?? []).length, 2);
  assert.equal(migrationLegacyAllowed(MANUAL_CONTACT_MIGRATION, moved), false, 'то же число вхождений в другом месте отклоняется');
  const changed = sql.replace('public.parent_access_ok(pg.user_id, pg.player_id)', 'true');
  assert.notEqual(changed, sql);
  assert.equal(migrationLegacyAllowed(MANUAL_CONTACT_MIGRATION, changed), false, 'проверку parent_access_ok убрать нельзя');
  assert.equal(migrationLegacyAllowed('9999_unexpected.sql', 'select consent_revoked_at;'), false);
});

test('0236: consent_revoked_at только в legacy-ветке revoke_consent', () => {
  const sql = fs.readFileSync(path.join(ROOT, 'db/migrations/0236_revoke_consent_idempotent.sql'), 'utf8');
  const fn = /create or replace function (?:public\.)?revoke_consent/.exec(sql);
  assert.ok(fn, 'в 0236 не найдена функция revoke_consent');
  const fnAt = fn.index;
  const bodyAt = sql.indexOf('begin', fnAt);
  const bodyEnd = sql.indexOf('$$;', bodyAt);
  assert.notEqual(bodyEnd, -1, 'не найден конец функции revoke_consent');
  const body = sql.slice(bodyAt, bodyEnd);

  const elseMatch = /\n\s*else\s*\n/.exec(body);
  assert.ok(elseMatch, 'в revoke_consent не найдена legacy-ветка else');
  const endIfAt = body.indexOf('end if;', elseMatch.index);
  assert.notEqual(endIfAt, -1, 'не найден конец legacy-ветки');
  const legacyAt = elseMatch.index;
  const occurrences = [...body.matchAll(/consent_revoked_at/g)].map(m => m.index);

  assert.equal(occurrences.length, 2);
  assert.ok(occurrences.every(i => i > legacyAt && i < endIfAt),
    'consent_revoked_at в 0236 разрешён только внутри legacy-ветки revoke_consent');
});

// Известные места (файл: число вхождений). Список только сокращается.
const CLIENT_ALLOWED = {
  'web/src/App.tsx': 1,
  'web/src/screens/ParentCalendar.tsx': 1,
  'web/src/screens/Home.tsx': 1,
  'web/src/screens/Schedule.tsx': 1,
  'web/src/screens/Matches.tsx': 1,
  'web/src/screens/Payments.tsx': 1,
  'web/src/screens/Booking.tsx': 1,
  'web/src/screens/MyKids.tsx': 1,
};

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.(ts|tsx)$/.test(e.name)) out.push(p);
  }
  return out;
}

test('клиент: consent_revoked_at только в известных местах', () => {
  const found = {};
  for (const f of walk(path.join(ROOT, 'web/src'))) {
    const n = (fs.readFileSync(f, 'utf8').match(/consent_revoked_at/g) ?? []).length;
    if (n) found[path.relative(ROOT, f).split(path.sep).join('/')] = n;
  }
  const extra = Object.entries(found).filter(([f, n]) => n > (CLIENT_ALLOWED[f] ?? 0)).map(([f, n]) => `${f}: ${n}`);
  assert.deepEqual(extra, [], 'новое условие доступа по consent_revoked_at в клиенте');
});
