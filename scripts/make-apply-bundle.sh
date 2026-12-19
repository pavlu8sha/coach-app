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

# В таблицах с | читаем ячейки строго по порядку. Пустой status
# не должен сдвинуть текст из note в колонку статуса (#1207).
sed -nE \
  -e '/^[[:blank:]]*[|]?[[:blank:]]*[0-9]{4}(_[A-Za-z0-9_.]+)?[[:blank:]]*[|]/ {
    s/^[[:blank:]]*[|]?[[:blank:]]*//
    s/[[:blank:]]*[|][[:blank:]]*/|/g
    s/^([0-9]{4})(_[A-Za-z0-9_.]+)?[|]((true|false|t|f)?[|])?(APPLIED|SUPERSEDED|NOT_APPLIED|UNKNOWN)([|]|[[:space:]]*$).*/\1 \5/p
    d
  }' \
  -e 's/^([0-9]{4})_[A-Za-z0-9_.]+[[:space:],|]+(true|false|t|f)[[:space:],|]+(APPLIED|SUPERSEDED|NOT_APPLIED|UNKNOWN)([[:space:],|]|$).*/\1 \3/p' -e 't' \
  -e 's/^([0-9]{4})_[A-Za-z0-9_.]+[[:space:],|]+(APPLIED|SUPERSEDED|NOT_APPLIED|UNKNOWN)([[:space:],|]|$).*/\1 \2/p' -e 't' \
  -e 's/^([0-9]{4})[[:space:],|]+(APPLIED|SUPERSEDED|NOT_APPLIED|UNKNOWN)([[:space:],|]|$).*/\1 \2/p' \
  "$STATUS_FILE" > "$normalized"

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
