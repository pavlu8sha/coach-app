import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { review } from '../scripts/contracts/check.mjs';

const load = path => readFileSync(path, 'utf8').split('\n').filter(Boolean).map(JSON.parse);
const errors = review(load(process.argv[2]), load(process.argv[3]), { contracts: {}, exceptions: [] },
  { tap: () => new Set(), concurrent: () => false });
const rules = errors.map(error => error.split(' / ')[1]).sort();
assert.deepEqual(rules, [
  'search-path', 'public-execute', 'grants', 'first-club', 'concurrency',
  'direct', 'cross-club', 'rls-disabled', 'rls', 'constraint',
].sort());
console.log('DB contracts: detected all ' + rules.length + ' synthetic violations');
