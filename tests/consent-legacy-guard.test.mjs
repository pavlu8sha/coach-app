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
const MIGRATION_DATA_ONLY = {
  '0186_points_legacy_off.sql': 3,
  '0199_link_guardian_cap.sql': 2,
  '0236_revoke_consent_idempotent.sql': 2,
  // 0380 changes only the explicit club check in decide_link; same two legacy references.
  '0380_club_isolation_players.sql': 2,
};

// 0316 observes the legacy field only to invalidate a previously confirmed
// private contact/ticket on change (including revoke/regrant ABA). It must not
// make that field an access predicate. Lock this exception to the exact
// reviewed trigger body and authorized contact RPC body, not just a count.
// R12 also observes authoritative child_links changes to scrub the same private
// source; a child-linked account cannot qualify as a manual parent contact.
// The canonical consent predicate and legacy-reference count remain unchanged.
const MANUAL_CONTACT_MIGRATION = '0316_manual_parent_telegram.sql';
const SOURCE_CHANGE_BODY = '441b96c4b8773cb487219672a6759254e7333b6e934e4cf4faf7dbc050d96236';
const CONTACT_BODY = '09923c2acaf2346d22b5d28bc4877086436ec323c027388fffb4486de6659eb1';
const CHANGE_CLAUSE = 'elsif (old.consent_version, old.consent_revoked_at) is distinct from (new.consent_version, new.consent_revoked_at) then\n      perform public.player_manual_telegram_advance(new.player_id, new.user_id, true, null);';
const digest = body => createHash('sha256').update(body).digest('hex');
function migrationLegacyAllowed(file, sql) {
  const matches = [...sql.matchAll(/consent_revoked_at/g)];
  if (file !== MANUAL_CONTACT_MIGRATION) return matches.length === (MIGRATION_DATA_ONLY[file] ?? 0);
  const normalized = sql.replace(/\r\n/g, '\n');
  const source = [...normalized.matchAll(/create function public\.player_manual_telegram_source_changed\(\)\s+returns trigger language plpgsql security definer set search_path = '' as \$\$([\s\S]*?)\$\$;/g)];
  const contact = [...normalized.matchAll(/create function public\.player_manual_telegram_contact\([^\n]*\)\s+returns jsonb language plpgsql security definer set search_path = '' as \$\$([\s\S]*?)\$\$;/g)];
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

test('0316: точное обнаружение изменений для очистки контакта, не проверка доступа', () => {
  const sql = fs.readFileSync(path.join(ROOT, 'db/migrations', MANUAL_CONTACT_MIGRATION), 'utf8');
  assert.ok(migrationLegacyAllowed(MANUAL_CONTACT_MIGRATION, sql));
  assert.equal(migrationLegacyAllowed(MANUAL_CONTACT_MIGRATION, sql + '\n-- consent_revoked_at\n'), false, 'extra reference is rejected');
  const moved = sql.replace(CHANGE_CLAUSE, 'elsif true then\n      perform public.player_manual_telegram_advance(new.player_id, new.user_id, true, null);')
    + '\n-- old.consent_revoked_at new.consent_revoked_at\n';
  assert.equal((moved.match(/consent_revoked_at/g) ?? []).length, 2);
  assert.equal(migrationLegacyAllowed(MANUAL_CONTACT_MIGRATION, moved), false, 'same count elsewhere is rejected');
  const changed = sql.replace('public.parent_access_ok(pg.user_id, pg.player_id)', 'true');
  assert.notEqual(changed, sql);
  assert.equal(migrationLegacyAllowed(MANUAL_CONTACT_MIGRATION, changed), false, 'canonical access predicate cannot be removed');
  const childPredicateRemoved = sql.replace('and not exists (select 1 from public.child_links cl where cl.user_id=pg.user_id)', 'and true');
  assert.notEqual(childPredicateRemoved, sql);
  assert.equal(migrationLegacyAllowed(MANUAL_CONTACT_MIGRATION, childPredicateRemoved), false, 'authoritative child identity exclusion cannot be removed');
  const childObserverRemoved = sql.replace("elsif tg_relid = 'public.child_links'::regclass then", 'elsif false then');
  assert.notEqual(childObserverRemoved, sql);
  assert.equal(migrationLegacyAllowed(MANUAL_CONTACT_MIGRATION, childObserverRemoved), false, 'child source invalidation cannot be bypassed');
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
