#!/usr/bin/env bash
# Only in a disposable checkout of the original #1392 candidate.
set -euo pipefail
src=$(cd "$(dirname "$0")/../../.." && pwd)
[[ "$(git rev-parse HEAD)" == 241041d320432570f2e07e216169cfdc5174f36e &&
   -z "$(git status --porcelain)" && -z "$(git branch --show-current)" ]] ||
  { echo 'Expected clean detached 241041d3' >&2; exit 2; }
cp "$src"/db/tests/{fees_1429.sql,rls_fees_1429_test.sql,concurrency_fees_1429.sh} db/tests/
node <<'JS'
const fs = require('node:fs');
const policyPath = 'db/tests/contracts.json';
const policy = JSON.parse(fs.readFileSync(policyPath));
const concurrency = 'concurrency_fees_1429.sh';
for (const signature of [
  'camp_cancel_payment(uuid)',
  'camp_pay(uuid,numeric,text,date,text,text)',
  'camp_pay(uuid,numeric,text,date,text,text,uuid)',
  'camp_refund(uuid,numeric,date,text,uuid,text)',
  'event_cancel_payment(uuid)',
  'event_pay(uuid,uuid[],numeric,date,text,text)',
  'event_pay_req(uuid,uuid,uuid[],numeric,date,text,text)',
  'match_cancel_payment(uuid)',
]) {
  const id = 'public.' + signature;
  if (Object.hasOwn(policy.contracts, id)) throw Error('Duplicate contract ' + id);
  policy.contracts[id] = { roles: ['authenticated'], test: 'rls_fees_1429_test.sql', concurrency };
}
fs.writeFileSync(policyPath, JSON.stringify(policy, null, 2) + '\n');
const runner = 'scripts/run-db-tests.sh';
const source = fs.readFileSync(runner, 'utf8');
const anchor = 'echo "== db/tests/concurrency_camp_pay_idem.sh"';
if (source.split(anchor).length !== 2) throw Error('Missing or ambiguous runner anchor');
fs.writeFileSync(runner, source.replace(anchor,
  'echo "== db/tests/concurrency_fees_1429.sh"\nDB_NAME="$DB" PSQL="$PSQL" db/tests/concurrency_fees_1429.sh || fail=1\n' + anchor));
JS
git add db/tests/{contracts.json,fees_1429.sql,rls_fees_1429_test.sql,concurrency_fees_1429.sh} scripts/run-db-tests.sh
git -c user.name=Local -c user.email=local@example.invalid commit -qm 'Local #1429 fee tests on #1392'
git diff --exit-code HEAD^ HEAD -- db/migrations db/tests/setup_local.sql scripts/contracts scripts/check-db-contracts.sh
