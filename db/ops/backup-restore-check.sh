#!/usr/bin/env bash
# Проверка восстановления дампа (REL-01). Восстанавливает ТОЛЬКО в локальный PostgreSQL, не в Supabase.
# Условия приёмки: db/ops/BACKUP_ACCEPTANCE.md. Инструкция: db/ops/BACKUP.md.
#
# Использование: db/ops/backup-restore-check.sh <kickstart-ГГГГ-ММ-ДД_ЧЧММ.dump.age>
# Рядом должен лежать .manifest.age из backup-pg-dump.sh.
#
# Переменные:
#   TEST_PG_URL      локальный сервер БЕЗ имени базы, например postgresql://postgres@localhost:5432
#                    Адреса Supabase отвергаются.
#   AGE_IDENTITY     файл с приватным ключом age. Хранить вне репозитория.
#   KEEP_RESTORE_DB=1  не удалять восстановленную базу после проверки (имя печатается).
#   KEEP_RESTORE_DB=full  оставить полную базу, вместе с зарплатами, расходами и кассой.
#
# База для проверки всегда новая: kickstart_restore_check_<время>_<случайное>. Существующие базы скрипт
# не удаляет и не перезаписывает: удаляется только база, созданная этим запуском и помеченная его меткой.
#   PG_BIN           каталог с psql и pg_restore, если их нет в PATH.
#
# Код выхода: 0 — всё совпало; 1 — ошибка восстановления или расхождение счётчиков; 2 — неверный запуск.
set -euo pipefail

die() { echo "ОШИБКА: $*" >&2; exit 2; }
fail() { echo "НЕ ПРОЙДЕНО: $*" >&2; exit 1; }

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

pgtool() { if [ -n "${PG_BIN:-}" ]; then echo "$PG_BIN/$1"; else echo "$1"; fi; }
PSQL="$(pgtool psql)"; PG_RESTORE="$(pgtool pg_restore)"
# shellcheck source=backup-waiver-common.sh
. "$SCRIPT_DIR/backup-waiver-common.sh"
# shellcheck source=backup-owner-grants-common.sh
. "$SCRIPT_DIR/backup-owner-grants-common.sh"
# shellcheck source=backup-diary-common.sh
. "$SCRIPT_DIR/backup-diary-common.sh"

hash_file() {
  local d b; d="$(dirname "$1")"; b="$(basename "$1")"
  if command -v sha256sum >/dev/null 2>&1; then (cd "$d" && sha256sum "$b"); else (cd "$d" && shasum -a 256 "$b"); fi
}

src="${1:-}"
[ -n "$src" ] && [ -f "$src" ] || die "укажите файл дампа: backup-restore-check.sh <файл.dump.age>"
case "$src" in *.dump.age) ;; *) die "нужен зашифрованный дамп .dump.age из backup-pg-dump.sh";; esac
[ -n "${TEST_PG_URL:-}" ] || die "TEST_PG_URL не задан (локальный PostgreSQL, например postgresql://postgres@localhost:5432)"
case "$TEST_PG_URL" in
  *supabase*|*pooler*) die "TEST_PG_URL указывает на Supabase. Проверка восстановления идёт только в локальной базе";;
esac
local_re='^postgres(ql)?://([^@/]*@)?(localhost|127\.0\.0\.1|\[::1\])(:[0-9]+)?$'
[[ "$TEST_PG_URL" =~ $local_re ]] || die "TEST_PG_URL должен указывать на localhost без имени базы"
command -v "$PSQL" >/dev/null 2>&1 || die "нет psql"
command -v "$PG_RESTORE" >/dev/null 2>&1 || die "нет pg_restore (версия должна быть не ниже версии дампа)"

work="$(mktemp -d "${TMPDIR:-/tmp}/kickstart-restore.XXXXXX")"
chmod 700 "$work"
run_id="$(date +%Y%m%d_%H%M%S)_$(od -An -N3 -tx1 /dev/urandom | tr -d ' \n')"
DB="kickstart_restore_check_$run_id"
MARK="kickstart restore check $run_id"
FULLDB="${DB}_full"
created=0
full_created=0
passed=0
drop_own_db() {
  # Удаляем только свою базу: созданную этим запуском и с нашей меткой в комментарии.
  local DB="$1"
  local c
  c="$("$PSQL" "$TEST_PG_URL/postgres" -X -Atq -c "select shobj_description(oid, 'pg_database') from pg_database where datname = '$DB'" 2>/dev/null || true)"
  if [ "$c" = "$MARK" ]; then
    "$PSQL" "$TEST_PG_URL/postgres" -X -q -c "drop database \"$DB\"" >/dev/null 2>&1 || echo "не удалось удалить $DB, удалите вручную" >&2
  else
    echo "база $DB не удалена: метка не совпала" >&2
  fi
}
cleanup() {
  rm -rf -- "$work"
  if [ "$created" = 1 ]; then
    if [ "$passed" = 1 ] && [ "${KEEP_RESTORE_DB:-0}" = 1 ]; then echo "база оставлена: $DB (KEEP_RESTORE_DB=1)" >&2
    else drop_own_db "$DB"; fi
  fi
  if [ "$full_created" = 1 ]; then
    if [ "$passed" = 1 ] && [ "${KEEP_RESTORE_DB:-0}" = full ]; then echo "полная база оставлена: $FULLDB (KEEP_RESTORE_DB=full)" >&2
    else drop_own_db "$FULLDB"; fi
  fi
}
trap cleanup EXIT
started=$(date +%s)

# ---- 1. Расшифровка и поиск manifest ----
dir="$(cd "$(dirname "$src")" && pwd)"
name="$(basename "$src")"
stem="${name%.dump.age}"
[ -n "${AGE_IDENTITY:-}" ] || die "нужен AGE_IDENTITY (файл с приватным ключом age)"
command -v age >/dev/null 2>&1 || die "нет age"
dump="$work/$stem.dump"
age -d -i "$AGE_IDENTITY" -o "$dump" "$src" 2>/dev/null || fail "$name не расшифровывается этим ключом (AGE_IDENTITY) или повреждён"
[ -f "$dir/$stem.manifest.age" ] || fail "нет $stem.manifest.age рядом с дампом"
age -d -i "$AGE_IDENTITY" -o "$work/$stem.manifest" "$dir/$stem.manifest.age" 2>/dev/null \
  || fail "manifest не расшифровывается этим ключом или повреждён"
mf="$work/$stem.manifest"
[ -f "$mf" ] || fail "нет manifest для $name"

# ---- 2. Целостность и читаемость ----
expected_sha="$(manifest_field sha256 "$mf")" || fail "повтор поля sha256 в manifest"
[[ "$expected_sha" =~ ^[0-9a-f]{64}$ ]] || fail "в manifest нет корректной строки sha256"
actual_sha="$(hash_file "$dump" | awk '{print $1}')"
[ "$expected_sha" = "$actual_sha" ] || fail "контрольная сумма дампа не совпадает с manifest"
echo "ok - sha256 совпадает с manifest"
"$PG_RESTORE" -l "$dump" >"$work/main.toc" || fail "pg_restore -l не читает дамп"
echo "ok - оглавление дампа читается"

# Присутствие 0351 определяется самим публичным архивом, не добросовестностью manifest.
waiver_status="$(manifest_field waiver0351 "$mf")" || fail "повтор поля waiver0351 в manifest"
waiver_meta="$(grep -Ec '^# waiver0351([_:[:space:]]|$)' "$mf" || true)"
waiver_sidecar="$dir/$stem.waiver0351.age"
waiver_dump="$work/$stem.waiver0351"
helpers="$SCRIPT_DIR/backup-waiver-helpers.sql"
if waiver_main_private_schema "$work/main.toc"; then fail "публичный архив неожиданно содержит закрытую схему"; fi
case "$waiver_status" in
  present)
    [ "$waiver_meta" = 4 ] || fail "неполные метаданные компонента 0351"
    waiver_main_markers "$work/main.toc" || fail "компонент 0351 объявлен, но в публичном архиве нет 0351"
    waiver_sha="$(manifest_field waiver0351_sha256 "$mf")" || fail "повтор sha256 компонента 0351"
    waiver_rows="$(manifest_field waiver0351_rows "$mf")" || fail "повтор счетчиков компонента 0351"
    helper_sha="$(manifest_field waiver0351_helpers_sha256 "$mf")" || fail "повтор sha256 помощников 0351"
    [[ "$waiver_sha" =~ ^[0-9a-f]{64}$ && "$helper_sha" =~ ^[0-9a-f]{64}$ ]] \
      && valid_waiver_rows "$waiver_rows" || fail "неверные метаданные компонента 0351"
    [ -f "$waiver_sidecar" ] || fail "нет зашифрованного компонента 0351 рядом с дампом"
    [ "$(hash_file "$helpers" | awk '{print $1}')" = "$helper_sha" ] \
      || fail "не совпадает утвержденная версия помощников компонента 0351"
    age -d -i "$AGE_IDENTITY" -o "$waiver_dump" "$waiver_sidecar" 2>/dev/null \
      || fail "компонент 0351 поврежден или не расшифровывается"
    [ "$(hash_file "$waiver_dump" | awk '{print $1}')" = "$waiver_sha" ] \
      || fail "контрольная сумма компонента 0351 не совпадает с manifest"
    waiver_toc_ok "$waiver_dump" || fail "оглавление компонента 0351 выходит за разрешенный состав"
    ;;
  ""|absent)
    if waiver_main_markers "$work/main.toc"; then fail "публичный дамп содержит 0351, но закрытая часть не подтверждена"; fi
    if [ -z "$waiver_status" ]; then expected_waiver_meta=0; else expected_waiver_meta=1; fi
    [ "$waiver_meta" = "$expected_waiver_meta" ] && [ ! -e "$waiver_sidecar" ] && [ ! -L "$waiver_sidecar" ] \
      || fail "manifest и состав комплекта 0351 не совпадают"
    ;;
  *) fail "неизвестный формат компонента 0351" ;;
esac

# The public owner_me marker proves that a legacy archive after 0240 is incomplete without the registry.
owner_status="$(manifest_field ownergrants0240 "$mf")" || fail "повтор поля ownergrants0240 в manifest"
owner_meta="$(grep -Ec '^# ownergrants0240([_:[:space:]]|$)' "$mf" || true)"
owner_sidecar="$dir/$stem.ownergrants0240.age"
owner_dump="$work/$stem.ownergrants0240"
owner_helpers="$SCRIPT_DIR/backup-owner-grants-helpers.sql"
case "$owner_status" in
  present)
    [ "$owner_meta" = 4 ] || fail "неполные метаданные реестра 0240"
    owner_main_markers "$work/main.toc" || fail "реестр 0240 объявлен, но в публичном архиве нет 0240"
    owner_sha="$(manifest_field ownergrants0240_sha256 "$mf")" || fail "повтор sha256 реестра 0240"
    owner_rows="$(manifest_field ownergrants0240_rows "$mf")" || fail "повтор контрольных сумм реестра 0240"
    owner_helper_sha="$(manifest_field ownergrants0240_helpers_sha256 "$mf")" || fail "повтор sha256 помощников 0240"
    [[ "$owner_sha" =~ ^[0-9a-f]{64}$ && "$owner_helper_sha" =~ ^[0-9a-f]{64}$ ]] \
      && valid_owner_rows "$owner_rows" || fail "неверные метаданные реестра 0240"
    [ -f "$owner_sidecar" ] && [ ! -L "$owner_sidecar" ] || fail "нет зашифрованного реестра 0240 рядом с дампом"
    [ "$(hash_file "$owner_helpers" | awk '{print $1}')" = "$owner_helper_sha" ] \
      || fail "не совпадает утвержденная версия помощников 0240"
    age -d -i "$AGE_IDENTITY" -o "$owner_dump" "$owner_sidecar" 2>/dev/null \
      || fail "реестр 0240 поврежден или не расшифровывается"
    [ "$(hash_file "$owner_dump" | awk '{print $1}')" = "$owner_sha" ] \
      || fail "контрольная сумма реестра 0240 не совпадает с manifest"
    owner_toc_ok "$owner_dump" || fail "оглавление реестра 0240 выходит за разрешенный состав"
    ;;
  ""|absent)
    if owner_main_markers "$work/main.toc"; then fail "публичный архив содержит 0240, но реестр прав не подтвержден"; fi
    if [ -z "$owner_status" ]; then expected_owner_meta=0; else expected_owner_meta=1; fi
    [ "$owner_meta" = "$expected_owner_meta" ] && [ ! -e "$owner_sidecar" ] && [ ! -L "$owner_sidecar" ] \
      || fail "manifest и состав реестра 0240 не совпадают"
    ;;
  *) fail "неизвестный формат реестра 0240" ;;
esac

# A legacy archive without diary metadata must not contain any part of diary.
diary_expected="$(diary_manifest_read "$mf")" || fail "неверные метаданные контура 0324"
diary_state_valid "$diary_expected" || fail "неполные метаданные контура 0324"
if [ "$diary_expected" = ABSENT ]; then
  if diary_toc_marker "$work/main.toc"; then fail "архив содержит 0324 без подтвержденного контура"; fi
else
  diary_toc_ok "$work/main.toc" || fail "архив не содержит полного контура 0324"
  [ "$owner_status" = present ] || fail "дневник 0324 требует полного реестра прав 0240"
fi

# Закрытые схемы целиком (зарплаты, расходы, касса).
private_status="$(manifest_field private "$mf")" || fail "повтор поля private в manifest"
private_sidecar="$dir/$stem.private.age"
private_dump="$work/$stem.private"
grep '^# private_row: ' "$mf" | sed 's/^# private_row: //' >"$work/private.expected" || true
case "$private_status" in
  present)
    private_sha="$(manifest_field private_sha256 "$mf")" || fail "повтор sha256 закрытых таблиц в manifest"
    [ -f "$private_sidecar" ] && [ ! -L "$private_sidecar" ] || fail "нет зашифрованных закрытых таблиц (.private.age) рядом с дампом"
    age -d -i "$AGE_IDENTITY" -o "$private_dump" "$private_sidecar" 2>/dev/null \
      || fail "файл закрытых таблиц повреждён или не расшифровывается"
    [ "$(hash_file "$private_dump" | awk '{print $1}')" = "$private_sha" ] \
      || fail "контрольная сумма закрытых таблиц не совпадает с manifest"
    ;;
  ""|absent)
    [ ! -e "$private_sidecar" ] && [ ! -L "$private_sidecar" ] && [ ! -s "$work/private.expected" ] \
      || fail "файл закрытых таблиц есть, но в manifest нет записи о нём"
    ;;
  *) fail "неизвестный формат записи о закрытых таблицах" ;;
esac

# ---- 3. Восстановление в локальную базу ----
new_check_db() {
"$PSQL" "$TEST_PG_URL/postgres" -X -q -v ON_ERROR_STOP=1 \
  -c "create database \"$DB\"" || die "не удалось создать новую базу $DB (существующие базы не трогаются)"
if [ "$DB" = "$FULLDB" ]; then full_created=1; else created=1; fi
"$PSQL" "$TEST_PG_URL/postgres" -X -q -v ON_ERROR_STOP=1 -c "comment on database \"$DB\" is '$MARK'"
# Роли, которые Supabase создаёт сама. Без них GRANT из дампа падает.
"$PSQL" "$TEST_PG_URL/$DB" -X -q -v ON_ERROR_STOP=1 <<'SQL'
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
  -- Служебные роли: на них ссылаются права схем auth и storage в копии с настоящего Supabase.
  if not exists (select 1 from pg_roles where rolname = 'supabase_admin') then create role supabase_admin nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then create role supabase_auth_admin nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'supabase_storage_admin') then create role supabase_storage_admin nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'dashboard_user') then create role dashboard_user nologin; end if;
end $$;
-- Схема public, которую создаёт сама база, мешает CREATE SCHEMA из дампа. База проверочная: убираем, дамп создаст свою.
drop schema public cascade;
SQL
# Схему cron в Supabase создаёт расширение pg_cron: самой схемы в дампе нет, а права по умолчанию для неё есть.
if ! grep -qE ' SCHEMA - cron ' "$work/main.toc"; then
  "$PSQL" "$TEST_PG_URL/$DB" -X -q -v ON_ERROR_STOP=1 -c 'create schema cron' || fail "не удалось создать пустую схему cron"
fi
}
new_check_db

localdb="$TEST_PG_URL/$DB"
if [ "$waiver_status" = present ] || [ "$owner_status" = present ]; then
  # Both private companions use the same fresh owner_private schema. Data loads
  # before installing post-data triggers, preserving original public audit rows.
  restore_section() {
    "$PG_RESTORE" --no-owner --single-transaction --exit-on-error --section="$1" \
      --dbname="$localdb" "$2" >"$work/restore-section.log" 2>&1 \
      || fail "восстановление закрытого компонента остановлено на стадии $1"
  }
  restore_section pre-data "$dump"
  "$PSQL" "$localdb" -X -q -1 -v ON_ERROR_STOP=1 \
    -c 'create schema owner_private; revoke all on schema owner_private from public, anon, authenticated, service_role' \
    >"$work/restore-schema.log" 2>&1 || fail "не удалось создать закрытую схему"
  if [ "$owner_status" = present ]; then
    restore_section pre-data "$owner_dump"
    "$PSQL" "$localdb" -X -q -1 -v ON_ERROR_STOP=1 -f "$owner_helpers" >"$work/restore-owner-helpers.log" 2>&1 \
      || fail "не установились точные помощники реестра 0240"
  fi
  if [ "$waiver_status" = present ]; then
    restore_section pre-data "$waiver_dump"
    "$PSQL" "$localdb" -X -q -1 -v ON_ERROR_STOP=1 -f "$helpers" >"$work/restore-helpers.log" 2>&1 \
      || fail "не установились точные помощники 0351"
  fi
  restore_section data "$dump"
  if [ "$owner_status" = present ]; then restore_section data "$owner_dump"; fi
  if [ "$waiver_status" = present ]; then restore_section data "$waiver_dump"; fi
  restore_section post-data "$dump"
  if [ "$owner_status" = present ]; then restore_section post-data "$owner_dump"; fi
  if [ "$waiver_status" = present ]; then restore_section post-data "$waiver_dump"; fi
  expected_tables=0
  expected_helpers=0
  if [ "$owner_status" = present ]; then expected_tables=$((expected_tables+1)); expected_helpers=$((expected_helpers+5)); fi
  if [ "$waiver_status" = present ]; then expected_tables=$((expected_tables+3)); expected_helpers=$((expected_helpers+2)); fi
  private_scope="$("$PSQL" "$localdb" -X -Atq -v ON_ERROR_STOP=1 -c "select
    (select count(*) from pg_class where relnamespace='owner_private'::regnamespace and relkind not in ('i','I'))=$expected_tables
    and (select count(*) from pg_proc where pronamespace='owner_private'::regnamespace)=$expected_helpers
    and not exists(select 1 from pg_type where typnamespace='owner_private'::regnamespace
       and (typrelid=0 and typelem=0))")" || fail "не удалось проверить область восстановленной закрытой схемы"
  [ "$private_scope" = t ] || fail "восстановленная закрытая схема содержит непредусмотренные объекты"
else
  log="$work/restore.log"
  set +e
  "$PG_RESTORE" --no-owner --dbname="$TEST_PG_URL/$DB" --verbose "$dump" >"$work/restore.out" 2>"$log"
  rc=$?
  set -e
  errors="$(grep -c 'error:' "$log" || true)"
  if [ "$rc" -ne 0 ] || [ "$errors" -ne 0 ]; then
    echo "--- первые ошибки восстановления ($errors):" >&2
    grep 'error:' "$log" | head -20 >&2 || true
    fail "pg_restore: код $rc, ошибок $errors"
  fi
  echo "ok - pg_restore без ошибок"
fi

# Verify both components even if absent. Partial legacy markers are refused.
waiver_restored="$("$PSQL" "$localdb" -X -Atq -v ON_ERROR_STOP=1 -f "$SCRIPT_DIR/backup-waiver-state.sql" 2>"$work/restore-waiver-state.log")" \
  || fail "не удалось проверить восстановленный контур 0351"
if [ "$waiver_status" = present ]; then
  [ "$waiver_restored" = "PRESENT|$waiver_rows" ] \
    || fail "восстановленные счетчики, согласованность или права контура 0351 не совпали"
  echo "ok - приватные записи, аудит, согласованность и закрытые права 0351 восстановлены"
else
  [ "$waiver_restored" = ABSENT ] || fail "в восстановленном архиве есть признаки 0351 без закрытого компонента"
fi
owner_restored="$("$PSQL" "$localdb" -X -Atq -v ON_ERROR_STOP=1 -f "$SCRIPT_DIR/backup-owner-grants-state.sql" 2>"$work/restore-owner-state.log")" \
  || fail "не удалось проверить восстановленный реестр 0240"
if [ "$owner_status" = present ]; then
  [ "$owner_restored" = "PRESENT|$owner_rows" ] \
    || fail "контрольные суммы реестра прав, аудита или закрытые права 0240 не совпали"
  echo "ok - реестр прав владельца 0240, исходный аудит и закрытые права восстановлены"
else
  [ "$owner_restored" = ABSENT ] || fail "в восстановленном архиве есть признаки реестра 0240 без закрытого компонента"
fi

diary_restored="$("$PSQL" "$localdb" -X -Atq -v ON_ERROR_STOP=1 -f "$SCRIPT_DIR/backup-diary-state.sql" 2>"$work/restore-diary-state.log")" \
  || fail "не удалось проверить восстановленный контур 0324"
diary_state_valid "$diary_restored" || fail "восстановленный контур 0324 неполон или его права изменены"
[ "$diary_restored" = "$diary_expected" ] || fail "контрольные суммы, состав или права дневника 0324 не совпадают"
if [ "$diary_expected" != ABSENT ]; then echo "ok - история и закрытые права дневника 0324 восстановлены"; fi

# ---- 4. Сверка счётчиков строк с manifest ----
"$PSQL" "$TEST_PG_URL/$DB" -X -Atq -f "$SCRIPT_DIR/backup-manifest-counts.sql" | sort > "$work/restored.counts"
grep -v '^#' "$mf" | grep '|' | sort > "$work/expected.counts"
if ! diff "$work/expected.counts" "$work/restored.counts" > "$work/diff.txt"; then
  cat "$work/diff.txt" >&2
  fail "счётчики строк не совпадают с manifest (строки «<» из manifest, «>» после восстановления)"
fi
echo "ok - счётчики строк совпадают по $(wc -l < "$work/expected.counts" | tr -d ' ') таблицам"

# ---- 5. Тот же preflight, что владелец запускает на боевой базе ----
pf="$("$PSQL" "$TEST_PG_URL/$DB" -X -Atq -v ON_ERROR_STOP=1 -f "$REPO_ROOT/db/ops/preflight.sql")" \
  || fail "preflight.sql не выполняется на восстановленной базе"
# 0047 и 0052 показываются как f даже на полной базе (их признаки перекрыты поздними миграциями, см. scripts/run-db-tests.sh).
not_applied="$(echo "$pf" | grep '|f$' | grep -vE '^(0047_ind_no_autobook|0052_ind_change_type)\|f$' || true)"
echo "ok - preflight.sql выполняется; миграций со статусом «не применена» в дампе: $(echo -n "$not_applied" | grep -c '' || true)"
if [ -n "$not_applied" ]; then echo "$not_applied" | sed 's/^/   не применено: /'; fi

# ---- 6. Полный комплект во второй базе: основной архив вместе с закрытыми схемами ----
if [ "$private_status" = present ]; then
  main_db="$DB"; DB="$FULLDB"; new_check_db; DB="$main_db"
  for section in pre-data data post-data; do
    for archive in "$dump" "$private_dump"; do
      "$PG_RESTORE" --no-owner --single-transaction --exit-on-error --section="$section" \
        --dbname="$TEST_PG_URL/$FULLDB" "$archive" >"$work/restore-full.log" 2>&1 \
        || fail "восстановление полного комплекта с закрытыми таблицами остановлено на стадии $section"
    done
  done
  "$PSQL" "$TEST_PG_URL/$FULLDB" -X -Atq -v ON_ERROR_STOP=1 -f "$SCRIPT_DIR/backup-private-state.sql" \
    >"$work/private.restored" 2>"$work/private-state.log" || fail "не удалось сверить закрытые таблицы"
  # В вывод идут только имена таблиц.
  if ! diff "$work/private.expected" "$work/private.restored" >"$work/private.diff"; then
    sed -n 's/^[<>] \([^|]*\)|.*/   \1/p' "$work/private.diff" | sort -u >&2
    fail "закрытые таблицы не совпали с manifest"
  fi
  echo "ok - закрытые таблицы (зарплаты, расходы, касса) совпадают: $(wc -l <"$work/private.expected" | tr -d ' ')"
else
  echo "внимание: зарплат, расходов и кассы в этой копии нет (снята старым скриптом)"
fi

elapsed=$(( $(date +%s) - started ))
echo "время проверки: ${elapsed} с (для RTO: восстановление на боевом объёме займёт больше, см. db/ops/BACKUP.md)"

echo "тестовая база этого запуска: $DB (удаляется при выходе, KEEP_RESTORE_DB=1 оставит её)"
passed=1
echo "ПРОЙДЕНО: $name"
