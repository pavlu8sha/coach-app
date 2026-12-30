#!/usr/bin/env bash
# Apply only to a clean disposable checkout. Never edit the active policy on master.
set -euo pipefail
src=$(cd "$(dirname "$0")/../../.." && pwd)
[[ "$(git rev-parse HEAD)" == 241041d320432570f2e07e216169cfdc5174f36e &&
   -z "$(git status --porcelain)" && -z "$(git branch --show-current)" ]] ||
  { echo 'Expected clean detached 241041d3' >&2; exit 2; }
cp "$src"/db/tests/{rls_eq_money_test.sql,concurrency_eq_payments.sh} db/tests/
node - "$src/scripts/contracts/1392/evidence.json" <<'JS'
const fs = require('node:fs');
const path = 'db/tests/contracts.json';
const policy = JSON.parse(fs.readFileSync(path));
for (const [id, spec] of Object.entries(JSON.parse(fs.readFileSync(process.argv[2])))) {
  if (Object.hasOwn(policy.contracts, id)) throw Error('Duplicate contract ' + id);
  policy.contracts[id] = spec;
}
fs.writeFileSync(path, JSON.stringify(policy, null, 2) + '\n');
JS
git add db/tests/{contracts.json,rls_eq_money_test.sql,concurrency_eq_payments.sh}
git -c user.name=Local -c user.email=local@example.invalid commit -qm 'Local replay of #1392 with #1429 test evidence'
git diff --exit-code HEAD^ HEAD -- db/migrations db/tests/setup_local.sql scripts
