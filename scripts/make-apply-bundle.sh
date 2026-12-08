#!/usr/bin/env bash
# Собирает миграции от номера FROM до последней в один файл для SQL Editor.
# Использование: scripts/make-apply-bundle.sh FROM
# FROM — первый номер со статусом NOT_APPLIED в db/ops/preflight.sql. Печатает bundle в stdout.
# Не сохраняйте вывод в репозиторий: это одноразовый пакет, а не миграция.
set -euo pipefail
cd "$(dirname "$0")/.."

if [[ $# -ne 1 || ! "$1" =~ ^[0-9]{4}$ ]]; then
  echo "Использование: scripts/make-apply-bundle.sh FROM (например, 0028)" >&2
  exit 2
fi
FROM="$1"

if ! compgen -G "db/migrations/${FROM}_*.sql" > /dev/null; then
  echo "Миграция ${FROM}_*.sql не найдена в db/migrations" >&2
  exit 2
fi

latest=$(LC_ALL=C ls db/migrations/[0-9][0-9][0-9][0-9]_*.sql | tail -1 | sed 's#.*/##; s/_.*//')

echo "-- Миграции ${FROM}–${latest} одной транзакцией. Сгенерировано scripts/make-apply-bundle.sh ${FROM}."
echo "-- Перед запуском выполните db/ops/preflight.sql: NOT_APPLIED нельзя применять вслепую, сначала проверьте зависимости. После: db/ops/postcheck.sql."
echo "begin;"
for f in db/migrations/[0-9][0-9][0-9][0-9]_*.sql; do
  n=${f##*/}
  n=${n:0:4}
  if (( 10#$n < 10#$FROM )); then continue; fi
  echo; echo "-- ===== ${f##*/} ====="
  sed -E '/^[[:space:]]*([Bb][Ee][Gg][Ii][Nn]|[Cc][Oo][Mm][Mm][Ii][Tt])[[:space:]]*;[[:space:]]*$/d' "$f"
done
echo; echo "commit;"
