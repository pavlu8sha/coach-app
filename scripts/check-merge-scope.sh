#!/usr/bin/env bash
# Проверка перед слиянием PR (урок 2026-12-18): squash-слияние применяет к master разницу «master → голова ветки».
# Если в ней есть файлы, которых нет в собственных изменениях ветки (master...ветка), слияние откатит чужие изменения master.
# Запуск: scripts/check-merge-scope.sh [ветка-или-коммит] [база, по умолчанию origin/master]. Код 1 при чужих файлах.
set -euo pipefail
head="${1:-HEAD}"; base="${2:-origin/master}"
own=$(git diff --name-only "$base...$head" | sort)
applied=$(git diff --name-only "$base" "$head" | sort)
extra=$(comm -13 <(printf '%s\n' "$own") <(printf '%s\n' "$applied") | sed '/^$/d')
if [ -n "$extra" ]; then
  echo "not ok - слияние $head изменит файлы вне собственных изменений ветки (откат чужого в $base):"
  printf '  %s\n' $extra
  echo "Обновите ветку обычным merge от свежего $base и проверьте снова."
  exit 1
fi
echo "ok - слияние $head меняет только свои файлы ($(printf '%s\n' "$own" | sed '/^$/d' | wc -l) шт.)"
