import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const repo = 'pavlu8sha/coach-app';
const query = `query($endCursor: String) {
  repository(owner:"pavlu8sha", name:"coach-app") {
    pullRequests(states:OPEN, first:50, after:$endCursor, orderBy:{field:CREATED_AT,direction:ASC}) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number headRefName headRefOid baseRefName baseRef { target { oid } }
        changedFiles mergeable isCrossRepository isDraft author { login }
        assignees(first:100) { totalCount nodes { login } }
      }
    }
  }
}`;

function api(...args) {
  return execFileSync('gh', ['api', '--hostname', 'github.com', ...args],
    { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
}

function list() {
  const rows = [];
  let cursor;
  do {
    const result = JSON.parse(api('graphql', '-f', 'query=' + query,
      ...(cursor ? ['-f', 'endCursor=' + cursor] : [])));
    if (result.errors) throw Error('Неполный ответ GitHub');
    const page = result.data.repository.pullRequests;
    rows.push(...page.nodes);
    cursor = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
    if (page.pageInfo.hasNextPage && !cursor) throw Error('Нет следующей страницы PR');
  } while (cursor);
  return rows;
}

function files(number) {
  const rows = [];
  for (let page = 1; page <= 30; page++) {
    const batch = JSON.parse(api(`repos/${repo}/pulls/${number}/files?per_page=100&page=${page}`,
      '--jq', 'map({filename,previous_filename,status})'));
    rows.push(...batch);
    if (batch.length < 100) break;
  }
  return rows;
}

export function snapshot(read = list, changes = files) {
  const before = read();
  const index = new Map();
  for (const pr of before) {
    if (index.has(pr.number) || !pr.baseRef?.target?.oid || !pr.headRefOid ||
        pr.assignees.nodes.length !== pr.assignees.totalCount || pr.changedFiles > 3000)
      throw Error('Неполные сведения о PR #' + pr.number);
    const rows = changes(pr.number);
    if (new Set(rows.map(f => f.filename)).size !== pr.changedFiles || rows.length !== pr.changedFiles ||
        rows.some(f => !f.filename || (f.status === 'renamed' && !f.previous_filename)))
      throw Error('Неполный список файлов #' + pr.number);
    index.set(pr.number, rows);
  }
  const after = read();
  const key = rows => JSON.stringify(rows.map(p => [p.number, p.headRefOid, p.baseRefName, p.baseRef?.target?.oid, p.changedFiles]));
  if (key(before) !== key(after)) throw Error('Очередь изменилась во время сбора. Повторите запуск.');
  return after.map(p => ({ ...p, files: index.get(p.number) }));
}

function add(map, k, n) {
  if (!map.has(k)) map.set(k, new Set());
  map.get(k).add(n);
}
const code = s => '<code>' + s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
  .replaceAll('|', '&#124;').replaceAll('\n', '\\n').replaceAll('\r', '\\r') + '</code>';
const link = n => `[#${n}](https://github.com/${repo}/pull/${n})`;
const refs = ids => [...ids].sort((a,b) => a-b).map(link).join(', ');
const shared = map => [...map].filter(([, ids]) => ids.size > 1)
  .sort(([a,x],[b,y]) => y.size-x.size || a.localeCompare(b));

export function report(prs) {
  const paths = new Map(), migrations = new Map(), parents = new Map();
  const checks = [];
  for (const p of prs) {
    const base = prs.filter(q => !q.isCrossRepository && q.headRefName === p.baseRefName);
    if (base.length === 1) parents.set(p.number, base[0].number);
    for (const f of p.files) {
      add(paths, f.filename, p.number);
      if (f.previous_filename) add(paths, f.previous_filename, p.number);
      const version = /^db\/migrations\/(\d+)_/.exec(f.filename);
      if (version && ['added', 'renamed'].includes(f.status)) add(migrations, version[1], p.number);
    }
  }
  const overlaps = shared(paths), collisions = shared(migrations);
  const ids = state => prs.filter(p => p.mergeable === state).map(p => p.number);
  const out = ['# Очередь Coach App', '', new Date().toISOString(), '',
    `Открыто PR — ${prs.length}. Общих путей — ${overlaps.length}. Совпадений номеров новых миграций — ${collisions.length}.`,
    '', 'Конфликт с собственной базой по данным GitHub — ' + (refs(ids('CONFLICTING')) || 'нет'),
    '', 'GitHub ещё не определил статус — ' + (refs(ids('UNKNOWN')) || 'нет'),
    '', 'Общий путь требует сверки. Сам по себе он не доказывает конфликт.',
    '', '## Ветки и ответственные', '', '| PR | Ветка и коммит | База | Назначен или автор | Файлы |',
    '|---|---|---|---|---|'];
  for (const p of prs) {
    const owners = p.assignees.nodes.map(a => code(a.login)).join(', ') || 'автор ' + code(p.author?.login ?? 'неизвестен');
    const parent = parents.get(p.number);
    out.push(`| ${link(p.number)}${p.isDraft ? ' черновик' : ''} | ${code(p.headRefName)} ${p.headRefOid.slice(0,8)} | ${code(p.baseRefName)}${parent ? ' после ' + link(parent) : ''} | ${owners} | ${p.changedFiles} |`);
    const names = p.files.map(f => f.filename);
    const tests = names.filter(n => /^web\/src\/.*\.test\.tsx?$/.test(n));
    const hints = [];
    if (names.some(n => /^db\//.test(n) || n === 'scripts/run-db-tests.sh')) hints.push('полная проверка БД на одноразовой базе');
    if (names.some(n => n.startsWith('web/'))) hints.push('web · ' + (tests.map(n => code(n.slice(4))).join(', ') || 'подобрать тесты по сценарию') + ' и сборка');
    if (names.some(n => n.startsWith('supabase/functions/'))) hints.push('Edge по CI');
    checks.push('- ' + link(p.number) + ' — ' + (hints.join(', ') || 'сверить профильные проверки с CI'));
  }
  for (const [title, rows] of [['Номера новых миграций', collisions], ['Общие пути', overlaps]]) {
    out.push('', '## ' + title, '');
    if (!rows.length) out.push('Нет совпадений.');
    for (const [path, group] of rows) out.push('- ' + code(path) + ' — ' + refs(group));
  }
  return [...out, '', '## Локальные проверки в дополнение к CI', '', ...checks, ''].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.stdout.write(report(snapshot()));
}
