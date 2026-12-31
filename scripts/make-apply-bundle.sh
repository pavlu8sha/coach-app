#!/usr/bin/env bash
# Собирает миграции от номера FROM до последней в один файл для SQL Editor.
# Использование: scripts/make-apply-bundle.sh FROM PREFLIGHT_STATUS_FILE
# PREFLIGHT_STATUS_FILE — сохранённый результат db/ops/preflight.sql.
# FROM — первый NOT_APPLIED. Bundle собирается только для непрерывного диапазона NOT_APPLIED.
# Не сохраняйте вывод в репозиторий: это одноразовый пакет, а не миграция.
set -euo pipefail
cd "$(dirname "$0")/.."

if (( BASH_VERSINFO[0] < 4 )); then
  echo "Нужен bash 4+ (ассоциативные массивы)" >&2
  exit 2
fi

if [[ $# -ne 2 || ! "$1" =~ ^[0-9]{4}$ ]]; then
  echo "Использование: scripts/make-apply-bundle.sh FROM PREFLIGHT_STATUS_FILE" >&2
  echo "FROM — первый номер со статусом NOT_APPLIED; статусы сохраните из db/ops/preflight.sql." >&2
  exit 2
fi
FROM="$1"
STATUS_FILE="$2"

if [[ ! -f "$STATUS_FILE" ]]; then
  echo "Файл статусов не найден: $STATUS_FILE" >&2
  exit 2
fi

if ! compgen -G "db/migrations/${FROM}_*.sql" > /dev/null; then
  echo "Миграция ${FROM}_*.sql не найдена в db/migrations" >&2
  exit 2
fi

latest=$(LC_ALL=C ls db/migrations/[0-9][0-9][0-9][0-9]_*.sql | tail -1 | sed 's#.*/##; s/_.*//')

normalized=$(mktemp)
trap 'rm -f "$normalized"' EXIT

# Разделители ячеек не сжимаем: пустой status не заменяется текстом note.
# Строка похожая на строку миграции, но с неверными ячейками — ошибка,
# даже если другая строка уже содержит корректный статус этого номера.
awk '
  function trim(s) { sub(/^[[:space:]]+/, "", s); sub(/[[:space:]]+$/, "", s); return s }
  function valid(s) { return s ~ /^(APPLIED|SUPERSEDED|NOT_APPLIED|UNKNOWN)$/ }
  function invalid() { printf "Некорректная строка статуса миграции (строка %d): нужен полный результат preflight.sql.\n", NR > "/dev/stderr"; exit 2 }
  {
    line = $0
    sub(/\r$/, "", line)
    sub(/^[[:blank:]]+/, "", line)
    markdown = substr(line, 1, 1) == "|"
    if (markdown) { sub(/^[|][[:blank:]]*/, "", line); sub(/[|][[:blank:]]*$/, "", line) }
    # Заголовок с applied/status и Markdown требуют полных колонок.
    if (line ~ /^migration[[:blank:],|]+applied[[:blank:],|]+status([[:blank:],|]|$)/) { fullTable = 1; next }
    # Не разбираем заголовки, разделители и строку количества результатов.
    if (line !~ /^[0-9][0-9][0-9][0-9](_|[[:space:],|]|$)/) next
    # Формат определяется первым разделителем, а не произвольным текстом note.
    match(line, /^[0-9][0-9][0-9][0-9](_[A-Za-z0-9_.]+)?/)
    tail = substr(line, RLENGTH + 1)
    if (tail ~ /^[[:blank:]]*[|]/) count = split(line, cells, /[|]/)
    else if (tail ~ /^ *\t/) count = split(line, cells, /\t/)
    else if (tail ~ /^ *,/) count = split(line, cells, /,/)
    else count = split(trim(line), cells, /[[:space:]]+/)
    name = trim(cells[1])
    if (name !~ /^[0-9][0-9][0-9][0-9](_[A-Za-z0-9_.]+)?$/) invalid()
    applied = trim(cells[2])
    if (count == 2) {
      if (markdown || fullTable) invalid()
      status = applied # однозначная краткая строка migration/status без заголовка
    } else {
      if (applied !~ /^(true|false|t|f)$/) invalid()
      status = trim(cells[3])
    }
    if (!valid(status)) invalid()
    print substr(name, 1, 4), status
  }
' "$STATUS_FILE" > "$normalized"

if [[ ! -s "$normalized" ]]; then
  echo "В файле статусов нет строк вида 'migration ... status' из preflight.sql" >&2
  exit 2
fi

declare -A status_by_num=()
while IFS=' ' read -r num status || [[ -n "${num:-}" ]]; do
  [[ -z "${num:-}" ]] && continue
  if [[ -n "${status_by_num[$num]:-}" && "${status_by_num[$num]}" != "$status" ]]; then
    echo "Противоречивые статусы для ${num}: ${status_by_num[$num]} и ${status}" >&2
    exit 2
  fi
  status_by_num[$num]="$status"
done < "$normalized"

for num in "${!status_by_num[@]}"; do
  if [[ "${status_by_num[$num]}" == "UNKNOWN" ]]; then
    echo "Статус UNKNOWN у ${num}: bundle не собирается, состояние нужно разобрать вручную." >&2
    exit 1
  fi
done

for f in db/migrations/[0-9][0-9][0-9][0-9]_*.sql; do
  n=${f##*/}
  n=${n:0:4}
  s="${status_by_num[$n]:-}"
  if [[ -z "$s" ]]; then
    echo "В файле статусов нет ${f##*/}; нужен полный результат preflight.sql." >&2
    exit 2
  fi
  if (( 10#$n < 10#$FROM )); then
    if [[ "$s" == "NOT_APPLIED" ]]; then
      echo "До FROM=${FROM} есть NOT_APPLIED ${n}: начните bundle с ${n}." >&2
      exit 1
    fi
    continue
  fi
  if [[ "$s" != "NOT_APPLIED" ]]; then
    echo "В диапазоне ${FROM}–${latest} у ${f##*/} статус ${s}. Bundle собирается только для непрерывного диапазона NOT_APPLIED." >&2
    exit 1
  fi
done

echo "-- Миграции ${FROM}–${latest} одной транзакцией. Сгенерировано scripts/make-apply-bundle.sh ${FROM} (статусы: preflight.sql)."
echo "-- Перед запуском выполните db/ops/preflight.sql: NOT_APPLIED нельзя применять вслепую, сначала проверьте зависимости. После: db/ops/postcheck.sql."
BOM=$'\xef\xbb\xbf'
echo "begin;"
for f in db/migrations/[0-9][0-9][0-9][0-9]_*.sql; do
  n=${f##*/}
  n=${n:0:4}
  if (( 10#$n < 10#$FROM )); then continue; fi
  echo; echo "-- ===== ${f##*/} ====="
  # BOM в начале файла (0119): psql пропускает его только в начале входа, в середине пакета он даёт syntax error.
  LC_ALL=C sed -E -e "1s/^${BOM}//" -e '/^[[:space:]]*([Bb][Ee][Gg][Ii][Nn]|[Cc][Oo][Mm][Mm][Ii][Tt])[[:space:]]*;[[:space:]]*$/d' "$f"
done
echo; echo "commit;"
