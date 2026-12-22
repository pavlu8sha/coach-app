import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

const read = path => readFileSync(path, 'utf8');
const index = rows => new Map(rows.map(row => [row.id, row]));
const digest = row => createHash('sha256').update(JSON.stringify(row)).digest('hex');

// Inspect static SQL in prosrc, not migration comments, message text or unrelated ORDER BYs.
export function firstClub(body) {
  const sql = body.replace(/--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|(\$\w*\$)[\s\S]*?\1/g, ' ')
    .replace(/"(public|clubs|id)"/g, '$1').replace(/\s*\.\s*/g, '.');
  return /\bfrom\s+(?:public\.)?clubs\b(?:\s+(?:as\s+)?\w+)?\s+order\s+by\s+(?:\w+\.)?id(?:\s+asc)?\s+limit\s+1\b/i.test(sql);
}

export function passed(output) {
  const lines = output.split(/\r?\n/);
  const plan = lines.filter(line => /^1\.\.\d+/.test(line));
  const checks = lines.filter(line => /^ok(?:\s|$)/.test(line));
  if (plan.length !== 1 || !/^1\.\.\d+$/.test(plan[0]) || !checks.length || checks.length !== Number(plan[0].slice(3))
      || checks.some((line, i) => !line.startsWith('ok ' + (i + 1) + ' - '))
      || lines.some(line => /^(not ok|Bail out!|# Looks like)/.test(line))) throw Error('Failed or incomplete pgTAP plan');
  return new Set(checks.filter(line => !/#\s*(?:TODO|SKIP)\b/i.test(line)).map(line => line.replace(/^ok \d+ - /, '')));
}

export function review(before, after, policy, evidence) {
  const old = index(before), current = index(after);
  const errors = [], used = new Set(), changed = new Set();
  function report(row, rule) {
    const sha = digest(row);
    const exception = policy.exceptions.find(e => e.id === row.id && e.rule === rule && e.sha256 === sha
      && /^#[1-9]\d*$/.test(e.issue) && typeof e.reason === 'string' && e.reason.trim());
    if (exception) used.add(exception);
    else errors.push(row.id + ' / ' + rule + ' / ' + sha);
  }
  for (const row of after) {
    const prev = old.get(row.id);
    if (isDeepStrictEqual(prev, row)) continue;
    changed.add(row.id);
    const spec = policy.contracts[row.id] ?? {};
    const required = [];
    if (row.kind === 'table') {
      if (!row.rls) report(row, 'rls-disabled');
      required.push('rls', 'constraint');
      for (const [name, trigger] of Object.entries(prev?.triggers ?? {})) {
        if (!isDeepStrictEqual(trigger, row.triggers?.[name])) required.push('preserve-' + name);
      }
    } else {
      if (row.definer && !['""', 'pg_catalog, pg_temp'].includes(row.path)) report(row, 'search-path');
      if (row.anon || row.roles.includes('PUBLIC')) report(row, 'public-execute');
      if (row.grantable) report(row, 'grant-option');
      if (firstClub(row.body)) report(row, 'first-club');
      if (!isDeepStrictEqual(row.roles, spec.roles ?? [])) report(row, 'grants');
      if (!row.trigger && row.roles.length) {
        required.push('direct', 'cross-club');
        if (row.volatile || spec.idempotent) {
          if (!evidence.concurrent(spec.concurrency, row)) report(row, 'concurrency');
        }
        if (prev || spec.legacy) required.push('legacy');
      }
    }
    if (required.length) {
      const labels = evidence.tap(spec.test);
      for (const key of required) {
        if (!labels.has('[' + row.id + '] ' + key)) report(row, key);
      }
    }
  }
  for (const row of before) if (!current.has(row.id)) report(row, 'removed');
  for (const id of Object.keys(policy.contracts)) if (!changed.has(id)) errors.push('Stale contract: ' + id);
  for (const e of policy.exceptions) if (!used.has(e)) errors.push('Invalid or stale exception: ' + e.id + ' / ' + e.rule);
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [base, head, db] = process.argv.slice(2);
  const load = path => read(path).split('\n').filter(Boolean).map(JSON.parse);
  const before = load(base), after = load(head);
  const cache = new Map();
  const errors = review(before, after, JSON.parse(read('db/tests/contracts.json')), {
    tap(file) {
      if (!/^\w+_test\.sql$/.test(file)) return new Set();
      if (!cache.has(file)) {
        const output = execFileSync('psql', ['-XqAt', '-v', 'ON_ERROR_STOP=1', '-d', db, '-f', 'db/tests/' + file], { encoding: 'utf8' });
        cache.set(file, passed(output));
      }
      return cache.get(file);
    },
    concurrent(file, row) {
      if (!/^concurrency_\w+\.sh$/.test(file)) return false;
      const script = 'db/tests/' + file;
      const registered = read('scripts/run-db-tests.sh').split('\n').some(line =>
        line.trim().startsWith('DB_NAME=') && line.includes(' ' + script + ' || fail=1'));
      return registered && read(script).includes(row.id.split('(')[0].replace(/^public\./, '') + '(');
    },
  });
  console.log('DB contracts: ' + before.length + ' baseline, ' + after.length + ' current, ' + errors.length + ' violations');
  if (errors.length) {
    console.error(errors.join('\n') + '\nSee docs/DB_CONTRACTS.md');
    process.exitCode = 1;
  }
}
