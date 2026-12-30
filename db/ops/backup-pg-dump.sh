#!/usr/bin/env bash
# Логический дамп боевой БД Supabase (REL-01). Только чтение: pg_dump и select, ничего не меняет.
# Условия приёмки: db/ops/BACKUP_ACCEPTANCE.md. Инструкция: db/ops/BACKUP.md.
#
# Переменные (их можно положить в файл BACKUP_ENV_FILE, по умолчанию ~/.config/kickstart/backup.env, права 600):
#   SUPABASE_DB_URL  строка подключения: Supabase → Connect → Session pooler, порт 5432. Не коммитить, не присылать в чат.
#   AGE_RECIPIENT    публичный ключ age (age1...). Обязателен всегда: незашифрованная копия не пишется ни при каких настройках.
#   BACKUP_DIR       каталог копий, по умолчанию ~/kickstart-backups. Внутри репозитория запрещён.
#   BACKUP_KIND      daily (по умолчанию: ротация 14 дней, воскресенье дублируется в weekly/)
#                    или premigration (перед миграцией: папка premigration/, без ротации)
#                    или monthly (копия вне Supabase: папка monthly/, хранится 12 месяцев).
#   KEEP_DAILY       сколько дней хранить daily, по умолчанию 14.
#   KEEP_WEEKLY      сколько недель хранить weekly, по умолчанию 8.
#   KEEP_MONTHLY     сколько месяцев хранить monthly, по умолчанию 12.
#   PG_BIN           каталог с pg_dump, psql, pg_restore, если их нет в PATH.
set -euo pipefail

die() { echo "ОШИБКА: $*" >&2; exit 2; }

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"

ENV_FILE="${BACKUP_ENV_FILE:-$HOME/.config/kickstart/backup.env}"
if [ -f "$ENV_FILE" ]; then
  mode="$(stat -c %a "$ENV_FILE" 2>/dev/null || stat -f %Lp "$ENV_FILE")"
  case "$mode" in 600|400) ;; *) die "файл $ENV_FILE должен иметь права 600 (chmod 600 $ENV_FILE)";; esac
  set -a; . "$ENV_FILE"; set +a
fi

pgtool() { if [ -n "${PG_BIN:-}" ]; then echo "$PG_BIN/$1"; else echo "$1"; fi; }
PG_DUMP="$(pgtool pg_dump)"; PSQL="$(pgtool psql)"; PG_RESTORE="$(pgtool pg_restore)"
# shellcheck source=backup-waiver-common.sh
. "$SCRIPT_DIR/backup-waiver-common.sh"
# shellcheck source=backup-owner-grants-common.sh
. "$SCRIPT_DIR/backup-owner-grants-common.sh"
# shellcheck source=backup-diary-common.sh
. "$SCRIPT_DIR/backup-diary-common.sh"

hash_file() {  # hash_file <путь>: печатает «<sha256>  <имя файла>»
  local d b; d="$(dirname "$1")"; b="$(basename "$1")"
  if command -v sha256sum >/dev/null 2>&1; then (cd "$d" && sha256sum "$b"); else (cd "$d" && shasum -a 256 "$b"); fi
}

# ---- 1. Проверки до подключения к базе ----
# Шифрование обязательно. Отключить его нечем: открытый дамп существует только во временной папке
# с правами 700 и удаляется при любом завершении скрипта.
if [ -n "${ALLOW_PLAIN+x}" ]; then
  die "ALLOW_PLAIN не поддерживается: копия всегда шифруется. Уберите ALLOW_PLAIN из окружения и backup.env"
fi
[ -n "${AGE_RECIPIENT:-}" ] || die "AGE_RECIPIENT не задан: копия не пишется без шифрования (см. db/ops/BACKUP.md, раздел «Настройка»)"
[[ "$AGE_RECIPIENT" =~ ^age1[02-9ac-hj-np-z]{58}$ ]] || die "AGE_RECIPIENT не похож на публичный ключ age (age1 и 58 символов)"
command -v age >/dev/null 2>&1 || die "нет age (установите пакет age)"
[ -n "${SUPABASE_DB_URL:-}" ] || die "SUPABASE_DB_URL не задан (см. db/ops/BACKUP.md, раздел «Настройка»)"
command -v "$PG_DUMP" >/dev/null 2>&1 || die "нет pg_dump (установите клиент PostgreSQL или задайте PG_BIN)"
command -v "$PSQL" >/dev/null 2>&1 || die "нет psql"
command -v "$PG_RESTORE" >/dev/null 2>&1 || die "нет pg_restore"

BACKUP_KIND="${BACKUP_KIND:-daily}"
case "$BACKUP_KIND" in daily|premigration|monthly) ;; *) die "BACKUP_KIND: daily, premigration или monthly";; esac
KEEP_DAILY="${KEEP_DAILY:-14}"
KEEP_WEEKLY="${KEEP_WEEKLY:-8}"
KEEP_MONTHLY="${KEEP_MONTHLY:-12}"

BACKUP_DIR="${BACKUP_DIR:-$HOME/kickstart-backups}"
case "$BACKUP_DIR" in /*) ;; *) BACKUP_DIR="$PWD/$BACKUP_DIR";; esac
case "$BACKUP_DIR/" in "$REPO_ROOT/"*) die "BACKUP_DIR внутри репозитория ($BACKUP_DIR). Выберите папку вне git-копии";; esac
mkdir -p "$BACKUP_DIR"
BACKUP_DIR="$(cd "$BACKUP_DIR" && pwd -P)"
case "$BACKUP_DIR/" in "$REPO_ROOT/"*) die "BACKUP_DIR внутри репозитория ($BACKUP_DIR). Выберите папку вне git-копии";; esac

# ---- 2. Версии: pg_dump не может быть старше сервера ----
client_major="$("$PG_DUMP" --version | grep -oE '[0-9]+' | head -1)"
server_num="$("$PSQL" "$SUPABASE_DB_URL" -X -Atq -c 'show server_version_num')" \
  || die "нет подключения к БД (проверьте SUPABASE_DB_URL и сеть)"
server_major=$((server_num / 10000))
if [ "$client_major" -lt "$server_major" ]; then
  die "pg_dump $client_major старше сервера $server_major: установите клиент PostgreSQL $server_major или новее"
fi

# ---- 3. Дамп в приватную временную папку (вне BACKUP_DIR) ----
ts="$(date +%Y-%m-%d_%H%M)"
case "$BACKUP_KIND" in premigration|monthly) sub="$BACKUP_KIND";; *) sub=daily;; esac
dest_dir="$BACKUP_DIR/$sub"
mkdir -p "$dest_dir"
base="$dest_dir/kickstart-$ts"
name="kickstart-$ts"
umask 077
lock="$dest_dir/.$name.lock"
mkdir "$lock" 2>/dev/null || die "копия $name уже создается"
work=""
snapshot_pid=""
publishing=0
committed=0
weekly_lock=""
weekly_base=""
weekly_publishing=0
weekly_committed=0
parts=(private.age waiver0351.age ownergrants0240.age manifest.age dump.age)
cleanup() {
  if [ -n "$snapshot_pid" ]; then exec 3>&-; wait "$snapshot_pid" 2>/dev/null || true; fi
  if [ -n "$work" ]; then rm -rf -- "$work"; fi
  for part in "${parts[@]}"; do
    if [ "$publishing" = 1 ]; then
      rm -f -- "$base.$part.partial"
      if [ "$committed" = 0 ]; then rm -f -- "$base.$part"; fi
    fi
    if [ "$weekly_publishing" = 1 ]; then
      rm -f -- "$weekly_base.$part.partial"
      if [ "$weekly_committed" = 0 ]; then rm -f -- "$weekly_base.$part"; fi
    fi
  done
  rmdir "$lock"
  if [ -n "$weekly_lock" ]; then rmdir "$weekly_lock"; fi
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
for part in "${parts[@]}"; do
  for file in "$base.$part" "$base.$part.partial"; do
    [ ! -e "$file" ] && [ ! -L "$file" ] || die "файл уже существует: $file (подождите минуту и запустите снова)"
  done
done
work="$(mktemp -d "${TMPDIR:-/tmp}/kickstart-dump.XXXXXX")"
chmod 700 "$work"
plain="$work/$name.dump"
waiver_dump="$work/$name.waiver0351"
owner_dump="$work/$name.ownergrants0240"
private_dump="$work/$name.private"

# Один read-only снимок для публичных флагов оплаты, приватных записей и manifest.
# Экспортирующее соединение живет до конца всех читающих транзакций.
mkfifo "$work/snapshot.in" "$work/snapshot.out"
PGCONNECT_TIMEOUT="${PGCONNECT_TIMEOUT:-10}" "$PSQL" "$SUPABASE_DB_URL" -X -Atqw -v ON_ERROR_STOP=1 \
  <"$work/snapshot.in" >"$work/snapshot.out" &
snapshot_pid=$!
exec 3>"$work/snapshot.in"
exec 4<"$work/snapshot.out"
printf 'begin isolation level repeatable read read only;\nselect pg_export_snapshot();\n' >&3
IFS= read -r snapshot <&4 || die "не удалось получить единый снимок базы"
exec 4<&-
[[ "$snapshot" =~ ^[0-9a-fA-F]+-[0-9a-fA-F]+-[0-9]+$ ]] || die "неожиданный идентификатор снимка базы"
cat >"$work/import-snapshot.sql" <<'SQL'
begin isolation level repeatable read read only;
set transaction snapshot :'backup_snapshot';
SQL
snapshot_sql() {
  "$PSQL" "$SUPABASE_DB_URL" -X -Atqw -v ON_ERROR_STOP=1 -v backup_snapshot="$snapshot" \
    -f "$work/import-snapshot.sql" -f "$1" -c commit
}

owner_state="$(snapshot_sql "$SCRIPT_DIR/backup-owner-grants-state.sql" 2>"$work/owner-state.log")" \
  || die "не удалось проверить реестр прав 0240; копия не записана"
owner_status=absent
case "$owner_state" in
  ABSENT) ;;
  PRESENT\|*)
    owner_rows="${owner_state#PRESENT|}"
    valid_owner_rows "$owner_rows" || die "неверный формат контрольных сумм реестра 0240"
    owner_status=present
    "$PG_DUMP" "$SUPABASE_DB_URL" --snapshot="$snapshot" --format=custom --no-owner --compress=6 --lock-wait-timeout=15000 \
      --strict-names --table=owner_private.grants -f "$owner_dump" \
      || die "не удалось снять разрешенный реестр прав 0240; копия не записана"
    owner_toc_ok "$owner_dump" || die "оглавление реестра 0240 не совпало с разрешенным составом"
    owner_sha_line="$(hash_file "$owner_dump")"; owner_sha="${owner_sha_line%% *}"
    owner_helper_sha_line="$(hash_file "$SCRIPT_DIR/backup-owner-grants-helpers.sql")"; owner_helper_sha="${owner_helper_sha_line%% *}"
    ;;
  *) die "реестр прав 0240 неполон или его права/состав изменены; копия не записана" ;;
esac

waiver_state="$(snapshot_sql "$SCRIPT_DIR/backup-waiver-state.sql")" \
  || die "не удалось проверить безопасный контур 0351; копия не записана"
waiver_status=absent
case "$waiver_state" in
  ABSENT) ;;
  PRESENT\|*)
    waiver_rows="${waiver_state#PRESENT|}"
    valid_waiver_rows "$waiver_rows" || die "неверный формат счетчиков контура 0351; копия не записана"
    waiver_status=present
    "$PG_DUMP" "$SUPABASE_DB_URL" --snapshot="$snapshot" --format=custom --no-owner --compress=6 --lock-wait-timeout=15000 \
      --strict-names --table=owner_private.extra_waivers --table=owner_private.own_visit_waivers \
      --table=owner_private.service_waiver_audit -f "$waiver_dump" \
      || die "не удалось снять разрешенные приватные записи 0351; копия не записана"
    waiver_toc_ok "$waiver_dump" || die "оглавление компонента 0351 не совпало с разрешенным составом"
    waiver_sha_line="$(hash_file "$waiver_dump")"
    waiver_sha="${waiver_sha_line%% *}"
    helper_sha_line="$(hash_file "$SCRIPT_DIR/backup-waiver-helpers.sql")"
    helper_sha="${helper_sha_line%% *}"
    ;;
  *) die "контур 0351 неполон, не согласован с публичным состоянием или его права изменены; копия не записана" ;;
esac

diary_state="$(snapshot_sql "$SCRIPT_DIR/backup-diary-state.sql" 2>"$work/diary-state.log")" \
  || die "не удалось проверить контур 0324; копия не записана"
diary_state_valid "$diary_state" || die "контур 0324 неполон или его права/состав изменены; копия не записана"
diary_args=()
if [ "$diary_state" != ABSENT ]; then
  [ "$owner_status" = present ] || die "дневник 0324 требует полного реестра прав 0240"
  diary_args=(-n diary)
fi
echo "pg_dump: схемы public, auth, storage, cron, snap_* и разрешенный контур 0324 при наличии → $base.dump.age"
"$PG_DUMP" "$SUPABASE_DB_URL" --snapshot="$snapshot" --format=custom --no-owner --compress=6 --lock-wait-timeout=15000 \
  -n public -n auth -n storage -n cron -n 'snap_*' "${diary_args[@]}" -f "$plain" \
  || die "pg_dump завершился с ошибкой; копия не записана"
"$PG_RESTORE" -l "$plain" >"$work/main.toc" || die "pg_restore -l не читает дамп; копия не записана"
[ -s "$plain" ] || die "дамп пустой"
if [ "$diary_state" = ABSENT ]; then
  if diary_toc_marker "$work/main.toc"; then die "архив содержит 0324 без подтвержденного контура"; fi
else
  diary_toc_ok "$work/main.toc" || die "архив не содержит полного контура 0324"
fi
if waiver_main_private_schema "$work/main.toc"; then die "публичный дамп неожиданно содержит закрытую схему"; fi
if owner_main_markers "$work/main.toc"; then
  [ "$owner_status" = present ] || die "публичный дамп содержит 0240, но реестр прав отсутствует"
else
  [ "$owner_status" = absent ] || die "публичный дамп не содержит обязательный контур 0240"
fi
if waiver_main_markers "$work/main.toc"; then
  [ "$waiver_status" = present ] || die "в публичном дампе есть 0351, но закрытая часть отсутствует"
else
  [ "$waiver_status" = absent ] || die "публичный дамп не содержит обязательный контур 0351"
fi

# Закрытые схемы целиком: зарплаты, расходы, касса (решение владельца 2026-12-28). Отдельный файл, основной архив их не содержит.
printf '%s\n' "select nspname from pg_namespace where nspname in ('owner_private','club_settings_private','calendar_private') order by 1;" >"$work/private-schemas.sql"
private_schemas="$(snapshot_sql "$work/private-schemas.sql")" || die "не удалось прочитать список закрытых схем; копия не записана"
private_status=absent
if [ -n "$private_schemas" ]; then
  private_status=present
  private_args=()
  while IFS= read -r schema; do private_args+=(-n "$schema"); done <<<"$private_schemas"
  "$PG_DUMP" "$SUPABASE_DB_URL" --snapshot="$snapshot" --format=custom --no-owner --compress=6 --lock-wait-timeout=15000 \
    "${private_args[@]}" -f "$private_dump" || die "не удалось снять закрытые таблицы; копия не записана"
  "$PG_RESTORE" -l "$private_dump" >/dev/null || die "pg_restore -l не читает закрытые таблицы; копия не записана"
  snapshot_sql "$SCRIPT_DIR/backup-private-state.sql" >"$work/private.rows" 2>"$work/private-state.log" \
    || die "не сняты контрольные суммы закрытых таблиц; копия не записана"
  private_sha_line="$(hash_file "$private_dump")"; private_sha="${private_sha_line%% *}"
fi

# ---- 4. Сверяемый manifest из того же снимка ----
sha_line="$(hash_file "$plain")"
sha="${sha_line%% *}"
{
  echo "# kickstart backup manifest"
  echo "# created: $(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "# kind: $BACKUP_KIND"
  echo "# server_major: $server_major"
  echo "# dump: $name.dump"
  echo "# sha256: $sha"
  diary_manifest_write "$diary_state"
  echo "# ownergrants0240: $owner_status"
  if [ "$owner_status" = present ]; then
    echo "# ownergrants0240_sha256: $owner_sha"
    echo "# ownergrants0240_rows: $owner_rows"
    echo "# ownergrants0240_helpers_sha256: $owner_helper_sha"
  fi
  echo "# waiver0351: $waiver_status"
  if [ "$waiver_status" = present ]; then
    echo "# waiver0351_sha256: $waiver_sha"
    echo "# waiver0351_rows: $waiver_rows"
    echo "# waiver0351_helpers_sha256: $helper_sha"
  fi
  echo "# private: $private_status"
  if [ "$private_status" = present ]; then
    echo "# private_sha256: $private_sha"
    sed 's/^/# private_row: /' "$work/private.rows"
  fi
  snapshot_sql "$SCRIPT_DIR/backup-manifest-counts.sql" \
    || die "не сняты счетчики строк для manifest"
} > "$work/$name.manifest"
printf 'rollback;\n' >&3
exec 3>&-
wait "$snapshot_pid" || die "ошибка экспортированного снимка; копия не записана"
snapshot_pid=""

# ---- 5. Шифрование (age): в BACKUP_DIR попадают только зашифрованные файлы ----
is_age() { [ -s "$1" ] && [ "$(head -c 21 "$1")" = "age-encryption.org/v1" ]; }
publishing=1
age -r "$AGE_RECIPIENT" -o "$base.dump.age.partial" "$plain" || die "age не зашифровал дамп; копия не записана"
age -r "$AGE_RECIPIENT" -o "$base.manifest.age.partial" "$work/$name.manifest" || die "age не зашифровал manifest; копия не записана"
is_age "$base.dump.age.partial" || die "зашифрованный дамп не в формате age; копия не записана"
is_age "$base.manifest.age.partial" || die "зашифрованный manifest не в формате age; копия не записана"
if [ "$waiver_status" = present ]; then
  age -r "$AGE_RECIPIENT" -o "$base.waiver0351.age.partial" "$waiver_dump" \
    || die "age не зашифровал разрешенные записи 0351; копия не записана"
  is_age "$base.waiver0351.age.partial" || die "компонент 0351 не в формате age; копия не записана"
fi
if [ "$owner_status" = present ]; then
  age -r "$AGE_RECIPIENT" -o "$base.ownergrants0240.age.partial" "$owner_dump" \
    || die "age не зашифровал реестр прав 0240; копия не записана"
  is_age "$base.ownergrants0240.age.partial" || die "реестр 0240 не в формате age; копия не записана"
fi
if [ "$private_status" = present ]; then
  age -r "$AGE_RECIPIENT" -o "$base.private.age.partial" "$private_dump" \
    || die "age не зашифровал закрытые таблицы; копия не записана"
  is_age "$base.private.age.partial" || die "закрытые таблицы не в формате age; копия не записана"
  mv "$base.private.age.partial" "$base.private.age"
fi
if [ "$waiver_status" = present ]; then mv "$base.waiver0351.age.partial" "$base.waiver0351.age"; fi
if [ "$owner_status" = present ]; then mv "$base.ownergrants0240.age.partial" "$base.ownergrants0240.age"; fi
mv "$base.manifest.age.partial" "$base.manifest.age"
mv "$base.dump.age.partial" "$base.dump.age"
committed=1
final="$base.dump.age"

# ---- 6. Дневные/недельные/ежемесячные части удаляются как один комплект по возрасту .dump.age ----
rotate() {
  local dir="$1" days="$2" marker snap_base
  while IFS= read -r -d '' marker; do
    snap_base="${marker%.dump.age}"
    echo "$marker"
    rm -f -- "$marker" "$snap_base.manifest.age" "$snap_base.waiver0351.age" "$snap_base.ownergrants0240.age" "$snap_base.private.age"
  done < <(find "$dir" -maxdepth 1 -type f -name 'kickstart-*.dump.age' -mtime +"$days" -print0)
}
if [ "$BACKUP_KIND" = monthly ]; then
  rotate "$dest_dir" $((KEEP_MONTHLY * 31))
fi
if [ "$BACKUP_KIND" = daily ]; then
  rotate "$dest_dir" "$KEEP_DAILY"
  if [ "$(date +%u)" = 7 ]; then
    mkdir -p "$BACKUP_DIR/weekly"
    weekly_base="$BACKUP_DIR/weekly/$name"
    lock_candidate="$BACKUP_DIR/weekly/.$name.lock"
    mkdir "$lock_candidate" 2>/dev/null || die "воскресный комплект уже создается"
    weekly_lock="$lock_candidate"
    for part in "${parts[@]}"; do
      for file in "$weekly_base.$part" "$weekly_base.$part.partial"; do
        [ ! -e "$file" ] && [ ! -L "$file" ] || die "воскресный комплект уже существует: $file"
      done
    done
    for part in manifest.age dump.age; do
      [ -s "$base.$part" ] || die "дневной компонент отсутствует, воскресный комплект не записан"
    done
    if [ "$waiver_status" = present ]; then
      [ -s "$base.waiver0351.age" ] || die "дневной компонент 0351 отсутствует, воскресный комплект не записан"
    fi
    if [ "$owner_status" = present ]; then
      [ -s "$base.ownergrants0240.age" ] || die "дневной реестр 0240 отсутствует, воскресный комплект не записан"
    fi
    if [ "$private_status" = present ]; then
      [ -s "$base.private.age" ] || die "дневной файл закрытых таблиц отсутствует, воскресный комплект не записан"
    fi
    weekly_publishing=1
    for part in "${parts[@]}"; do
      if [ -f "$base.$part" ]; then cp -p "$base.$part" "$weekly_base.$part.partial"; fi
    done
    for part in "${parts[@]}"; do
      if [ -f "$weekly_base.$part.partial" ]; then mv "$weekly_base.$part.partial" "$weekly_base.$part"; fi
    done
    weekly_committed=1
    echo "воскресная копия: $BACKUP_DIR/weekly"
    rotate "$BACKUP_DIR/weekly" $((KEEP_WEEKLY * 7))
  fi
fi

echo "OK: $final"
echo "sha256 (открытого дампа): $sha"
echo "Проверка восстановления: db/ops/backup-restore-check.sh \"$final\""
