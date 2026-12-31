#!/usr/bin/env bash
# #914 A2.1: пакет scripts/make-apply-bundle.sh, собранный из настоящего вывода db/ops/preflight.sql, применяется к временной
# локальной PostgreSQL без правок, даёт ту же схему и данные, что миграции по одной, и при ошибке внутри откатывается целиком.
# Условия: docs/MIGRATION_BUNDLE_APPLY_ACCEPTANCE.md. Запуск из scripts/run-db-tests.sh (DB_NAME, PSQL оттуда) или отдельно:
#   PGUSER=postgres db/tests/migration_bundle_apply.sh       BUNDLE_FROM=0250 — другой длинный диапазон (по умолчанию 0200).
set -uo pipefail
cd "$(dirname "$0")/../.."
PREFIX="${DB_NAME:-kickstart_test}_bndl_$$"
PSQL="${PSQL:-psql}"
FROM_LONG="${BUNDLE_FROM:-0200}"
# shellcheck source=../../scripts/lib/local-db-guard.sh
. scripts/lib/local-db-guard.sh
local_db_guard "$PSQL" || exit 2
case "$PSQL" in
  psql|psql\ *) PG_DUMP="pg_dump${PSQL#psql}" ;;
  *) echo "Отказ: PSQL должен начинаться с psql, чтобы pg_dump получил те же параметры подключения ($PSQL)" >&2; exit 2 ;;
esac
local_db_guard "$PG_DUMP" || exit 2
[[ "$FROM_LONG" =~ ^[0-9]{4}$ ]] || { echo "BUNDLE_FROM должен быть четырёхзначным номером" >&2; exit 2; }

fail=0; ok() { echo "ok - $1"; }; bad() { echo "not ok - $1"; fail=1; }
T=$(mktemp -d "${TMPDIR:-/tmp}/bundle914.XXXXXX")
created=()
cleanup() {
  local d
  for d in "${created[@]}"; do $PSQL -X -q -d postgres -c "drop database if exists \"$d\"" >/dev/null 2>&1 || echo "не удалось удалить $d" >&2; done
  rm -rf "$T"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# База создаётся только новой: существующую с тем же именем тест не трогает и падает.
mkdb() {  # $1 имя, $2 шаблон (необязательно)
  if $PSQL -X -q -d postgres -c "create database \"$1\"${2:+ template \"$2\"}" >/dev/null 2>"$T/mkdb.err"; then
    created+=("$1")
  else
    bad "не удалось создать временную базу $1: $(head -2 "$T/mkdb.err")"; return 1
  fi
}
q() { local db=$1; shift; $PSQL -X -q -At -v ON_ERROR_STOP=1 -d "$db" "$@"; }
num() { local n=${1##*/}; echo "${n:0:4}"; }
latest=$(num "$(LC_ALL=C ls db/migrations/[0-9][0-9][0-9][0-9]_*.sql | tail -1)")
today=$(date -u +%F)

# Снимок для сравнения: схема целиком; данные с заменой отметок времени этого запуска (now() в миграциях).
snapshot() {  # $1 база, $2 файл-префикс
  $PG_DUMP --schema-only -d "$1" 2>"$2.schema.err" | grep -vE '^\\(un)?restrict ' > "$2.schema" || return 1
  $PG_DUMP --data-only -d "$1" 2>"$2.data.err" | grep -vE '^\\(un)?restrict ' \
    | sed -E "s/(${today}|$(date -u -d "$today -1 day" +%F)) [0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?([+-][0-9]{2}(:[0-9]{2})?)?/<время запуска>/g" > "$2.data" || return 1
  q "$1" -f db/ops/preflight.sql > "$2.preflight" 2>"$2.preflight.err" || return 1
  q "$1" -f db/ops/postcheck.sql > "$2.postcheck" 2>"$2.postcheck.err" || return 1
  q "$1" -c "select count(*) from pg_proc where pronamespace = 'public'::regnamespace" > "$2.nproc"
}
same() {  # $1 описание, $2 $3 файлы
  if cmp -s "$2" "$3"; then return 0; fi
  echo "# различие ($1):"; diff "$2" "$3" | head -20 | sed 's/^/#   /'; return 1
}

scenario() {  # $1 метка, $2 FROM, $3 supabase|plain, $4 atomic|-
  local label=$1 from=$2 privs=$3 atomic=$4 s="$T/$1" base="${PREFIX}_$1"
  mkdir -p "$s"
  echo "# сценарий $label: диапазон $from–$latest, привилегии по умолчанию: $privs"
  mkdb "$base" || return
  q "$base" -f db/tests/setup_local.sql >/dev/null || { bad "$label: setup_local.sql"; return; }
  if [ "$privs" = supabase ]; then
    q "$base" -c "alter default privileges in schema public grant execute on functions to anon, authenticated, service_role" \
              -c "alter default privileges in schema public grant all on tables to anon, authenticated, service_role" \
              -c "alter default privileges in schema public grant all on sequences to anon, authenticated, service_role" || { bad "$label: привилегии по умолчанию"; return; }
  fi
  local f n
  for f in db/migrations/[0-9][0-9][0-9][0-9]_*.sql; do
    n=$(num "$f"); (( 10#$n < 10#$from )) || continue
    q "$base" -f "$f" >/dev/null 2>"$s/base.err" || { bad "$label: исходная база, миграция $f: $(head -3 "$s/base.err")"; return; }
    if [ "$n" = 0001 ]; then
      q "$base" -c "insert into public.clubs (id, name) values ('00000000-0000-0000-0000-0000000914a2', 'Синтетический клуб #914')" >/dev/null || { bad "$label: синтетический клуб"; return; }
    fi
  done

  # 1. Настоящий вывод preflight.sql на исходной базе (как в run-db-tests.sh и в CSV), без правок.
  q "$base" -f db/ops/preflight.sql > "$s/preflight.txt" 2>"$s/preflight.err" || { bad "$label: preflight.sql на исходной базе: $(head -3 "$s/preflight.err")"; return; }
  $PSQL -X -q --csv -v ON_ERROR_STOP=1 -d "$base" -f db/ops/preflight.sql > "$s/preflight.csv" 2>>"$s/preflight.err" || { bad "$label: preflight.sql в CSV"; return; }
  local rows notap
  rows=$(grep -cE '^[0-9]{4}_' "$s/preflight.txt"); notap=$(grep -cE '^[0-9]{4}_[^|]*\|[tf]\|NOT_APPLIED\|' "$s/preflight.txt")
  echo "# preflight: строк $rows, NOT_APPLIED $notap"

  # 2. Пакет — stdout make-apply-bundle.sh как есть.
  if ! scripts/make-apply-bundle.sh "$from" "$s/preflight.txt" > "$s/bundle.sql" 2>"$s/bundle.err"; then
    bad "$label: make-apply-bundle.sh $from отказал: $(cat "$s/bundle.err")"; return
  fi
  # #1207: сверяем полный вывод, включая заголовок и итоговую строку psql.
  $PSQL -X -q -v ON_ERROR_STOP=1 -d "$base" -f db/ops/preflight.sql > "$s/preflight.aligned" 2>>"$s/preflight.err" || { bad "$label: preflight в psql"; return; }
  $PSQL -X -q -A -F $'\t' -v ON_ERROR_STOP=1 -d "$base" -f db/ops/preflight.sql > "$s/preflight.tsv" 2>>"$s/preflight.err" || { bad "$label: preflight в TSV"; return; }
  {
    echo '| migration | applied | status | note |'
    echo '|---|---|---|---|'
    sed 's/|/ | /g; s/^/| /; s/$/ |/' "$s/preflight.txt"
  } > "$s/preflight.md"
  local format
  for format in csv tsv aligned md; do
    if scripts/make-apply-bundle.sh "$from" "$s/preflight.$format" > "$s/bundle_$format.sql" 2>"$s/$format.err" &&
       cmp -s "$s/bundle.sql" "$s/bundle_$format.sql"; then
      ok "$label: preflight -At и $format дают один и тот же пакет"
    else bad "$label: пакет из $format отличается или не собран: $(cat "$s/$format.err")"; fi
  done
  local expect_headers got_headers
  expect_headers=$(for f in db/migrations/[0-9][0-9][0-9][0-9]_*.sql; do n=$(num "$f"); (( 10#$n >= 10#$from )) && echo "-- ===== ${f##*/} ====="; done)
  got_headers=$(grep -E '^-- ===== [0-9]{4}_.*\.sql =====$' "$s/bundle.sql")
  if [ "$(grep -cxF 'begin;' "$s/bundle.sql")" = 1 ] && [ "$(grep -cxF 'commit;' "$s/bundle.sql")" = 1 ] && [ "$expect_headers" = "$got_headers" ]; then
    ok "$label: пакет $(wc -l < "$s/bundle.sql") строк, одна транзакция, миграций $(printf '%s\n' "$got_headers" | grep -c .) ($from–$latest)"
  else bad "$label: состав пакета (begin/commit/заголовки миграций)"; fi

  snapshot "$base" "$s/base" || { bad "$label: снимок исходной базы"; return; }

  # 3. Пакет на копии исходной базы, остановка на первой ошибке.
  local A="${base}_a" B="${base}_b"
  mkdb "$A" "$base" && mkdb "$B" "$base" || return
  if $PSQL -X -q -v ON_ERROR_STOP=1 -d "$A" -f "$s/bundle.sql" >"$s/a.log" 2>&1; then
    ok "$label: пакет применён (psql -v ON_ERROR_STOP=1 -f, код 0)"
  else bad "$label: пакет не применился: $(grep -m3 -E 'ERROR|ОШИБКА' "$s/a.log")"; return; fi

  # 4. Те же миграции по одной на второй копии.
  for f in db/migrations/[0-9][0-9][0-9][0-9]_*.sql; do
    n=$(num "$f"); (( 10#$n >= 10#$from )) || continue
    q "$B" -f "$f" >/dev/null 2>"$s/b.err" || { bad "$label: поочерёдно, миграция $f: $(head -3 "$s/b.err")"; return; }
  done
  snapshot "$A" "$s/a" && snapshot "$B" "$s/b" || { bad "$label: снимок баз после применения"; return; }

  local bad_pf
  # С пустой базы клуба нет: строка 0224 (версия правил для каждого клуба) честно NOT_APPLIED, как в run-db-tests.sh.
  local skip224=""; [ "$from" = 0001 ] && skip224=0224_points_rules_match_rating
  bad_pf=$(awk -F'|' -v skip="$skip224" '$1 ~ /^[0-9]{4}_/ && $3 != "APPLIED" && $3 != "SUPERSEDED" && $1 != skip' "$s/a.preflight")
  [ -z "$bad_pf" ] && ok "$label: после пакета preflight: только APPLIED/SUPERSEDED ($(grep -c '|APPLIED|' "$s/a.preflight") APPLIED)" \
    || { echo "$bad_pf" | sed 's/^/#   /'; bad "$label: после пакета в preflight есть NOT_APPLIED/UNKNOWN"; }
  same "схема" "$s/a.schema" "$s/b.schema" && ok "$label: схема после пакета = схеме после миграций по одной ($(wc -l < "$s/a.schema") строк pg_dump)" || bad "$label: схема после пакета отличается"
  same "данные" "$s/a.data" "$s/b.data" && ok "$label: данные после пакета = данным после миграций по одной (без отметок времени)" || bad "$label: данные после пакета отличаются"
  same "preflight" "$s/a.preflight" "$s/b.preflight" && ok "$label: вывод preflight.sql совпадает" || bad "$label: вывод preflight.sql отличается"
  same "postcheck" "$s/a.postcheck" "$s/b.postcheck" && ok "$label: вывод postcheck.sql совпадает ($(grep -c '|f$' "$s/a.postcheck") строк ok = false на обеих)" || bad "$label: вывод postcheck.sql отличается"

  # #1208: на полной базе каждая строка postcheck.sql даёт ok = true. Известное отличие чистой базы с привилегиями Supabase:
  # у гостя остаётся EXECUTE на can_see_team (0180 не снимала его намеренно; в проде его нет), и строка 0247 красная.
  # Имя строки причину не доказывает: в 0247 два условия. Поэтому сначала красной может быть только она, а после снятия
  # ровно этой выдачи обязаны быть зелёными все строки, включая 0247.
  local pc_expected="" pc_false fix_acl="revoke execute on function public.can_see_team(uuid,text) from anon"
  [ "$privs" = supabase ] && pc_expected="0247 пачка 1"
  pc_red() { awk -F'|' 'NF != 5 || $NF != "t" { sub(/:.*/, "", $1); print $1 }' "$1"; }
  pc_false=$(pc_red "$s/a.postcheck")
  if [ -s "$s/a.postcheck" ] && [ "$pc_false" = "$pc_expected" ]; then ok "$label: postcheck до снятия выдачи: красные строки только ожидаемые (${pc_expected:-нет})"
  else echo "$pc_false" | sed 's/^/#   /'; bad "$label: postcheck: строки ok = false не совпали с ожидаемыми (${pc_expected:-ни одной})"; fi
  if q "$A" -c "$fix_acl" >/dev/null && q "$A" -f db/ops/postcheck.sql > "$s/a_fixed.postcheck" && [ -s "$s/a_fixed.postcheck" ] && [ -z "$(pc_red "$s/a_fixed.postcheck")" ]; then
    ok "$label: postcheck без выдачи can_see_team гостю: все $(grep -c . "$s/a_fixed.postcheck") строк ok = true"
  else pc_red "$s/a_fixed.postcheck" | sed 's/^/#   /'; bad "$label: postcheck: красное не объясняется выдачей can_see_team гостю"; fi

  # 5. Сравнение не пустое: изменение одной функции видно.
  q "$B" -c "alter function public.is_admin() security invoker" >/dev/null
  $PG_DUMP --schema-only -d "$B" 2>/dev/null | grep -vE '^\\(un)?restrict ' > "$s/b2.schema"
  cmp -s "$s/a.schema" "$s/b2.schema" && bad "$label: сравнение схем не заметило изменённую функцию" || ok "$label: сравнение схем замечает изменение одной функции"
  # #1208: то же изменение is_admin() ломает другое условие строки 0247; снятие известной выдачи его не прячет.
  if q "$B" -c "$fix_acl" >/dev/null && q "$B" -f db/ops/postcheck.sql > "$s/b_broken.postcheck" && pc_red "$s/b_broken.postcheck" | grep -qxF "0247 пачка 1"; then
    ok "$label: postcheck: другое нарушение в строке 0247 остаётся красным"
  else bad "$label: postcheck: другое нарушение в строке 0247 не замечено"; fi

  [ "$atomic" = atomic ] || return 0
  # 6. Откат: искусственная ошибка перед миграцией из середины диапазона, только в тестовой копии пакета.
  local total mid hdr
  total=$(grep -cE '^-- ===== [0-9]{4}_' "$s/bundle.sql"); mid=$(( total / 2 + 1 ))
  hdr=$(grep -E '^-- ===== [0-9]{4}_' "$s/bundle.sql" | sed -n "${mid}p")
  awk -v h="$hdr" '$0 == h && !done { print "do $bundle914$ begin raise exception '"'"'bundle914: искусственная ошибка, функций в public: %'"'"', (select count(*) from pg_proc where pronamespace = '"'"'public'"'"'::regnamespace); end $bundle914$;"; done = 1 } { print }' \
    "$s/bundle.sql" > "$s/bundle_broken.sql"
  [ "$(grep -c 'bundle914: искусственная ошибка' "$s/bundle_broken.sql")" = 1 ] || { bad "$label: не удалось вставить ошибку в копию пакета"; return; }
  echo "# ошибка вставлена перед миграцией $mid из $total: $(echo "$hdr" | sed -E 's/^-- ===== | =====$//g')"
  local C="${base}_c" D="${base}_d" rc nproc_err
  mkdb "$C" "$base" && mkdb "$D" "$base" || return
  $PSQL -X -q -v ON_ERROR_STOP=1 -d "$C" -f "$s/bundle_broken.sql" >"$s/c.log" 2>&1; rc=$?
  nproc_err=$(grep -oE 'bundle914: искусственная ошибка, функций в public: [0-9]+' "$s/c.log" | grep -oE '[0-9]+$')
  if [ "$rc" != 0 ] && [ -n "$nproc_err" ] && (( nproc_err > $(cat "$s/base.nproc") )); then
    ok "$label: ON_ERROR_STOP: psql код $rc на искусственной ошибке; к ней внутри транзакции было $nproc_err функций (в исходной базе $(cat "$s/base.nproc"))"
  else bad "$label: ON_ERROR_STOP: код $rc, сообщение: $(grep -m2 -E 'ERROR|ОШИБКА' "$s/c.log")"; fi
  $PSQL -X -d "$D" -f "$s/bundle_broken.sql" >"$s/d.log" 2>&1  # без -q: нужен тег ROLLBACK у commit;
  grep -q 'bundle914: искусственная ошибка' "$s/d.log" && grep -q 'ROLLBACK' "$s/d.log" \
    && ok "$label: без ON_ERROR_STOP psql дошёл до конца, commit; стал ROLLBACK" \
    || bad "$label: без ON_ERROR_STOP нет искусственной ошибки или ROLLBACK: $(grep -m2 -E 'ERROR|ROLLBACK|WARNING' "$s/d.log")"
  local db seqdiff
  for db in C D; do
    snapshot "${!db}" "$s/$db" || { bad "$label: снимок базы после ошибки ($db)"; continue; }
    # Последовательности в PostgreSQL не откатываются (nextval вне транзакции): их значения сравниваются отдельно, остальное строго.
    sed -E "s/^(SELECT pg_catalog\.setval\('[^']+', )[0-9]+, (true|false)\);$/\1<значение>);/" "$s/base.data" > "$s/base.data_noseq"
    sed -E "s/^(SELECT pg_catalog\.setval\('[^']+', )[0-9]+, (true|false)\);$/\1<значение>);/" "$s/$db.data" > "$s/$db.data_noseq"
    seqdiff=$(diff "$s/base.data" "$s/$db.data" | grep -c '^> SELECT pg_catalog.setval')
    [ "$seqdiff" = 0 ] || echo "# $db: сдвинуто последовательностей: $seqdiff (nextval не откатывается, это не применение миграций)"
    same "схема $db" "$s/base.schema" "$s/$db.schema" && same "данные $db" "$s/base.data_noseq" "$s/$db.data_noseq" && same "preflight $db" "$s/base.preflight" "$s/$db.preflight" \
      && ok "$label: после ошибки ($( [ $db = C ] && echo 'ON_ERROR_STOP' || echo 'без ON_ERROR_STOP')) схема, данные и preflight равны исходной базе: откат целиком" \
      || bad "$label: после ошибки ($db) база отличается от исходной: частичное применение"
  done
}

scenario long_plain "$FROM_LONG" plain atomic
scenario long_supabase "$FROM_LONG" supabase atomic
scenario last_supabase "$latest" supabase -
# С пустой базы (только setup_local.sql): preflight не падает и даёт все NOT_APPLIED, пакет 0001–последняя (в нём 0119 с BOM в начале файла).
scenario full_supabase 0001 supabase -

[ "$fail" = 0 ] && echo "ok - пакет миграций: применение, равенство поочерёдному и откат проверены" || { echo "not ok - пакет миграций: есть падения"; exit 1; }
