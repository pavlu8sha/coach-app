// #238 PR 2b: старое поле player_guardians.consent_revoked_at больше не условие доступа (условия приёмки С2, С3).
// С2: миграции после 0173 не возвращают его в функции (иначе правка любой функции вернёт старое правило доступа).
// С3: в клиенте оно встречается только в 8 известных выборках «моих детей»; их заменит шлюз согласия (PR 3).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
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

test('миграции после 0173 не содержат consent_revoked_at', () => {
  const dir = path.join(ROOT, 'db/migrations');
  const bad = fs.readdirSync(dir)
    .filter(f => /^\d{4}_.*\.sql$/.test(f) && Number(f.slice(0, 4)) > 173)
    .filter(f => (fs.readFileSync(path.join(dir, f), 'utf8').match(/consent_revoked_at/g) ?? []).length !== (MIGRATION_DATA_ONLY[f] ?? 0));
  assert.deepEqual(bad, [], `используйте parent_access_ok(user_id, player_id) вместо consent_revoked_at: ${bad.join(', ')}`);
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
