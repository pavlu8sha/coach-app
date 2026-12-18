#!/usr/bin/env bash
# Проверка перед слиянием PR (урок 2026-12-18). Squash применяет к master разницу «master → голова ветки».
# 1) Голова не обновлена от master: файлы из «master → голова» вне собственных изменений ветки (master...голова) = откат чужого.
# 2) Голова = merge с master: её дерево сверяется с честным 3-way merge (git merge-tree) master и первого родителя;
#    отличия допускаются только в файлах с конфликтом (их разрешали руками). Ловит подмену дерева (merge -s ours + read-tree).
# Запуск: scripts/check-merge-scope.sh [голова, по умолчанию HEAD] [master, по умолчанию origin/master]. Код 1 при нарушении.
set -euo pipefail
head="${1:-HEAD}"; base="${2:-origin/master}"
fail=0
if ! git merge-base --is-ancestor "$base" "$head"; then
  own=$(git diff --name-only "$base...$head" | sort)
  extra=$(comm -13 <(printf '%s\n' "$own") <(git diff --name-only "$base" "$head" | sort) | sed '/^$/d')
  [ -z "$extra" ] || { echo "not ok - ветка не обновлена от $base, слияние изменит чужие файлы:"; printf '  %s\n' $extra; fail=1; }
else
  p1=$(git rev-parse "$head^1"); p2=$(git rev-parse -q --verify "$head^2" || true)
  if [ -n "$p2" ] && git merge-base --is-ancestor "$p2" "$base" ; then
    out=$(git merge-tree --write-tree --name-only "$p2" "$p1" || true)
    tree=$(printf '%s\n' "$out" | head -1)
    conflicted=$(printf '%s\n' "$out" | sed -n '2,/^$/p' | sed '/^$/d' | sort -u)
    diffs=$(git diff --name-only "$tree" "$head" | sort)
    extra=$(comm -23 <(printf '%s\n' "$diffs") <(printf '%s\n' "$conflicted") | sed '/^$/d')
    [ -z "$extra" ] || { echo "not ok - дерево $head не совпадает с merge $base и ветки вне конфликтных файлов:"; printf '  %s\n' $extra; fail=1; }
  fi
fi
[ "$fail" = 0 ] && echo "ok - слияние $head не меняет файлы вне собственных изменений ветки"
exit $fail
